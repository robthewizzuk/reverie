// Lyrics for their own songs: LRC files they add themselves (a song's words with the time each line starts, the
// format karaoke players use: "[01:02.50]Words of the line"; word times "<01:02.80>" inside a line are read too).
// Kept in this browser only, by song (title and artist), and shown in time with what Spotify is playing. Reverie never
// fetches lyrics from the web: the lyrics of chart songs are owned by their publishers, and no free source is licensed
// to hand them out, so they come from the person, for their own use.

const KEY = 'reverie.lyrics.v1';
const MAX = 60;   // songs kept

// (reading LRC is the engine's: gs.rhythm parseLrc, lineAt: engine/src/kit/lrc.js)
import { parseLrc, lineAt } from '../engine/src/kit/lrc.js';
export { parseLrc, lineAt };

const norm = s => String(s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]|-\s*(remaster|live|radio edit|feat).*$/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const keyOf = (title, artist) => `${norm(title)}|${norm(String(artist || '').split(/,|&| and /)[0])}`;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } }
function store(all) {
  const ks = Object.keys(all); while (ks.length > MAX) delete all[ks.shift()];
  try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
}

/** Kept lyrics: get(title, artist), add(lrcText, { title, artist }) -> { title, artist, lines } | null, remove, list. */
export function makeLyrics() {
  return {
    get(title, artist) {
      const all = load(), hit = all[keyOf(title, artist)] || Object.entries(all).find(([k]) => k.split('|')[0] === norm(title))?.[1];
      return hit ? parseLrc(hit.lrc) : null;
    },
    /** Adds an LRC file's words for a song: its own [ti:] and [ar:] tags, else the song given (what is playing). */
    add(lrc, { title = '', artist = '' } = {}) {
      const p = parseLrc(lrc); if (!p) return null;
      const t = p.title || title, a = p.artist || artist; if (!t) return null;
      const all = load(); all[keyOf(t, a)] = { title: t, artist: a, lrc: String(lrc).slice(0, 60000) }; store(all);
      return { ...p, title: t, artist: a };
    },
    remove(title, artist) { const all = load(); delete all[keyOf(title, artist)]; store(all); },
    list: () => Object.values(load()).map(x => `${x.title}${x.artist ? ' by ' + x.artist : ''}`),
  };
}
