// The Gantry Yard v0.4.0 — smoke tests for the pure sim.
// Run: node --max-old-space-size=4096 tests/smoke.js
import fs from 'node:fs';
import {
  VERSION, COLOURS, LEVELS, createGame, applyMove, validatePick,
  validateDrop, solveLevel, scoreFor, rankFor, bayMatches, capacityOf, fuelCost,
} from '../physics.js';

let passed = 0; let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

check('version is 0.4.0', VERSION === '0.4.0', VERSION);
check('twelve yards (M2)', LEVELS.length === 12);
check('par curve sawtooths upward (4,5,5,6,7,6,7,8,7,8,9,10)',
  JSON.stringify(LEVELS.map((l) => l.par)) === '[4,5,5,6,7,6,7,8,7,8,9,10]',
  LEVELS.map((l) => l.par).join(','));
check('every colour has stencil code + css', Object.values(COLOURS)
  .every((c) => c.code && c.css && c.name));

for (const level of LEVELS) {
  const state = createGame(level);
  check(`L${level.id} ${level.name}: starts playing, not pre-won`,
    state.status === 'playing' && state.moves === 0);
  check(`L${level.id}: start/target box counts match`,
    level.start.flat().length === level.target.flat().length);
  check(`L${level.id}: start colours == target colours (multiset)`,
    JSON.stringify(level.start.flat().map((s) => s.split(':')[0]).sort()) ===
    JSON.stringify(level.target.flat().sort()));
  check(`L${level.id}: no bay starts over capacity`,
    level.start.every((bay, b) => bay.length <= capacityOf(level, b)));
  const sol = solveLevel(level);
  check(`L${level.id}: solver certifies par ${level.par}`,
    sol && sol.par === level.par, sol && sol.par);
  check(`L${level.id}: budget gives slack over par (par+${level.budget - level.par})`,
    level.budget > level.par && level.budget - level.par <= 2);
  // M4 binding schedule: fuel 4+, fragile 6+, reinforced 7+, tide 9+.
  check(`L${level.id}: depth systems bind on schedule`,
    (level.id < 4) === (level.fuel === null)
    && (level.id < 9) === (level.deadline === null)
    && ([7, 8, 10, 11, 12].includes(level.id)) === (level.reinforced.length > 0),
    `fuel=${level.fuel} reinf=${level.reinforced} tide=${level.deadline}`);
  if ([6, 8, 9, 10, 11, 12].includes(level.id)) {
    check(`L${level.id}: a fragile box is in the yard`,
      level.start.flat().some((spec) => spec.endsWith(':fragile')));
  }
  if (level.fuel != null) {
    // Solver route must fit the tank; cutting 3 fuel must break
    // late yards (fuel genuinely binds, not decoration).
    let fs = createGame(level); let used = 0;
    for (const m of sol.moves) { used += fuelCost(level, fs, m.from, m.to); fs = applyMove(level, fs, m.from, m.to).state; }
    check(`L${level.id}: solver route fits fuel (${used}/${level.fuel})`,
      fs.status === 'won' && used <= level.fuel);
  }
}

// Named denials cost nothing.
{
  const level = LEVELS[0];
  const state = createGame(level);
  const empty = validatePick(level, state, 4);
  check('empty pick denied by name', !empty.ok && empty.reason === 'empty-bay' && empty.message.length > 10);
  const unknown = validatePick(level, state, 9);
  check('unknown bay denied by name', !unknown.ok && unknown.reason === 'unknown-bay');
  const same = validateDrop(level, state, 0, 0);
  check('same-bay drop denied by name', !same.ok && same.reason === 'same-bay');
  const denied = applyMove(level, state, 4, 0);
  check('denied move changes nothing, costs no move',
    !denied.ok && denied.state.moves === 0 && denied.state === state);
  // Full bay: fill bay 5 (index 4) to capacity 3, then try once more.
  let s = state;
  s = applyMove(level, s, 0, 4).state;
  s = applyMove(level, s, 1, 4).state;
  s = applyMove(level, s, 2, 4).state;
  const full = applyMove(level, s, 3, 4);
  check('full bay denied by name, no move spent',
    !full.ok && full.reason === 'bay-full' && full.state.moves === 3);
}

