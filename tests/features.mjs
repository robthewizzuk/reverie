// Unit tests for the 6 new features (no browser): Card Table Games, Chalkboard Word Games,
// Mini Desk Aquarium, Time Capsule Jars, Bedtime Storytime, and Pocket Jam Session,
// plus persona.js schema/dedup checks.
//   node tests/features.mjs
import { makeCardGame, TAROT_DECK } from '../src/games/cards-logic.js';
import { makeWordGame } from '../src/games/words-logic.js';
import { makeAquariumState, MAX_FISH, HUNGRY_MS } from '../src/aquarium-state.js';
import { makeCapsuleState, parseOpenDate, MAX_CAPSULES } from '../src/capsule-state.js';
import { makeStoryState } from '../src/storytime-state.js';
import { makeJamState, JAM_PADS } from '../src/jam-state.js';
import { makeBattleshipsGame, parseCoord, FLEET } from '../src/games/battleships-logic.js';
import { makeRadioState, STATION_NAMES } from '../src/radio-state.js';
import { makeThemesState, THEME_NAMES } from '../src/themes-state.js';
import { makeFocusState, formatClock } from '../src/focus-state.js';
import { makeTinyBrains } from '../src/tiny-brains.js';
import * as THREE from '../engine/node_modules/three/build/three.module.js';
import { describe, colourName } from '../src/describe.js';
import { isBargeIn, isPureHush, settleDelay, isBackchannel } from '../src/turn-taking.js';
import { gameResultOf } from '../src/game-results.js';
import { makeMemory, exportBackup, importBackup } from '../src/memory.js';
import { freePlace, FIXTURES } from '../src/room.js';
import { SYSTEM, TOOLS } from '../server/persona.js';

const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };
const ok = (cond, msg) => { if (!cond) fail(msg); };

// 1. Card Table Games (Blackjack, Higher/Lower, Fortune Teller)
{
  const bj = makeCardGame('blackjack', { seed: 42, level: 2 });
  ok(bj.player.length === 2 && bj.dealer.length === 2, 'blackjack deals 2 cards each');
  if (bj.state === 'play') {
    const r = bj.stand();
    ok(r.ok && r.over && ['win', 'lose', 'draw'].includes(r.result), 'blackjack stand resolves round');
    ok(!bj.dealerHidden, 'dealer card revealed on stand');
  }

  const hl = makeCardGame('higher_lower', { seed: 7, level: 1 });
  ok(hl.current && hl.target === 4, 'higher/lower starts with 1 card and target 4 at level 1');
  const g1 = hl.guess('higher');
  ok(g1.ok && hl.history.length === 2, 'higher/lower draws next card');

  const ft = makeCardGame('fortune', { seed: 99 });
  ok(TAROT_DECK.length >= 12 && ft.fortune.length === 3, 'fortune deals 3 tarot cards');
  ok(ft.flip(0).ok && ft.revealed === 1, 'flip past card');
  ok(!ft.flip(0).ok, 'refuses re-flipping same card');
  ok(ft.flip().ok && ft.flip().ok && ft.state === 'over', 'flip remaining cards finishes spread');
  console.log('cards: ok');
}

// 2. Chalkboard Word Games (Wordle + Hangman)
{
  const w = makeWordGame({ mode: 'wordle', answer: 'magic' });
  ok(!w.guess('cat').ok, 'wordle rejects wrong length');
  const r1 = w.guess('music');
  ok(r1.ok && !r1.over && r1.mark.join(',') === 'hit,miss,miss,hit,hit', 'wordle scores hit/miss accurately: ' + r1.mark);
  ok(/Hint:/.test(w.hint()), 'wordle gives a hint');
  const r2 = w.guess('magic');
  ok(r2.ok && r2.over && r2.result === 'win', 'wordle wins on exact word');
  ok(w.keyboardStatus().m === 'hit', 'keyboard tracks best status');

  const h = makeWordGame({ mode: 'hangman', answer: 'dragon' });
  ok(h.masked() === '_ _ _ _ _ _', 'hangman masks answer');
  ok(h.guess('a').ok && h.masked() === '_ _ A _ _ _', 'hangman reveals matching letter');
  ok(!h.guess('a').ok, 'hangman rejects repeated letter');
  ok(h.guess('z').ok && h.wrong.length === 1, 'hangman records miss');
  const hw = h.guess('dragon');
  ok(hw.ok && hw.over && hw.result === 'win', 'hangman allows whole-word solve');
  console.log('words: ok');
}

