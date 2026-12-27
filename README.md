# Build Order (prototype)

A factory game about optimizing a build order. Get 2,000 plates into the hub as fast as possible.
Each order in the queue is built the moment you can afford it, and the simulation is deterministic,
so the same queue always gives the same time.

Belts connect only what you drag them between. Each belt tile has a half segment per link: one in from its
source, one out to its destination. Standing next to a belt does nothing. Machines that touch each other
(or the hub) hand over directly. Belts never cross on their own: that takes a bridge, priced by length.
Giving a belt tile a second way out is a split and costs extra; merging is free.

Play: open `index.html` in a browser. No build step.

- `sim.js`: the simulation, with no DOM code. Building stats and the map are at the top.
- `game.js`, `index.html`: interface.
- `node test.js`: rule checks and timings for a few hand-written strategies.
- `node test-ui.js`: drives the interface with pointer events against a stub DOM.
