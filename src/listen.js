// Listening, all on the device (Rob, 2026-11-29: "must be local only"). Nothing you say leaves the phone or computer.
// Two recognisers, and never the browser's usual cloud one (Chrome's and Safari's send your voice to Google or Apple):
//   - Chrome's own on-device recogniser (SpeechRecognition with processLocally), where Chrome has one. It hears far
//     better than a model in the page. Its English pack is installed from your first tap if it isn't there yet (the
//     page's model listens until it is). It listens to our echo-cancelled microphone track where it can (start(track)).
//   - Everywhere else (Safari, iPhones, Edge, Firefox, a Chrome with no on-device recogniser), the engine's model in
//     the page (gs.hear LocalSpeech: Silero VAD and a streaming Zipformer), fed our echo-cancelled microphone.
// Same shape as gs.hear's Voice: start(), stop(), listening, available, text (what is being said now), next().
// Every event is logged to the console as "[reverie] mic: ...", and kept in .log, to see what a browser does.
//
// Its own voice: when the recogniser hears our track and Reverie's voice goes through the echo canceller (own-voice.js:
// Chromium, phones too), it listens while Reverie talks, so you can talk over it. Otherwise (an iPhone or Safari, where
// its voice can't go through the echo canceller, or Chrome's recogniser on its own microphone) it hears nothing while
// Reverie talks and starts again just after (half duplex). conversation.js still leaves out words it has just said.
//
// When they have finished: a recogniser decides a phrase is over well after the words stop, and only then gives it as
// final. settle(ms) lets the page answer sooner: words that have stood still for ms are taken as said, there and then.
// If the recogniser's final turns out the same, it is dropped; if they went on, or it heard the words differently, the
// whole phrase comes again as { more: true }, to be asked instead of the first part.

import { LocalSpeech, localSpeechHere } from '../engine/src/kit/speech.js';
import { ML_VERSION } from '../engine/src/kit/vision-files.js';
import { sameWords } from '../engine/src/kit/turns.js';
import { HOTWORDS, FIXES } from './hearing-words.js';

// the page's model comes from the games host
const GAMES = String((import.meta.env && import.meta.env.VITE_GAMES_URL) || '').replace(/\/+$/, '');
const ML = GAMES ? `${GAMES}/ml/${ML_VERSION}/` : `ml/${ML_VERSION}/`;

const R = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
/** Chrome's recogniser can run on the device here (it says so: processLocally and available()). */
const R_LOCAL = !!R && 'processLocally' in R.prototype && typeof R.available === 'function';
const Phrase = typeof window !== 'undefined' ? window.SpeechRecognitionPhrase : null;
export { sameWords };
/** What was heard, tidied: lower case, words only, and what recognisers mishear here put right (hearing-words.js). */
export function norm(s) {
  let t = String(s).toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  for (const [re, rep] of FIXES) t = t.replace(re, rep);
  return t;
}
const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
const MOBILE = /Android|iPhone|iPad|iPod/i.test(ua);
// Chrome's recogniser: on our track first, then on its own microphone (half duplex), both on the device
const WAYS = ['track', 'own mic'];
const AUDIO_WAIT = 4000;     // ms from start to the recogniser's audiostart before that way counts as not working
const QUICK_END = 1500;      // a session that ends this soon with nothing heard counts as a failure
const BAD = new Set(['network', 'audio-capture', 'language-not-supported', 'bad-grammar', 'service-not-allowed']);
// after its voice stops, the room's echo dies down before a half duplex recogniser starts again (a phone is louder)
const RESUME_MS = MOBILE ? 350 : 200;
const MIC = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };

