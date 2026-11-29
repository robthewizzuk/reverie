// Cosy evenings: late at night (on the device's own clock) the room's lamp and soft light go down a little, Reverie
// yawns, and once an evening it offers a calm bedtime story or rain sounds, with buttons above the chat bar.
// The rain is the radio's soundscape rain with rain on the window, and it fades away by itself after half an hour.
// The story is storytime.js's bedtime story (Claude tells it). Nothing here is made in three.js: it only moves what
// daylight.js, the radio and storytime already have.
import { cosyAt, makeEveningState, left } from './evening-state.js';

const FEEL = {
  dim: .6,          // how far the night light goes down on a cosy evening (daylight.dim; 1 = its most)
  bedDim: .4,       // and a little more while a bedtime story or the rain is on
  offerAt: .5,      // how cosy the hour must be for the offer (.5 = about 9:15 pm)
  quiet: 14,        // seconds of nothing going on before it yawns and offers
  afterWake: 25,    // and not sooner than this after it is woken (its hello and the day's news first)
  offerFor: 120,    // how long the buttons wait before they go away by themselves
  rain: 60,         // the rain's level on the soundscape mixer (0..100), with a breath of wind
  wind: 12,
  sleep: 30 * 60,   // the rain fades away by itself after this long
  fade: 60,         // over this long
};

const OFFERS = [
  "[sigh] Ooh, it's getting late. Shall I tell you a calm bedtime story, or put some rain on?",
  "[sigh] Oh, I'm getting sleepy. Fancy a gentle story before bed, or some soft rain sounds?",
  "[sigh] It's so cosy now. Would you like a sleepy story, or shall I put the rain on for you?",
];

/**
 * world: its creature, daylight and game. radio: radio.js (its mixer plays the rain). storytime: storytime.js.
 * canTalk(): Reverie is awake and free to speak. say(line): says a line itself. tell(text): news Claude answers out
 * loud. notice(text): news Claude hears with the next thing said.
 */
