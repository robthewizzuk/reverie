// Conversation mode: listening and speaking as one thing, the way a person talks.
//
// The ears (listen.js: the browser's own recogniser) and the voice (brain.js's speaker, the engine's
// Phonon voice and lip sync) used to be wired together in main.js's frame loop. They are one turn-taking loop here,
// which always knows whose turn it is and what each side has said:
//
//   listening ──you talk──▶ hearing ──a pause that sounds finished──▶ thinking ──first words──▶ speaking
//       ▲                       ▲                                                                 │
//       └──────── it finishes ──┴─────── you talk over it (it stops, ducks first, and knows where) ◀┘
//
// - Its own voice goes through the browser's echo canceller where it can (the engine's talkOver: engine/src/kit/own-voice.js), so on a computer in Chrome it hears you while it talks;
//   elsewhere it stops listening while it talks (listen.js halfDuplex). The words it has just said are still left out of what it hears (brain.yours), in case.
// - "Yeah", "mm-hm", "oh wow" while it talks are you listening: it nods and carries on. Said just as it asks you
//   something, they are your answer.
// - A pause is taken as the end of your turn sooner after a short, finished-sounding phrase, later after "and", "um" or
//   "the" (turn-taking.js), and the wait learns how you talk (body.brains' pacing dial).
// - Talking over it stops it, and the next turn tells Claude what you heard of its line and what it never said.
// - Going on after it has started answering takes the answer back: the whole of what you said is asked as one.
//
// state: 'off' (not listening), 'listening', 'hearing' (you are talking), 'thinking', 'speaking'. The mic button shows it.
import { sameWords } from './listen.js';
import { isBargeIn, isPureHush, settleDelay, isBackchannel } from './turn-taking.js';
import { echo, talkOver } from '../engine/src/kit/own-voice.js';
import gs from '../engine/src/gamescroll.js';

const IDLE_TEXT = 'Say something, or type…', ON_TEXT = 'Listening… or type', OFF_TEXT = 'Type to Reverie…';
const NOD_GAP = 2.2;          // s between nods at your "mm-hm"s
const ANSWER_WAIT = 3000;     // ms: a "yeah" heard while it was asking something still answers it if it ends this soon after

