# Build Order (prototype)

A factory game about optimizing a build order. Get what the level asks for into the hub as fast as possible.
Each order in the queue is built the moment you can afford it, and the simulation is deterministic,
so the same queue always gives the same time.

Belts connect only what you drag them between. Each belt tile has a half segment per link: one in from its
source, one out to its destination. Standing next to a belt does nothing. Machines that touch each other
(or the hub) hand over directly. Belts never cross on their own: that takes a bridge, priced by length.
Giving a belt tile a second way out is a split and costs extra; merging is free.

Play: https://sullerandras.github.io/factory-game/, or open `index.html` in a browser. No build step.

## Levels and stars

Five levels, each adding one thing: iron, copper, crushing, circuits, steel. Iron plates are the money everywhere, so
plates spent or turned into something else are not there to grow with. One star opens the next level.

The times to beat are multiples of `par`, the time of the best plan we know (3 stars: 1.1x, 2: 1.35x, 1: 1.75x).
`node solve.js <level> [seconds] [workers]` looks for a better one by playing many variations of a plan and keeps it in
`reference/`. It finds strong plans, but cannot prove there is no faster one. When it improves, or after changing
costs, speeds or maps, run it again and copy the new time to `par` in `levels.js`; `node test.js` fails until they agree.

## Quick game

A random map and goal with every building available, open from the start. There are no stars, it is done once you reach
the goal. Each game has a number, and the same number always gives the same game, so it can be retried or shared.
The latest 20 are saved. Changing the generator in `quick.js` changes what every number gives.

## Phones

Touch builds when the finger is lifted: hold still for a moment to see the preview, then slide to adjust it, or off the map
to cancel. A quick tap builds right away. Swiping without holding pans, with any tool, but a belt, bridge or demolish box
started on a machine or belt is drawn at once. Pinch to zoom. With Select, a selected order gets a delete button. The Orders button
opens the build order, where rows are dragged by their grip. Added to the home screen, the game runs full screen.
The phone layout is the media queries at the end of the styles in `index.html`; the touch code is above `touchDown` in `game.js`.

## Releases

Every push to `main` runs the tests and publishes the game to GitHub Pages (`.github/workflows/pages.yml`). The version in
the footer is the `1.0` from `version.js` plus the number of commits; a local copy says `dev`. After the first visit the
game also works offline, and an "Update game" button appears when there is a new version. A new script has to be added to
`index.html`, `sw.js` and `pages.yml`; `node test.js` fails if one is missing.

## Files

- `levels.js`: items, maps, goals and times to beat.
- `sim.js`: the simulation, with no DOM code. Machine stats and recipes are at the top.
- `game.js`, `index.html`: interface.
- `quick.js`: makes the quick games.
- `manifest.webmanifest`, `icon-*.png`: for adding the game to a home screen.
- `version.js`, `update.js`, `sw.js`: version number, update button and offline copy.
- `solve.js`, `plans.js`, `reference/`: the plan search, its starting points and its results.
- `node test.js`: rule checks, reference plans and timings for a few hand-written strategies.
- `node test-ui.js`: drives the interface with pointer events against a stub DOM.