export function makeEvening({ world, radio, storytime, canTalk = () => false, say = () => {}, tell = () => {}, notice = () => {}, store }) {
  const kept = makeEveningState(store);
  let cosy = 0, cosyT = 0, quiet = 0, awakeFor = 0, offer = 0, yawnIn = -1, rain = null, wasStory = false;
  const ev = {
    /** The clock it goes by (tests set another). */
    clock: () => new Date(),
  };
  const hour = () => { const d = ev.clock(); return d.getHours() + d.getMinutes() / 60; };
  const sky = () => world.daylight?.state?.asked || { time: 'live', weather: 'live' };
  const rainLevel = () => radio?.mixer?.levels?.rain || 0;

  function bedtime() { return !!storytime?.on || rainLevel() > 0; }

  /** The light: cosy by the clock (only while the window shows the real time), and a bit more at bedtime. */
  function light() {
    if (!world.daylight) return;
    const live = sky().time === 'live';
    const k = (live ? cosy : bedtime() ? 1 : 0) * FEEL.dim + (bedtime() ? FEEL.bedDim : 0);
    world.daylight.dim = Math.min(1, k);
  }

  function makeOffer() {
    offer = FEEL.offerFor; kept.mark(ev.clock());
    world.creature?.idle?.('stretch');   // (its yawn: a big stretch, mouth round, eyes half shut)
    yawnIn = 1.6;                        // (it speaks once the yawn is done)
  }

  function startRain() {
    if (radio?.state?.playing) radio.command({ action: 'stop' });
    radio?.mixer?.mix({ rain: FEEL.rain, wind: FEEL.wind });
    // (rain on the window too, when it shows the real sky and it isn't raining there already)
    const s = sky(), wet = (world.daylight?.state?.rain || 0) > .2;
    const window = s.weather === 'live' && !wet;
    if (window) world.daylight.set({ weather: 'rain' });
    rain = { t: FEEL.sleep, window };
  }

  function stopRain(why = '') {
    if (!rain) return;
    if (rainLevel() > 0) radio?.mixer?.mix({ rain: 0, wind: 0 });
    if (rain.window && sky().weather === 'rain') world.daylight.set({ weather: 'live' });
    rain = null; light();
    if (why) notice(`[evening] ${why}`);
  }

  function pick(what) {
    offer = 0; kept.mark(ev.clock(), what);
    const c = world.creature;
    if (what === 'story') {
      c?.mood?.('happy');
      const r = storytime?.bedtime ? storytime.bedtime() : null;   // (Claude picks what it is about)
      Promise.resolve(r).catch(() => null).then(t => {
        const text = typeof t === 'string' ? t : t?.text;
        tell(text ? (/^\[/.test(text) ? text : `[evening] They tapped Bedtime story. ${text}`)
          : '[evening] They tapped Bedtime story. Start a calm, gentle bedtime story now with the story tool (action start, calm true, time night): soft and slow, short sentences, no big surprises, winding down to a sleepy ending. Tell the opening in two or three cosy sentences.');
      });
    } else if (what === 'rain') {
      startRain(); c?.mood?.('happy');
      say("Lovely. Here's the rain. It'll fade away by itself in half an hour.");
      notice(`[evening] They tapped Rain sounds: soft rain is playing (and on the window), fading away by itself in ${FEEL.sleep / 60} minutes. Keep anything you say calm and quiet.`);
    } else {
      say("Okay! I'll be right here if you need me.");
      notice('[evening] They said not now to a bedtime story or rain sounds. Do not offer again tonight.');
    }
  }

  // (getters kept as getters: Object.assign would copy their values once)
  Object.defineProperties(ev, Object.getOwnPropertyDescriptors({
    FEEL,
    /** How cosy it is now, 0..1. */
    get cosy() { return cosy; },
    /** True while the buttons show (the offer, or the rain's timer). */
    get on() { return offer > 0 || !!rain; },
    get raining() { return !!rain; },
    /** Reads the clock again now (it is read every 20 s). */
    recheck() { cosyT = 0; },
    update(dt) {
      if ((cosyT -= dt) <= 0) { cosyT = 20; cosy = cosyAt(hour()); }
      // the rain: fading away at the end of its time, and let go of if the radio was put on or the mixer stopped
      if (rain) {
        if (rainLevel() === 0) stopRain();
        else if ((rain.t -= dt) <= 0) stopRain('The bedtime rain has faded away by itself.');
        else if (rain.t < FEEL.fade) { const k = rain.t / FEEL.fade, lvl = Math.round(FEEL.rain * k); if (lvl !== rainLevel()) radio.mixer.mix({ rain: Math.max(1, lvl), wind: Math.round(FEEL.wind * k) }); }
      }
      if (wasStory !== !!storytime?.on) { wasStory = !!storytime?.on; cosyT = 0; }
      light();
      // the offer: once an evening, when it is cosy enough, it has been quiet a while, and nothing else is on
      const free = canTalk() && !world.game && !storytime?.on && !rain && !radio?.playing;
      awakeFor = canTalk() || awakeFor > 0 ? awakeFor + dt : 0;
      quiet = free ? quiet + dt : 0;
      if (yawnIn > 0 && (yawnIn -= dt) <= 0) {
        if (canTalk()) {
          say(OFFERS[Math.floor(Math.random() * OFFERS.length)]);
          notice('[evening] It is late, so you yawned and offered them a calm bedtime story or rain sounds (buttons are showing). If they ask for the rain, use the bedtime tool (what rain); for a story, a calm one with the story tool.');
        } else offer = 0;
      }
      if (offer > 0) { offer -= dt; if (offer <= 0 || world.game || storytime?.on) offer = 0; return; }
      if (!rain && !world.creature?.busy && cosy >= FEEL.offerAt && quiet > FEEL.quiet && awakeFor > FEEL.afterWake && !kept.offered(ev.clock())) makeOffer();
    },
    /** The line above the chat bar: the offer's buttons, or the rain's time left. */
    bar() {
      if (offer > 0 && yawnIn <= 0) return { text: 'Bedtime?', buttons: [{ id: 'evening_story', label: 'Bedtime story' }, { id: 'evening_rain', label: 'Rain sounds' }, { id: 'evening_no', label: 'Not now' }] };
      if (rain) return { text: `Rain sounds · fading in ${left(rain.t)}`, buttons: [{ id: 'evening_stop', label: 'Stop rain' }] };
      return null;
    },
    button(id) {
      if (id === 'evening_story') pick('story');
      else if (id === 'evening_rain') pick('rain');
      else if (id === 'evening_no') pick('no');
      else if (id === 'evening_stop') { stopRain('They pressed Stop rain: the bedtime rain is off.'); }
    },
    /** For Claude: bedtime { what: 'rain' | 'stop' | 'offer' }. */
    command(input = {}) {
      const what = input.what || 'rain';
      if (what === 'rain') { if (!rain) startRain(); else rain.t = FEEL.sleep; offer = 0; kept.mark(ev.clock(), 'rain'); return `Soft bedtime rain is playing${rain.window ? ' and falling on the window' : ''}, and the lights are low. It fades away by itself in ${FEEL.sleep / 60} minutes.`; }
      if (what === 'stop') { if (!rain) return 'No bedtime rain was playing.'; stopRain(); return 'The bedtime rain is off.'; }
      if (what === 'offer') { offer = FEEL.offerFor; yawnIn = 0; kept.mark(ev.clock()); return 'The Bedtime story, Rain sounds and Not now buttons are showing above the chat bar.'; }
      return { text: 'bedtime what must be rain, stop or offer.', error: true };
    },
    /** A few words for Claude on the evening ('' by day). */
    line() {
      if (rain) return ` Bedtime rain is playing, fading away in ${left(rain.t)}; the lights are low. Keep things calm and quiet.`;
      if (cosy > .3 && sky().time === 'live') return ` It is a cosy late evening: the lamp is turned down low.${kept.offered(ev.clock()) ? '' : ' If they seem to be winding down, you may offer a calm bedtime story or rain sounds.'}`;
      return '';
    },
  }));
  return ev;
}
