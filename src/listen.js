// Listening: the browser's own speech recogniser, asked for the microphone first so the browser shows its prompt.
// The engine's gs.hear Voice only listens on the device itself (a Game Scroll rule), which most browsers can't do, so
// on the live page it never started and never asked. Reverie is not a Game Scroll game: it uses the device's own
// recogniser where the browser has one and the language is there, and the browser's usual one otherwise.
// Same shape as gs.hear's Voice: start(), stop(), listening, available, text (what is being said now), next().
//
// Browsers differ in what their recogniser really does, and some fail without saying so (Edge took our microphone
// track and the device-recogniser flag, then never heard a word). So it listens in the best way first and steps down
// a way each time one shows it isn't working: an error, no audio soon after starting, or sessions that end at once.
//   1. our echo-cancelled microphone track, on the device where it can      (Chrome)
//   2. the recogniser's own microphone, on the device where it can
//   3. the recogniser's own microphone, the browser's usual service          (Edge, Safari)
//   4. the same, one phrase per session (not continuous), started again after each
// Every event is logged to the console as "[reverie] mic: ...", and kept in .log, to see what a browser does.
//
// When they have finished: a recogniser decides a phrase is over well after the words stop (often a second or more),
// and only then gives it as final. settle(ms) lets the page answer sooner: words that have stood still for ms are taken
// as said, there and then. If the recogniser's final turns out the same, it is dropped; if they went on, or it heard
// the words differently, the whole phrase comes again as { more: true }, to be asked instead of the first part.

import { LocalSpeech } from '../engine/src/kit/speech.js';
import { ML_VERSION } from '../engine/src/kit/vision-files.js';
import { sameWords } from '../engine/src/kit/turns.js';
import { HOTWORDS, FIXES } from './hearing-words.js';

// The engine's on-device recogniser (Silero VAD + Zipformer 20M), its models from the games host, tuned for Reverie:
// the words it should favour, and what it mishears in this room.
const GAMES = String((import.meta.env && import.meta.env.VITE_GAMES_URL) || '').replace(/\/+$/, '');
const ML = GAMES ? `${GAMES}/ml/${ML_VERSION}/` : `ml/${ML_VERSION}/`;

const R = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
const STT_PARAM = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('stt') : null;
const WANT_LOCAL = STT_PARAM !== 'browser' && typeof Worker !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !navigator.webdriver;
export { sameWords };
const norm = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
/** Edge (desktop and phone): its recogniser ignores a track and the device flag, so it starts at the plain way. */
const EDGE = /\bEdg(e|A|iOS)?\//.test(ua) || !!navigator.userAgentData?.brands?.some(b => /Edge/.test(b.brand));
/** Android Chrome: SpeechRecognizer holds an exclusive hardware mic lock and cannot run while getUserMedia is open. */
const ANDROID = /Android/i.test(ua);
/** Mobile phones/tablets: speaker and mic sit in the same chassis and WebAudio TTS isn't AEC-cancelled, so use half-duplex while Reverie speaks. */
const MOBILE = /Android|iPhone|iPad|iPod/i.test(ua);
const WAYS = ['track', 'own mic', 'plain', 'one at a time'];
const AUDIO_WAIT = 4000;     // ms from start to the recogniser's audiostart before that way counts as not working
const QUICK_END = 1500;      // a session that ends this soon with nothing heard counts as a failure
const BAD = new Set(['network', 'audio-capture', 'language-not-supported', 'bad-grammar', 'phrases-not-supported']);

