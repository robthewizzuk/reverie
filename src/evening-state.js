// Cosy evenings, the parts with no three.js or sound (so node can test them): how cosy the hour is, which evening a
// time belongs to, and what was already offered tonight (kept in localStorage, so a reload doesn't ask again).

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** How cosy the hour is on the device's own clock, 0..1: rising from 8:30 pm to 1 by 10 pm, easing off 5 to 6:30 am. */
export function cosyAt(h) {
  if (h >= 20.5) return clamp((h - 20.5) / 1.5, 0, 1);
  if (h < 5) return 1;
  if (h < 6.5) return 1 - (h - 5) / 1.5;
  return 0;
}

/** The evening a moment belongs to, as 'YYYY-MM-DD' of its start (1 am on the 3rd is the evening of the 2nd). */
export function eveningOf(d = new Date()) {
  const e = new Date(d.getTime() - (d.getHours() < 12 ? 24 * 3600e3 : 0));
  return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}-${String(e.getDate()).padStart(2, '0')}`;
}

/** Minutes and seconds as a short phrase for the bar: "28 min", "40 s". */
export const left = s => s >= 60 ? `${Math.ceil(s / 60)} min` : `${Math.max(0, Math.ceil(s))} s`;

const KEY = 'reverie.evening.v1';

/** What was offered and picked tonight: { evening, offered, picked }. store: localStorage-like (tests pass their own). */
export function makeEveningState(store = globalThis.localStorage) {
  let s = { evening: '', offered: false, picked: '' };
  try { Object.assign(s, JSON.parse(store?.getItem(KEY) || '{}')); } catch { /* none kept */ }
  const keep = () => { try { store?.setItem(KEY, JSON.stringify(s)); } catch { /* private window */ } };
  return {
    /** Was the bedtime offer made already on the evening of date d? */
    offered(d) { return s.evening === eveningOf(d) && s.offered; },
    /** The offer was made (picked: 'story', 'rain', 'no' once they chose). */
    mark(d, picked = '') { s = { evening: eveningOf(d), offered: true, picked: picked || (s.evening === eveningOf(d) ? s.picked : '') }; keep(); },
    get picked() { return s.picked; },
  };
}