// 3. Mini Desk Aquarium
{
  let now = 1_700_000_000_000;
  const aq = makeAquariumState({ clock: () => now });
  ok(aq.fish.length === 0 && aq.line() === '', 'empty aquarium has no context line');
  const a1 = aq.add({ species: 'glowing jellyfish', name: 'Luna' });
  ok(a1.fish.kind === 'jellyfish' && a1.fish.name === 'Luna', 'maps species and keeps name');
  ok(!aq.isHungry(), 'freshly added fish not hungry');
  now += HUNGRY_MS + 1000;
  ok(aq.isHungry() && /hungry/.test(aq.line()), 'fish becomes hungry after 18h');
  ok(!aq.feed().error && !aq.isHungry(), 'feeding resets hunger');
  ok(aq.setDecor('pirate ship').decor === 'pirate_ship', 'decor maps pirate ship');
  ok(!aq.rename({ which: 'Luna', name: 'Nova' }).error && aq.fish[0].name === 'Nova', 'renames fish');
  for (let i = 0; i < MAX_FISH - 1; i++) ok(!aq.add({ species: 'goldfish' }).error, 'fills tank up to max');
  ok(!!aq.add({ species: 'betta' }).error, 'refuses exceeding max fish');
  ok(!aq.remove({ which: 'Nova' }).error && aq.fish.length === MAX_FISH - 1, 'removes fish');
  console.log('aquarium: ok');
}

// 4. Time Capsule Jars
{
  let now = new Date('2026-11-27T10:00:00Z').getTime();
  const cap = makeCapsuleState({ clock: () => now, birthday: () => '12-15' });
  ok(parseOpenDate('my birthday', now, '12-15') > now, 'parses upcoming birthday');
  const s1 = cap.seal({ note: 'Hello future me!', prop: 'a golden dragon', until: 'in 7 days', label: 'Next week' });
  ok(!s1.error && cap.items.length === 1 && cap.due().length === 0, 'seals capsule for future');
  ok(cap.open(s1.capsule.id).locked, 'refuses opening early without force');
  now += 8 * 86400e3;
  ok(cap.due().length === 1 && /READY TO OPEN/.test(cap.line()) && /glowing/.test(cap.briefingLine()), 'capsule becomes due and joins briefing');
  const o1 = cap.open(s1.capsule.id);
  ok(!o1.error && !o1.locked && /Hello future me!/.test(o1.text) && /golden dragon/.test(o1.text), 'opens due capsule with note and prop');
  ok(cap.items.length === 0, 'opened capsule leaves active shelf');
  for (let i = 0; i < MAX_CAPSULES; i++) ok(!cap.seal({ note: 'n' + i, until: 'tomorrow' }).error, 'fills shelf to max');
  ok(!!cap.seal({ note: 'extra', until: 'tomorrow' }).error, 'refuses exceeding max capsules');
  console.log('capsules: ok');
}

// 5. Bedtime Storytime
{
  const st = makeStoryState();
  ok(!st.active && st.line() === '', 'inactive storytime has empty line');
  st.start({ title: 'The Moon Dragon', theme: 'adventure' });
  ok(st.active.title === 'The Moon Dragon' && /Moon Dragon/.test(st.line()), 'starts storytime');
  st.puppet({ character: 'Sir Pip', prop: 'a tiny knight' });
  ok(st.active.puppet === 'a tiny knight' && st.active.speaker === 'Sir Pip', 'tracks puppet and speaker');
  st.scene({ beat: 'crossed the starlight bridge' });
  ok(st.active.beats.length === 1, 'records story beats');
  // each character keeps a voice of its own, different from the one before; one asked for wins
  const pip = st.character({ character: 'Pip', look: 'a tiny dragon' }).who, bo = st.character({ character: 'Bo the bear' }).who;
  ok(pip.voice.pitch !== bo.voice.pitch && st.active.speaker === 'Bo the bear', 'characters get their own voices');
  ok(st.character({ character: 'pip' }).who === pip && !st.character({ character: 'Pip' }).fresh, 'a character found again by name');
  ok(st.character({ character: 'Owl', voice: { pitch: .7 } }).who.voice.pitch === .7, 'a voice asked for is kept');
  st.narrator(); ok(st.active.speaker === 'narrator', 'back to the narrator');
  ok(st.choose(['Fly to the moon', 'Dig', 'Nap', 'Too many']).length === 3 && /waiting for them to pick/.test(st.line()), 'up to three choices');
  ok(st.pick(1) === 'Dig' && !st.active.choices.length && st.active.beats.at(-1) === 'they chose: Dig', 'a picked choice is a beat');
  ok(st.leave('pip') === 'Pip' && !st.active.cast.includes(pip), 'a character leaves');
  const ended = st.end();
  ok(ended.title === 'The Moon Dragon' && !st.active, 'ends storytime cleanly');
  st.start({ calm: true }); ok(/calm bedtime story/.test(st.line()), 'a calm story says so'); st.end();
  console.log('storytime: ok');
}

// 6. Pocket Jam Session
{
  const jm = makeJamState();
  ok(!jm.playing && JAM_PADS.length === 6, 'jam starts off with 6 pads');
  jm.start({ style: 'funk', mood: 'groovy', bpm: 112 });
  ok(jm.playing && jm.style === 'funk' && jm.bpm === 112, 'starts with requested style and bpm');
  jm.change({ faster: true, drums: false });
  ok(jm.bpm === 128 && !jm.layers.drums && jm.layers.bass, 'tweaks tempo and layers');
  jm.change({ bass: false, chords: false, lead: false });
  ok(jm.activeLayers().length >= 1, 'never leaves zero layers active');
  ok(jm.stop() && !jm.playing, 'stops cleanly');
  console.log('jam: ok');
}

