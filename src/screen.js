'use strict';

// Color ids used in the pixel buffer and cell grid. 0 is the backdrop, so an
// empty pixel and the background are the same thing.
const C = {
  BG: 0,
  INK: 1,
  SHADE: 2,
  CACTUS: 3,
  CACTUS_SHADE: 4,
  ACCENT: 5,
  MUTED: 6,
  SKY: 7,
  DANGER: 8,
};

// RGB per color id, in the order above.
const PALETTES = {
  day: [
    [18, 22, 25],
    [235, 232, 218],
    [153, 157, 143],
    [142, 171, 151],
    [80, 114, 97],
    [220, 177, 110],
    [99, 112, 117],
    [51, 65, 72],
    [230, 139, 115],
  ],
  night: [
    [15, 18, 29],
    [224, 232, 241],
    [134, 153, 181],
    [141, 165, 181],
    [72, 97, 125],
    [168, 190, 232],
    [93, 108, 137],
    [49, 61, 88],
    [230, 139, 115],
  ],
};

function mixPalettes(a, b, t) {
  return a.map((rgb, i) => rgb.map((v, j) => Math.round(v + (b[i][j] - v) * t)));
}

// Nearest xterm-256 color, for terminals without 24-bit color.
function to256([r, g, b]) {
  const level = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  const cube = 16 + 36 * level(r) + 6 * level(g) + level(b);
  const gray = 232 + Math.min(23, Math.max(0, Math.round(((r + g + b) / 3 - 8) / 10)));
  const cubeRgb = [level(r), level(g), level(b)].map((l) => (l ? 55 + l * 40 : 0));
  const grayV = 8 + (gray - 232) * 10;
  const dist = (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
  return dist(cubeRgb) <= dist([grayV, grayV, grayV]) ? cube : gray;
}

class Screen {
  // mode: 'truecolor' | '256' | 'none'
  constructor(out, mode) {
    this.out = out;
    this.mode = mode;
    this.setPalette(PALETTES.day);
    this.resize(1, 1);
  }

  setPalette(rgbs) {
    if (this.mode === 'truecolor') {
      this.fgCodes = rgbs.map((c) => `38;2;${c.join(';')}`);
      this.bgCodes = rgbs.map((c) => `48;2;${c.join(';')}`);
    } else if (this.mode === '256') {
      this.fgCodes = rgbs.map((c) => `38;5;${to256(c)}`);
      this.bgCodes = rgbs.map((c) => `48;5;${to256(c)}`);
    }
  }

  resize(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.ch = new Array(cols * rows);
    this.fg = new Uint8Array(cols * rows);
    this.bg = new Uint8Array(cols * rows);
    this.prev = [];
    this.needsClear = true;
  }

  clear() {
    this.ch.fill(' ');
    this.fg.fill(C.INK);
    this.bg.fill(C.BG);
  }

  text(col, row, str, color = C.INK) {
    if (row < 0 || row >= this.rows) return;
    let x = col;
    for (const char of str) {
      if (x >= 0 && x < this.cols) {
        const k = row * this.cols + x;
        this.ch[k] = char;
        this.fg[k] = color;
        this.bg[k] = C.BG;
      }
      x++;
    }
  }

  // Composite a pixel buffer (w x h, h even) onto the grid at (col, row).
  pixels(buf, w, h, col, row) {
    for (let cy = 0; cy < h / 2; cy++) {
      const r = row + cy;
      if (r < 0 || r >= this.rows) continue;
      for (let x = 0; x < w; x++) {
        const c = col + x;
        if (c < 0 || c >= this.cols) continue;
        const top = buf[cy * 2 * w + x];
        const bot = buf[(cy * 2 + 1) * w + x];
        const k = r * this.cols + c;
        if (!top && !bot) continue;
        if (top === bot || (this.mode === 'none' && top && bot)) this.set(k, '█', top, C.BG);
        else if (!top) this.set(k, '▄', bot, C.BG);
        else this.set(k, '▀', top, bot);
      }
    }
  }

  set(k, ch, fg, bg) {
    this.ch[k] = ch;
    this.fg[k] = fg;
    this.bg[k] = bg;
  }

  flush() {
    let out = this.needsClear ? '\x1b[0m\x1b[2J' : '';
    this.needsClear = false;
    for (let r = 0; r < this.rows; r++) {
      let line = '';
      let sgr = '';
      for (let c = 0; c < this.cols; c++) {
        const k = r * this.cols + c;
        if (this.mode !== 'none') {
          const want = `${this.fgCodes[this.fg[k]]};${this.bgCodes[this.bg[k]]}`;
          if (want !== sgr) {
            line += `\x1b[${want}m`;
            sgr = want;
          }
        }
        line += this.ch[k];
      }
      if (line !== this.prev[r]) {
        out += `\x1b[${r + 1};1H${line}`;
        this.prev[r] = line;
      }
    }
    // Synchronized output keeps terminals that support it from tearing.
    if (out) this.out.write(`\x1b[?2026h${out}\x1b[0m\x1b[?2026l`);
  }
}

module.exports = { Screen, C, PALETTES, mixPalettes };
