// Pure storytime state (no Three.js / browser globals), testable in Node: the story on, who is in it and how each one
// sounds, who is speaking, the beats so far, and the choices waiting for them to pick.
const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const VOICES = ['pitch', 'size', 'speed', 'effect', 'name'];
// a character with no voice asked for still sounds like itself: each new one gets the next of these, in turn
export const CHARACTER_VOICES = [
  { pitch: 1.35, speed: 1.08 },   // small and quick
  { pitch: .72, size: 1.25, speed: .9 },   // big and slow
  { pitch: 1.18, size: .85 },
  { pitch: .86, size: 1.12, speed: .95 },
  { pitch: 1.5, speed: 1.15 },
  { pitch: .95, size: 1.05, speed: 1.05 },
];
// a calm (bedtime) story's narrator: softer and slower than its own voice
export const CALM_VOICE = { speed: .86, lively: .3 };

export function makeStoryState() {
  let active = null;

  function start({ title = 'Bedtime Story', theme = '', mood = 'night', calm = false } = {}) {
    active = {
      title: clip(title, 60) || 'Bedtime Story',
      theme: clip(theme, 80),
      mood: mood || 'night',
      calm: !!calm,
      puppet: '',
      speaker: 'narrator',
      cast: [],      // [{ name, look, voice }]: characters, in the order they came in
      props: [],     // scenery and things on the stage: [words]
      beats: [],
      choices: [],
      startedAt: Date.now(),
    };
    return active;
  }

  const findIn = (list, name) => {
    const k = clip(name, 40).toLowerCase(); if (!k) return null;
    return list.find(c => c.name.toLowerCase() === k) || list.find(c => c.name.toLowerCase().includes(k) || k.includes(c.name.toLowerCase())) || null;
  };

  /** A character speaks (added the first time): { who, fresh } with who.voice the voice it speaks in. */
  function character({ character = '', look = '', voice = {} } = {}) {
    if (!active) return null;
    const name = clip(character, 40) || 'narrator';
    if (/^narrator$/i.test(name)) { active.speaker = 'narrator'; return { who: null, fresh: false }; }
    // (by its exact name: "Pip" is someone new when "Sir Pip" is already in it)
    let who = active.cast.find(c => c.name.toLowerCase() === name.toLowerCase()), fresh = false;
    if (!who) {
      who = { name, look: clip(look, 60), voice: { ...CHARACTER_VOICES[active.cast.length % CHARACTER_VOICES.length] } };
      active.cast.push(who); fresh = true;
    }
    if (look) who.look = clip(look, 60);
    // (a voice asked for wins, and stays theirs for the rest of the story)
    const asked = Object.fromEntries(VOICES.filter(k => voice[k] != null).map(k => [k, voice[k]]));
    if (Object.keys(asked).length) who.voice = fresh ? asked : { ...who.voice, ...asked };
    active.speaker = who.name;
    if (who.look) active.puppet = who.look;
    return { who, fresh };
  }

  // (the old name for it: a puppet held up as a character)
  function puppet({ character: c = '', prop = '' } = {}) { character({ character: c, look: prop }); return active; }

  function narrator() { if (active) active.speaker = 'narrator'; return active; }

  function addProp(words) {
    if (!active) return null;
    const w = clip(words, 60); if (w && !active.props.includes(w)) active.props.push(w);
    if (active.props.length > 8) active.props.shift();
    return active;
  }

  /** Someone or something leaves the story (it goes off the stage). Returns its name, or ''. */
  function leave(name) {
    if (!active) return '';
    const who = findIn(active.cast, name);
    if (who) { active.cast = active.cast.filter(c => c !== who); if (active.speaker === who.name) active.speaker = 'narrator'; return who.name; }
    const k = clip(name, 60).toLowerCase(), p = active.props.find(x => x.toLowerCase() === k) || active.props.find(x => x.toLowerCase().includes(k));
    if (p) { active.props = active.props.filter(x => x !== p); return p; }
    return '';
  }

  function scene({ beat = '', mood = '' } = {}) {
    if (!active) return null;
    if (beat) active.beats.push(clip(beat, 120));
    if (active.beats.length > 12) active.beats.shift();
    if (mood) active.mood = mood;
    return active;
  }

  /** What could happen next, as two or three buttons to tap. Returns the choices kept. */
  function choose(list = []) {
    if (!active) return [];
    active.choices = (Array.isArray(list) ? list : []).map(x => clip(x, 40)).filter(Boolean).slice(0, 3);
    return active.choices;
  }
  /** The choice with this index taken (and the buttons gone), or ''. */
  function pick(i) {
    if (!active) return '';
    const c = active.choices[i] || ''; active.choices = [];
    if (c) active.beats.push(`they chose: ${c}`);
    return c;
  }

  function end() {
    const was = active;
    active = null;
    return was;
  }

  function line() {
    if (!active) return '';
    const a = active, bits = [];
    if (a.calm) bits.push('a calm bedtime story: keep it gentle and slow, and wind down to a sleepy ending');
    if (a.cast.length) bits.push(`characters on the stage: ${a.cast.map(c => c.look ? `${c.name} (${c.look})` : c.name).join(', ')}`);
    if (a.props.length) bits.push(`things on the stage: ${a.props.join(', ')}`);
    bits.push(`speaking as ${a.speaker}`);
    if (a.choices.length) bits.push(`waiting for them to pick: ${a.choices.join(' / ')}`);
    if (a.beats.length) bits.push(`so far: ${a.beats.slice(-4).join('; ')}`);
    return ` Storytime in progress ("${a.title}"${a.puppet ? `, holding puppet: ${a.puppet}` : ''}; ${bits.join('; ')}).`;
  }

  return {
    get active() { return active; },
    start, character, puppet, narrator, addProp, leave, scene, choose, pick, end, line,
  };
}