export class Listener {
  constructor({ language = pickLanguage(), onProblem = null, onNote = null } = {}) {
    this.language = language; this.text = ''; this.said = [];
    this.textAt = 0;              // when .text last changed
    this.early = '';              // words taken as said by settle() that the recogniser hasn't given as final yet
    this.listening = false; this.want = false; this.rec = null;
    /** Which recogniser hears you now: 'chrome' (Chrome's on the device), 'page' (the model in the page) or null. */
    this.mode = null;
    this.hotwords = HOTWORDS.slice();   // names to favour ("Reverie", the pet's, things in the room)
    this.noPhrases = !Phrase;
    this._botSpeaking = false; this._paused = false; this._resumeT = null;
    this.cancelsVoice = false;    // true while Reverie's voice plays through the echo canceller (own-voice.js)
    this.onTrack = false;         // Chrome's recogniser is listening to our echo-cancelled track now
    this.onProblem = onProblem; this.onNote = onNote;
    this.firstWay = this.way = 0; // index into WAYS
    this.fails = 0;               // failures in a row at this way
    this.log = [];
    // the model in the page (English only), for where Chrome has no recogniser on the device
    this.page = localSpeechHere() && /^en(-|$)/i.test(language) ? new LocalSpeech({
      base: ML, words: this.hotwords, fixes: FIXES,
      onNote: msg => this.note(msg),
      onPartial: text => {
        if (this.mode !== 'page' || !this.want || this.deaf) return;
        const t = norm(text);
        if (t && t !== this.text) { this.text = t; this.textAt = performance.now(); }
      },
      onFinal: text => {
        if (this.mode !== 'page' || !this.want || this.deaf) return;
        const t = norm(text);
        if (t) this.finished(t);
        this.text = '';
      },
      onFailed: why => { if (this.mode === 'page' && this.want) { this.note(`the page's model failed (${why})`); this.fail('broken'); } },
    }) : null;
    // (a browser driven by tests has the class but no speech service: starting it there takes the page down)
    this.available = (R_LOCAL || !!this.page) && !navigator.webdriver;
    /** Why it stopped for good, if it did: 'denied' (no microphone allowed), 'unavailable', 'broken' or null. */
    this.problem = this.available ? null : 'unavailable';
    this.note(`on the device: ${R_LOCAL ? "Chrome's recogniser if it has English" : 'no browser recogniser'}${this.page ? ", else the page's model" : ''}, language ${language}`);
  }

  note(what) {
    const line = `${(performance.now() / 1000).toFixed(1)}s ${what}`;
    this.log.push(line); if (this.log.length > 60) this.log.shift();
    console.info(`[reverie] mic: ${what}`); this.onNote?.(what);
  }

  /** Names to favour (its name, the pet's, things in the room). */
  setHotwords(words) {
    this.hotwords = [...new Set([...HOTWORDS, ...(words || []).map(w => String(w).toLowerCase().trim()).filter(Boolean)])];
    this.page?.setWords(this.hotwords);
  }

  /**
   * Listens while Reverie talks only when the recogniser hears our echo-cancelled microphone and Reverie's voice goes
   * through the echo canceller. Otherwise it would hear Reverie from the speaker, so it stops while it talks.
   */
  get halfDuplex() { return !(this.cancelsVoice && (this.mode === 'page' || this.onTrack)); }
  /** Not listening at this moment: half duplex while Reverie talks. */
  get deaf() { return this._paused; }

  /** Reverie started or stopped talking: half duplex, the recogniser stops for it and starts again just after. */
  setBotSpeaking(on) {
    const b = !!on;
    if (b === this._botSpeaking) return;
    this._botSpeaking = b;
    clearTimeout(this._resumeT);
    if (b && this.halfDuplex) {
      this._paused = true;
      // what it was hearing as Reverie began is dropped (it may be the start of its own voice)
      this.text = ''; this.early = ''; this.said.length = 0;
      if (this.mode === 'page') this.page.talking(true, true);
      if (this.rec) {
        const r = this.rec; this.rec = null; r.onend = null; r.onresult = null; r.onerror = null;
        clearTimeout(this.watch);
        try { r.abort(); } catch { /* gone */ }
        this.listening = false; this.onTrack = false;
      }
    } else if (b) {
      // (listening on while it talks: the page's model takes more to count as you, in case some of its voice gets through)
      if (this.mode === 'page') this.page.talking(true, false);
    } else {
      if (this.mode === 'page') this.page.talking(false, false);
      if (this._paused) {
        this._paused = false;
        if (this.mode === 'chrome' && this.want && !this.rec) this._resumeT = setTimeout(() => { if (this.want && !this._botSpeaking && !this.rec) this.listen(); }, RESUME_MS);
      }
    }
  }

