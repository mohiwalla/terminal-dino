'use strict';

// Sprites are pixel bitmaps: '#' is a filled pixel, 'o' is the eye, anything
// else is transparent. Two vertical pixels share one terminal cell (▀ ▄ █), so
// a pixel is roughly square on screen.
//
// Mask values: 0 empty, 1 lit, 2 shaded edge, 3 eye. The rightmost pixel of
// every run at least two pixels wide is shaded, which gives the art some depth.
const LIT = 1;
const SHADE = 2;
const EYE = 3;

function sprite(rows) {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const mask = new Uint8Array(w * h);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === '#') mask[y * w + x] = LIT;
      else if (row[x] === 'o') mask[y * w + x] = EYE;
    }
  });
  for (let y = 0; y < h; y++)
    for (let x = 1; x < w; x++) {
      const k = y * w + x;
      if (mask[k] === LIT && mask[k - 1] === LIT && (x === w - 1 || !mask[k + 1])) mask[k] = SHADE;
    }
  return { w, h, mask };
}

// Lay sprites side by side, bottom-aligned, with `gap` empty columns between.
function group(parts, gap) {
  const h = Math.max(...parts.map((p) => p.h));
  const w = parts.reduce((sum, p) => sum + p.w, 0) + gap * (parts.length - 1);
  const mask = new Uint8Array(w * h);
  let ox = 0;
  for (const p of parts) {
    const oy = h - p.h;
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++) if (p.mask[y * p.w + x]) mask[(y + oy) * w + x + ox] = p.mask[y * p.w + x];
    ox += p.w + gap;
  }
  return { w, h, mask };
}

const DINO_BODY = [
  '.......#######.',
  '......##o######',
  '......#########',
  '......#########',
  '......#####....',
  '......#######..',
  '#....#####.....',
  '#...########...',
  '##.#######.#...',
  '#########......',
  '.########......',
  '..######.......',
];

const dino = {
  stand: sprite([...DINO_BODY, '...#..#........', '...##.##.......']),
  run: [
    sprite([...DINO_BODY, '...#..##.......', '...##..........']),
    sprite([...DINO_BODY, '...##.#........', '......##.......']),
  ],
  duck: [
    sprite([
      '.............#######.',
      '#...........##o######',
      '##.#################.',
      '##########.#####.....',
      '.##########.#........',
      '..#######............',
      '...#..##.............',
      '...##................',
    ]),
    sprite([
      '.............#######.',
      '#...........##o######',
      '##.#################.',
      '##########.#####.....',
      '.##########.#........',
      '..#######............',
      '...##.#..............',
      '......##.............',
    ]),
  ],
};

const SMALL_CACTUS = sprite([
  '..#..',
  '..#.#',
  '#.#.#',
  '#.#.#',
  '#.###',
  '###..',
  '..#..',
  '..#..',
  '..#..',
]);

const LARGE_CACTUS = sprite([
  '...#...',
  '..###.#',
  '..###.#',
  '#.###.#',
  '#.#####',
  '#.###..',
  '#####..',
  '..###..',
  '..###..',
  '..###..',
  '..###..',
  '..###..',
]);

const cactus = {
  small: [1, 2, 3].map((n) => group(Array(n).fill(SMALL_CACTUS), 1)),
  large: [1, 2, 3].map((n) => group(Array(n).fill(LARGE_CACTUS), 1)),
};

const bird = [
  sprite([
    '.....#.......',
    '.....##......',
    '..#..###.....',
    '.##..####....',
    '#############',
    '.....#######.',
    '......#####..',
  ]),
  sprite([
    '..#..........',
    '.##..........',
    '#############',
    '.....#######.',
    '.....#####...',
    '.....###.....',
    '.....##......',
  ]),
];

const cloud = sprite([
  '.....####.....',
  '..###....##...',
  '.#.........##.',
  '##############',
]);

const moon = sprite(['.###.', '##...', '##...', '##...', '.###.']);

module.exports = { dino, cactus, bird, cloud, moon };