// Win / fail / score / rank through public moves.
{
  const level = LEVELS[0];
  const sol = solveLevel(level);
  let s = createGame(level);
  for (const m of sol.moves) s = applyMove(level, s, m.from, m.to).state;
  check('solver route wins at par', s.status === 'won' && s.moves === level.par);
  check('rank S at par', rankFor(level, s) === 'S');
  check('score rewards par + spare moves', scoreFor(level, s) === 600 + 4 * 100 + 2 * 150 + 250,
    scoreFor(level, s));
  const big = LEVELS[11];
  let bs = createGame(big);
  for (const m of solveLevel(big).moves) bs = applyMove(big, bs, m.from, m.to).state;
  check('score scales with par (yard 12 at par outscores yard 1)',
    scoreFor(big, bs) > scoreFor(level, s), `${scoreFor(big, bs)} vs ${scoreFor(level, s)}`);
  const after = applyMove(level, s, 0, 1);
  check('acting after the round ends is denied', !after.ok && after.reason === 'round-over');
  // Waste the budget: shuttle a box back and forth.
  let w = createGame(level);
  for (let i = 0; i < level.budget; i++) {
    w = applyMove(level, w, i % 2 ? 4 : 0, i % 2 ? 0 : 4).state;
  }
  check('budget exhaustion fails the yard',
    w.status === 'failed' && w.failReason === 'budget', `${w.status}/${w.failReason}`);
  check('no rank on a failed yard', rankFor(level, w) === null);
}