  /** Asks for the microphone (the browser's prompt) and starts listening. Call from a tap. Resolves to true if it is. */
  async start() {
    if (this.listening) return true;
    if (!this.available) { this.note(`not starting: ${this.problem}`); return false; }
    try {
      this.release();
      this.stream = await navigator.mediaDevices.getUserMedia(MIC);
      const t = this.stream.getAudioTracks()[0];
      this.micAllowed = true;
      this.note(`microphone allowed: "${t?.label || 'unnamed'}", ${t?.readyState}${t?.muted ? ', muted' : ''}`);
      this._startVad(this.stream);
    } catch (e) {
      this.note(`microphone refused: ${e?.name} ${e?.message || ''}`);
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') { this.problem = 'denied'; this.available = false; return false; }
    }
    this.want = true; this.problem = null; this.fails = 0; this.way = this.firstWay;
    // Chrome's own recogniser, on the device: there now, or its English pack to install (the page's model meanwhile)
    const chrome = await this._chromeCan();
    if (!this.want) return false;
    if (chrome === 'available') return this.useChrome();
    if (chrome === 'downloadable' || chrome === 'downloading') this._install();
    return this.usePage();
  }

  /** What Chrome's on-device recogniser can do for our language (or another English it has): sets chromeLang. */
  async _chromeCan() {
    if (!R_LOCAL) return 'unavailable';
    const langs = [...new Set([this.language, ...(/^en/i.test(this.language) ? ['en-GB', 'en-US'] : [])])];
    let best = 'unavailable';
    for (const l of langs) {
      let a = 'unavailable';
      try { a = await R.available({ langs: [l], processLocally: true }); } catch (e) { this.note(`on-device check failed: ${e?.message || e}`); }
      this.note(`Chrome's on-device recogniser, ${l}: ${a}`);
      if (a === 'available') { this.chromeLang = l; return a; }
      if (best === 'unavailable' && (a === 'downloadable' || a === 'downloading')) { best = a; this.chromeLang = l; }
    }
    return best;
  }

  /** Installs Chrome's English pack in the background, and moves over to Chrome's recogniser when it is in. */
  _install() {
    if (this._installing || typeof R.install !== 'function') return;
    this._installing = true;
    this.note(`installing Chrome's on-device ${this.chromeLang} pack`);
    Promise.resolve(R.install({ langs: [this.chromeLang], processLocally: true })).then(ok => {
      this.note(`Chrome's on-device pack ${ok ? 'installed' : 'not installed'}`);
      if (ok) this._moveToChrome();
    }, e => this.note(`Chrome's on-device pack failed: ${e?.message || e}`)).finally(() => { this._installing = false; });
  }

  /** Over to Chrome's recogniser at a quiet moment (not while you are mid-sentence). */
  _moveToChrome() {
    if (!this.want || this.mode === 'chrome') return;
    if (this.text || this.page?.speaking) { setTimeout(() => this._moveToChrome(), 800); return; }
    this.useChrome();
  }

  /** Chrome's recogniser on the device hears you from now on. */
  useChrome() {
    if (this.mode === 'page') this.page.stop();
    this.mode = 'chrome'; this.way = this.firstWay; this.fails = 0; this.text = ''; this.early = '';
    this.note("listening with Chrome's on-device recogniser");
    return this.listen() || this.want;
  }