export function makeConversation({ voice, brain, world, ui, parts = () => ({}), debug = false, setStatus = () => {} }) {
  const { mic, input, timing } = ui;
  let ducked = false, vadSpeakMs = 0, wasHearing = false, lastVad = '', state = 'off', nodT = 0;
  let held = null;              // a backchannel heard while it spoke, kept in case it was answering its question
  let lastLine = '';            // the last line it said, to see if it ended on a question

  function setState(s) {
    if (s === state) return;
    state = s; mic.dataset.turn = s;
    mic.setAttribute('aria-label', s === 'speaking' || s === 'thinking' ? 'Stop Reverie and talk' : s === 'off' ? 'Talk' : 'Stop listening');
  }

  /** Reverie's voice quieter while you talk over it, so the recogniser (and you) hear you. */
  function duck(on) {
    if (on === ducked) return;
    ducked = on;
    mic.classList.toggle('ducking', on);
    try { gs.sound.mixer?.volume?.('voice', on ? .32 : 1, .08); } catch { /* no sound yet */ }
  }

  /** Something it said: kept to tell an answer to its question from a "yeah" of listening. */
  function said(line) { lastLine = String(line || ''); }

  function take(text, o) {
    const { body } = parts();
    body?.react?.('think');
    brain.hear(text, o);
  }

  /** Every frame. */
  function update(dt) {
    const { body, watch, karaoke, music } = parts();
    if (!(voice.listening || voice.want)) { if (ducked) duck(false); setState(brain.busy ? 'thinking' : brain.speaking ? 'speaking' : 'off'); return; }
    voice.cancelsVoice = echo.live;
    voice.setBotSpeaking?.(!!brain.speaking);
    const lvl = voice.voiceLevel || 0, hearing = !!voice.speakingNow;
    if (hearing !== wasHearing) { wasHearing = hearing; mic.classList.toggle('hearing', hearing); }
    const vadStr = Math.min(1, lvl * 6).toFixed(2);
    if (vadStr !== lastVad) { lastVad = vadStr; mic.style.setProperty('--vad', vadStr); }
    // the moment you start talking over it, its voice dips so the recogniser can hear you
    if (brain.speaking && hearing) { vadSpeakMs += dt * 1000; duck(true); }
    else { vadSpeakMs = Math.max(0, vadSpeakMs - dt * 2000); if (vadSpeakMs === 0) duck(false); }
    // the mic hears its voice too: only words it has not just said (or is about to say) count as yours
    // (and while a video plays, it hears the video: that is neither you nor its voice: watch.js)
    const heard = voice.text.trim(), film = !!heard && !!watch?.isVideo(heard), h = heard && !film ? brain.yours(heard) : null, mine = h ? h.yours.length : 0;
    world.creature.state.listening = mine > 0 || (vadSpeakMs > 80 && !brain.speaking);
    if (mine && input.placeholder !== heard) input.placeholder = heard;
    nodT -= dt;
    // still going after a pause it took as the end: it stops and waits for the rest (asked again whole, not cut short)
    const early = voice.early, rest = early && heard.startsWith(early + ' ') ? brain.yours(heard.slice(early.length)) : null;
    if (rest && rest.yours.length && (brain.speaking || brain.busy)) {
      body?.brains?.noteTurnPacing?.(false);   // (they needed more time: it waits a little longer from now on)
      brain.interrupt(`they went on: "${heard}"`, { rest: true });
    }
    // "mm-hm", "yeah", "oh wow": they are listening; it nods and carries on
    else if (brain.speaking && h && (mine || !h.words.length) && isBackchannel(heard)) {   // ("mm-hm" has no words it counts)
      if (nodT <= 0) { nodT = NOD_GAP; world.creature.gesture?.('nod'); }
      duck(false);
    }
    // talking over it: a stop word ("wait", "hang on", its name) or two or more new words of yours
    else if (brain.speaking && !(early && sameWords(heard, early)) && isBargeIn(heard, h)) {
      duck(false);
      body?.brains?.noteChatterResponse?.(false);
      brain.interrupt(`talked over by "${heard}"`);
    }
    // when a pause is the end of their turn: quick after a short whole phrase, longer after "and" or "um"
    if (mine && !brain.speaking && !world.game?.heard) voice.settle(Math.round(settleDelay(heard) * (body?.brains?.pacingScale?.() ?? 1)));
    // a "yeah" kept from while it talked: an answer, if what it said last was a question and it has just finished
    if (held && !brain.speaking && !brain.busy) {
      const h0 = held; held = null;
      if (/\?\s*$/.test(lastLine) && performance.now() - h0.at < ANSWER_WAIT) { console.info(`[reverie] took "${h0.text}" as the answer to its question`); take(h0.text, { at: h0.at }); }
    }
    const next = voice.next(); let text = next?.text;
    if (text && watch?.isVideo(text)) { watch.overheard(text); text = null; }
    if (text) {
      input.placeholder = IDLE_TEXT;
      duck(false);
      // only "stop", "shush", "quiet" while it talked: it stops, and no new turn is needed
      if (isPureHush(text) && (brain.speaking || brain.busy)) {
        body?.brains?.noteChatterResponse?.(false);
        brain.interrupt(`hushed by "${text}"`);
        text = null;
      }
    }
    if (text) {
      const f = brain.yours(text);
      const all = f.words.length > 0 && f.yours.length === f.words.length;
      if (brain.speaking && (f.yours.length || !f.words.length) && isBackchannel(text)) { held = { text, at: next.at ?? performance.now() }; text = null; }
      const ok = text && (brain.speaking ? isBargeIn(text, f)
        : brain.busy ? isBargeIn(text, f) || all
        : !f.words.length || f.yours.length / f.words.length > .3);
      if (!text) { /* kept (above) */ }
      else if (ok && karaoke && !karaoke.heardOk(text)) console.info(`[reverie] a song is on: took "${text}" for singing (say Reverie's name, or stop)`);
      else if (ok && music && !music.heardOk(text)) console.info(`[reverie] music is on: took "${text}" for a lyric (say Reverie's name, or a music command)`);
      else if (ok) {
        held = null;
        if (!next.more) body?.brains?.noteTurnPacing?.(true);
        body?.brains?.noteChatterResponse?.(true);
        take(text, { more: next.more, at: next.at });
      }
      else { console.info(`[reverie] ignored its own voice: "${text}" (yours: ${f.yours.join(' ') || 'none'}${brain.speaking ? ', while it talked' : brain.busy ? ', while it thought' : ''})`); if (debug) timing.textContent = 'ignored echo: ' + text; }
    }
    setState(brain.speaking ? 'speaking' : brain.busy ? 'thinking' : mine || hearing ? 'hearing' : 'listening');
  }

  /** Starts listening (from a tap: the browser's microphone prompt). Its voice moves to the echo canceller first. */
  async function start() {
    if (voice.listening) return true;
    const { memory, keeper } = parts();
    const hot = [memory?.name, keeper?.pet?.name, ...(world?.room || []).map(i => i.short || i.words)].filter(Boolean);
    if (hot.length) voice.setHotwords?.(hot);
    talkOver().then(on => { voice.cancelsVoice = on; voice.note?.(`own voice ${on ? 'through the echo canceller' : `not echo cancelled (${echo.why})`}`); });
    const ok = await voice.start();
    mic.classList.toggle('on', !!ok);
    if (ok) input.placeholder = ON_TEXT;
    else off();
    return ok;
  }

  /** Listening stopped for good (refused, or this browser's recogniser isn't working): say so, and offer typing. */
  function off() {
    mic.classList.remove('on');
    input.placeholder = OFF_TEXT;
    const p = voice.problem;
    setStatus(p === 'denied' ? 'The microphone is off. Tap the mic to try again, or type.'
      : p === 'broken' ? "Listening isn't working in this browser, so type instead. Tap the mic to try again."
      : "This browser can't listen, so type instead.");
    if (p === 'unavailable') mic.hidden = true;
    input.focus({ preventScroll: true });
  }

  /** The mic button: while it talks or thinks, a tap stops it and listens; else listening on or off. */
  async function tap() {
    if (brain.speaking || brain.busy) { brain.interrupt('mic tap'); duck(false); if (!voice.listening && !voice.want) await start(); return; }
    if (voice.listening || voice.want) { voice.stop(); mic.classList.remove('on'); input.placeholder = IDLE_TEXT; setState('off'); return; }
    // (denied before: the browser may let it ask again, or the person has to allow it in the site settings)
    // ('broken': try every way again from the top)
    if (voice.problem === 'denied' || voice.problem === 'broken') { if (voice.problem === 'broken') voice.way = voice.firstWay; voice.available = true; voice.problem = null; }
    if (await start()) setStatus('');
  }

  return {
    update, start, off, tap, duck, said,
    get state() { return state; },
    /** For ?debug and the tests: whether its voice is echo cancelled, and why not. */
    get echo() { return { ...echo }; },
  };
}
