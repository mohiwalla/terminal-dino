#!/usr/bin/env node
'use strict';

const { Game } = require('../src/game');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: play-dino [--no-color]

  SPACE / ↑ / W   jump (starts and restarts the game too)
  ↓ / S           duck, or drop faster mid-air
  P               pause
  Q / Esc         quit

  NO_COLOR=1 also turns colors off.`);
  process.exit(0);
}
if (args.includes('--version') || args.includes('-v')) {
  console.log(require('../package.json').version);
  process.exit(0);
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('play-dino needs an interactive terminal.');
  process.exit(1);
}

// Apple's Terminal only gained 24-bit color recently, so give it the
// 256-color approximation unless it says otherwise.
let colorMode = 'truecolor';
if (args.includes('--no-color') || 'NO_COLOR' in process.env) colorMode = 'none';
else if (process.env.TERM_PROGRAM === 'Apple_Terminal' && !/truecolor|24bit/.test(process.env.COLORTERM || ''))
  colorMode = '256';

const game = new Game(process.stdin, process.stdout, { colorMode });

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    game.stop();
    process.exit(0);
  });
}
process.on('uncaughtException', (err) => {
  game.stop();
  console.error(err);
  process.exit(1);
});

game.run().then((hi) => {
  console.log(`Thanks for playing! High score: ${String(hi).padStart(5, '0')}`);
  process.exit(0);
});