// 7. Battleships
{
  ok(parseCoord('fire at B4')?.r === 3 && parseCoord('fire at B4')?.c === 1, 'parses B4 coordinate');
  const bs = makeBattleshipsGame({ seed: 123, level: 3 });
  ok(bs.player.ships.length === FLEET.length && bs.ai.ships.length === FLEET.length, 'places full 4-ship fleets');
  const [sr, sc] = bs.ai.ships[0].cells[0];
  const shot = bs.fire(sr, sc);
  ok(shot.ok && shot.player.hit && bs.turns === 1, 'fires and registers hit + AI counter-shot');
  ok(!bs.fire(sr, sc).ok, 'refuses firing at same coordinate twice');
  console.log('battleships: ok');
}

// 8. Cosy Workshop Radio
{
  const rad = makeRadioState();
  ok(!rad.playing && STATION_NAMES.length === 6, 'radio starts off with 6 stations');
  ok(rad.play('crackling fire').station === 'fireplace' && rad.playing, 'maps fireplace alias');
  ok(rad.setVolume(40).volume === 40 && /40%/.test(rad.line()), 'sets volume and builds context line');
  ok(!rad.next().error && rad.station === 'rain', 'cycles to next station');
  ok(rad.stop().was && !rad.playing, 'stops cleanly');
  console.log('radio: ok');
}

// 9. Mood-Reactive Room Themes
{
  const th = makeThemesState();
  ok(THEME_NAMES.includes('spaceship') && th.get('cozy cabin')?.key === 'cabin', 'resolves built-in theme aliases');
  const saved = th.savePreset('Sunset Chill', { room: { walls: '#ffeedd' }, colours: { glow: '#ff8844' } });
  ok(!saved.error && th.get('sunset chill')?.isCustom, 'saves and recalls custom preset');
  ok(!th.removePreset('sunset chill').error && !th.get('sunset chill'), 'deletes custom preset');
  console.log('themes: ok');
}

// 10. Focus / Pomodoro Buddy
{
  let now = new Date('2026-11-27T14:00:00Z').getTime();
  const fc = makeFocusState({ clock: () => now });
  ok(formatClock(90_000) === '01:30', 'formats clock mm:ss');
  ok(!fc.start({ minutes: 1, label: 'Writing' }).error && fc.active.phase === 'focus', 'starts focus session');
  ok(!fc.pause().error && fc.tick(65_000) === null, 'paused timer does not advance');
  ok(!fc.resume().error, 'resumes timer');
  const done = fc.tick(61_000);
  ok(done?.done && done.phase === 'focus' && fc.stats.sessions === 1 && fc.stats.streak === 1, 'completes session and increments streak');
  console.log('focus: ok');
}

// 11. Multi-Brain Tiny Brains Suite
{
  const tb = makeTinyBrains();
  const focusSee = [0, -1, -1, -1, 0, 0, -1, 1]; // focusMode = 1
  const pFocus = tb.pickIdle(focusSee, ['rest', 'glance', 'hop', 'stretch'], 1);
  ok(['rest', 'glance'].includes(pFocus.act), 'focus mode stays calm: ' + pFocus.act);
  const normalSee = [-.5, 1, 0, .6, -.5, .8, 1, -1];
  tb.rewardIdle(normalSee, 'hop', { strong: true });
  tb.rewardIdle(normalSee, 'hop', { strong: true });
  ok(tb.pickIdle(normalSee, ['rest', 'glance', 'sway', 'hop'], 1).act === 'hop', 'coach learns liked idle move');
  ok(tb.pickReaction([.5, -.5, -1, 1, -1, 0], ['wave', 'bounce']).length > 0, 'react brain picks gesture');
  const sk0 = tb.skill();
  tb.recordGameResult(true); tb.recordGameResult(true); tb.recordGameResult(true);
  ok(tb.skill() >= sk0 && tb.stats().rounds === 3, 'skill dial adapts upward after player wins');
  tb.noteActivity('game'); tb.noteActivity('music'); tb.noteActivity('game');
  ok(tb.favouriteNext().guess != null, 'activity predictor tracks habits');
  // New specialized brains: gaze, vibe, pacing, chatter, mood, rival, pet
  ok(tb.stats().count === 11, '11-brain suite active');
  ok(typeof tb.pickGaze([1, -1, -1, -1, -1, -1]) === 'string', 'gazeBrain picks target');
  const rainSee = [.2, -1, -1, 0, 1, -1];
  tb.rewardVibe(rainSee, 'rain_window');
  ok(tb.pickVibe(rainSee) === 'rain_window', 'vibeBrain/Coach learns preferred station');
  const p0 = tb.pacingScale();
  tb.noteTurnPacing(false); tb.noteTurnPacing(false); tb.noteTurnPacing(false);
  ok(tb.pacingScale() >= p0, 'pacingDial widens settleDelay when user is cut off');
  const c0 = tb.chattiness();
  tb.noteChatterResponse(false); tb.noteChatterResponse(false); tb.noteChatterResponse(false);
  ok(tb.chattiness() <= c0, 'chatterDial cools down when hushed');
  ok(typeof tb.pickMood([.5, -.5, 0, 0, -1, -1]) === 'string', 'moodBrain picks mood');
  tb.noteRivalMove('aggressive'); tb.noteRivalMove('aggressive');
  ok(typeof tb.rivalSummary().grudge === 'number', 'rivalBrain tracks rivalry');
  ok(typeof tb.pickPetMode([.5, .8, -1, -1, .6]) === 'string', 'petBrain picks pet mode');
  tb.forgetAll();
  ok(tb.stats().rounds === 0, 'forgetAll resets all tiny brains');
  console.log('tiny-brains: ok');
}