export class Listener {
  constructor({ language = navigator.language || 'en-GB', onProblem = null, onNote = null } = {}) {
    this.language = language; this.text = ''; this.said = [];
    this.textAt = 0;              // when .text last changed
    this.early = '';              // words taken as said by settle() that the recogniser hasn't given as final yet
    this.listening = false; this.want = false; this.rec = null; this.local = false;
    this.usingLocal = false;      // true once Silero VAD + Zipformer 20M owns transcription
    this._botSpeaking = false;
    this._resumeT = null;
    // true while Reverie's voice plays through the echo canceller (echo.js): then a phone can listen while it talks
    this.cancelsVoice = false;
    this.onProblem = onProblem; this.onNote = onNote;
    this.firstWay = this.way = (EDGE || ANDROID) ? 2 : 0;      // index into WAYS (Edge/Android: straight to plain)
    this.fails = 0;               // failures in a row at this way
    this.log = [];
    // (the on-device Zipformer only knows English: other languages keep the browser's recogniser)
    this._localStt = WANT_LOCAL && /^en(-|$)/i.test(language) ? new LocalSpeech({
      base: ML, words: HOTWORDS, fixes: FIXES,
      onNote: msg => this.note(msg),
      onReady: () => this._activateLocal(),
      onPartial: text => {
        if (!this.usingLocal || !this.want || this.deaf) return;
        const t = norm(text);
        if (t && t !== this.text) { this.text = t; this.textAt = performance.now(); }
      },
      onFinal: text => {
        if (!this.usingLocal || !this.want || this.deaf) return;
        const t = norm(text);
        this.text = '';
        if (t) this.finished(t);
      },
      onFailed: () => {
        const wasLocal = this.usingLocal;
        this.usingLocal = false;
        // Release getUserMedia stream so Android/browser SpeechRecognition regains exclusive hardware mic access
        if (WAYS[this.way] !== 'track') this.release();
        if (this.want && R && (wasLocal || !this.rec)) {
          this.way = this.firstWay;
          this.fails = 0;
          if (!this.deaf) this.listen();
        } else if (this.want && !R) {
          this.fail('broken');
        }
      },
    }) : null;
    // (a browser driven by tests has the class but no speech service: starting it there takes the page down)
    this.available = (!!R || !!this._localStt) && !navigator.webdriver;
    /** Why it stopped for good, if it did: 'denied' (no microphone allowed), 'unavailable', 'broken' or null. */
    this.problem = this.available ? null : 'unavailable';
    this.note(`recogniser ${this._localStt ? 'Silero VAD + Zipformer 20M' : ''}${this._localStt && R ? ' + ' : ''}${R ? (window.SpeechRecognition ? 'SpeechRecognition' : 'webkitSpeechRecognition') : (this._localStt ? '' : 'none')}, ${EDGE ? 'Edge' : ANDROID ? 'Android' : 'not Edge'}, language ${language}`);
  }

  note(what) {
    const line = `${(performance.now() / 1000).toFixed(1)}s ${what}`;
    this.log.push(line); if (this.log.length > 60) this.log.shift();
    console.info(`[reverie] mic: ${what}`); this.onNote?.(what);
  }

  /** Update Reverie-specific hotwords (pet name, room items, etc.) boosted by Zipformer 20M. */
  setHotwords(words) { this._localStt?.setWords([...HOTWORDS, ...(words || [])]); }

  /**
   * A phone whose speaker and mic sit side by side can't tell Reverie's voice from yours, so it stops listening while
   * Reverie talks (half duplex). Not when the voice goes through the echo canceller (echo.js) and the on-device recogniser
   * hears our own echo-cancelled track: then it listens all the time, and you can talk over it, as on a computer.
   */
  get halfDuplex() { return MOBILE && !(this.cancelsVoice && this.usingLocal); }
  /** Not listening at this moment: a half duplex phone while Reverie talks. */
  get deaf() { return this._botSpeaking && this.halfDuplex; }

  /** Inform STT when Reverie is speaking: raises VAD echo guard on desktop, and pauses/hard-mutes on mobile speakerphone. */
  setBotSpeaking(on) {
    const b = !!on;
    this._localStt?.talking(b, this.halfDuplex);
    if (b === this._botSpeaking) return;
    this._botSpeaking = b;
    if (!this.halfDuplex) return;
    clearTimeout(this._resumeT);
    if (b) {
      // Mobile half-duplex: pause browser SpeechRecognition & clear any partial/queued echo while Reverie talks
      this.text = ''; this.early = ''; this.said.length = 0;
      if (this.rec) {
        const r = this.rec; this.rec = null; r.onend = null; r.onresult = null; r.onerror = null;
        clearTimeout(this.watch);
        try { r.abort(); } catch { /* gone */ }
      }
    } else if (this.want && !this.usingLocal && !this.rec && R) {
      // Resume browser SpeechRecognition after room reverb dies down (~450 ms)
      this._resumeT = setTimeout(() => {
        if (this.want && !this._botSpeaking && !this.usingLocal && !this.rec) this.listen();
      }, 450);
    }
  }

