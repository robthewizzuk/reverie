// The morning hello: on the first visit of a day, before noon, Reverie trots over to the round window, waves good
// morning at the light coming in (and has a look at the pots on the sill under it), then comes back and gives its
// briefing: the weather, today's calendar and how the garden is doing. A Skip chip stays up while it does, and a tap on
// it (or talking over it) stops it at once. Nothing here runs before the wake tap, so it never slows startup, and the
// day's briefing only comes once a day (memory.js visit().newDay).

/** Before noon, and not the middle of the night: a morning. */
export const isMorning = (now = new Date()) => { const h = now.getHours(); return h >= 5 && h < 12; };

/** The light at the window in a few words, from what daylight.js shows: "the sun is up and shining in", "it's still dark". */
export function lightWords(s = {}) {
  if (s.storm && s.rain > .5) return 'there is a thunderstorm outside, so the light is grey and flickery';
  if (s.snow > .3) return 'it is snowing outside, so the light is soft and white';
  if (s.rain > .3) return 'it is raining outside, so the light is soft and grey';
  if (s.fog > .5) return 'it is foggy outside, so the light is pale and misty';
  if (s.night > .7) return 'it is still dark outside: the sun is not up yet';
  if (s.night > .25 || /dawn|sunrise|golden/.test(s.label || '')) return 'the sun is just coming up, with a warm glow in the window';
  if (s.cloud > .6) return 'it is cloudy, but the day is bright enough';
  return 'the sun is up and shining in';
}

/**
 * makeMorning({ world, brain, stage }): { start(o), end(), skipped, running, wave(), note(o) }.
 * start({ walk }) puts the Skip chip up (and, with walk, sends it to wave at the window); end() takes it down.
 */
export function makeMorning({ world, brain, stage }) {
  const chip = document.createElement('button');
  chip.id = 'morning-skip'; chip.type = 'button'; chip.hidden = true;
  stage.appendChild(chip);
  let running = false, skipped = false, asked = false, heard = false, upT = 0, timer = 0, walked = Promise.resolve();

  /** Walks to the round window, waves at the light, peeks at the garden, then back to the middle facing you. */
  async function wave() {
    const c = world.creature;
    await wait(1200);   // (it waves at you first, as it wakes)
    if (skipped) return;
    await world.walkTo(0, -.9);
    if (skipped) return world.goHome();
    c.walk(0, Math.PI);   // (facing the window, its back to you)
    await wait(350); if (skipped) return world.goHome();
    c.gesture('wave'); c.mood('happy');
    const light = world.daylight?.state || {};
    world.floaties?.burst({ x: 0, y: 1.35, z: -1.45 }, { kind: 'star', n: light.night > .7 ? 4 : 7, colour: light.night > .7 ? '#cfe0ff' : '#ffe27a' });
    await wait(1300); if (skipped) return world.goHome();
    c.gesture('point');   // (a look at the pots on the sill)
    await wait(700);
    await world.goHome();
    c.gesture('nod');
  }

  function end() {
    running = false; chip.hidden = true; clearInterval(timer); timer = 0;
  }

  chip.addEventListener('click', () => {
    if (!running) return;
    skipped = true; end();
    if (brain.speaking || brain.busy) brain.interrupt('skipped the morning hello');
    world.creature.state.listening = false;
    world.creature.gesture('nod');
    brain.notice('[morning] They skipped the morning hello today (tapped Skip): no need to give the briefing again unless they ask for it.');
  });

  return {
    get running() { return running; },
    /** True once they tapped Skip today: the briefing is not asked for, or was cut short. */
    get skipped() { return skipped; },
    /** Resolves once it is back from the window (at once when it didn't go). */
    get walked() { return walked; },
    wave,
    /** The chip goes up (and with o.walk it goes to wave at the window). The chip comes down once the briefing has been said. */
    start({ walk = false } = {}) {
      running = true; skipped = false; asked = false; heard = false; upT = performance.now(); chip.hidden = false;
      chip.textContent = walk ? 'Skip the morning hello' : "Skip today's news";
      // (down once it has said the briefing and gone quiet, or after a minute and a half whatever happens)
      timer = setInterval(() => {
        const talking = brain.busy || brain.speaking;
        if (talking && asked) heard = true;
        if ((heard && !talking) || performance.now() - upT > 90000) end();
      }, 400);
      walked = walk ? wave().catch(e => console.warn('[reverie] morning wave', e)) : Promise.resolve();
    },
    /** The briefing is about to be asked for: talking counts from now (the hello said before it does not). */
    asking() { asked = true; heard = false; },
    end,
    /** The morning's lines for the briefing: the light it just waved at, and the garden. */
    note({ morning, garden = '' } = {}) {
      const bits = [];
      if (morning) bits.push(`[It is the morning: you just went to the round window and waved good morning to the light (${lightWords(world.daylight?.state)}), and had a peek at the pots on the sill.]`);
      if (garden) bits.push(`[How the garden is doing:${garden}]`);
      return bits.join(' ');
    },
  };
}

const wait = ms => new Promise(r => setTimeout(r, ms));