// 12. Improved Item Descriptions (src/describe.js), with real three.js meshes
{
  const mat = (hex, o = {}) => Object.assign(new THREE.MeshStandardMaterial({ color: hex }), o);
  const box = (w, h, d, m, name = '', at = [0, 0, 0]) => { const x = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); x.name = name; x.position.set(...at); return x; };
  const group = (spec, ...kids) => { const g = new THREE.Group(); g.userData.generatedSpec = spec; kids.forEach(k => g.add(k)); return g; };

  const wing = box(.4, .7, .2, mat('#d8a626', { metalness: .85, roughness: .2, emissive: new THREE.Color('#e88a1a'), emissiveIntensity: .8 }), 'wingL');
  wing.userData.part = 'wing';
  const d = describe(group({ kind: 'creature', thing: 'dragon', style: 'lego', with: { how: 'with', crest: 'flame' } }, wing), 'a glowing gold lego dragon', { size: .4 });
  ok(/dragon/.test(d.short) && !/creature/.test(d.short), 'prefers spec.thing over generic spec.kind: ' + d.short);
  ok(/glowing/.test(d.text) && /metallic/.test(d.text) && /wings/.test(d.text) && /flame/.test(d.text), 'reports real mesh finish, parts, crest: ' + d.text);
  ok(/tall and upright/.test(d.text), 'reports actual 3D proportions: ' + d.text);
  ok(!/\bcm\b|centimetre/i.test(d.text), 'does not report cm size measurement: ' + d.text);
  ok(!/Not reflected/.test(d.text), 'no false-positive missing words: ' + d.text);
  ok(colourName('#d6a634') === 'gold', 'colourName maps gold accurately');

  // Lego brick house: InstancedMesh instanceColor (brown and blue) + default black emissive (emissiveIntensity: 1)
  const bricks = new THREE.InstancedMesh(new THREE.BoxGeometry(.1, .1, .1), mat('#ffffff', { emissive: new THREE.Color(0, 0, 0), emissiveIntensity: 1 }), 4);
  bricks.name = 'lego_bricks';
  [[.2, .08, .03], [.2, .08, .03], [.2, .08, .03], [.01, .03, .12]].forEach((c, i) => { bricks.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * .1, 0, 0)); bricks.setColorAt(i, new THREE.Color(...c)); });
  const dh = describe(group({ kind: 'brick' }, bricks), 'a lego house', { size: .4 });
  ok(/lego/.test(dh.short) && /house/.test(dh.short), 'lego brick house keeps house noun: ' + dh.short);
  ok(/brown/.test(dh.text) && !/white/.test(dh.text), 'reads instanceColor (brown) and ignores neutral white tint: ' + dh.text);
  ok(!/glowing/.test(dh.text), 'black emissive with emissiveIntensity=1 is NOT reported as glowing: ' + dh.text);
  ok(!/legs/.test(dh.text), '"lego_bricks" is not a leg: ' + dh.text);

  // Rob, 2026-11-29: "it describes a lot of things as steel blue". A builder's thing (a car) keeps the network's guess at
  // its materials as spec.suggested ('#6090b0', a dull blue): that is not what it is made of, its meshes are.
  const car = group({ domain: 'vehicle', kind: 'car', suggested: [['paint', { colour: '#6090b0' }]] },
    box(4.4, 1.2, 2, mat('#d9d7d0', { metalness: .15 }), 'body', [0, .9, 0]),
    // the inside: seats and a dashboard, many triangles but hidden by the body
    ...Array.from({ length: 6 }, (_, i) => { const s = new THREE.Mesh(new THREE.SphereGeometry(.3, 24, 16), mat('#1c1d1f')); s.position.set(-1 + i * .4, .9, 0); return s; }),
    box(4.2, .1, 1.9, mat('#141516'), 'under', [0, .25, 0]));
  const dc = describe(car, 'a car');
  ok(!/steel blue/.test(dc.text), 'a plain car is not called steel blue from the network\'s guess: ' + dc.text);
  ok(/^a (light grey|silver|white) car$/.test(dc.short), 'a car is the colour of its body, not of the seats inside it: ' + dc.short);

  // a recipe material (gs.models.material) is white with its colour in its pictures: named by its recipe's colour
  const painted = mat('#ffffff', { metalness: 1, roughness: 1 });
  painted.userData.recipe = { name: 'paint', look: { colour: '#c8302a' } };
  const dr = describe(group({ thing: 'box' }, box(1, 1, 1, painted)), 'a box');
  ok(/red/.test(dr.text) && !/white|metallic/.test(dr.text), 'recipe material: its recipe colour, and paint is not metallic: ' + dr.text);

  // metal names only for metal: a wooden chair is brown, not bronze; a gold crown is gold
  const dw = describe(group({ thing: 'chair', materials: [['wood', { colour: '#9a6b3f' }]] }, box(.5, 1, .5, mat('#9a6b3f'))), 'a wooden chair');
  ok(/brown/.test(dw.short) && !/bronze|gold|copper/.test(dw.text), 'wood is not named after a metal: ' + dw.text);
  ok(/gold/.test(describe(group({ thing: 'crown', materials: [['brushed', { colour: '#d4aa48' }]] }, box(.2, .1, .2, Object.assign(mat('#ffffff'), { userData: { recipe: { name: 'brushed', look: { colour: '#d4aa48' } } } }))), 'a crown').short), 'a gold crown is gold');
  ok(!/peel|wood|plastic/.test(describe(group({ thing: 'banana', materials: [['peel', { colour: '#f6d64c' }]] }, box(.2, .05, .05, mat('#f6d64c'))), 'a banana').short), 'the short name is colour and thing, not its material ("a yellow peel banana")');

  // the colour names: greys stay grey (a white wall in cool light is not blue), steel blue only for steel blue
  for (const [hex, want] of [['#8a9bb0', 'grey'], ['#b0b8c0', 'light grey'], ['#6090b0', null], ['#4682b4', 'steel blue'], ['#2864c8', 'blue'], ['#2f6e54', null], ['#4a5f8a', null]])
    if (want) ok(colourName(hex) === want, `colourName(${hex}) is ${want}: ${colourName(hex)}`);
  ok(colourName('#2f6e54') !== 'dark grey', 'a dark green is green, not grey: ' + colourName('#2f6e54'));
  ok(!/grey/.test(colourName('#4a5f8a')), 'a denim blue is a blue: ' + colourName('#4a5f8a'));
  let steel = 0, n = 0;
  for (let r = 0; r < 256; r += 8) for (let g = 0; g < 256; g += 8) for (let b = 0; b < 256; b += 8, n++) if (colourName('#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')) === 'steel blue') steel++;
  ok(steel / n < .03, `steel blue is a small part of all colours: ${(steel / n * 100).toFixed(1)}%`);
  // Rob, 2026-11-29: "fire truck is a fire truck, so not reflected is confusing". A vehicle's style is part of what it is.
  const truck = group({ domain: 'vehicle', kind: 'truck', options: { style: 'fire' } }, box(6, 2.5, 2.4, mat('#b51f18')));
  const dt = describe(truck, 'a fire truck'), dtr = describe(truck, 'a fire truck', { read: { thing: 'fire truck', sure: true, swaps: [], unknown: [] } });
  ok(/fire engine/.test(dt.short) && !/Not reflected|nearest/.test(dt.text + dtr.text), 'a fire truck is a fire engine, nothing missing: ' + dt.text + ' / ' + dtr.text);
  // what was made is not what was asked for: said plainly
  const golem = describe(group({ domain: 'sculpt', look: 'golem', as: 'golem' }, box(1, 2, 1, mat('#8a8780'))), 'a robot', { read: { thing: 'robot', sure: true, swaps: [], unknown: [] } });
  ok(/asked for a robot; the 3D model is a golem/.test(golem.text), 'a robot made as a golem says so: ' + golem.text);
  const unicorn = describe(group({ domain: 'creature', kind: 'horse' }, box(2, 1.6, .6, mat('#f0f0ec'))), 'a unicorn', { read: { thing: 'unicorn', sure: true, swaps: [], unknown: [] } });
  ok(/asked for a unicorn; the 3D model is a horse/.test(unicorn.text), 'a unicorn made as a horse says so: ' + unicorn.text);
  const chest = describe(group({ thing: 'chest', kind: 'chest' }, box(1, .6, .6, mat('#7a5030'))), 'a treasure chest', { read: { thing: 'treasure chest', sure: true, swaps: [], unknown: [] } });
  ok(!/asked for|Not reflected/.test(chest.text), 'a treasure chest is a chest: ' + chest.text);
  console.log('describe: ok');
}