  /** The model in the page hears you from now on (Chrome's recogniser isn't here, or stopped working). */
  async usePage() {
    if (this.rec) { const r = this.rec; this.rec = null; r.onend = null; r.onresult = null; r.onerror = null; try { r.abort(); } catch { /* gone */ } }
    clearTimeout(this.watch); this.onTrack = false;
    if (!this.page || this.page.failed) { this.note("no recogniser on this device that works"); this.fail('broken'); return false; }
    this.page.warmup(this.hotwords);
    if (!this.stream?.getAudioTracks().some(t => t.readyState === 'live')) {
      try { this.stream = await navigator.mediaDevices.getUserMedia(MIC); this._startVad(this.stream); }
      catch (e) { this.note(`microphone for the page's model: ${e?.message || e}`); this.fail('broken'); return false; }
    }
    const ok = await this.page.start(this.stream);
    if (!ok) { this.note("the page's model can't hear the microphone"); this.fail('broken'); return false; }
    this.mode = 'page'; this.listening = true; this.text = ''; this.early = '';
    this.page.talking(this._botSpeaking, this._botSpeaking && this.halfDuplex);
    this.note(`listening with the page's model${this.page.ready ? '' : ' (still loading)'}`);
    return true;
  }

  /** A loudness meter on the echo-cancelled mic track: how loud you are, until the page's model can say. */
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

