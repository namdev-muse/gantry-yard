// The Gantry Yard v0.1.0 — deterministic container-yard sim.
// Pure: no DOM, no canvas, no Math.random. Stacks are arrays of
// container objects (bottom -> top). One move = crane picks the top
// container of one bay and drops it on another bay.
// Depth systems (fuel / heavy+reinforced / tide deadline / fragile)
// are fully modelled here and unit-tested, but M1 yards do not bind
// them yet — they unlock at M4. The UI shows them as "?" chips.

export const VERSION = '0.1.0';

// Container colours: weathered harbour paint, each with a stencil
// code painted on the box so colour is never the only signal.
export const COLOURS = {
  teal:   { name: 'Teal',   code: 'TL', hex: 0x2e7d7b, css: '#2e7d7b' },
  rust:   { name: 'Rust',   code: 'RS', hex: 0xb3542e, css: '#b3542e' },
  cream:  { name: 'Cream',  code: 'CR', hex: 0xe8dcc0, css: '#e8dcc0' },
  mustard:{ name: 'Mustard',code: 'MU', hex: 0xd9a441, css: '#d9a441' },
  slate:  { name: 'Slate',  code: 'SL', hex: 0x4a6172, css: '#4a6172' },
  sage:   { name: 'Sage',   code: 'SG', hex: 0x7d9b6a, css: '#7d9b6a' },
};

// A container spec is "colour" or "colour:kind" where kind is
// standard (default) | heavy | fragile. Weight: heavy 3, else 1.
export function parseContainer(spec, id) {
  const [colour, kind = 'standard'] = String(spec).split(':');
  if (!COLOURS[colour]) throw new Error(`unknown container colour: ${spec}`);
  if (!['standard', 'heavy', 'fragile'].includes(kind)) {
    throw new Error(`unknown container kind: ${spec}`);
  }
  return { id, colour, kind, weight: kind === 'heavy' ? 3 : 1 };
}

function buildStacks(specs) {
  let n = 0;
  return specs.map((bay) => bay.map((spec) => parseContainer(spec, `c${++n}`)));
}

// Level shape:
//   bays:      number of stack columns (keys 1..bays)
//   capacity:  max containers per bay (or per-bay array)
//   start:     array per bay of container specs, bottom -> top
//   target:    array per bay of colour names, bottom -> top (exact)
//   budget:    move budget; par is solver-certified in tests
//   fuel:      null (unbound) or lifts available (M4)
//   deadline:  null or move number by which the ship sails (M4)
//   reinforced: bay indices that may receive heavy boxes (M4)
//   weightLimit: null or max total weight per bay (M4)
export const LEVELS = [
  {
    id: 1, name: 'First Lift', bays: 6, capacity: 3,
    start: [['teal', 'rust'], ['cream', 'mustard'], ['sage', 'slate'], ['mustard', 'cream'], [], []],
    target: [['teal'], ['cream'], ['sage'], ['mustard'], ['rust', 'mustard'], ['slate', 'cream']],
    budget: 6, par: 4,
    fuel: null, deadline: null, reinforced: [], weightLimit: null,
    hint: 'Tap a bay to lift its top box, tap another bay to set it down. Build each bay exactly as the manifest reads, bottom first.',
  },
  {
    id: 2, name: 'Buried Under', bays: 5, capacity: 4,
    start: [['rust', 'teal', 'cream'], ['mustard', 'slate', 'sage'], [], [], []],
    target: [['rust'], ['mustard'], ['teal', 'sage'], ['slate', 'cream'], []],
    budget: 7, par: 5,
    fuel: null, deadline: null, reinforced: [], weightLimit: null,
    hint: 'The teal box is buried under cream, and slate is buried under sage. Park a blocker in the spare bay — the manifest order is bottom first.',
  },
  {
    id: 3, name: 'Tight Tide', bays: 6, capacity: 4,
    start: [['teal', 'cream', 'rust'], ['mustard', 'slate', 'sage'], [], [], ['sage'], []],
    target: [['teal'], ['mustard'], ['cream', 'sage'], ['slate', 'rust'], ['sage'], []],
    budget: 6, par: 5,
    fuel: null, deadline: null, reinforced: [], weightLimit: null,
    hint: 'The rust box is wanted last, not first, and bay 5 is already stowed. One spare bay, one spare move — park the blocker exactly once.',
  },
];