// 13. Persona prompt & tool checks
{
  const diaryCount = (SYSTEM.match(/^Your diary:/gm) || []).length;
  ok(diaryCount === 1, `expected 1 "Your diary:" section in SYSTEM, found ${diaryCount}`);
  const names = new Set(TOOLS.map(t => t.name));
  for (const req of ['play', 'aquarium', 'capsule', 'story', 'jam', 'radio', 'theme', 'focus']) ok(names.has(req), `tool ${req} registered`);
  const playTool = TOOLS.find(t => t.name === 'play');
  for (const g of ['cards', 'words', 'battleships']) ok(playTool.input_schema.properties.game.enum.includes(g), `play tool includes ${g}`);
  console.log('persona: ok');
}

// 14. Conversational Turn-Taking & Barge-In (src/turn-taking.js)
{
  // Instant keyword barge-in even on 1 word
  ok(isBargeIn('stop', { words: ['stop'], yours: ['stop'] }), '1-word "stop" barges in');
  ok(!isBargeIn('wait', { words: ['wait'], yours: [] }), 'its own "wait" coming back through the mic does not stop it');
  ok(!isBargeIn('actually reverie', { words: ['actually', 'reverie'], yours: [] }), 'its own name and "actually" heard back do not stop it');
  ok(isBargeIn('wait', null), 'with no echo check, "wait" barges in');
  ok(isBargeIn('hold on', { words: ['hold', 'on'], yours: ['hold', 'on'] }), '"hold on" barges in');
  // 2+ clean non-echo words barge in
  ok(isBargeIn('make tea', { words: ['make', 'tea'], yours: ['make', 'tea'] }), '2 clean non-echo words barge in');
  // 1 random non-keyword word or echo does NOT barge in
  ok(!isBargeIn('dragon', { words: ['dragon'], yours: ['dragon'] }), '1 non-keyword word does not barge in');
  ok(!isBargeIn('the dragon', { words: ['the', 'dragon'], yours: ['dragon'] }), '2 words with echo does not barge in');
  // 3+ new words with >= 50% new barges in
  ok(isBargeIn('make a tiny blue frog', { words: ['make', 'a', 'tiny', 'blue', 'frog'], yours: ['make', 'tiny', 'frog'] }), '3+ new words >=50% barges in');
  // Pure hush detection
  ok(isPureHush('stop'), '"stop" is pure hush');
  ok(isPureHush('hey reverie stop talking!'), '"hey reverie stop talking!" is pure hush');
  ok(isPureHush('never mind.'), '"never mind." is pure hush');
  ok(!isPureHush('stop and make a cat'), 'hush + new request is NOT pure hush');
  // Adaptive endpointing delays
  ok(settleDelay('hit') === 320, 'snappy command "hit" -> 320 ms');
  ok(settleDelay('B3') === 320, 'snappy Battleships coord "B3" -> 320 ms');
  ok(settleDelay('make a dragon and') === 1100, 'trailing conjunction -> 1100 ms');
  ok(settleDelay('can you make um') === 1100, 'trailing hesitation "um" -> 1100 ms');
  ok(settleDelay('good morning') === 420, '2-word phrase -> 420 ms');
  ok(settleDelay('make a little ceramic teacup') === 580, 'normal sentence -> 580 ms');
  // Backchannels: listening sounds while it talks, not a turn
  for (const t of ['yeah', 'mm hmm', 'mm-hmm', 'uh huh', 'oh wow', 'ha ha', 'I see', 'okay', 'right'])
    ok(isBackchannel(t), `"${t}" is a backchannel`);
  for (const t of ['no', 'I', 'yeah but', 'stop', 'wait what', 'make a cat', 'yeah can you make it blue'])
    ok(!isBackchannel(t), `"${t}" is not a backchannel`);
  console.log('turn-taking: ok');
}