  /** Switch seamlessly from browser SpeechRecognition to local Silero VAD + Zipformer 20M once models are ready. */
  async _activateLocal() {
    if (!this.want || !this._localStt?.ready || this._localStt.failed) return;
    if (this.rec) {
      const r = this.rec; this.rec = null; r.onend = null; r.onresult = null; r.onerror = null;
      try { r.abort(); } catch { /* gone */ }
    }
    clearTimeout(this.watch);
    // On Android we released getUserMedia while models downloaded so browser STT could use the mic; re-acquire now
    if (!this.stream?.getAudioTracks().some(t => t.readyState === 'live')) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        this._startVad(this.stream);
      } catch (e) {
        this.note(`local STT mic re-acquire failed: ${e?.message || e}`);
        if (this.want && R) this.listen();
        return;
      }
    }
    if (!this.want) { this.release(); return; }
    const ok = this._localStt.active || await this._localStt.start(this.stream);
    if (!ok) {
      this.note('local STT audio capture unavailable: falling back to browser recogniser');
      this.release();
      if (this.want && R) { this.way = this.firstWay; this.fails = 0; this.listen(); }
      return;
    }
    this.usingLocal = true;
    this.local = true;
    this.listening = true;
    this.text = '';
    this.early = '';
    this.note('switched to local Silero VAD + Zipformer 20M');
  }

  /** Asks for the microphone (the browser's prompt) and starts listening. Call from a tap. Resolves to true if it is. */
  async start() {
    if (this.listening) return true;
    if (!this.available) { this.note(`not starting: ${this.problem}`); return false; }
    // the prompt: asking for the microphone ourselves makes the browser show it now, and tells us plainly if it is refused
    try {
      this.release();
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const t = this.stream.getAudioTracks()[0];
      this.micAllowed = true;
      this.note(`microphone allowed: "${t?.label || 'unnamed'}", ${t?.readyState}${t?.muted ? ', muted' : ''}`);
      // Kick off local Silero VAD + Zipformer 20M download/init in the background worker
      if (this._localStt && !this._localStt.failed) this._localStt.warmup();
      // On Android, holding getUserMedia open blocks Chrome's SpeechRecognition hardware mic access.
      // Only hold the stream now if local STT is already ready, or if we're not on Android (or no browser STT exists).
      const useStreamNow = (this._localStt && !this._localStt.failed && (this._localStt.ready || !ANDROID || !R)) || WAYS[this.way] === 'track';
      if (useStreamNow) {
        this._startVad(this.stream);
        if (this._localStt && !this._localStt.failed) await this._localStt.start(this.stream);
      } else {
        this.release();
      }
    } catch (e) {
      this.note(`microphone refused: ${e?.name} ${e?.message || ''}`);
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') { this.problem = 'denied'; this.available = false; return false; }
      // (no getUserMedia here, or no device: the recogniser asks by itself)
    }
    this.want = true; this.problem = null; this.fails = 0;
    // If Silero VAD + Zipformer 20M is already cached & ready, use it directly without starting browser STT
    if (this._localStt?.ready && !this._localStt.failed && this.stream) {
      await this._activateLocal();
      return true;
    }
    if (!R) {
      // Browser has no SpeechRecognition (e.g. Firefox): wait for local Silero VAD + Zipformer 20M
      this.listening = !!(this._localStt && !this._localStt.failed);
      return this.listening;
    }
    // on the device where it can (Chrome with the language downloaded), else the browser's usual recogniser
    this.canLocal = false;
    if ('processLocally' in R.prototype && typeof R.available === 'function') {
      try { const a = await R.available({ langs: [this.language], processLocally: true }); this.canLocal = a === 'available'; this.note(`on-device recogniser: ${a}`); }
      catch (e) { this.note(`on-device check failed: ${e?.message || e}`); }
    }
    return this.listen();
  }

  /** Lightweight RMS energy meter on the echo-cancelled mic track (fallback until Silero VAD is ready). */
  _startVad(stream) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !stream) return;
      this._vadCtx = new AC();
      const src = this._vadCtx.createMediaStreamSource(stream);
      const an = this._vadCtx.createAnalyser(); an.fftSize = 256;
      src.connect(an);
      this._vad = { an, buf: new Uint8Array(an.fftSize) };
    } catch { this._vad = null; }
  }

  /** Current mic energy / neural VAD level (0..1) for instant barge-in ducking & mic pulse ring. */
  get voiceLevel() {
    if (this.deaf) return 0;
    if (this._localStt?.active && this._localStt.ready) {
      return Math.max(this._localStt.rms, this._localStt.vadProb * .22);
    }
    if (!this._vad) return 0;
    const { an, buf } = this._vad;
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / buf.length);
  }

  /** True when Silero VAD (or RMS fallback before models load) detects human speech. */
  get speakingNow() {
    if (this.deaf) return false;
    if (this._localStt?.active && this._localStt.ready) return this._localStt.speaking;
    return this.voiceLevel > .045;
  }

  /** Release microphone stream and audio contexts. */
  release() {
    this._localStt?.stop();
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    if (this._vadCtx) { this._vadCtx.close?.().catch?.(() => {}); this._vadCtx = null; }
    this._vad = null;
  }

  /** This way isn't working: try the next one, or give up and say so. */
  stepDown(why) {
    if (this.usingLocal) return;
    clearTimeout(this.watch);
    if (this.way < WAYS.length - 1) {
      this.way++; this.fails = 0;
      this.note(`not working (${why}): trying "${WAYS[this.way]}" next`);
      if (WAYS[this.way] !== 'track' && !(this._localStt && !this._localStt.failed)) this.release();
      if (this.rec) { const r = this.rec; this.rec = null; r.onend = null; try { r.abort(); } catch { /* gone */ } }
      this.listening = false;
      if (this.want) setTimeout(() => this.want && !this.usingLocal && this.listen(), 250);
      return;
    }
    this.note(`not working (${why}), and there is nothing left to try: listening is off`);
    if (this._localStt && !this._localStt.failed) return; // local STT still loading
    this.fail('broken');
  }

  fail(problem) {
    this.problem = problem; this.want = false; this.listening = false; this.usingLocal = false; this.text = '';
    if (problem !== 'denied') this.available = false;
    clearTimeout(this.watch); this.release();
    if (this.rec) { const r = this.rec; this.rec = null; r.onend = null; try { r.abort(); } catch { /* gone */ } }
    this.onProblem?.(problem);
  }

  listen() {
    if (this.usingLocal || !R || this.deaf) return this.listening;
    const way = WAYS[this.way], rec = new R(), t0 = performance.now();
    let audio = false, heard = false, empty = 0;
    rec.lang = this.language; rec.continuous = way !== 'one at a time'; rec.interimResults = true; rec.maxAlternatives = 1;
    const local = this.canLocal && this.way < 2;
    if (local) rec.processLocally = true;
    const ms = () => Math.round(performance.now() - t0);
    rec.onstart = () => this.note(`start (${way}${local ? ', on device' : ''})`);
    rec.onaudiostart = () => { audio = true; clearTimeout(this.watch); this.note(`audio start, ${ms()} ms`); };
    rec.onsoundstart = () => this.note('sound start');
    rec.onspeechstart = () => this.note('speech start');
    rec.onspeechend = () => this.note('speech end');
    rec.onnomatch = () => this.note('no match');
    rec.onresult = e => {
      if (this.rec !== rec || this.usingLocal) return;
      // (results that are all empty: the recogniser is getting silence, not us. Edge does this with our track)
      const words = [...e.results].some(r => r[0]?.transcript?.trim());
      if (!words) { if (++empty >= 3) this.stepDown('only empty results'); return; }
      heard = true; empty = 0; this.fails = 0;
      let now = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i], t = norm(r[0].transcript);
        if (r.isFinal) { if (t) this.finished(t); }
        else now += (now ? ' ' : '') + t;
      }
      if (now !== this.text) { this.text = now; this.textAt = performance.now(); }
    };
    rec.onerror = e => {
      this.note(`error "${e.error}"${e.message ? ': ' + e.message : ''}, ${ms()} ms`);
      if (this.rec !== rec || this.usingLocal) return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        // (with our own microphone already allowed, a refusal here is the recogniser's service, not the person)
        if (this.way < WAYS.length - 1) return this.stepDown(e.error);
        return this.fail(this.micAllowed ? 'broken' : 'denied');
      }
      if (BAD.has(e.error)) return this.stepDown(e.error);
      // ('no-speech' and 'aborted' are ordinary: it starts again when it ends)
    };
    rec.onend = () => {
      clearTimeout(this.watch);
      this.note(`end, ${ms()} ms${heard ? '' : ', nothing heard'}`);
      if (this.rec !== rec || this.usingLocal) return;
      // (words it was still hearing when the session ended are never given as final: they are said, not lost)
      if (this.text && this.text !== this.early) this.finished(this.text);
      this.early = '';
      this.listening = false; this.rec = null; this.text = '';
      if (!this.want) return;
      // ending at once, again and again, with nothing heard: this way isn't working
      if (!heard && ms() < QUICK_END && ++this.fails >= 2) return this.stepDown('ends at once');
      setTimeout(() => this.want && !this.rec && !this.usingLocal && this.listen(), 200);
    };
    const track = way === 'track' ? this.stream?.getAudioTracks().find(t => t.readyState === 'live') : null;
    try {
      // (start(track): Chrome's recogniser can listen to a track of ours; elsewhere the argument is refused or ignored,
      // and "ignored" is the trap: it then hears nothing, which the watch below catches)
      if (track) { try { rec.start(track); } catch (e) { this.note(`start(track) refused: ${e?.message || e}`); this.rec = null; return this.stepDown('track refused'); } }
      else rec.start();
      this.rec = rec; this.listening = true;
    } catch (e) {
      this.note(`start failed: ${e?.name} ${e?.message || ''}`);
      this.listening = false;
      if (this.want) { this.stepDown('start failed'); return this.want; }
    }
    clearTimeout(this.watch);
    this.watch = setTimeout(() => { if (this.rec === rec && !audio && !heard && !this.usingLocal) this.stepDown(`no audio after ${AUDIO_WAIT / 1000} s`); }, AUDIO_WAIT);
    return this.listening;
  }

  /** A phrase the recogniser gave as final: said, unless it is what settle() already took. */
  finished(t) {
    const early = this.early; this.early = '';
    if (early && sameWords(t, early)) { this.note(`heard "${t}" (already taken)`); return; }
    this.put({ text: t, more: !!early, at: this.text ? this.textAt : performance.now() });   // (when its words last changed)
    this.note(`heard "${t}"${early ? ` (the rest of "${early}")` : ''}`);
  }

  put(x) { this.said.push(x); if (this.said.length > 8) this.said.shift(); }

  /**
   * Words heard that have not changed for ms are taken as said now, before the recogniser is sure the phrase is over.
   * True when it took them. Again after they go on: the whole phrase, as { more: true }.
   */
  settle(ms) {
    const t = this.text;
    if (!t || t === this.early || performance.now() - this.textAt < ms) return false;
    this.put({ text: t, more: !!this.early, at: this.textAt });
    this.note(`taken at a pause: "${t}"${this.early ? ' (the rest)' : ''}`);
    this.early = t;
    return true;
  }

  /** The next thing said, once it is finished (oldest first): { text, more, at }, or null. more: all of the phrase whose
   * first part came before (settle()), to be asked instead of it. at: about when its last word was heard (performance.now()). */
  next() { return this.said.length ? this.said.shift() : null; }

  stop() {
    this.want = false; this.listening = false; this.usingLocal = false; this.text = ''; this.early = '';
    clearTimeout(this.watch); clearTimeout(this._resumeT); this.release();
    if (this.rec) { try { this.rec.abort(); } catch { /* gone */ } this.rec = null; }
    this.note('stopped');
  }
}