export function capacityOf(level, bay) {
  return Array.isArray(level.capacity) ? level.capacity[bay] : level.capacity;
}

export function createGame(level) {
  const stacks = buildStacks(level.start);
  const state = {
    levelId: level.id,
    stacks,
    moves: 0,
    fuelLeft: level.fuel == null ? null : level.fuel,
    status: 'playing', // playing | won | failed
    failReason: null,  // budget | fuel-dry | ship-sailed
    matched: 0,
  };
  state.matched = matchedBays(level, state);
  if (isWin(level, state)) state.status = 'won';
  return state;
}

export function cloneState(state) {
  return {
    ...state,
    stacks: state.stacks.map((bay) => bay.map((c) => ({ ...c }))),
  };
}

export function bayMatches(level, state, bay) {
  const stack = state.stacks[bay];
  const target = level.target[bay];
  if (stack.length !== target.length) return false;
  return stack.every((c, i) => c.colour === target[i]);
}

export function matchedBays(level, state) {
  let n = 0;
  for (let b = 0; b < level.bays; b++) if (bayMatches(level, state, b)) n++;
  return n;
}

export function isWin(level, state) {
  return matchedBays(level, state) === level.bays;
}

export function stackWeight(state, bay) {
  return state.stacks[bay].reduce((sum, c) => sum + c.weight, 0);
}

// Validate a lift (pick) without applying it. Returns {ok} or
// {ok:false, reason, message} — denials are named, never silent.
export function validatePick(level, state, bay) {
  if (state.status !== 'playing') {
    return denial('round-over', 'The round is over — start the yard fresh.');
  }
  if (!Number.isInteger(bay) || bay < 0 || bay >= level.bays) {
    return denial('unknown-bay', `There is no bay ${bay + 1} in this yard.`);
  }
  if (state.stacks[bay].length === 0) {
    return denial('empty-bay', `Bay ${bay + 1} is empty — nothing for the crane to lift.`);
  }
  if (state.fuelLeft != null && state.fuelLeft <= 0) {
    return denial('fuel-dry', 'The crane is out of fuel — no more lifts.');
  }
  return { ok: true };
}

export function validateDrop(level, state, from, to) {
  if (state.status !== 'playing') {
    return denial('round-over', 'The round is over — start the yard fresh.');
  }
  if (!Number.isInteger(to) || to < 0 || to >= level.bays) {
    return denial('unknown-bay', `There is no bay ${to + 1} in this yard.`);
  }
  if (from === to) {
    return denial('same-bay', 'Same bay — the box goes straight back down, no move spent.');
  }
  const src = state.stacks[from];
  if (!src || src.length === 0) {
    return denial('empty-bay', `Bay ${from + 1} is empty — nothing for the crane to lift.`);
  }
  const box = src[src.length - 1];
  const dest = state.stacks[to];
  if (dest.length >= capacityOf(level, to)) {
    return denial('bay-full', `Bay ${to + 1} is stacked to its limit — no room for another box.`);
  }
  const destTop = dest[dest.length - 1];
  if (destTop && destTop.kind === 'fragile') {
    return denial('fragile-top', `The top box in bay ${to + 1} is fragile — nothing may sit on it.`);
  }
  if (box.kind === 'heavy' && level.reinforced.length > 0
      && !level.reinforced.includes(to)) {
    return denial('overweight',
      `That box is heavy — only a reinforced bay can take it, and bay ${to + 1} is not reinforced.`);
  }
  if (level.weightLimit != null
      && stackWeight(state, to) + box.weight > level.weightLimit) {
    return denial('overweight',
      `Bay ${to + 1} would carry ${stackWeight(state, to) + box.weight} over its ${level.weightLimit} weight limit.`);
  }
  if (state.fuelLeft != null && state.fuelLeft <= 0) {
    return denial('fuel-dry', 'The crane is out of fuel — no more lifts.');
  }
  return { ok: true };
}