// 15. Smarter Memory (fuzzy/synonym recall, expanded records, JSON backup) & Fixture-Aware Placement
{
  const bag = new Map();
  const store = {
    get length() { return bag.size; },
    key: i => [...bag.keys()][i] ?? null,
    getItem: k => bag.get(k) ?? null,
    setItem: (k, v) => bag.set(k, String(v)),
    removeItem: k => bag.delete(k),
  };
  const mem = makeMemory({ store, clock: () => new Date('2026-11-27T12:00:00') });
  mem.remember({ fact: 'has a golden puppy called Biscuit', kind: 'people' });
  mem.remember({ fact: 'loves building Lego dinosaurs', kind: 'interests' });
  ok(/Biscuit/.test(mem.recall({ about: 'my dog' })), 'synonym recall ("dog" -> "puppy") finds Biscuit');
  ok(/dinosaurs/.test(mem.recall({ about: 'dinosar' })), '1-edit fuzzy recall ("dinosar" -> "dinosaurs") matches');
  mem.note('game_result', { game: 'battleships', result: 'won' });
  mem.note('game_result', { game: 'battleships', result: 'won' });
  mem.note('focus', { minutes: 25 });
  const sum = mem.summary();
  ok(/battleships: they won 2, you won 0/.test(sum), 'summary includes expanded battleships record');
  ok(/Focus sprints: 1 completed \(25 min total\)/.test(sum), 'summary includes focus sprint record');
  // Backup export & restore
  store.setItem('reverie.test.extra', 'hello');
  store.setItem('other.key', 'ignore-me');
  store.setItem('reverie.spotify', '{"access":"a","refresh":"r"}');
  store.setItem('reverie.spotify.client', 'mine');
  store.setItem('reverie.helpers', '[]');
  const snap = exportBackup(store);
  ok(snap.app === 'reverie' && snap.keys['reverie.test.extra'] === 'hello' && !snap.keys['other.key'], 'exportBackup snapshots only reverie.* keys');
  ok(!Object.keys(snap.keys).some(k => /^reverie\.(spotify|helpers)/.test(k)), 'exportBackup leaves out sign-ins and helper sessions');
  bag.clear();
  const res = importBackup(JSON.stringify({ ...snap, keys: { ...snap.keys, 'reverie.spotify.client': 'someone-else' } }), store);
  ok(res.ok && res.restored >= 2 && store.getItem('reverie.test.extra') === 'hello', 'importBackup restores saved keys');
  ok(store.getItem('reverie.spotify.client') == null, 'importBackup never sets a Spotify sign-in or client id');
  mem.reload();
  ok(/Biscuit/.test(mem.summary()), 'memory.reload() reads restored diary');
  // Fixture-aware freePlace avoids desk aquarium/radio/lamp
  const aq = FIXTURES.find(f => f.name === 'aquarium');
  const p = freePlace('on the workbench', .12, []);
  ok(Math.hypot(p.x - aq.x, p.z - aq.z) > aq.r + .12, 'freePlace keeps desk props clear of aquarium');
  // Undo schema check
  const placeTool = TOOLS.find(t => t.name === 'place');
  const roomColTool = TOOLS.find(t => t.name === 'room_colours');
  ok(placeTool.input_schema.properties.spot.enum.includes('undo'), 'place tool supports undo');
  ok(roomColTool.input_schema.properties.undo?.type === 'boolean', 'room_colours tool supports undo');
  console.log('existing-systems: ok');
}