  /** How loud you are now (0..1), for ducking its voice as you talk over it and the mic's ring. */
  get voiceLevel() {
    if (this.deaf) return 0;
    if (this.mode === 'page' && this.page.active && this.page.ready) return Math.max(this.page.rms, this.page.vadProb * .22);
    if (!this._vad) return 0;
    const { an, buf } = this._vad;
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / buf.length);
  }

  /** True when someone seems to be talking. */
  get speakingNow() {
    if (this.deaf) return false;
    if (this.mode === 'page' && this.page.active && this.page.ready) return this.page.speaking;
    return this.voiceLevel > .045;
  }

  /** Release microphone stream and audio contexts. */
  release() {
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    if (this._vadCtx) { this._vadCtx.close?.().catch?.(() => {}); this._vadCtx = null; }
    this._vad = null;
  }

  /** Chrome's recogniser isn't working this way: its own microphone next, then the page's model. */
  stepDown(why) {
    clearTimeout(this.watch);
    if (this.rec) { const r = this.rec; this.rec = null; r.onend = null; r.onresult = null; r.onerror = null; try { r.abort(); } catch { /* gone */ } }
    this.listening = false; this.onTrack = false;
    if (this.way < WAYS.length - 1) {
      this.way++; this.fails = 0;
      this.note(`not working (${why}): trying "${WAYS[this.way]}" next`);
      // (its own microphone: Android's recogniser can't share it with ours)
      this.release();
      if (this.want) setTimeout(() => this.want && this.mode === 'chrome' && !this.rec && !this.deaf && this.listen(), 250);
      return;
    }
    this.note(`Chrome's recogniser is not working (${why}): over to the page's model`);
    this.firstWay = 0;
    if (this.want) this.usePage();
  }

  fail(problem) {
    this.problem = problem; this.want = false; this.listening = false; this.onTrack = false; this.text = ''; this.mode = null;
    if (problem !== 'denied') this.available = false;
    clearTimeout(this.watch); this.page?.stop(); this.release();
    if (this.rec) { const r = this.rec; this.rec = null; r.onend = null; try { r.abort(); } catch { /* gone */ } }
    this.onProblem?.(problem);
  }

  /** Chrome's on-device recogniser, one session (it starts again when it ends). */
  listen() {
    if (this.mode !== 'chrome' || !R) return this.listening;
    if (this.deaf) return this.want;
    // (Reverie already talking, and this way would hear it: wait until it stops)
    if (this._botSpeaking && !(this.cancelsVoice && WAYS[this.way] === 'track')) { this._paused = true; return this.want; }
    const way = WAYS[this.way], rec = new R(), t0 = performance.now();
    let audio = false, heard = false, empty = 0;
    rec.lang = this.chromeLang || this.language; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.processLocally = true;   // (never the cloud: Chrome says language-not-supported instead, and the page's model takes over)
    // names it should expect ("Reverie", the pet's)
    if (!this.noPhrases && 'phrases' in rec) {
      try { rec.phrases = this.hotwords.map(w => new Phrase(w, 3)); } catch { this.noPhrases = true; }
    }
    const ms = () => Math.round(performance.now() - t0);
    rec.onstart = () => this.note(`start (${way}, on device)`);
    rec.onaudiostart = () => { audio = true; clearTimeout(this.watch); this.note(`audio start, ${ms()} ms`); };
    rec.onspeechstart = () => this.note('speech start');
    rec.onspeechend = () => this.note('speech end');
    rec.onnomatch = () => this.note('no match');
    rec.onresult = e => {
      if (this.rec !== rec || this.deaf) return;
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
      if (this.rec !== rec) return;
      // (phrases it can't take: the same way again without them)
      if (e.error === 'phrases-not-supported') { this.noPhrases = true; return; }
      if (e.error === 'not-allowed') return this.fail(this.micAllowed ? 'broken' : 'denied');
      // (no English on the device after all: the page's model)
      if (e.error === 'language-not-supported') { this.way = WAYS.length - 1; return this.stepDown(e.error); }
      if (BAD.has(e.error)) return this.stepDown(e.error);
      // ('no-speech' and 'aborted' are ordinary: it starts again when it ends)
    };
    rec.onend = () => {
      clearTimeout(this.watch);
      this.note(`end, ${ms()} ms${heard ? '' : ', nothing heard'}`);
      if (this.rec !== rec) return;
      // (words it was still hearing when the session ended are never given as final: they are said, not lost)
      if (this.text && this.text !== this.early && !this.deaf) this.finished(this.text);
      this.early = '';
      this.listening = false; this.rec = null; this.text = ''; this.onTrack = false;
      if (!this.want || this.mode !== 'chrome') return;
      if (!heard && ms() < QUICK_END && ++this.fails >= 2) return this.stepDown('ends at once');
      setTimeout(() => this.want && this.mode === 'chrome' && !this.rec && !this.deaf && this.listen(), 120);
    };
    const track = way === 'track' ? this.stream?.getAudioTracks().find(t => t.readyState === 'live') : null;
    if (way === 'track' && !track) { this.stepDown('no track'); return this.want; }
    try {
      if (track) rec.start(track); else rec.start();
      this.rec = rec; this.listening = true; this.onTrack = !!track;
    } catch (e) {
      this.note(`start failed: ${e?.name} ${e?.message || ''}`);
      this.listening = false;
      if (this.want) { this.stepDown('start failed'); return this.want; }
    }
    clearTimeout(this.watch);
    this.watch = setTimeout(() => { if (this.rec === rec && !audio && !heard) this.stepDown(`no audio after ${AUDIO_WAIT / 1000} s`); }, AUDIO_WAIT);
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
    this.want = false; this.listening = false; this.onTrack = false; this.text = ''; this.early = ''; this._paused = false; this.mode = null;
    clearTimeout(this.watch); clearTimeout(this._resumeT); this.page?.stop(); this.release();
    if (this.rec) { try { this.rec.abort(); } catch { /* gone */ } this.rec = null; }
    this.note('stopped');
  }
}

/** The person's own English (en-GB here) rather than a bare "en". */
function pickLanguage() {
  const langs = typeof navigator !== 'undefined' ? [...(navigator.languages || []), navigator.language].filter(Boolean) : [];
  const first = langs[0] || 'en-GB';
  if (/^en$/i.test(first)) return langs.find(l => /^en-/i.test(l)) || 'en-GB';
  return first;
}
