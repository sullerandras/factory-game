// Items and level definitions. Data only: the rules are in sim.js.
(function (root) {
'use strict';
const ORE = 1, PLATE = 2, COAL = 3, COPPER = 4, CPLATE = 5, IDUST = 6, CDUST = 7, WIRE = 8, CIRCUIT = 9, STEEL = 10;
const ITEMS = {
  [ORE]: { name: 'iron ore' }, [PLATE]: { name: 'plates' }, [COAL]: { name: 'coal' },
  [COPPER]: { name: 'copper ore' }, [CPLATE]: { name: 'copper plates' },
  [IDUST]: { name: 'crushed iron' }, [CDUST]: { name: 'crushed copper' },
  [WIRE]: { name: 'copper wire' }, [CIRCUIT]: { name: 'circuits' }, [STEEL]: { name: 'steel' },
};
const BASE = ['belt', 'bridge', 'miner', 'furnace', 'drill', 'arc', 'gen', 'solar', 'remove'];

// par: finish tick of the plan in reference.json, the best one solve.js has found. Medals are multiples of it.
// goal: what has to be in the hub at the end. Plates are also the money, so spending them moves that goal away.
const LEVELS = [
  { id: 'iron', name: 'Iron', par: 4855, goal: { [PLATE]: 2000 }, tools: BASE,
    hint: 'Mine iron, smelt it, and grow as fast as you can.',
    patches: [
      [5, 4, ['.####', '#####', '#####', '####.'], ORE],
      [26, 13, ['..####.', '.######', '#######', '#######', '######.', '..###..'], ORE],
      [11, 14, ['###', '###', '###'], COAL],
      [25, 2, ['.####', '#####', '#####', '.###.'], COAL],
    ] },
  { id: 'copper', name: 'Two metals', par: 4342, goal: { [PLATE]: 800, [CPLATE]: 800 }, tools: BASE,
    hint: 'New: copper ore. Any furnace smelts it, but only iron plates are money. How long do you grow before you turn to copper?',
    patches: [
      [8, 3, ['.####', '#####', '#####'], ORE],
      [27, 14, ['.####.', '######', '######', '######', '.####.'], ORE],
      [24, 3, ['####.', '#####', '#####', '.####'], COPPER],
      [4, 14, ['.###', '####', '####', '###.'], COPPER],
      [13, 14, ['####', '####', '.###'], COAL],
    ] },
  { id: 'seams', name: 'Thin seams', par: 5683, goal: { [PLATE]: 1000, [CPLATE]: 800 }, tools: [...BASE, 'crusher'],
    hint: 'New: the crusher makes 2 crushed ore from 1 ore, and each smelts into a plate. Good ground is scarce here.',
    patches: [
      [9, 5, ['###', '##.'], ORE],
      [25, 16, ['##..', '##..', '..##', '..##'], ORE],
      [25, 5, ['.##', '###'], COPPER],
      [6, 15, ['##', '##'], COPPER],
      [14, 14, ['####', '####'], COAL],
    ] },
  { id: 'circuits', name: 'Circuits', par: 6108, goal: { [CIRCUIT]: 400 }, tools: [...BASE, 'crusher', 'wire', 'asm'],
    hint: 'New: circuits need 1 iron plate and either 3 wire or 2 copper plates. Wire is twice as fast and uses less copper, but needs wire mills.',
    patches: [
      [8, 4, ['.####', '#####', '#####'], ORE],
      [26, 14, ['.####', '#####', '#####', '####.'], ORE],
      [25, 4, ['##', '##'], COPPER],
      [5, 13, ['##', '##'], COPPER],
      [13, 14, ['####', '####', '.###'], COAL],
    ] },
  { id: 'steel', name: 'Steel', par: 6251, goal: { [CIRCUIT]: 200, [STEEL]: 400 }, tools: [...BASE, 'crusher', 'wire', 'asm', 'mill', 'blast'],
    hint: 'New: steel, made in a steel mill from plates or in a blast furnace straight from ore. You also need circuits.',
    patches: [
      [7, 4, ['.####', '#####', '####.'], ORE],
      [27, 13, ['.####', '#####', '#####', '####.'], ORE],
      [24, 4, ['##', '##'], COPPER],
      [12, 14, ['####', '####', '####'], COAL],
      [4, 14, ['###', '###', '###'], COAL],
    ] },
];
const MEDALS = [['gold', 1.1], ['silver', 1.35], ['pass', 1.75]];
for (const l of LEVELS) l.medals = MEDALS.map(([name, k]) => ({ name, ticks: Math.ceil(l.par * k / 50) * 50 })); // whole 5 seconds
// 3 gold, 2 silver, 1 pass, 0 none
const stars = (l, finish) => { const i = finish ? l.medals.findIndex(m => finish <= m.ticks) : -1; return i < 0 ? 0 : 3 - i; };

root.Levels = { LEVELS, ITEMS, stars, ORE, PLATE, COAL, COPPER, CPLATE, IDUST, CDUST, WIRE, CIRCUIT, STEEL };
if (typeof module !== 'undefined') module.exports = root.Levels;
})(typeof window !== 'undefined' ? window : globalThis);
