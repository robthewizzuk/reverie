// Pet tricks, the learning part (src/pet-tricks.js), over pretend days: no browser. It knows only sit at first; a trick
// opens once the one it builds on is known; one day's practice only goes so far, so a trick is known after two days
// and starred after four; a treat just after a go counts; a new pet starts over; it is all kept.
//   node tests/pet-tricks.mjs
import { makeTricks, FEEL } from '../src/pet-tricks.js';

const fail = msg => { console.error('FAIL:', msg); process.exitCode = 1; };
const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const DAY = 864e5;
let clock = new Date(2026, 10, 29, 10).getTime(), roll = .99;   // (roll .99: every try misses, unless a star)
const storage = store(), make = () => makeTricks({ storage, now: () => clock, random: () => roll });
let T = make();

if (T.word('sit') !== 'knows') fail('it should know sit from the start');
if (T.word('spin') !== 'new') fail('spin should be new');
if (T.open('spin')) fail('spin should wait for jump');
if (!T.open('jump') || !T.open('come')) fail('jump and come should be open (they need sit)');
console.log('start:', T.summary());

// day 1: lots of lessons on jump, only a day's worth count
roll = .1;   // (every try works)
let ups = [];
for (let i = 0; i < 10; i++) { const r = T.attempt('jump', { training: true }); if (r.up) ups.push(r.up); }
console.log('day 1, ten goes at jump:', JSON.stringify(T.progress('jump')), ups, '|', T.toNext('jump'));
if (T.progress('jump').pts !== FEEL.perDay) fail(`one day gave ${T.progress('jump').pts} points, not ${FEEL.perDay}`);
if (T.word('jump') !== 'learning') fail('after a day it should be learning jump, not ' + T.word('jump'));
if (!/done for today/.test(T.toNext('jump'))) fail('it should say it has had enough for today');
// a treat with no room left today adds nothing; a treat long after a go is no treat
if (T.treat()?.added) fail('a treat past the day\'s cap still counted');

// day 2: it knows jump, and spin opens
clock += DAY;
const r2 = T.attempt('jump', { training: true });
console.log('day 2, a go at jump:', JSON.stringify(r2), JSON.stringify(T.progress('jump')));
if (r2.up !== 'knows' || T.word('jump') !== 'knows') fail('jump should be known after practice on two days');
if (!T.open('spin')) fail('spin should open once jump is known');

// a miss is half a go, and a treat right after is a whole one
roll = .99;
const m = T.attempt('come', { training: true }); const tr = T.treat();
console.log('a muddled go at come, then a treat:', JSON.stringify(m), JSON.stringify(tr));
if (m.works || m.added !== FEEL.miss) fail('a muddled go should add half a point');
if (!tr || tr.added !== FEEL.treat || tr.k !== 'come') fail('the treat did not count');
if (T.treat() !== null) fail('two treats for one go');

// asked (not a lesson): a new trick earns nothing; a known one a little
const a0 = T.progress('spin').pts; T.attempt('spin'); if (T.progress('spin').pts !== a0) fail('asking for a new trick taught it');

// days 3 and 4: jump becomes a star (it never misses then)
roll = .1;
for (let d = 0; d < 2; d++) { clock += DAY; for (let i = 0; i < 4; i++) T.attempt('jump', { training: true }); }
console.log('day 4, jump:', JSON.stringify(T.progress('jump')));
if (T.word('jump') !== 'star') fail('jump should be a star after four days, not ' + T.word('jump'));
roll = .9999; if (!T.attempt('jump').works) fail('a star missed');

// kept: a new page load reads it back
T = make();
console.log('after a reload:', T.summary());
if (T.word('jump') !== 'star' || T.progress('come').pts !== 1.5) fail('the tricks were not kept');

// a new pet starts over
T.reset();
if (T.word('jump') !== 'new' || T.word('sit') !== 'knows') fail('a new pet did not start over');

console.log(process.exitCode ? 'pet tricks test FAILED' : 'pet tricks test passed');
