// The Gantry Yard v0.5.0 — bot harness. The BFS solver route must
// clear every yard at exactly par through public moves; random,
// always-same-pair and no-input bots must fail every yard.
// One-strategy play must never win (depth gate).
// Run: node --max-old-space-size=4096 tests/bot.js
import {
  LEVELS, createGame, applyMove, allMoves, solveLevel, mulberry32,
} from '../physics.js';

let passed = 0; let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

for (const level of LEVELS) {
  const moves = allMoves(level);

  // Solver bot: wins at exactly par.
  const sol = solveLevel(level);
  let st = createGame(level);
  for (const m of sol.moves) st = applyMove(level, st, m.from, m.to).state;
  check(`L${level.id}: solver bot wins at par ${level.par}`,
    st.status === 'won' && st.moves === level.par, `${st.status} ${st.moves}`);

  // Random bot: 0/500 seeded trials. Denied moves cost nothing, so
  // cap attempts; a trial that never spends its budget has failed.
  let wins = 0; let matchedTotal = 0;
  for (let trial = 0; trial < 500; trial++) {
    const rng = mulberry32(7919 * level.id + trial);
    let s = createGame(level);
    let attempts = 0;
    while (s.status === 'playing' && attempts < 300) {
      const m = moves[Math.floor(rng() * moves.length)];
      s = applyMove(level, s, m.from, m.to).state;
      attempts++;
    }
    if (s.status === 'won') wins++;
    matchedTotal += s.matched;
  }
  check(`L${level.id}: random bot wins 0/500`, wins === 0, `wins=${wins}`);
  console.log(`       (random bot stowed ${(matchedTotal / 500).toFixed(2)}/${level.bays} bays avg — flailing gets nowhere)`);

  // Always-same-pair bot: every ordered pair, repeated.
  let sameWins = 0;
  for (const m of moves) {
    let s = createGame(level);
    let attempts = 0;
    while (s.status === 'playing' && attempts < 60) {
      s = applyMove(level, s, m.from, m.to).state;
      attempts++;
    }
    if (s.status === 'won') sameWins++;
  }
  check(`L${level.id}: always-same-pair bot fails (${moves.length} pairs tried)`,
    sameWins === 0, `wins=${sameWins}`);

  // Greedy bot: always drop onto the first bay that matches after
  // the move, else first legal move — a one-lookahead strategy.
  {
    let s = createGame(level);
    let attempts = 0;
    while (s.status === 'playing' && attempts < 60) {
      let chosen = null;
      for (const m of moves) {
        const r = applyMove(level, s, m.from, m.to);
        if (r.ok && r.state.matched > s.matched) { chosen = m; break; }
      }
      if (!chosen) {
        for (const m of moves) {
          if (applyMove(level, s, m.from, m.to).ok) { chosen = m; break; }
        }
      }
      if (!chosen) break;
      s = applyMove(level, s, chosen.from, chosen.to).state;
      attempts++;
    }
    console.log(`       (greedy one-lookahead bot: ${s.status} in ${s.moves} moves, ${s.matched}/${level.bays} stowed)`);
    check(`L${level.id}: greedy one-lookahead bot fails`, s.status !== 'won');
  }

  // Never-park bot (M4 depth gate): only drops a box where it is
  // the manifest's next box for that bay — never parks a blocker.
  // Buried boxes make this fail; late yards must defeat it.
  {
    let s = createGame(level);
    let attempts = 0;
    while (s.status === 'playing' && attempts < 60) {
      let chosen = null;
      for (const m of moves) {
        const dest = s.stacks[m.to];
        const box = s.stacks[m.from][s.stacks[m.from].length - 1];
        if (!box) continue;
        const target = level.target[m.to];
        const prefixOk = dest.every((c, i) => c.colour === target[i]);
        if (prefixOk && target[dest.length] === box.colour
            && applyMove(level, s, m.from, m.to).ok) { chosen = m; break; }
      }
      if (!chosen) break;
      s = applyMove(level, s, chosen.from, chosen.to).state;
      attempts++;
    }
    console.log(`       (never-park bot: ${s.status} in ${s.moves} moves, ${s.matched}/${level.bays} stowed)`);
    // Yard 1 is direct lifts by design; from yard 2 on, parking is
    // mandatory and never-park must fail (M4 depth gate).
    if (level.id >= 2) check(`L${level.id}: never-park bot fails`, s.status !== 'won');
  }

  // No-input bot: the yard never stows itself.
  const idle = createGame(level);
  check(`L${level.id}: no-input bot never wins`,
    idle.status === 'playing' && idle.moves === 0);
}

console.log(`bot: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
