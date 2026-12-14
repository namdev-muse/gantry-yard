// The Gantry Yard v0.5.0 — deterministic container-yard sim.
// Pure: no DOM, no canvas, no Math.random. Stacks are arrays of
// container objects (bottom -> top). One move = crane picks the top
// container of one bay and drops it on another bay.
// Depth systems bind from M4, one at a time: crane fuel (yard 4+),
// fragile boxes (yard 6+), heavy boxes on reinforced bays with a
// per-bay weight limit (yard 7+), the tide deadline (yard 9+),
// then combined yards where all three collide. Yards 1-3 keep the
// sealed "?" chips. Fuel is not a second move budget: a lift costs
// 1, a heavy lift +1, a long swing (4+ bays) +1 — so where you park
// a blocker and how far you haul it are fuel decisions, and a route
// that saves fuel with extra short hops can still miss the tide.

export const VERSION = '0.5.0';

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
  // M2 yards 4-12: sawtooth curve (pars 6,7,6,7,8,7,8,9,10),
  // solver-certified. M4 binds the depth systems on them: fuel
  // from yard 4, fragile from 6, reinforced/weight from 7, tide
  // from 9 — pars re-certified under the bound systems, fuel set
  // at the cheapest par route + 1..3 so waste runs the crane dry.
  {
    id: 4, name: 'Cross Traffic', bays: 6, capacity: 4,
    start: [['rust'], ['rust', 'cream', 'mustard'], ['teal', 'cream'], [], ['sage'], ['slate']],
    target: [['teal'], ['rust'], ['cream'], ['mustard'], ['sage', 'slate'], ['rust', 'cream']],
    budget: 8, par: 6,
    fuel: 10, deadline: null, reinforced: [], weightLimit: null,
    teach: 'New page unsealed — crane fuel: every lift burns 1, a long swing of 4+ bays burns 1 extra. Park blockers near, not far.',
    hint: 'Two bays stand empty and every stack is crossed. Build the single-box bays first, then the pairs on top of them — and mind the fuel gauge.',
  },
  {
    id: 5, name: 'Two Deep', bays: 5, capacity: 4,
    start: [[], ['sage', 'mustard'], ['cream', 'teal', 'slate'], ['rust'], []],
    target: [['sage'], ['cream'], ['teal', 'mustard'], ['rust', 'slate'], []],
    budget: 9, par: 7,
    fuel: 9, deadline: null, reinforced: [], weightLimit: null,
    hint: 'Five bays, wanted boxes two deep, and fuel for barely more than par. Short hops between neighbouring bays are cheap — long hauls are not.',
  },
  {
    id: 6, name: 'The Decoy Row', bays: 6, capacity: 4,
    start: [['sage'], [], ['mustard', 'slate', 'teal:fragile'], ['rust'], ['teal', 'cream'], []],
    target: [['slate'], ['teal'], ['mustard'], ['rust'], ['cream', 'teal'], ['sage']],
    budget: 7, par: 6,
    fuel: 9, deadline: null, reinforced: [], weightLimit: null,
    teach: 'New page unsealed — fragile boxes: the FRAGILE teal box in bay 3 may carry nothing on top. It must finish on top of its stack.',
    hint: 'Bay 4 already reads as manifested — leave it standing. The fragile teal box cannot be parked under anything, and there is one spare move only.',
  },
  {
    id: 7, name: 'Heavy Weather', bays: 6, capacity: 4,
    start: [['teal:heavy', 'cream'], ['cream', 'rust'], ['mustard'], ['slate', 'rust'], ['sage'], []],
    target: [['teal'], ['cream'], ['sage'], ['rust'], ['rust', 'mustard'], ['slate', 'cream']],
    budget: 9, par: 7,
    fuel: 10, deadline: null, reinforced: [0, 2, 5], weightLimit: 4,
    teach: 'New page unsealed — heavy boxes: they land only on reinforced bays (marked R: bays 1, 3, 6), weigh triple, and burn extra fuel.',
    hint: 'A heavy teal box sits at the bottom of bay 1, already where the manifest wants it. Work around it — lifting it means a reinforced bay and double fuel.',
  },
  {
    id: 8, name: 'Full Quay', bays: 6, capacity: 4,
    start: [['sage'], [], ['sage', 'rust:heavy', 'rust'], ['cream', 'teal', 'mustard'], ['slate', 'teal', 'cream:fragile'], []],
    target: [['teal', 'cream'], ['mustard', 'slate'], ['sage', 'rust'], ['cream', 'teal'], ['rust', 'sage'], []],
    budget: 10, par: 8,
    fuel: 11, deadline: null, reinforced: [2, 4, 5], weightLimit: 4,
    hint: 'Every bay wants a pair and bay 6 must end empty. The heavy rust box is buried mid-stack and the fragile cream must finish on top — fuel allows one wasted haul, no more.',
  },
  {
    id: 9, name: 'Rotation', bays: 6, capacity: 4,
    start: [['cream', 'mustard:fragile'], ['sage'], [], ['cream', 'slate', 'rust'], [], ['teal', 'rust']],
    target: [['rust'], ['cream'], ['mustard'], ['sage'], ['slate'], ['teal', 'rust', 'cream']],
    budget: 8, par: 7,
    fuel: 10, deadline: 8, reinforced: [], weightLimit: 4,
    teach: 'New page unsealed — the tide: the ship sails after move 8, budget or no budget. Watch the harbour water rise as it nears.',
    hint: 'Five single bays, one tall stack, a fragile mustard box, and the ship sails after move 8. Rotate the singles without parking twice.',
  },
  {
    id: 10, name: 'Buried Twice', bays: 6, capacity: 5,
    start: [[], [], ['cream', 'sage', 'slate:fragile', 'teal'], ['mustard', 'cream'], ['teal', 'rust:heavy'], []],
    target: [['teal'], ['slate'], ['cream', 'sage'], ['rust', 'teal'], ['mustard', 'cream'], []],
    budget: 10, par: 8,
    fuel: 12, deadline: 9, reinforced: [0, 3, 5], weightLimit: 4,
    hint: 'Bay 3 is stacked four high, the fragile slate buried in it, and the tide sails after move 9 — a move before the budget ends. Peel in manifest order.',
  },
  {
    id: 11, name: 'The High Stack', bays: 6, capacity: 4,
    start: [['mustard'], [], ['cream', 'cream:fragile'], ['mustard', 'teal', 'sage'], ['rust:heavy', 'rust'], ['slate', 'teal', 'sage', 'slate']],
    target: [['teal', 'rust'], ['cream', 'mustard'], ['sage', 'slate'], ['mustard', 'cream'], ['rust', 'sage'], ['slate', 'teal']],
    budget: 11, par: 9,
    fuel: 11, deadline: 10, reinforced: [0, 4, 5], weightLimit: 5,
    hint: 'Twelve boxes, six pairs, one bay at its limit, a fragile cream, and the tide after move 10. Free the high stack before you build anything tall.',
  },
  {
    id: 12, name: 'Manifest Day', bays: 6, capacity: 5,
    start: [['rust', 'slate', 'teal:heavy'], [], ['mustard'], ['teal:heavy', 'sage', 'cream', 'sage', 'rust'], ['cream', 'slate:fragile'], ['mustard']],
    target: [['slate'], ['cream'], ['mustard'], ['teal', 'sage', 'cream'], ['mustard', 'rust', 'slate'], ['rust', 'teal', 'sage']],
    budget: 12, par: 10,
    fuel: 14, deadline: 11, reinforced: [1, 3, 5], weightLimit: 5,
    hint: 'The full manifest: two heavy boxes, a fragile slate, a five-high stack, fuel for one mistake and the tide after move 11. Plan the whole stow before the first lift.',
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

// Fuel for one lift-and-drop: 1 base, +1 for a heavy box, +1 for a
// long swing across 4+ bays. Parking near vs far is a fuel choice.
export function fuelCost(level, state, from, to) {
  const src = state.stacks[from];
  const box = src[src.length - 1];
  if (!box) return 0;
  return 1 + (box.kind === 'heavy' ? 1 : 0) + (Math.abs(to - from) >= 4 ? 1 : 0);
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
  if (state.fuelLeft != null) {
    const cost = fuelCost(level, state, from, to);
    if (cost > state.fuelLeft) {
      return denial('fuel-dry',
        `Not enough fuel for that swing — it burns ${cost}, the crane has ${state.fuelLeft}. Shorter hops and lighter boxes burn less.`);
    }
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
  if (next.fuelLeft != null) next.fuelLeft -= fuelCost(level, state, from, to);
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
  // Fuel left is part of the state when bound: the same stacks
  // reached with more fuel in the tank are strictly better, and a
  // cheaper-fuel route may use more moves — both must survive.
  const stacks = state.stacks
    .map((bay) => bay.map((c) => `${c.colour}:${c.kind}`).join(','))
    .join('|');
  return state.fuelLeft == null ? stacks : `${stacks}#${state.fuelLeft}`;
}

// Exact A* solver: certifies par and returns one optimal route.
// Respects fuel/deadline/budget and every denial rule, because it
// searches through applyMove itself. Returns null if unsolvable
// within budget.
export function solveLevel(level, fromState = null) {
  const start = fromState ? cloneState(fromState) : createGame(level);
  if (isWin(level, start)) return { par: 0, moves: [] };
  // Fuel is a cost, not a move count (heavy/long swings burn
  // extra), so it prunes by remaining fuel, not by depth.
  const limit = Math.min(
    level.budget,
    level.deadline == null ? Infinity : level.deadline,
  );
  // Exact A*: heuristic = unsettled boxes (not part of a correct
  // bottom-up prefix). Every unsettled box must be lifted at least
  // once and one move lifts one box, so h never overestimates and
  // the first win found is par. Parent pointers keep memory flat.
  const heuristic = (state) => {
    let unsettled = 0;
    for (let b = 0; b < level.bays; b++) {
      const stack = state.stacks[b];
      const target = level.target[b];
      let i = 0;
      while (i < stack.length && i < target.length
          && stack[i].colour === target[i]) i++;
      unsettled += stack.length - i;
    }
    return unsettled;
  };
  const startKey = stateKey(start);
  const parent = new Map([[startKey, null]]);
  const bestG = new Map([[startKey, 0]]);
  const heap = [{ state: start, key: startKey, g: 0, f: heuristic(start) }];
  const heapPush = (node) => {
    heap.push(node);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].f < heap[i].f
          || (heap[p].f === heap[i].f && heap[p].g >= heap[i].g)) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const heapPop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1; const r = l + 1; let m = i;
        if (l < heap.length && (heap[l].f < heap[m].f
            || (heap[l].f === heap[m].f && heap[l].g > heap[m].g))) m = l;
        if (r < heap.length && (heap[r].f < heap[m].f
            || (heap[r].f === heap[m].f && heap[r].g > heap[m].g))) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const node = heapPop();
    if (node.g > bestG.get(node.key)) continue;
    if (node.g >= limit) continue;
    // Every remaining move burns at least 1 fuel and at least
    // heuristic() moves remain — prune dry branches early.
    if (node.state.fuelLeft != null
        && node.state.fuelLeft < heuristic(node.state)) continue;
    for (const move of allMoves(level)) {
      const result = applyMove(level, node.state, move.from, move.to);
      if (!result.ok) continue;
      const g = node.g + 1;
      const key = stateKey(result.state);
      if (result.state.status === 'won') {
        parent.set(key, { prev: node.key, move });
        const moves = [];
        for (let k = key; parent.get(k); k = parent.get(k).prev) {
          moves.unshift(parent.get(k).move);
        }
        return { par: moves.length, moves };
      }
      if (result.state.status !== 'playing') continue;
      if (bestG.has(key) && bestG.get(key) <= g) continue;
      bestG.set(key, g);
      parent.set(key, { prev: node.key, move });
      heapPush({ state: result.state, key, g, f: g + heuristic(result.state) });
    }
  }
  return null;
}

export function scoreFor(level, state) {
  if (state.status !== 'won') {
    return state.matched * 100;
  }
  const spare = Math.max(0, level.budget - state.moves);
  const atPar = state.moves <= level.par ? 250 : 0;
  // Diesel left in the tank is worth points too (M4): a fuel-lean
  // route outscores a wasteful one at the same move count.
  const fuelBonus = state.fuelLeft == null ? 0 : state.fuelLeft * 25;
  // Base scales with par so a Manifest Day clear outscores First
  // Lift (M3: flat 1550 at par on every yard read as no reward).
  return 600 + level.par * 100 + spare * 150 + atPar + fuelBonus;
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
