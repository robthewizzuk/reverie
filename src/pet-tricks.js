// What the pet has learned: each trick goes from "doesn't know it" to "learning" to "knows it" to "a star at it", over
// the real days you train it together. Practice on one day only counts so far (a few goes' worth a trick), so a trick
// is known after practice on two different days and starred after four: a little every day, like a real pet. A treat
// (a tap on the pet just after it tries) counts as an extra go. Sit is known from the start; the rest open up as the
// ones they build on are learned. Kept on this device with the pet. No three.js here: pet.js and the tests read it.

const KEY = 'reverie.pet.tricks.v1';
export const TRICKS = ['sit', 'jump', 'spin', 'come', 'sleep', 'play_dead', 'zoomies', 'dance'];
/** What each trick builds on: it can be trained once that one is known. */
export const NEEDS = { sit: null, come: 'sit', jump: 'sit', sleep: 'sit', spin: 'jump', zoomies: 'come', play_dead: 'sleep', dance: 'spin' };
export const LEVELS = ['new', 'learning', 'knows', 'star'];
// practice points (and different days) each level takes; points a trick can gain in one day
export const FEEL = { learning: 2, knows: 5, knowsDays: 2, star: 10, starDays: 4, perDay: 4,
  // a go: a try that works, a try that doesn't, a treat after it, doing it when asked (once known)
  good: 1, miss: .5, treat: 1, asked: .5,
  // how often a try works at each level (a star never misses)
  works: [.3, .6, .95, 1],
  // seconds after a go ends that a tap on the pet counts as a treat (pet.js keeps that time)
  treatWindow: 12 };

/** The day a time falls on, on this device's calendar (2026-11-29). */
export const dayOf = (now = Date.now()) => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fresh = () => ({ tricks: { sit: { pts: FEEL.knows, days: [], today: '', todayPts: 0 } } });

/**
 * makeTricks({ storage, now, random }): the pet's tricks.
 * level(k), can(k), attempt(k, { training }), treat(), reset(), summary() ...
 */
export function makeTricks({ storage = globalThis.localStorage, now = () => Date.now(), random = Math.random } = {}) {
  let s = load(), lastGo = null, rnd = random;
  function load() {
    try { const o = JSON.parse(storage?.getItem(KEY) || 'null'); if (o?.tricks) return o; } catch { /* a private window */ }
    return fresh();
  }
  function save() { try { storage?.setItem(KEY, JSON.stringify(s)); } catch { /* a private window */ } }
  const of = k => s.tricks[k] || { pts: 0, days: [], today: '', todayPts: 0 };
  function level(k) {
    const t = of(k), d = t.days.length;
    if (t.pts >= FEEL.star && d >= FEEL.starDays) return 3;
    if (t.pts >= FEEL.knows && (d >= FEEL.knowsDays || k === 'sit')) return 2;
    if (t.pts >= FEEL.learning) return 1;
    return 0;
  }
  /** True if it can be trained now (what it builds on is known). */
  const open = k => !NEEDS[k] || level(NEEDS[k]) >= 2;
  /** Adds practice to a trick, up to what one day can give; says if its level went up. */
  function gain(k, n) {
    const before = level(k), day = dayOf(now());
    const t = s.tricks[k] ||= { pts: 0, days: [], today: '', todayPts: 0 };
    if (t.today !== day) { t.today = day; t.todayPts = 0; }
    const add = Math.max(0, Math.min(n, FEEL.perDay - t.todayPts));
    t.todayPts += add; t.pts += add;
    if (add > 0 && !t.days.includes(day)) t.days.push(day);
    if (t.days.length > 30) t.days = t.days.slice(-30);
    save();
    const after = level(k);
    return { added: add, capped: add < n, up: after > before ? LEVELS[after] : null };
  }
  /** What it takes to reach the next level, in words. */
  function toNext(k) {
    const t = of(k), L = level(k), d = t.days.length, day = dayOf(now()), full = t.today === day && t.todayPts >= FEEL.perDay;
    if (L >= 3) return 'a star at it';
    const [pts, days] = L === 2 ? [FEEL.star, FEEL.starDays] : [FEEL.knows, FEEL.knowsDays];
    const left = [];
    if (t.pts < pts) left.push(`${Math.ceil((pts - t.pts) / FEEL.good)} more good go${pts - t.pts > 1 ? 'es' : ''}`);
    if (d < days) left.push(`practice on ${days - d} more day${days - d > 1 ? 's' : ''}`);
    return (left.join(' and ') || 'nearly there') + (full ? ' (done for today: it needs a rest, more tomorrow)' : '');
  }
  return {
    TRICKS, LEVELS,
    /** (tests: the dice for whether a try works) */
    set random(f) { rnd = f; },
    level, open, toNext,
    /** Its level as a word: new, learning, knows, star. */
    word: k => LEVELS[level(k)],
    /** Practice points so far, and the days it was practised on. */
    progress: k => ({ pts: of(k).pts, days: of(k).days.length, level: LEVELS[level(k)], open: open(k) }),
    /**
     * A go at a trick. training: a lesson (it may not know it yet). Otherwise asked to do it: works if known, and
     * may if learning. Says { works, up, added, capped }, and opens a moment for a treat.
     */
    attempt(k, { training = false } = {}) {
      const L = level(k);
      const works = rnd() < FEEL.works[L];
      let g = { added: 0, capped: false, up: null };
      if (training) g = gain(k, works ? FEEL.good : FEEL.miss);
      else if (L >= 1) g = gain(k, works ? FEEL.asked : 0);
      lastGo = { k, treated: false };
      return { works, level: LEVELS[level(k)], ...g };
    },
    /** A treat after the last go (one a go; the pet says if it was soon enough): an extra bit of practice, or null. */
    treat() {
      if (!lastGo || lastGo.treated) return null;
      lastGo.treated = true;
      if (level(lastGo.k) === 0 && !open(lastGo.k)) return null;
      return { k: lastGo.k, ...gain(lastGo.k, FEEL.treat) };
    },
    /** The trick of the last go, if it has had no treat yet. */
    get treatFor() { return lastGo && !lastGo.treated ? lastGo.k : null; },
    /** Tricks at each level: { new: [...], learning: [...], knows: [...], star: [...] }. */
    byLevel() { const o = { new: [], learning: [], knows: [], star: [] }; for (const k of TRICKS) o[LEVELS[level(k)]].push(k); return o; },
    /** Tricks that can be trained now but aren't known yet. */
    toLearn: () => TRICKS.filter(k => level(k) < 2 && open(k)),
    /** A new pet starts over (only sit). */
    reset() { s = fresh(); lastGo = null; save(); },
    /** One short line for Claude. */
    summary() {
      const b = this.byLevel(), nice = a => a.map(k => k.replace('_', ' ')).join(', ');
      const parts = [];
      if (b.star.length) parts.push(`a star at ${nice(b.star)}`);
      if (b.knows.length) parts.push(`knows ${nice(b.knows)}`);
      if (b.learning.length) parts.push(`learning ${nice(b.learning)}`);
      const next = TRICKS.filter(k => level(k) === 0 && open(k));
      if (next.length) parts.push(`ready to start ${nice(next)}`);
      return parts.join('; ');
    },
  };
}