// 16. Silero VAD + Zipformer 20M filterbank, BPE decoding & hotword tuning
{
  const { OnlineFbank, parseTokens, decodeBpe, buildHotwordBoosts, cleanTranscript } = await import('../src/fbank.js');
  const fb = new OnlineFbank();
  // Feed 0.5 s of 440 Hz sine wave at 16 kHz -> should yield 48 frames ((8000 - 400) / 160 + 1)
  const pcm = new Float32Array(8000);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.4 * Math.sin(2 * Math.PI * 440 * i / 16000);
  const added = fb.acceptWaveform(pcm);
  ok(added === 48 && fb.numFrames === 48, `OnlineFbank extracts exact frame count (got ${added})`);
  const chunk = fb.popChunk(39, 32);
  ok(chunk instanceof Float32Array && chunk.length === 39 * 80, 'popChunk returns 39x80 flat Float32Array');
  ok(chunk.every(Number.isFinite), 'all log-mel fbank values are finite');
  ok(fb.numFrames === 16, `popChunk advances by 32 leaving 16 frames (got ${fb.numFrames})`);
  const toks = parseTokens('<blk> 0\n\u2581MAKE 1\n\u2581A 2\n\u2581LEG 3\nO 4\n\u2581HOUSE 5\n\u2581REV 6\nERIE 7\n');
  ok(decodeBpe([0, 1, 2, 3, 4, 5], toks) === 'MAKE A LEGO HOUSE', 'decodeBpe joins SentencePiece tokens cleanly');
  const boosts = buildHotwordBoosts(['reverie', 'lego'], toks, 1.2);
  ok(boosts.get(3) === 1.2 && boosts.get(6) === 1.2 && !boosts.has(2), 'buildHotwordBoosts targets domain BPE prefixes');
  ok(cleanTranscript('HEY REFEREE MAKE A LEG GO HOUSE') === 'hey reverie make a lego house', 'cleanTranscript fixes Reverie domain confusions');
  console.log('stt-fbank: ok');
}

// 17. Keyless YouTube search (Innertube + ytInitialData fallback)
{
  const { extractSearchResults, search } = await import('../server/video.js');
  const fakeInnertube = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [{
              itemSectionRenderer: {
                contents: [
                  { videoRenderer: { videoId: 'dQw4w9WgXcQ', title: { runs: [{ text: 'Cats Playing Piano' }] }, ownerText: { runs: [{ text: 'CatTV' }] }, lengthText: { simpleText: '3:12' } } },
                  { videoRenderer: { videoId: 'abc12345678', title: { simpleText: 'Space Documentary' }, longBylineText: { runs: [{ text: 'Cosmos' }] }, lengthText: { simpleText: '14:05' } } },
                ],
              },
            }],
          },
        },
      },
    },
  };
  const extracted = extractSearchResults(fakeInnertube, 5);
  ok(extracted.length === 2 && extracted[0].id === 'dQw4w9WgXcQ' && extracted[0].duration === '3:12', 'extractSearchResults parses videoRenderer items');
  const r = await search('cats playing piano', {}, async () => ({ ok: true, json: async () => fakeInnertube }));
  ok(r.results?.length === 2 && r.results[0].title === 'Cats Playing Piano', 'keyless search works without YOUTUBE_API_KEY');
  console.log('youtube-search: ok');
}

