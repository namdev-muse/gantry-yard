# The Gantry Yard

A 3D container-yard stacking puzzle. First light on the quay, and the
stacks are stowed any-old-how. Work the gantry crane one lift at a
time and restack every bay exactly as the harbour manifest reads —
before your moves run out and the ship sails without you.

**Play:** https://namdev-muse.github.io/gantry-yard/

![Menu over the dawn yard](docs/screenshots/menu-1280x720.png)
![Working yard 1](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Tap a bay** (or keys `1`–`6`, or arrows + `Enter`) to lift its top
  container with the crane. **Tap another bay** to drop it. Each
  lift-and-drop is **one move**.
- The **harbour manifest** shows the exact stow for every bay, bottom
  first. A bay stamped **STOWED** matches. The manifest never tells
  you which lifts to make — there is no oracle.
- Win by stowing **every bay** within the move budget. Match par for
  rank **S**; best moves/rank per yard are saved.
- Work that cannot be done — lifting an empty bay, dropping on a
  full stack — is refused **by name** and costs no move.
- Buried boxes must wait: park the blockers somewhere, in the right
  order, or pay moves to undo the mess.
- `R` restows the yard fresh, `P` pauses, `M` mutes. Taps made
  mid-swing are buffered and run in order — a fast second tap is
  never eaten by the crane animation.

The sealed pages on the manifest unseal one at a time, each taught
on the yard that introduces it:

- **Crane fuel** (yard 4+): every lift burns 1, a heavy lift +1, a
  long swing of 4+ bays +1. Where you park a blocker is a fuel
  decision, and diesel left in the tank scores points.
- **Fragile boxes** (yard 6+): nothing may sit on top — they must
  finish on top of their stack.
- **Heavy boxes** (yard 7+): only land on reinforced bays (marked
  R, steel corner posts on the quay), weigh triple against the
  bay's weight limit, and burn extra fuel.
- **The tide** (yard 9+): the ship sails after a named move, budget
  or no budget. The harbour water rises as it nears, and the big
  anchor number counts to whichever limit binds first.

The systems collide: a route that saves fuel with extra short hops
can miss the tide, weight limits restrict where blockers may park,
and fuel prices every exploratory lift. Cutting 2 fuel makes yards
11–12 unsolvable — the tank genuinely binds.

## Yards (v1.0.0)

| Yard | Name | Teaches | Par | Budget |
| --- | --- | --- | --- | --- |
| 1 | First Lift | lift, swing, drop to the manifest | 4 | 6 |
| 2 | Buried Under | parking blockers to reach buried boxes | 5 | 7 |
| 3 | Tight Tide | one spare move, park exactly once | 5 | 6 |
| 4 | Cross Traffic | crane fuel unseals — park near, not far | 6 | 8 |
| 5 | Two Deep | five bays, fuel for barely more than par | 7 | 9 |
| 6 | The Decoy Row | fragile box unseals, leave the stowed bay | 6 | 7 |
| 7 | Heavy Weather | heavy boxes + reinforced bays unseal | 7 | 9 |
| 8 | Full Quay | fuel + fragile + heavy collide | 8 | 10 |
| 9 | Rotation | the tide unseals — ship sails after move 8 | 7 | 8 |
| 10 | Buried Twice | tide a move before the budget ends | 8 | 10 |
| 11 | The High Stack | all systems, fuel for one mistake | 9 | 11 |
| 12 | Manifest Day | everything binds — plan the whole stow | 10 | 12 |

Pars sawtooth upward (4, 5, 5, 6, 7, 6, 7, 8, 7, 8, 9, 10) and are
certified by an exact A* solver over crane moves — re-certified
under the bound depth systems, since the solver searches through
the same denial rules the player faces. Bot tests prove random,
always-same-pair, greedy one-lookahead, never-park (from yard 2)
and no-input play fail every yard (random wins 0/500 seeded trials
per yard).

## Tech

- Three.js **0.160.0** via CDN import map, no build step, static
  files on GitHub Pages. Desktop-first (1920×1080 mouse + keyboard),
  portrait-safe.
- `physics.js` is a pure deterministic sim (no DOM, no
  `Math.random`): stack state, named denials, win check, exact A*
  solver, and the fuel/heavy/fragile/tide depth systems.
- `game.js` owns the dawn quay scene (gantry crane hero, ship at
  berth, harbour water, gulls), crane lift/swing/drop animation
  with pendulum sway and settle bounce, dust rings, layered Web
  Audio (winch hum pitched by load, spreader lock, swing whoosh,
  drop thud, manifest stamp, ship horn), input buffering, and the
  custom harbour-manifest UI kit — stencil type, riveted plates,
  stamped manifest rows.
- Accessibility: volume, shake, flash, music, SFX, large-text and
  high-contrast toggles, persisted in `localStorage` with progress.

## Development

```sh
npm test                 # smoke + bot (pure sim)
npm run render-check     # headless browser: menu, win route, denials
npm run tail-check       # deep links + size sweep overflow
npm run screenshots      # docs/screenshots set
npm run serve            # local static server on :8968
```

Deep links for playtests (not in the player UI): `?level=N`,
`?unlock=1`.

## License

MIT — see [LICENSE](LICENSE).