function denial(reason, message) {
  return { ok: false, reason, message };
}

// Apply one crane move. Denied moves change nothing and cost no
// move and no fuel. Returns {ok, state, reason?, message?, box?}.
export function applyMove(level, state, from, to) {
  const pick = validatePick(level, state, from);
  if (!pick.ok) return { ...pick, state };
  const drop = validateDrop(level, state, from, to);
  if (!drop.ok) return { ...drop, state };

  const next = cloneState(state);
  const box = next.stacks[from].pop();
  next.stacks[to].push(box);
  next.moves += 1;
  if (next.fuelLeft != null) next.fuelLeft -= 1;
  next.matched = matchedBays(level, next);

  if (isWin(level, next)) {
    next.status = 'won';
  } else if (level.deadline != null && next.moves >= level.deadline) {
    next.status = 'failed';
    next.failReason = 'ship-sailed';
  } else if (next.fuelLeft != null && next.fuelLeft <= 0) {
    next.status = 'failed';
    next.failReason = 'fuel-dry';
  } else if (next.moves >= level.budget) {
    next.status = 'failed';
    next.failReason = 'budget';
  }
  return { ok: true, state: next, box };
}

export function allMoves(level) {
  const moves = [];
  for (let from = 0; from < level.bays; from++) {
    for (let to = 0; to < level.bays; to++) {
      if (from !== to) moves.push({ from, to });
    }
  }
  return moves;
}

function stateKey(state) {
  return state.stacks
    .map((bay) => bay.map((c) => `${c.colour}:${c.kind}`).join(','))
    .join('|');
}

// Exact BFS solver: certifies par and returns one optimal route.
// Respects fuel/deadline/budget and every denial rule, because it
// searches through applyMove itself. Returns null if unsolvable
// within budget.
export function solveLevel(level, fromState = null) {
  const start = fromState ? cloneState(fromState) : createGame(level);
  if (isWin(level, start)) return { par: 0, moves: [] };
  const limit = Math.min(
    level.budget,
    level.deadline == null ? Infinity : level.deadline,
    level.fuel == null ? Infinity : level.fuel,
  );
  const seen = new Map([[stateKey(start), null]]);
  let frontier = [{ state: start, moves: [] }];
  while (frontier.length) {
    const nextFrontier = [];
    for (const node of frontier) {
      if (node.moves.length >= limit) continue;
      for (const move of allMoves(level)) {
        const result = applyMove(level, node.state, move.from, move.to);
        if (!result.ok) continue;
        const moves = [...node.moves, move];
        if (result.state.status === 'won') return { par: moves.length, moves };
        if (result.state.status !== 'playing') continue;
        const key = stateKey(result.state);
        if (seen.has(key)) continue;
        seen.set(key, true);
        nextFrontier.push({ state: result.state, moves });
      }
    }
    frontier = nextFrontier;
  }
  return null;
}

export function scoreFor(level, state) {
  if (state.status !== 'won') {
    return state.matched * 100;
  }
  const spare = Math.max(0, level.budget - state.moves);
  const atPar = state.moves <= level.par ? 250 : 0;
  return 1000 + spare * 150 + atPar;
}

export function rankFor(level, state) {
  if (state.status !== 'won') return null;
  if (state.moves <= level.par) return 'S';
  if (state.moves <= level.par + 2) return 'A';
  return 'B';
}

// Deterministic PRNG for bots/tests (never used by the sim itself).
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
