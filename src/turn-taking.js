// Pure conversational turn-taking rules (no DOM / Three.js, testable in Node):
//   - Instant 1-2 word barge-in detection while Reverie is speaking
//   - Smart adaptive endpointing (snappy for short commands, patient on trailing hesitations)
//   - Pure hush detection ("stop", "shush", "quiet")
//   - Backchannels ("yeah", "mm-hm", "oh wow"): the little sounds of someone listening, which don't take the turn

const BARGE_IN = /\b(stop|wait|hold on|hang on|hey reverie|reverie|actually|never\s*mind|shush|quiet|excuse me|pause|hush)\b/i;
const PURE_HUSH = /^\s*(hey\s+)?(reverie\s+)?(stop|stop talking|be quiet|quiet|shush|hush|never\s*mind|that'?s enough)\s*[.!?]*\s*$/i;
const TRAILING_HESITATION = /\b(and|but|or|so|because|like|um+|uh+|er+|erm+|well|if|when|that|which|to|of|for|with|in|on|at|from|a|an|the|my|your)$/i;
const SNAPPY_CMD = /^\s*(yes|yeah|yep|no|nope|ok|okay|sure|stop|wait|hit|stand|higher|lower|flip|hint|skip|next|pause|resume|throw it|clear|roll|roll a die|roll dice|undo|again|done|[a-f]\s*[1-6]|top left|top right|bottom left|bottom right|middle|centre|center)\s*[.!?]*\s*$/i;

// (only these words, one to three of them: "yeah right" is a backchannel, "yeah but" is the start of a turn)
const BACK = new Set(['yeah', 'yep', 'yes', 'yup', 'ya', 'mm', 'mmm', 'mhm', 'mmhmm', 'hmm', 'uh', 'huh', 'aha', 'ah', 'oh', 'ooh', 'right', 'okay', 'ok', 'sure', 'cool', 'nice', 'wow', 'whoa', 'ha', 'haha', 'hahaha', 'true', 'really', 'lovely', 'great', 'totally', 'exactly', 'indeed', 'see', 'i', 'got', 'it', 'gotcha', 'no', 'way', 'aw', 'aww']);
const NOT_BACK = /^(i|it|got|see|no|way)$/;   // (never one of these alone: "no" is an answer, "i" the start of one)

/**
 * The little sounds of listening ("yeah", "mm-hm", "uh huh", "oh wow", "ha ha", "I see"): said while Reverie talks they
 * show the person is with it, and it should carry on (with a nod), not stop as if it had been interrupted.
 */
export function isBackchannel(rawText) {
  const w = String(rawText || '').toLowerCase().replace(/mm+[- ]?hm+/g, 'mhm').replace(/uh[- ]huh/g, 'uh huh').replace(/[^a-z ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!w.length || w.length > 3) return false;
  if (w.length === 1 && NOT_BACK.test(w[0])) return false;
  return w.every(x => BACK.has(x) || /^(m+|hm+|ha+|(ha)+|a+h+|o+h+)$/.test(x));
}

/**
 * Should these interim/final words interrupt Reverie while it is speaking?
 * h: { words: string[], yours: string[] } from brain.yours(text)
 */
export function isBargeIn(rawText, h) {
  const t = String(rawText || '').trim();
  if (!t) return false;
  // a stop word counts only when it is theirs: the mic also hears Reverie, which says "wait", "actually" and its own
  // name too, and on a laptop (no half-duplex mic) that would stop it mid-line. Without h (no echo check) it counts.
  const m = t.match(BARGE_IN);
  if (m && (!h || keyWords(m[0]).some(w => h.yours.includes(w)))) return true;
  if (!h) return false;
  // 2+ words that are 100% new (not Reverie's own echo)
  if (h.words.length >= 2 && h.yours.length === h.words.length) return true;
  // 3+ new words making up at least half of what was heard
  return h.yours.length >= 3 && h.yours.length / Math.max(1, h.words.length) >= .5;
}

/** The words of a stop phrase as brain.yours() counts them (lower case, 3 letters or more: "hold on" is "hold"). */
const keyWords = s => s.toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter(w => w.length > 2);

/** True when the user just asked Reverie to stop talking (no need to send a new LLM turn). */
export function isPureHush(rawText) {
  return PURE_HUSH.test(String(rawText || ''));
}

/**
 * Adaptive settle delay (ms) before taking an interim transcript as complete:
 *   - 320 ms for snappy, complete short commands
 *   - 1100 ms when ending on a conjunction / filler / preposition (mid-thought)
 *   - 580 ms default
 */
export function settleDelay(rawText) {
  const t = String(rawText || '').trim();
  if (!t) return 580;
  if (SNAPPY_CMD.test(t)) return 320;
  if (TRAILING_HESITATION.test(t)) return 1100;
  const wordCount = t.split(/\s+/).length;
  if (wordCount <= 2) return 420;
  return 580;
}
