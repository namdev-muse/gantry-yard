# Devlog — The Gantry Yard

## v0.3.0 — M3 feel (2026-12-14)

The crane got its weight. Held boxes now swing on a real pendulum
(lagging the trolley's acceleration, settling through the drop),
landed boxes squash-and-rebound with a dust ring, and every beat
has its own voice: winch hum pitched down under a heavy box,
spreader-lock clack, swing whoosh, layered drop thud with chain
rattle, manifest stamp thump. Taps during a swing are buffered
and run in order instead of vanishing. The STOWED flash names
every bay a move actually completed — including the source bay
it used to misname — score scales with par so Manifest Day
outscores First Lift, clears under the `?unlock=1` playtest link
now persist their bests (without persisting the cheat), the
holding prompt names heavy/fragile boxes, and yard cards stagger
in over the live dawn yard.

## v0.2.0 — M2 level craft (2026-12-14)

Twelve yards on the manifest. Yards 4–12 join the teaching trio
with a sawtooth par curve (6, 7, 6, 7, 8, 7, 8, 9, 10): crossed
stacks, a five-bay squeeze, a decoy row, heavy boxes seeded from
yard 7 (inert until the reinforced-bay page unseals), a four-high
peel, a twelve-box high stack and Manifest Day. Every par is
certified by the solver — now exact A* with an unsettled-boxes
heuristic, because plain BFS drowned in 12-box yards — and random,
same-pair, greedy and no-input bots fail all twelve.

## v0.1.0 — M1 core (2026-12-14, local build)

First light. The Gantry Yard is game #44 in the rolling sprint
(second 3D game of the loop), chained from The Beekeeper's Round
finale. A dawn container port: weathered teal/rust/cream/mustard/
slate/sage boxes under a rust-orange gantry crane, the MV Dawn
Ledger at berth behind the yard, harbour water, gulls on lazy
circles. No neon anywhere near it.

Core verb: tap a bay to lift its top box, tap another bay to drop
it — one move. The harbour manifest shows the exact target stow per
bay (bottom first) and stamps bays STOWED as they match; it never
says which lifts to make. Three hand-crafted yards teach lift/drop,
buried boxes with blocker parking, and a tight-budget yard (par 5,
budget 6). Pars are certified by an exact BFS solver in the pure
sim; random (0/500), always-same-pair and no-input bots fail every
yard, and even a greedy one-lookahead bot fails all three.

Depth systems are modelled and unit-tested in `physics.js` but
sealed as "?" manifest chips until M4: crane fuel (every lift
burns), heavy boxes (reinforced bays only, triple weight) plus
fragile boxes (nothing on top), and the tide (ship sails at a named
move). They are designed to collide: fuel prices exploratory lifts,
weight limits restrict where blockers can park, and the tide
competes for the same moves both are spending.

Custom-authored identity throughout: manifest-paper panels with
tape and stamps, riveted steel HUD plate, stencil typography,
corrugated container textures with painted shipping codes, numbered
bay plates on the quay.

Tests at M1: smoke 52/52, bot 12/12. Headless render/tail checks
and the screenshot set run locally; the first milestone run owns
repo creation, the browser upload, and the live FUN playtest — no
GO is claimed yet.