// 18. Wall clock, seasonal weather, Recipe/DIY Guide & Ambient Soundscapes
{
  const { WEATHER_NAMES } = await import('../src/sky-names.js');
  ok(WEATHER_NAMES.includes('aurora') && WEATHER_NAMES.includes('fireflies') && WEATHER_NAMES.includes('autumn'), 'seasonal weather window scenes registered');
  const { makeGuide } = await import('../src/guide.js');
  let timerSet = null;
  const g = makeGuide({ timers: { set: o => { timerSet = o; return `Set ${o.label}`; } } });
  const r1 = g.command({ action: 'start', title: 'Pancakes', ingredients: ['200g flour', '2 eggs'], steps: [{ text: 'Whisk batter' }, { text: 'Cook each side', timer_seconds: 120, timer_label: 'Flip pancake' }] });
  ok(/Step 1 of 2/.test(r1) && g.on, 'guide starts on step 1');
  ok(/200g flour/.test(g.command({ action: 'ingredients' })), 'guide recalls ingredients');
  ok(/Step 2 of 2/.test(g.command({ action: 'next' })), 'guide advances to step 2');
  ok(/Flip pancake/.test(g.command({ action: 'timer' })) && timerSet?.seconds === 120, 'guide triggers named step timer');
  ok(g.bar()?.buttons.some(b => b.id === 'timer'), 'guide HUD bar shows step timer button');
  ok(/All done/.test(g.command({ action: 'next' })) && !g.on, 'guide finishes cleanly on final step');
  ok(TOOLS.some(t => t.name === 'guide'), 'guide tool registered in persona');
  const radioTool = TOOLS.find(t => t.name === 'radio');
  ok(radioTool.input_schema.properties.action.enum.includes('mix') && radioTool.input_schema.properties.action.enum.includes('preset'), 'radio tool supports mix and preset soundscapes');
  const showTool = TOOLS.find(t => t.name === 'show');
  ok(showTool.input_schema.properties.identify?.type === 'boolean', 'show tool supports Live Camera What\'s This? identify');
  console.log('workshop-upgrades: ok');
}

{
  // the end of a round of the newer games, from the lines each game really says
  const R = t => { const r = gameResultOf(t); return r && r.result; };
  ok(R("[battleships] Direct hit at B4! You sank Reverie's Cruiser — fleet cleared, you win!") === 'won', 'battleships: they win');
  ok(R('[battleships] Splash — miss at A1. Reverie fired at C3, sank your Tug, and won the battle!') === 'lost', 'battleships: Reverie wins');
  ok(R('[battleships] Hit at B4! Reverie missed at A2.') === null, 'battleships: a move is not an end');
  ok(R('[cards] You stood on 19. Reverie has 10♠ 7♥ (17). You win!') === 'won', 'blackjack: they win');
  ok(R('[cards] You stood on 15. Reverie has 10♠ 9♥ (19). Reverie wins!') === 'lost', 'blackjack: Reverie wins');
  ok(R('[cards] Drew K♣ (total 24, bust!).') === 'lost', 'blackjack: they bust');
  ok(R('[cards] You stood on 18. Reverie has 10♠ 8♥ (18). A draw!') === 'drawn', 'blackjack: a draw');
  ok(R('[cards] Next card is 4♦ — wrong guess! Streak ended at 2.') === 'lost', 'higher or lower: a wrong guess');
  ok(R('[cards] Fortune card flipped — Future: The Star — new friendships and parties ahead.') === null, 'a fortune is not a draw (no "tie" inside words)');
  ok(R('[words] CRANE — spot on! Solved in 3 guesses!') === 'won' && R('[words] Yes, E is in it — you solved APPLE!') === 'won', 'words: solved');
  ok(R('[words] Not "Z" — all balloons popped! The word was APPLE.') === 'lost' && R("[words] PLANT wasn't it — out of guesses! The word was CRANE.") === 'lost', 'words: lost');
  ok(R('[noughts] They won this round with three in a row! Score: they have 1, you have 0, 1 drawn.') === 'won', 'noughts: they win, even after a draw');
  ok(R('[noughts] They put a cross top left. You put a nought centre. Board now: x. Their move. Score: they have 0, you have 0, 1 drawn.') === null, 'noughts: a move after a drawn round is not a draw');
  console.log('game-results: ok');
}
console.log(process.exitCode ? 'features: failed' : 'features: all passed');