// Depth systems, modelled + bound in synthetic yards (M4 unlocks).
function synthetic(overrides) {
  return {
    id: 99, name: 'Synthetic', bays: 3, capacity: 3,
    start: [['teal', 'rust:heavy'], ['cream:fragile'], []],
    target: [['teal'], ['cream'], ['rust']],
    budget: 9, par: 1, fuel: null, deadline: null,
    reinforced: [], weightLimit: null, hint: '',
    ...overrides,
  };
}
{
  // Heavy: only reinforced bays may receive it.
  const level = synthetic({ reinforced: [2] });
  const s = createGame(level);
  const bad = applyMove(level, s, 0, 1);
  check('heavy onto unreinforced bay denied (overweight/fragile named)',
    !bad.ok && ['overweight', 'fragile-top'].includes(bad.reason), bad.reason);
  const level2 = synthetic({ start: [['teal', 'rust:heavy'], ['cream'], []], reinforced: [2] });
  const bad2 = applyMove(level2, createGame(level2), 0, 1);
  check('heavy onto plain bay denied as overweight', !bad2.ok && bad2.reason === 'overweight');
  const good = applyMove(level2, createGame(level2), 0, 2);
  check('heavy onto reinforced bay lands and wins', good.ok && good.state.status === 'won');
  // Fragile: nothing on top.
  const level3 = synthetic({ start: [['teal', 'rust'], ['cream:fragile'], []] });
  const crush = applyMove(level3, createGame(level3), 0, 1);
  check('stacking on fragile denied by name', !crush.ok && crush.reason === 'fragile-top');
  // Weight limit.
  const level4 = synthetic({
    start: [['teal', 'rust:heavy'], ['cream', 'sage'], []],
    target: [['teal'], ['cream', 'sage'], ['rust']], weightLimit: 4,
  });
  const heavy = applyMove(level4, createGame(level4), 0, 1);
  check('over weight limit denied', !heavy.ok && heavy.reason === 'overweight', heavy.reason);
  // Fuel: burns per lift, dry crane fails the yard.
  const level5 = synthetic({
    start: [['teal', 'rust'], ['cream'], []],
    target: [['teal'], ['cream'], ['rust']], fuel: 1,
  });
  let f = applyMove(level5, createGame(level5), 0, 1).state; // wrong bay, burns the fuel
  check('fuel burns per lift and dry crane fails',
    f.fuelLeft === 0 && f.status === 'failed' && f.failReason === 'fuel-dry',
    `${f.fuelLeft}/${f.status}/${f.failReason}`);
  const level6 = synthetic({
    start: [['teal', 'rust'], ['cream'], []],
    target: [['teal'], ['cream'], ['rust']], fuel: 1,
  });
  const winOnLastFuel = applyMove(level6, createGame(level6), 0, 2).state;
  check('winning on the last fuel still wins', winOnLastFuel.status === 'won');
  // Deadline: ship sails.
  const level7 = synthetic({
    start: [['teal', 'rust'], ['cream'], []],
    target: [['teal'], ['cream'], ['rust']], deadline: 1,
  });
  const sailed = applyMove(level7, createGame(level7), 0, 1).state;
  check('missing the tide fails as ship-sailed',
    sailed.status === 'failed' && sailed.failReason === 'ship-sailed');
  // Solver respects the systems: fuel 0 makes it unsolvable.
  check('solver respects fuel (0 fuel = unsolvable)',
    solveLevel(synthetic({ fuel: 0 })) === null);
  // M4 fuel costs: heavy +1, long swing (4+ bays) +1, both stack.
  const costLevel = { ...LEVELS[11] };
  const costState = createGame(costLevel);
  check('fuel cost: short standard swing burns 1',
    fuelCost(costLevel, costState, 4, 5) === 1);
  check('fuel cost: long swing burns 2',
    fuelCost(costLevel, costState, 5, 0) === 2);
  check('fuel cost: heavy long swing burns 3',
    fuelCost(costLevel, costState, 0, 5) === 3);
  // Insufficient fuel for a swing is a named denial, costs nothing.
  const dryLevel = synthetic({
    start: [['teal', 'rust:heavy'], ['cream'], []],
    target: [['teal'], ['cream'], ['rust']], fuel: 1, reinforced: [2],
  });
  const dry = applyMove(dryLevel, createGame(dryLevel), 0, 2);
  check('heavy lift on 1 fuel denied by name, nothing spent',
    !dry.ok && dry.reason === 'fuel-dry' && dry.state.moves === 0
    && dry.state.fuelLeft === 1, dry.message);
  // Fuel binds late yards: 2 less fuel makes 11/12 unsolvable.
  for (const id of [11, 12]) {
    const lv = LEVELS[id - 1];
    check(`L${id}: fuel-2 is unsolvable (fuel binds)`,
      solveLevel({ ...lv, fuel: lv.fuel - 2 }) === null);
  }
  // Diesel to spare scores.
  const y12 = LEVELS[11];
  let ys = createGame(y12);
  for (const m of solveLevel(y12).moves) ys = applyMove(y12, ys, m.from, m.to).state;
  check('score includes fuel-spare bonus',
    scoreFor(y12, ys) === 600 + 1000 + 2 * 150 + 250 + ys.fuelLeft * 25,
    `${scoreFor(y12, ys)} fuelLeft=${ys.fuelLeft}`);
  check('solver respects reinforced bays',
    solveLevel(synthetic({ reinforced: [2] })) !== null);
}

// Determinism: same route, same state, twice.
{
  const level = LEVELS[2];
  const sol = solveLevel(level);
  const run = () => {
    let s = createGame(level);
    for (const m of sol.moves) s = applyMove(level, s, m.from, m.to).state;
    return JSON.stringify(s.stacks.map((b) => b.map((c) => c.id)));
  };
  check('sim is deterministic', run() === run());
  check('matched bay detection agrees with target',
    bayMatches(level, createGame(level), 4) === true);
}

// Version consistency across shipped files.
for (const [file, needle] of [
  ['package.json', '"version": "0.4.0"'],
  ['index.html', 'style.css?v=0.4.0'],
  ['index.html', 'game.js?v=0.4.0'],
  ['game.js', 'v0.4.0'],
  ['style.css', 'v0.4.0'],
]) {
  const text = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  check(`${file} carries ${needle}`, text.includes(needle));
}

console.log(`smoke: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
