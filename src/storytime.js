// Story time: Reverie tells a story and puts it on in the room as it goes. The room dims to the story's sky; each
// character and thing it makes is shown in its hands, then hops down onto the rug round it (a little stage, not kept);
// each character speaks in a voice of its own, and hops when it does; two or three choices go on buttons above the chat
// bar so they can steer (or they just say what happens). At the end the stage empties in puffs and its own voice and the
// real sky come back. A calm story (calm: true, or bedtime() from the page) is the bedtime kind: softer, slower, sleepy.
import gs from '../engine/src/gamescroll.js';
import { setVoice, voiceNow } from './looks.js';
import { FUN } from './mood.js';
import { TIME_NAMES } from './sky-names.js';
import { makeStoryState, CALM_VOICE } from './storytime-state.js';

export { makeStoryState };

Object.assign(FUN, { story: FUN.story || [.04, .65] });

const TIMES = TIME_NAMES.filter(t => t !== 'live');
const textOf = r => typeof r === 'string' ? r : r?.text || '';

/**
 * world: the stage (world.js), memory: for the diary line, onNews(text, loud): Claude hears it,
 * onPick(text): a choice tapped, said for them at once (the page passes it to brain.hear).
 */
export function makeStorytime({ world, memory = null, onNews = () => {}, onPick = null }) {
  const state = makeStoryState();
  let savedVoice = null, savedSky = null, tappedAt = 0;
  const stage = world.stage;

  // the narrator: its own voice, a little softer and slower for a calm story
  const narratorVoice = () => ({ ...savedVoice, ...(state.active?.calm ? CALM_VOICE : {}) });
  function speakAs(voice) { return setVoice({ name: '', effect: 'none', ...voice }); }
  function restoreVoice() {
    if (!savedVoice) return;
    setVoice(savedVoice);
    savedVoice = null;
  }

  async function addToStage(words, o) {
    if (!stage || !words) return '';
    const r = await stage.add(words, o).catch(e => ({ text: String(e?.message || e), error: true }));
    return r.error ? `(${textOf(r)})` : `${textOf(r)}, now standing on the rug.`;
  }

  async function command(input = {}) {
    const a = input.action === 'puppet' ? 'character' : input.action || 'start';
    const need = () => ({ text: 'No story is running: start one with action start first.', error: true });

    if (a === 'start') {
      if (state.active) { stage?.clear(); state.end(); }
      if (!savedVoice) savedVoice = { ...voiceNow() };
      if (!savedSky) savedSky = { ...(world.daylight?.state?.asked || { time: 'live', weather: 'live' }) };
      const calm = !!input.calm;
      const st = state.start({ title: input.title, theme: input.theme, mood: input.time || 'night', calm });
      const time = TIMES.includes(input.time) ? input.time : 'night';
      world.daylight?.set({ time, weather: input.weather || 'clear' });
      if (calm) speakAs(narratorVoice()); else world.show?.('magic');
      world.creature?.mood(calm ? 'calm' : 'curious');
      world.creature?.gesture('wave');
      const made = input.prop ? ` ${await addToStage(input.prop, { name: input.prop, big: true })}` : '';
      if (input.prop) state.addProp(input.prop);
      return calm
        ? `A calm bedtime story started ("${st.title}"). The room dimmed to ${time} and your narrator voice is soft and slow.${made} Tell the opening in two or three gentle sentences, then ask softly what happens next.`
        : `Storytime started ("${st.title}")! The room dimmed to ${time}.${made} Tell the opening in two or three spoken sentences, then pause and give them a choice (action choose).`;
    }

    if (!state.active && a !== 'end') return need();

    if (a === 'character') {
      if (input.narrator || /^narrator$/i.test(String(input.character || ''))) {
        state.narrator(); speakAs(narratorVoice());
        return 'Back to your narrator voice.';
      }
      if (!input.character) return { text: 'Say which character is speaking (character).', error: true };
      const voice = { name: input.voice, pitch: input.pitch, size: input.size, speed: input.speed, effect: input.effect };
      const { who } = state.character({ character: input.character, look: input.prop, voice });
      const bits = [];
      // a new character (or a new look for one) is made and stands on the stage; one already there hops as it speaks
      if (input.prop) bits.push(await addToStage(input.prop, { name: who.name }));
      else stage?.hop(who.name);
      const vr = speakAs({ ...savedVoice, ...who.voice });
      if (vr.error) { who.voice = {}; speakAs(savedVoice); bits.push(`${vr.text} Speaking in your own voice for ${who.name}.`); }
      else bits.push(`You are speaking as ${who.name} now, in their own voice (it stays theirs for the story). Say their line, then switch back with narrator true.`);
      world.creature?.gesture('bounce');
      return bits.filter(Boolean).join(' ');
    }

    if (a === 'prop') {
      if (!input.prop) return { text: 'Say what to make for the story (prop).', error: true };
      state.addProp(input.prop);
      return await addToStage(input.prop, { name: input.prop, big: !!input.big }) || 'Nothing could be made.';
    }

    if (a === 'scene') {
      state.scene({ beat: input.beat, mood: input.time });
      state.choose([]);
      const bits = [];
      if (input.leaves) {
        const gone = state.leave(input.leaves);
        if (stage?.remove(gone || input.leaves)) bits.push(`${gone || input.leaves} went off the stage in a puff.`);
      }
      if (input.time || input.weather) {
        const r = world.daylight?.set({ time: input.time, weather: input.weather });
        if (r) bits.push(textOf(r));
      }
      if (input.effect && !(state.active.calm && /fireworks|confetti/.test(input.effect))) {
        const r = world.show?.(input.effect);
        if (r) bits.push(textOf(r));
      }
      return bits.join(' ') || 'Scene updated.';
    }

    if (a === 'choose') {
      const c = state.choose(input.choices);
      if (c.length < 2) return { text: 'Give two or three short choices.', error: true };
      return `Buttons for ${c.map(x => `"${x}"`).join(', ')} are on their screen. Ask which it should be, then stop and wait: they tap one or say what happens.`;
    }

    if (a === 'end') {
      const was = state.end();
      const n = stage?.clear() || 0;
      restoreVoice();
      if (savedSky) { world.daylight?.set(savedSky); savedSky = null; }
      else world.daylight?.set({ time: 'live', weather: 'live' });
      if (!was) return 'No story was running.';
      if (was.calm) gs.sound.sounds.bell?.(.5);
      else { gs.sound.sounds.bell?.(); world.creature?.gesture('tada'); }
      memory?.note('day', { line: `told the story "${was.title}"` });
      return `The story ("${was.title}") ended.${n ? ` The ${n} thing${n > 1 ? 's' : ''} on the stage went away in puffs.` : ''} Your own voice and the real sky are back.`;
    }

    return { text: 'Story action must be start, character, prop, scene, choose or end.', error: true };
  }

  function stopFromBar() {
    command({ action: 'end' }).then(t => onNews(`[story] They pressed Done. ${textOf(t)}`, false));
  }
  function pickFromBar(i) {
    const c = state.pick(i); if (!c) return;
    const said = `[story] They tapped a choice: "${c}". Carry on the story with that.`;
    gs.sound.sounds.pop?.();
    if (onPick) onPick(said); else onNews(said, true);
  }

  return {
    state,
    get on() { return !!state.active; },
    command,
    /** A calm bedtime story, started from the page (cosy evenings): resolves the sentence to give Claude as news. */
    async bedtime({ theme = '', title = '' } = {}) {
      const r = await command({ action: 'start', calm: true, theme, title: title || 'A Sleepy Story', time: 'night' });
      return `[story] They asked for a bedtime story${theme ? ` about ${theme}` : ''}. ${textOf(r)}`;
    },
    /** A character on the stage was tapped (world.tap gave 'cast'): Claude hears it, now and then. */
    tapped(name) {
      if (!state.active || !name || performance.now() - tappedAt < 6000) return;
      tappedAt = performance.now();
      onNews(`[story] They tapped ${name} on the stage.`, true);
    },
    line: () => state.line(),
    bar() {
      const a = state.active; if (!a) return null;
      return { text: a.choices.length ? 'Next:' : `Storytime · ${a.title}`,
        buttons: [...a.choices.map((c, i) => ({ id: `story_pick_${i}`, label: c })), { id: 'story_end', label: 'Done' }] };
    },
    button(id) {
      if (id === 'story_end') stopFromBar();
      else if (id.startsWith('story_pick_')) pickFromBar(+id.slice(11));
    },
  };
}
