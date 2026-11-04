'use strict';

// Terminals normally only report key presses, never releases. The kitty
// keyboard protocol (kitty, ghostty, wezterm, foot, alacritty, ...) adds
// release events, which makes hold-to-duck and short hops possible. We ask
// for it and fall back to press-only input where it isn't supported.
const KITTY_PUSH = '\x1b[>11u'; // disambiguate + event types + all keys as escapes
const KITTY_POP = '\x1b[<u';
const KITTY_QUERY = '\x1b[?u';

const CODEPOINT_ACTIONS = {
  32: 'jump', // space
  119: 'jump', // w
  107: 'jump', // k
  13: 'jump', // enter
  115: 'down', // s
  106: 'down', // j
  112: 'pause', // p
  113: 'quit', // q
  27: 'quit', // esc
};

const CHAR_ACTIONS = {
  ' ': 'jump',
  w: 'jump',
  k: 'jump',
  '\r': 'jump',
  s: 'down',
  j: 'down',
  p: 'pause',
  q: 'quit',
  '\x03': 'quit', // ctrl+c
  '\x1b': 'quit', // lone esc
};

const EVENT_TYPES = { 1: 'press', 2: 'repeat', 3: 'release' };

class Input {
  constructor(stdin, stdout, onKey) {
    this.stdin = stdin;
    this.stdout = stdout;
    this.onKey = onKey;
    this.kitty = false; // set once the terminal answers the protocol query
    this.onData = (data) => this.parse(data);
  }

  start() {
    this.stdin.setRawMode(true);
    this.stdin.setEncoding('utf8');
    this.stdin.on('data', this.onData);
    this.stdin.resume();
    this.stdout.write(KITTY_PUSH + KITTY_QUERY);
  }

  stop() {
    this.stdout.write(KITTY_POP);
    this.stdin.off('data', this.onData);
    if (this.stdin.isTTY) this.stdin.setRawMode(false);
    this.stdin.pause();
  }

  parse(data) {
    let i = 0;
    while (i < data.length) {
      if (data[i] === '\x1b' && i + 1 < data.length) {
        const rest = data.slice(i);
        const csi = /^\x1b\[([0-9:;?]*)([A-Za-z~])/.exec(rest);
        if (csi) {
          this.csi(csi[1], csi[2]);
          i += csi[0].length;
          continue;
        }
        const ss3 = /^\x1bO([A-D])/.exec(rest); // arrows in application cursor mode
        if (ss3) {
          this.csi('', ss3[1]);
          i += ss3[0].length;
          continue;
        }
        i++; // unknown escape; skip the ESC and keep going
        continue;
      }
      const action = CHAR_ACTIONS[data[i].toLowerCase()];
      if (action) this.onKey(action, 'press');
      i++;
    }
  }

  csi(params, final) {
    if (params.startsWith('?')) {
      if (final === 'u') this.kitty = true; // reply to KITTY_QUERY
      return;
    }
    const [keyPart = '', modPart = ''] = params.split(';');
    const code = parseInt(keyPart.split(':')[0], 10);
    const [modStr, eventStr] = modPart.split(':');
    const mods = (parseInt(modStr, 10) || 1) - 1;
    const type = EVENT_TYPES[eventStr] || 'press';

    let action;
    if (final === 'A') action = 'jump';
    else if (final === 'B') action = 'down';
    else if (final === 'u') action = mods & 4 && code === 99 ? 'quit' : CODEPOINT_ACTIONS[code];
    if (action) this.onKey(action, type);
  }
}

module.exports = { Input };
