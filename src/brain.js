// The turn loop: what you say goes to Claude (through the backend, server/turn.js), its reply streams back, each
// sentence is spoken as soon as it is complete while the rest is still being written, and each tool call runs the
// moment its words are in (a prop starts being made mid-sentence). Tool results go back to Claude, which may say a
// little more. Talking over it stops it at once.
import gs from '../engine/src/gamescroll.js';
import { weather, contextLine } from './place.js';
import { sayOptions, setVoice, voiceNow, echoNow } from './looks.js';
import { splitCues } from './cues.js';
import { playCue } from './sounds.js';
import { GAMES } from './games/index.js';

const API = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '') + '/api/turn';
const KEEP = 40;                 // messages kept in the conversation (older ones drop off, whole turns at a time)
const KEEP_PHOTOS = 2;           // photos from show and tell sent along (the newest ones)
const MAX_STEPS = 5;             // model calls in one turn (tool rounds)
// The first thing it says after being quiet can be a short clause (up to a comma) rather than the whole sentence: the
// voice writes a line to sound before it plays it, so a short first line is heard sooner, and the rest is written
// while it plays. 14+ characters and 3+ words gets openings like "Ooh, good idea," speaking ~200 ms earlier.
const FIRST_CUT = /^([\s\S]{14,}?[,;:–—])\s+/;
const RETRY_WAIT = 400;          // ms before a turn that failed before it said or did anything is tried once more
const GESTURES = ['none', 'wave', 'point', 'tada', 'shrug', 'think', 'nod', 'shake', 'bounce'];
const MOODS = ['calm', 'happy', 'excited', 'curious', 'sad', 'surprised'];

// Text for the voice: no markdown, no stage directions.
const spoken = s => s.replace(/[*_#`~>|]/g, '').replace(/\[(?!hmm|laugh|sigh|gasp)[^\]]*\]/gi, '').replace(/\s+/g, ' ').trim();

// The mic hears the creature too, and the recogniser's last words about a line can come a few seconds after it was
// said (on a laptop the browser's recogniser often gives its final 2 to 3 s late, and there is no half-duplex mic there).
// While a line is speaking (until === Infinity) its words are filtered, and for ECHO_KEEP ms after it ends. 4 s still
// lets a reply that shares its words through ("Yes, a red dragon!" has "yes" of its own, which is enough when quiet).
const ECHO_KEEP = 4000;
const wordsOf = s => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 2);
function near(a, b) {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4)) return true;   // (magic / magical, colour / colours)
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0, j = 0, d = 0;   // one letter different, missing or extra
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
  return d + (a.length - i) + (b.length - j) <= 1;
}

// The room's echo (looks.js): set on the mixer before each line, so a voice change is heard from its next word
// (and it comes back if anything reset the mixer)
const roomEcho = () => { try { gs.sound.mixer.place(echoNow(), .3); } catch { /* no audio yet */ } };

/**
 * Cuts the whole sentences off the front of text as it streams in, giving each to take(line); returns what is left.
 * quiet(): nothing is being said or waiting, so a first clause may go to the voice at once.
 */
function cut(buf, take, quiet) {
  for (;;) {
    const m = /^([\s\S]*?[.!?…]+["')\]]*)\s+/.exec(buf);
    if (m && m[1].trim().length >= 2) { take(m[1]); buf = buf.slice(m[0].length); continue; }
    // quiet until now: a first clause goes to the voice at once (the rest of its sentence follows on)
    if (quiet()) {
      const c = FIRST_CUT.exec(buf);
      if (c && c[1].trim().split(/\s+/).length >= 3) { take(c[1]); buf = buf.slice(c[0].length); continue; }
    }
    // a long run with no full stop yet: say up to its last comma
    if (buf.length > 160) { const i = buf.lastIndexOf(', '); if (i > 40) { take(buf.slice(0, i + 1)); buf = buf.slice(i + 2); continue; } }
    return buf;
  }
}
/** The lines a whole text is said as when it starts from quiet (as speak() cuts it), each as the voice gets it. */
function linesOf(text) {
  const out = [], take = t => { for (const p of splitCues(t)) if (typeof p === 'string' && spoken(p)) out.push(spoken(p)); };
  const rest = cut(text + ' ', take, () => !out.length);
  if (rest.trim()) take(rest);
  return out;
}

/** Says sentences in order, one after another, with the mouth moving; the next is written while one is said.
 * A sound cue in the words ("[drumroll]", cues.js) plays in its place, between the words before and after it. */
export function makeSpeaker(creature, onCaption) {
  let queue = [], busy = false, epoch = 0, buf = '', idle = Promise.resolve(), endIdle = () => {};
  // what it said lately, as words, so the mic can tell its own voice from yours (said: { words, until })
  let said = [];
  // the line being said now and its voice, to tell how far into it the voice got when it was stopped
  let cur = null;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const nextLine = () => queue.find(x => typeof x === 'string');
  async function run(my) {
    busy = true; creature.state.speaking = true;
    while (queue.length && my === epoch) {
      const line = queue.shift();
      if (typeof line !== 'string') { roomEcho(); const s = playCue(line.cue); if (s > 0) await wait(s * 1000); continue; }
      // the bubble shows when the voice starts, not while the line is still being made ready
      let shown = false; const show = () => { if (!shown && my === epoch) { shown = true; onCaption(line); } };
      said.push({ words: new Set(wordsOf(line)), until: Infinity }); if (said.length > 6) said.shift();
      const t0 = performance.now(); roomEcho();
      const next = nextLine(); if (next) gs.sound.prepare(next, sayOptions()).catch(() => {});
      const p = creature.say(line, sayOptions(), show); cur = { line, p, t0 };
      const ok = await Promise.resolve(p).catch(() => false);
      show();   // (no voice here: the bubble alone, for as long as it takes to read)
      // no voice here (a browser that can't speak): give the line the time it takes to read
      if (!ok && my === epoch) await wait(Math.max(0, line.split(' ').length * 330 - (performance.now() - t0)));
      if (cur?.p === p) cur = null;
      said.at(-1).until = performance.now();
    }
    if (my === epoch) { busy = false; creature.state.speaking = false; endIdle(); }
  }
  function push(text) {
    let added = 0;
    for (const part of splitCues(text)) {
      const line = typeof part === 'string' ? spoken(part) : part; if (!line) continue;
      queue.push(line); added++;
      if (busy && typeof line === 'string' && nextLine() === line) gs.sound.prepare(line, sayOptions()).catch(() => {});
    }
    if (added && !busy) { idle = new Promise(r => { endIdle = r; }); run(epoch); }
  }
  /** How far the voice got into the line being said now: [said, still to say], cut at a word. */
  function split() {
    if (!cur) return ['', ''];
    const { line } = cur, h = cur.p?.heard?.();
    // (the voice's own place in the text where it plays the sound; else a guess from the time, about three words a second)
    let at = h ? (h.heard ? h.at : 0) : line.length * Math.min(1, (performance.now() - cur.t0) / (line.split(' ').length * 330));
    at = Math.max(0, Math.min(line.length, Math.round(at)));
    if (at >= line.length - 1) return [line, ''];
    const sp = line.lastIndexOf(' ', at);   // (back to the start of the word it was in the middle of)
    const i = sp < 0 ? 0 : sp;
    return [line.slice(0, i).trim(), line.slice(i).trim()];
  }
  const words = () => [split()[1], ...queue.filter(x => typeof x === 'string'), buf].join(' ').trim();
  return {
    /** Text as it streams in: each whole sentence goes to the voice straight away. */
    feed(text) { buf += text; buf = cut(buf, push, () => !busy && !queue.length); },
    flush() { if (buf.trim()) push(buf); buf = ''; },
    /** Everything in this reply that is still to come (the rest of the line being said too), for "you were interrupted". */
    get pending() { return words(); },
    /** What of the line being said now has been heard so far (to tell Claude where it was cut off). */
    get midway() { return split()[0]; },
    get talking() { return busy; },
    /** The words in `text` that are not its own voice coming back through the mic: everything while it is quiet, and
     * only the words it has not just said while it talks or has just stopped (an echo reaches the mic late). */
    yours(text) {
      const now = performance.now(), mine = new Set();
      for (const x of said) if (now - x.until < ECHO_KEEP) for (const w of x.words) mine.add(w);
      for (const w of wordsOf(words())) mine.add(w);   // (about to be said: the reply streams ahead of the voice)
      const heard = wordsOf(text);   // (not named `words`: that would hide words() above, used on the line before)
      return { words: heard, yours: mine.size ? heard.filter(w => !mine.has(w) && ![...mine].some(m => near(w, m))) : heard };
    },
    /** Resolves when it has said everything queued. */
    done: () => busy ? idle : Promise.resolve(),
    stop() { cur = null; for (const x of said) if (x.until === Infinity) x.until = performance.now(); epoch++; queue = []; buf = ''; busy = false; creature.state.speaking = false; gs.sound.stopTalking(); creature.face.hush(); endIdle(); },
  };
}

/** The note on what they said next, when they talked over it: so it carries on from where they stopped it, not from
 * where its reply would have ended (and doesn't say it all again). */
export function cutNote(cut) {
  if (!cut?.left) return '';
  const tail = cut.said ? cut.said.split(' ').slice(-12).join(' ') : '';
  return tail ? ` (They talked over you: you got as far as "…${tail}" and never said: "${cut.left.slice(0, 200)}". Don't say it again unless they want it.)`
    : ` (They talked over you before you said: "${cut.left.slice(0, 200)}". Don't say it all again unless they want it.)`;
}

/** Reads a text/event-stream response, calling onEvent for each `data:` object. */
async function readEvents(res, onEvent) {
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      const data = chunk.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (data) onEvent(JSON.parse(data));
    }
  }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
/** A failure worth one more try: the connection, a busy or broken server, a cut-off reply. Not a missing key or a bad request. */
const transient = e => !/key|backend said 4\d\d|not JSON|must |refus/i.test(String(e?.message || e)) || /backend said 429/.test(String(e?.message));

/** A message they sent (words, maybe with a photo), not tool results. */
const saidByThem = m => m.role === 'user' && (typeof m.content === 'string' || (Array.isArray(m.content) && !m.content.some(b => b.type === 'tool_result')));

/** A tool input is checked before it runs: streamed tool inputs are not checked by the API. */
function checkInput(name, input) {
  if (!input || typeof input !== 'object') return 'no input';
  if ((name === 'make' || name === 'change') && (typeof input.words !== 'string' || !input.words.trim())) return 'words must be text';
  if (name === 'build' && (!['start', 'add', 'undo', 'remove', 'name'].includes(input.action ?? 'add') || ['part', 'where', 'on', 'spot', 'size', 'facing', 'name'].some(k => input[k] != null && typeof input[k] !== 'string'))) return 'action must be start, add, undo, remove or name, and the rest text';
  if (name === 'build' && (input.action ?? 'add') === 'add' && !String(input.part || '').trim()) return 'add needs a part';
  if (name === 'weather' && input.place != null && typeof input.place !== 'string') return 'place must be text';
  if (name === 'voice' && input.name != null && typeof input.name !== 'string') return 'name must be text';
  if (name === 'voice' && ['size', 'lively', 'pitch', 'speed'].some(k => input[k] != null && typeof input[k] !== 'number')) return 'size, lively, pitch and speed must be numbers';
  if (name === 'voice' && ['effect', 'echo'].some(k => input[k] != null && typeof input[k] !== 'string')) return 'effect and echo must be names';
  if (name === 'colours' && ['body', 'glow'].some(k => input[k] != null && typeof input[k] !== 'string')) return 'colours must be text';
  if (name === 'wear' && (['put_on', 'take_off'].some(k => input[k] != null && !(Array.isArray(input[k]) ? input[k].every(w => typeof w === 'string') : typeof input[k] === 'string')) || (input.colour != null && typeof input.colour !== 'string'))) return 'put_on and take_off must be lists of names, colour text';
  if (name === 'act' && (!GESTURES.includes(input.gesture) || !MOODS.includes(input.mood))) return 'unknown gesture or mood';
  if (name === 'play' && typeof input.game !== 'string') return 'game must be a name';
  if (name === 'roll' && input.dice != null && typeof input.dice !== 'string') return 'dice must be text, like 2d6';
  if (name === 'place' && (typeof input.spot !== 'string' || !input.spot.trim())) return 'spot must be a place';
  if (name === 'place' && ['item', 'near', 'size'].some(k => input[k] != null && typeof input[k] !== 'string')) return 'item, near and size must be text';
  if (name === 'room_colours' && ['walls', 'floor', 'rug', 'wood'].some(k => input[k] != null && typeof input[k] !== 'string')) return 'colours must be text';
  if (name === 'remember' && ['fact', 'name', 'birthday', 'kind', 'when'].some(k => input[k] != null && typeof input[k] !== 'string')) return 'fact, kind, when, name and birthday must be text';
  if (name === 'recall' && (typeof input.about !== 'string' || !input.about.trim())) return 'about must say what to look up';
  if (name === 'forget' && (typeof input.what !== 'string' || !input.what.trim())) return 'what must say what to forget';
  if (name === 'effect' && typeof input.kind !== 'string') return 'kind must be a show, like fireworks';
  if (name === 'smash' && input.how != null && !['smash', 'slice'].includes(input.how)) return 'how must be smash or slice';
  if (name === 'teach' && (!['start', 'board', 'word', 'quiz', 'end'].includes(input.action) || ['topic', 'language', 'level', 'title', 'emoji', 'picture', 'word', 'meaning', 'sounds_like', 'example', 'question', 'next'].some(k => input[k] != null && typeof input[k] !== 'string') || ['lines', 'choices', 'learned'].some(k => input[k] != null && !Array.isArray(input[k])) || (input.answer != null && typeof input.answer !== 'number'))) return 'action must be start, board, word, quiz or end; lines, choices and learned lists; answer a number';
  if (name === 'reminder' && (!['set', 'cancel', 'snooze', 'list'].includes(input.action) || ['what', 'at', 'repeat', 'kind'].some(k => input[k] != null && typeof input[k] !== 'string') || (input.minutes != null && typeof input.minutes !== 'number'))) return 'action must be set, cancel, snooze or list; minutes a number; what, at, kind and repeat text';
  if (name === 'game_move' && (typeof input.move !== 'string' || !input.move.trim())) return 'move must be text';
  if (name === 'music' && (typeof input.action !== 'string' || (input.query != null && typeof input.query !== 'string') || (input.level != null && typeof input.level !== 'number'))) return 'action must be text, query text and level a number';
  if (name === 'calendar' && (!['list', 'add'].includes(input.action) || ['day', 'title', 'start', 'end', 'where', 'notes'].some(k => input[k] != null && typeof input[k] !== 'string') || ['days', 'minutes'].some(k => input[k] != null && typeof input[k] !== 'number'))) return 'action must be list or add, days and minutes numbers, the rest text';
  if (name === 'email' && (!['inbox', 'search', 'read', 'draft', 'send'].includes(input.action) || ['q', 'id', 'reply_to', 'to', 'subject', 'body', 'draft'].some(k => input[k] != null && typeof input[k] !== 'string') || input.max != null && typeof input.max !== 'number')) return 'action must be inbox, search, read, draft or send, max a number, the rest text';
  if (name === 'garden' && (!['plant', 'water', 'pick', 'dig_up', 'rename'].includes(input.action) || ['plant', 'pot', 'name', 'colour'].some(k => input[k] != null && typeof input[k] !== 'string'))) return 'action must be plant, water, pick, dig_up or rename, and the rest text';
  if (name === 'watch' && (typeof input.action !== 'string' || ['video', 'words', 'chatter'].some(k => input[k] != null && typeof input[k] !== 'string') || (input.seconds != null && typeof input.seconds !== 'number'))) return 'action must be text, seconds a number, and the rest text';
  if (name === 'karaoke' && (['verse', 'chorus', 'verse2', 'bridge'].some(k => input[k] != null && (!Array.isArray(input[k]) || input[k].some(x => typeof x !== 'string'))) || ['song', 'title', 'name', 'mode', 'mood', 'style'].some(k => input[k] != null && typeof input[k] !== 'string'))) return 'verse, chorus, verse2 and bridge must be lists of lines, the rest text';
  if (name === 'pet' && (!['make', 'trick', 'train', 'rename', 'away'].includes(input.action) || ['animal', 'name', 'colour', 'trick'].some(k => input[k] != null && typeof input[k] !== 'string'))) return 'action must be make, trick, train, rename or away, and the rest text';
  if (name === 'aquarium' && (!['add', 'feed', 'decor', 'rename', 'remove'].includes(input.action) || ['species', 'name', 'colour', 'decor', 'which'].some(k => input[k] != null && typeof input[k] !== 'string'))) return 'action must be add, feed, decor, rename or remove, and the rest text';
  if (name === 'capsule' && (!['seal', 'open', 'list', 'remove'].includes(input.action) || ['note', 'prop', 'until', 'label', 'id'].some(k => input[k] != null && typeof input[k] !== 'string'))) return 'action must be seal, open, list or remove, and the rest text';
  if (name === 'story' && (!['start', 'character', 'puppet', 'prop', 'scene', 'choose', 'end'].includes(input.action) || ['title', 'theme', 'time', 'weather', 'prop', 'character', 'voice', 'effect', 'beat', 'leaves'].some(k => input[k] != null && typeof input[k] !== 'string')
    || ['pitch', 'size', 'speed'].some(k => input[k] != null && typeof input[k] !== 'number') || (input.choices != null && (!Array.isArray(input.choices) || input.choices.some(x => typeof x !== 'string'))))) return 'action must be start, character, prop, scene, choose or end; choices a list of short texts; pitch, size and speed numbers; the rest text';
  if (name === 'jam' && (!['start', 'change', 'pad', 'stop'].includes(input.action) || ['style', 'mood', 'pad'].some(k => input[k] != null && typeof input[k] !== 'string') || (input.bpm != null && typeof input.bpm !== 'number'))) return 'action must be start, change, pad or stop, bpm a number, the rest text';
  if (name === 'radio' && (!['play', 'preset', 'mix', 'stop', 'next', 'volume', 'list'].includes(input.action) || ['station', 'preset', 'binaural_mode'].some(k => input[k] != null && typeof input[k] !== 'string') || (input.level != null && typeof input.level !== 'number')
    || (input.layers != null && (typeof input.layers !== 'object' || Array.isArray(input.layers) || Object.values(input.layers).some(x => typeof x !== 'number'))))) return 'action must be play, preset, mix, stop, next, volume or list, level a number, layers numbers from 0 to 100, the rest text';
  if (name === 'bedtime' && !['rain', 'stop', 'offer'].includes(input.what)) return 'what must be rain, stop or offer';
  if (name === 'theme' && (!['apply', 'save', 'delete', 'list'].includes(input.action) || (input.name != null && typeof input.name !== 'string'))) return 'action must be apply, save, delete or list, name text';
  if (name === 'focus' && (!['start', 'break', 'pause', 'resume', 'stop', 'status'].includes(input.action) || ['label', 'radio'].some(k => input[k] != null && typeof input[k] !== 'string') || (input.minutes != null && typeof input.minutes !== 'number'))) return 'action must be start, break, pause, resume, stop or status, minutes a number, the rest text';
  return null;
}

/** Did they ask to play a game? { game, level, mode } or null. Asking to stop, or talking about a game, is not asking. */
export function gameAsked(text) {
  const t = text.toLowerCase().replace(/^\[from the device[^\]]*\]\s*/, '');
  const game = /\bchess\b/.test(t) ? 'chess' : /\b(quiz|trivia|quiz me)\b/.test(t) ? 'quiz'
    : /\b(noughts|naughts|tic.?tac.?toe|x'?s and o'?s)\b/.test(t) ? 'noughts' : /\b(twenty|20) questions\b/.test(t) ? 'twenty'
    : /\b(draw and guess|draw ?& ?guess|pictionary|guess (what i'?m drawing|my drawing(s)?))\b/.test(t) ? 'draw_and_guess'
    : /\b(dice quest|dice adventure|quest|adventure game)\b/.test(t) ? 'quest' : /\b(escape room|escape game|escape the room)\b/.test(t) ? 'escape'
    : /\b(blackjack|pontoon|higher or lower|fortune teller|tarot|read my cards|card game)\b/.test(t) ? 'cards'
    : /\b(wordle|hangman|word guesser|word game)\b/.test(t) ? 'words'
    : /\bbattleships?\b/.test(t) ? 'battleships' : null;
  if (!game || /\b(stop|quit|end|enough|no more|don'?t|not now|later|rules|history|who invented)\b/.test(t)) return null;
  if (!/\b(play|game|match|fancy|let'?s|up for|challenge|set up|get out|board|again|rematch|wanna|want to|quiz me|another|round|start|do a|have a|host|guess my|go on a|tell me a|deal|read my)\b/.test(t) && !/^\W*(chess|quiz|trivia|noughts and crosses|tic tac toe|twenty questions|draw and guess|pictionary|dice quest|escape room|blackjack|higher or lower|fortune teller|tarot|wordle|hangman|battleships?)\W*$/.test(t)) return null;
  const level = /\b(easy|gentle|beginner|go easy)\b/.test(t) ? 1 : /\b(hardest|master|best you can|full strength)\b/.test(t) ? 5 : /\b(hard|tough|serious)\b/.test(t) ? 4 : undefined;
  const mode = game === 'cards' ? (/\b(fortune|tarot|read my cards)\b/.test(t) ? 'fortune' : /\bhigher or lower\b/.test(t) ? 'higher_lower' : 'blackjack')
    : game === 'words' ? (/\bhangman\b/.test(t) ? 'hangman' : 'wordle') : undefined;
  return { game, level, mode };
}

export function makeBrain({ world, onCaption = () => {}, onStatus = () => {}, onTiming = () => {}, tools: extra = {}, memo = () => '', onHeard = () => {}, onTool = () => {}, context = () => '' }) {
  // (ask: what they said for the turn now running, so the rest of it can join it; spoke: its voice has started)
  let ask = null, times = null;   // (times: the turn now running's, for onTiming)
  const creature = world.creature, speaker = makeSpeaker(creature, line => { if (ask && ask.my === turn) ask.spoke = true; if (times && times.voice == null) { times.voice = performance.now(); if (times.end) onTiming(times); } onCaption(line); });
  let history = [], turn = 0, ctl = null, cut = null, deepNow = false;
  // where it was when they talked over it: what of its line they heard, and what it never got to say
  const cutOff = () => { const left = speaker.pending; return left ? { said: speaker.midway, left } : null; };
  // a game's news (games/index.js): quiet news waits for the next thing said; loud news gets a reaction when it's free
  let news = [], loudAt = 0, turnCtx = '', newsImage = null;
  // its diary (memory.js), read once when the chat starts and kept as it was, so the start of the conversation never
  // changes under Claude's cached prompt (what it learns later in the chat is in the chat itself)
  let memoText = null;

  function trimmed() {
    // keep the last KEEP messages, starting on a plain user message (never on tool results)
    let start = Math.max(0, history.length - KEEP);
    while (start < history.length && !saidByThem(history[start])) start++;
    const out = history.slice(start);
    // the diary rides at the top of the first message (added here, never kept in the history)
    memoText ??= memo() || '';
    // (the first message may carry a photo from show and tell: the diary goes before its words)
    if (memoText && out[0]) out[0] = { role: 'user', content: typeof out[0].content === 'string' ? memoText + '\n' + out[0].content
      : out[0].content.map((b, i, all) => b.type === 'text' && i === all.findIndex(x => x.type === 'text') ? { ...b, text: memoText + '\n' + b.text } : b) };
    // the state of a game being played goes with the latest thing said (not kept in the history: it would go stale)
    const withCtx = t => t.replace(/^(\[From the device[^\n]*\n)?/, (_, d = '') => d + turnCtx + '\n');
    if (turnCtx) for (let i = out.length - 1; i >= 0; i--) if (saidByThem(out[i])) {
      const m = out[i];
      out[i] = { role: 'user', content: typeof m.content === 'string' ? withCtx(m.content) : m.content.map(b => b.type === 'text' ? { ...b, text: withCtx(b.text) } : b) };
      break;
    }
    // photos they showed (show.js): only the last KEEP_PHOTOS go along; older ones are a line saying there was one
    let photos = 0;
    for (let i = out.length - 1; i >= 0; i--) {
      const m = out[i]; if (m.role !== 'user' || !Array.isArray(m.content) || !m.content.some(b => b.type === 'image')) continue;
      if (++photos > KEEP_PHOTOS) out[i] = { ...m, content: m.content.map(b => b.type === 'image' ? { type: 'text', text: '(a photo they showed you earlier)' } : b) };
    }
    return out;
  }

  function runTool(name, input) {
    const bad = checkInput(name, input); if (bad) return Promise.resolve({ text: `Not done: ${bad}.`, error: true });
    if (name === 'think_harder') return Promise.resolve(deepNow
      ? { text: 'You are already thinking harder. Answer the question now.', error: true }
      : { text: 'Handed over to deeper thinking. You are now thinking harder about this question: answer it now, and do not call think_harder again.', deep: true });
    // (no words on screen while it works, such as "crafting…": there is no "thinking…" line; the bubble shows when it speaks)
    const fn = { make: () => world.make(input.words), change: () => world.change(input.words), toss: () => world.toss(), weather: () => weather(input.place), clear: () => world.clear({ room: !!input.room }), build: () => world.build(input), place: () => /^undo$/i.test(String(input.spot || '').trim()) ? world.undoRoom() : world.place(input), room_colours: () => input.undo ? world.undoRoom() : world.recolourRoom(input), act: () => world.act(input.gesture, input.mood), voice: async () => { const r = setVoice(input), d = r.error ? '' : world.dressFor?.(voiceNow().name) || ''; return d ? { ...r, text: `${r.text} ${d}` } : r; }, wear: () => world.wear(input), colours: () => world.recolour(input),
      play: () => world.play(input.game, { level: input.level, mode: input.mode }), game_move: () => world.game ? world.game.command(input.move) : Promise.resolve('No game is being played.'), stop_game: () => world.stopGame(),
      roll: () => world.roll(input.dice || '1d6'), pet: () => world.pet(input), ...Object.fromEntries(Object.entries(extra).map(([k, f]) => [k, () => f(input)])) }[name];
    if (!fn) return Promise.resolve({ text: `There is no tool called ${name}.`, error: true });
    // (a tool answers with a sentence, or with { text, error } when it was not done)
    return fn().then(r => typeof r === 'string' ? { text: r } : r, e => ({ text: `It went wrong: ${String(e?.message || e).slice(0, 120)}`, error: true }))
      .then(r => { try { onTool(name, input, r); } catch (e) { console.warn('[reverie] onTool', e); } return r; });
  }

  async function step(tier, my, times, did) {
    ctl = new AbortController();
    const tools = new Map(), running = [], texts = new Set();
    let final = null, failed = null, firstText = true;
    const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tier, messages: trimmed() }), signal: ctl.signal });
    if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || `the backend said ${res.status}`); }
    await readEvents(res, ev => {
      if (my !== turn) return;
      if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use') tools.set(ev.index, { id: ev.content_block.id, name: ev.content_block.name, json: '' });
      else if (ev.type === 'content_block_start' && ev.content_block.type === 'text') texts.add(ev.index);
      else if (ev.type === 'content_block_stop' && texts.has(ev.index)) speaker.flush();   // (its words are whole: the last sentence goes now, not after the tools' words)
      else if (ev.type === 'content_block_delta') {
        if (ev.delta.type === 'text_delta') {
          if (firstText) { firstText = false; times.text ??= performance.now(); creature.state.thinking = false; onStatus(''); }
          did.something = true;
          speaker.feed(ev.delta.text);
        } else if (ev.delta.type === 'input_json_delta' && tools.has(ev.index)) tools.get(ev.index).json += ev.delta.partial_json;
      } else if (ev.type === 'content_block_stop' && tools.has(ev.index)) {
        // the tool's words are complete: start it now, while Claude goes on
        const tl = tools.get(ev.index); let input = null;
        try { input = tl.json ? JSON.parse(tl.json) : {}; } catch { input = null; }
        times.tool ??= performance.now(); did.something = true;
        running.push(runTool(tl.name, input).then(r => ({ ...r, id: tl.id, name: tl.name })));
      } else if (ev.type === 'final') final = ev.message;
      else if (ev.type === 'error') failed = ev;
    });
    if (my !== turn) return null;
    speaker.flush();
    if (failed) throw new Error(failed.status === 429 ? 'too many requests just now' : failed.error);
    if (!final) throw new Error('the reply was cut off');
    if (final.stop_reason === 'refusal') {
      speaker.feed("Hmm, I'd rather not do that one. ");
      speaker.flush();
      return { results: [], content: [{ type: 'text', text: "Hmm, I'd rather not do that one." }] };
    }
    // a tool the model named but whose block never closed (cut off): answer it too, so the history stays whole
    for (const b of final.content) if (b.type === 'tool_use' && ![...tools.values()].some(t => t.id === b.id)) running.push(runTool(b.name, b.input).then(r => ({ ...r, id: b.id, name: b.name })));
    const results = await Promise.all(running);
    return { results, content: final.content, stop: final.stop_reason };
  }

  /**
   * What they said, or news. o.more: the rest of what they said for the turn now running, all of it (the listener
   * answered at a pause, and they went on): that turn is taken back and this one asked instead. Without it, words
   * they add before its voice has started join what they said too ("can you make me" ... "a red hat"), so a pause
   * in the middle of a sentence is one question, not two.
   */
  async function hear(text, o = {}) {
    text = String(text || '').trim().slice(0, o.news ? 2500 : 1000); if (!text) return;
    // the rest of a phrase whose first part has already been answered in full: nothing new, or a turn of its own
    if (o.more && ask && ask.my === turn && ask.done) {
      const before = new Set(wordsOf(ask.said));
      if (wordsOf(text).every(w => before.has(w))) return;
      o = { ...o, more: false };
    }
    // still finishing what they were saying: that turn is taken back, as if it never went, and asked again whole
    const prev = !o.news && ask && ask.my === turn && !ask.done && (o.more || !ask.spoke) && !world.game?.heard ? ask : null;
    if (prev) {
      console.info(`[reverie] ${o.more ? 'heard the rest' : 'joined on'}: "${prev.said}" + "${text}"`);
      if (!o.more) text = prev.said + ' ' + text;
      history.length = prev.at;
      news = prev.news.concat(news); newsImage ||= prev.newsImage;
      cut = prev.cut;   // (where it was cut before that turn: the reply now taken back was never really its turn)
      if (ctl) { ctl.abort(); ctl = null; }
      speaker.stop();
    }
    // (asking for a game is read from their own words only: news going along with them talks about games too, and
    // "[quiz] ... offer another round" must not set a new quiz up when they then say "no thanks")
    const own = text;
    if (!o.news) try { onHeard(text, !!prev); } catch { /* the diary's problem */ }
    const asked = { said: text, image: o.image || null, news: news.slice(), newsImage, cut };
    // a game hears what they said too (Twenty Questions counts a question, spots a guess) and may add a note
    const heard = !o.news && world.game?.heard?.(text);
    if (heard) text += '\n' + heard;
    // game news not yet passed on goes first, so it knows what happened on the board
    let image = o.image || prev?.image || null;
    if (news.length) { text = news.join('\n') + '\n\n' + text; news = []; loudAt = 0; image ||= newsImage; }
    newsImage = null;
    // "let's play chess": the board goes up at once, before Claude has said a word (so it can't make a prop board instead)
    const wantsGame = !o.news && gameAsked(own);
    // ("quiz me" in a lesson is a question on the chalkboard, not the trivia quiz)
    if (wantsGame && !(world.game?.id === 'lesson' && wantsGame.game === 'quiz') && (world.game?.id !== wantsGame.game || ['done', 'won', 'lost', 'over'].includes(world.game.state))) {
      const r = await world.play(wantsGame.game, { level: wantsGame.level, mode: wantsGame.mode });
      text += `\n(The ${(GAMES[wantsGame.game]?.title || wantsGame.game).toLowerCase()} ${wantsGame.game === 'draw_and_guess' ? 'game' : wantsGame.game === 'chess' ? 'board' : wantsGame.game === 'escape' ? 'puzzle' : 'table'} was set up straight away when they asked: ${r} Don't call play or make for it; just react.)`;
    }
    // (and anything else on the go that isn't a game: a video being watched together, watch.js)
    turnCtx = [world.game?.context(), context()].filter(Boolean).join('\n');
    const my = ++turn;
    ask = o.news ? null : { ...asked, my, at: history.length, spoke: false };
    // talking over it: it stops, and is told what it didn't get to say
    if (ctl) { ctl.abort(); ctl = null; }
    // (o.keep: its own line goes on first, as with the daily briefing after its hello)
    if (speaker.talking && !o.keep) { console.info('[reverie] stopped talking for a new turn: ' + text.slice(0, 80)); cut = cutOff() || cut; speaker.stop(); }
    if (ask) ask.cut = cut;   // (kept with the turn: if it is taken back and asked again whole, the same note goes with it)
    const note = cutNote(cut); cut = null;
    // (where and when they are rides at the top of what they said: added, never changed later)
    const words = contextLine(world.scene?.()) + '\n' + text + note;
    // (a photo they showed, from show.js: a small JPEG, before the words about it)
    history.push({ role: 'user', content: image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text: words }] : words });
    creature.state.thinking = true; creature.state.listening = false;
    creature.gesture('nod'); onStatus('thinking');
    const t = times = { start: o.at ?? performance.now(), heard: performance.now() };
    let tier = 'quick', errored = false; deepNow = false;
    try {
      const trimToolText = s => {
        s = String(s ?? '');
        return s.length > 2400 ? s.slice(0, 1800) + '\n…[trimmed]…\n' + s.slice(-450) : s;
      };
      for (let n = 0; n < MAX_STEPS; n++) {
        // (a hiccup before it said or did anything, a dropped connection or a busy server: retried with backoff)
        const did = { something: false };
        let r;
        for (let attempt = 0; ; attempt++) {
          try { r = await step(tier, my, t, did); break; } catch (e) {
            if (e?.name === 'AbortError' || my !== turn || did.something || !transient(e) || attempt >= 2) throw e;
            const delay = attempt === 0 ? RETRY_WAIT : RETRY_WAIT * 2.3;
            console.info(`[reverie] retrying turn (attempt ${attempt + 2}): ${e?.message || e}`);
            await wait(delay); if (my !== turn) return;
          }
        }
        if (!r || my !== turn) return;
        history.push({ role: 'assistant', content: r.content });
        if (!r.results.length) break;
        history.push({ role: 'user', content: r.results.map(x => ({ type: 'tool_result', tool_use_id: x.id, content: trimToolText(x.text), ...(x.error ? { is_error: true } : {}) })) });
        if (r.results.some(x => x.deep)) { tier = 'deep'; deepNow = true; creature.state.thinking = true; creature.gesture('think'); onStatus('thinking harder'); }
      }
    } catch (e) {
      if (e?.name === 'AbortError' || my !== turn) return;
      // the conversation stays whole: the user's words stay, with nothing after them
      speaker.feed(`Oops, my thinking went fuzzy for a second. ${/key/i.test(e.message) ? 'My key is missing.' : ''} `); speaker.flush();
      errored = true; onStatus('error: ' + e.message);
      console.warn('[reverie]', e);
    } finally {
      if (my === turn) { creature.state.thinking = false; ctl = null; if (!errored) onStatus(''); if (ask?.my === my) ask.done = true; }
      t.end = performance.now();
      if (my === turn) onTiming(t);
    }
  }

  return {
    hear,
    /** News from a game: loud news is reacted to out loud as soon as it is free, quiet news waits. */
    notice(text, loud = false, image = null) {
      news.push(String(text).slice(0, 900)); if (news.length > 6) news.shift();
      if (image) newsImage = image;   // (a photo from show and tell rides with the news: the newest one)
      if (loud && !loudAt) loudAt = performance.now();
    },
    /** Every frame: says something about loud news once it isn't busy (news older than 8 s waits for the next turn). */
    update() {
      if (!loudAt) return;
      if (performance.now() - loudAt > 8000) { loudAt = 0; return; }
      if (ctl || creature.state.thinking || speaker.talking || creature.state.listening) return;
      const said = news.join('\n'), image = newsImage; news = []; loudAt = 0; newsImage = null;
      hear(said, { at: performance.now(), news: true, image });
    },
    /** You started talking: it stops and listens. */
    interrupt(why = '', o = {}) {
      if (speaker.talking || ctl) console.info('[reverie] stopped: ' + (why || 'interrupted'));
      // (o.rest: they are still saying the thing this turn answers: it stops, and the rest of it takes the turn back)
      if (o.rest && ask && ask.my === turn) { if (ctl) { ctl.abort(); ctl = null; } speaker.stop(); ask.spoke = false; creature.state.thinking = false; creature.state.listening = true; turn++; ask.my = turn; return; }
      turn++; if (ctl) { ctl.abort(); ctl = null; } if (speaker.talking) cut = cutOff() || cut; speaker.stop(); creature.state.thinking = false; creature.state.listening = true;
    },
    get history() { return history; },
    get speaking() { return speaker.talking; },
    /** What the mic heard, split into all its words and the ones that are yours (not its own voice coming back). */
    yours: text => speaker.yours(text),
    /** Says a line of its own (not from Claude), such as its hello. */
    speak(line) { speaker.feed(line + ' '); speaker.flush(); },
    /** Writes a line's sound ahead of time (its hello, while the room gets ready), so when it is said it starts at once.
     * The voice itself starts loading now if it hasn't. Resolves true once every sentence of it is written. */
    prepare(text) { return Promise.all(linesOf(text).map(l => gs.sound.prepare(l, sayOptions()).catch(() => false))).then(r => r.every(Boolean)); },
    get busy() { return !!ctl || creature.state.thinking; },
    /** The diary changed outside the chat (forgotten from the diary sheet): it is read again for the next turn. */
    refreshMemo() { memoText = null; },
  };
}
