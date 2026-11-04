'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Screen, C, PALETTES, mixPalettes } = require('./screen');
const { Input } = require('./input');
const sprites = require('./sprites');

// World units are pixels (1 column wide, half a row tall) and seconds.
const FIELD_PX = 40; // sky + play area above the ground line
const BUF_H = FIELD_PX + 2; // + ground line row (one cell row)
const GROUND_Y = FIELD_PX;
const MAX_WIDTH = 120;
const MIN_COLS = 50;
const MIN_ROWS = 22; // field (21) + ground texture (1)
const DINO_X = 6;

const GRAVITY = 760;
const JUMP_VELOCITY = 190;
const DROP_VELOCITY = 95; // upward speed cap after an early jump release
const MIN_JUMP_HEIGHT = 8;
const SPEED_DROP_GRAVITY = 3; // gravity multiplier while holding down mid-air
const AIR_TIME = (2 * JUMP_VELOCITY) / GRAVITY;

const SPEED_START = 80;
const SPEED_MAX = 200;
const ACCELERATION = 1.2;
const BIRD_MIN_SPEED = 110;
const BIRD_ALTITUDES = [1, 9, 15]; // jump over, duck under, run under
const PX_PER_POINT = 8;
const NIGHT_EVERY = 300; // points; day and night alternate
const NIGHT_FADE = 1; // seconds

// Without key-release events, a down press ducks for a while; autorepeat
// while the key is held keeps extending it.
const DUCK_HOLD_FIRST = 0.7;
const DUCK_HOLD_REPEAT = 0.15;
const RESTART_COOLDOWN = 0.4;

const HI_SCORE_FILE = path.join(os.homedir(), '.play-dino.json');

const rand = (min, max) => min + Math.random() * (max - min);
const randInt = (min, max) => Math.floor(rand(min, max + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const pad = (n) => String(n).padStart(5, '0');

function hash(n) {
  n = (n ^ 61) ^ (n >>> 16);
  n = (n + (n << 3)) | 0;
  n ^= n >>> 4;
  n = Math.imul(n, 0x27d4eb2d);
  n ^= n >>> 15;
  return n >>> 0;
}

// `colors` maps the sprite's lit, shaded and eye pixels to color ids.
function blit(buf, w, s, x, y, colors) {
  for (let sy = 0; sy < s.h; sy++) {
    const by = y + sy;
    if (by < 0 || by >= BUF_H) continue;
    for (let sx = 0; sx < s.w; sx++) {
      const bx = x + sx;
      const v = s.mask[sy * s.w + sx];
      if (bx < 0 || bx >= w || !v) continue;
      buf[by * w + bx] = colors[v - 1];
    }
  }
}

function overlaps(a, ax, ay, b, bx, by) {
  const x0 = Math.max(ax, bx);
  const x1 = Math.min(ax + a.w, bx + b.w);
  const y0 = Math.max(ay, by);
  const y1 = Math.min(ay + a.h, by + b.h);
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (a.mask[(y - ay) * a.w + (x - ax)] && b.mask[(y - by) * b.w + (x - bx)]) return true;
  return false;
}

function loadHiScore() {
  try {
    return JSON.parse(fs.readFileSync(HI_SCORE_FILE, 'utf8')).hi | 0;
  } catch {
    return 0;
  }
}

function saveHiScore(hi) {
  try {
    fs.writeFileSync(HI_SCORE_FILE, JSON.stringify({ hi }) + '\n');
  } catch {
    // Not being able to persist the high score shouldn't break the game.
  }
}

class Game {
  constructor(stdin, stdout, { colorMode = 'truecolor' } = {}) {
    this.stdout = stdout;
    this.screen = new Screen(stdout, colorMode);
    this.input = new Input(stdin, stdout, (action, type) => this.onKey(action, type));
    this.hi = loadHiScore();
    this.time = 0;
    this.held = { jump: false, down: false };
    this.resize();
    this.reset();
  }

  run() {
    return new Promise((resolve) => {
      this.done = resolve;
      this.stdout.write('\x1b[?1049h\x1b[?25l'); // alt screen, hide cursor
      this.input.start();
      this.onResize = () => this.resize();
      this.stdout.on('resize', this.onResize);
      this.last = process.hrtime.bigint();
      this.timer = setInterval(() => this.tick(), 1000 / 60);
    });
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.timer);
    this.stdout.off('resize', this.onResize);
    this.input.stop(); // pops kitty mode, which must happen on the alt screen
    this.stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l');
    if (this.done) this.done(this.hi);
  }

  resize() {
    const cols = this.stdout.columns || 80;
    const rows = this.stdout.rows || 24;
    this.screen.resize(cols, rows);
    this.width = Math.min(cols, MAX_WIDTH);
    this.left = Math.floor((cols - this.width) / 2);
    const layoutRows = rows >= MIN_ROWS + 2 ? MIN_ROWS + 2 : MIN_ROWS;
    this.top = Math.max(0, Math.floor((rows - layoutRows) / 2));
    this.showHelp = rows >= MIN_ROWS + 2;
    this.tooSmall = cols < MIN_COLS || rows < MIN_ROWS;
    this.buf = new Uint8Array(this.width * BUF_H);
  }

  reset() {
    this.state = 'ready';
    this.dino = { alt: 0, vy: 0, jumping: false, speedDrop: false, endJumpPending: false };
    this.duckUntil = 0;
    this.speed = SPEED_START;
    this.distance = 0;
    this.score = 0;
    this.flashUntil = 0;
    this.newBest = false;
    this.night = 0; // 0 = day, 1 = night, in between while fading
    this.obstacles = [];
    this.lastTypes = [];
    this.spawnIn = SPEED_START * 1.2;
    this.clouds = [];
    for (let x = randInt(5, 30); x < this.width; x += randInt(30, 70)) this.clouds.push(this.newCloud(x));
    this.cloudIn = randInt(30, 70);
  }

  newCloud(x) {
    return { x, alt: randInt(20, 32) };
  }

  // --- input ---------------------------------------------------------------

  onKey(action, type) {
    if (action === 'quit') {
      if (type !== 'release') this.stop();
      return;
    }
    if (action === 'pause') {
      if (type !== 'press') return;
      if (this.state === 'playing') this.state = 'paused';
      else if (this.state === 'paused') this.state = 'playing';
      return;
    }
    if (action === 'jump') {
      if (type === 'release') {
        this.held.jump = false;
        this.endJump();
        return;
      }
      if (type === 'press') this.held.jump = true;
      if (this.state === 'ready') this.state = 'playing';
      else if (this.state === 'paused') {
        if (type === 'press') this.state = 'playing';
        return;
      } else if (this.state === 'over') {
        if (type !== 'press' || this.time - this.overAt < RESTART_COOLDOWN) return;
        this.reset();
        this.state = 'playing';
      }
      this.jump();
      return;
    }
    if (action === 'down') {
      if (type === 'release') {
        this.held.down = false;
        return;
      }
      if (type === 'press') this.held.down = true;
      if (this.state !== 'playing') return;
      if (this.dino.jumping) {
        this.dino.speedDrop = true;
        this.dino.vy = Math.min(this.dino.vy, -20);
      }
      if (!this.input.kitty) {
        const ducking = this.time < this.duckUntil;
        this.duckUntil = ducking ? Math.max(this.duckUntil, this.time + DUCK_HOLD_REPEAT) : this.time + DUCK_HOLD_FIRST;
      }
    }
  }

  jump() {
    const d = this.dino;
    if (this.state !== 'playing' || d.jumping) return;
    d.jumping = true;
    d.vy = JUMP_VELOCITY;
    d.speedDrop = false;
    d.endJumpPending = false;
    this.duckUntil = 0;
  }

  // Releasing jump early cuts the jump short (only with key-release support).
  endJump() {
    const d = this.dino;
    if (!d.jumping) return;
    if (d.alt < MIN_JUMP_HEIGHT) d.endJumpPending = true;
    else if (d.vy > DROP_VELOCITY) d.vy = DROP_VELOCITY;
  }

  isDucking() {
    if (this.dino.jumping) return false;
    return this.input.kitty ? this.held.down : this.time < this.duckUntil;
  }

  // --- simulation ----------------------------------------------------------

  tick() {
    const now = process.hrtime.bigint();
    const dt = Math.min(Number(now - this.last) / 1e9, 0.05);
    this.last = now;
    this.time += dt;
    if (this.state === 'playing' && !this.tooSmall) this.update(dt);
    this.render();
  }

  update(dt) {
    this.speed = Math.min(SPEED_MAX, this.speed + ACCELERATION * dt);
    const dist = this.speed * dt;
    this.distance += dist;

    const score = Math.floor(this.distance / PX_PER_POINT);
    if (Math.floor(score / 100) > Math.floor(this.score / 100)) this.flashUntil = this.time + 1;
    this.score = score;
    const nightTarget = Math.floor(score / NIGHT_EVERY) % 2;
    const fade = dt / NIGHT_FADE;
    this.night = nightTarget ? Math.min(1, this.night + fade) : Math.max(0, this.night - fade);

    const d = this.dino;
    if (d.jumping) {
      d.vy -= GRAVITY * (d.speedDrop ? SPEED_DROP_GRAVITY : 1) * dt;
      d.alt += d.vy * dt;
      if (d.endJumpPending && d.alt >= MIN_JUMP_HEIGHT) {
        d.endJumpPending = false;
        d.vy = Math.min(d.vy, DROP_VELOCITY);
      }
      if (d.alt <= 0) {
        d.alt = 0;
        d.vy = 0;
        d.jumping = false;
        d.speedDrop = false;
        // Holding jump (key-release terminals) keeps hopping, like Chrome.
        if (this.input.kitty && this.held.jump) this.jump();
      }
    }

    for (const o of this.obstacles) o.x -= (this.speed + o.extraSpeed) * dt;
    this.obstacles = this.obstacles.filter((o) => o.x + o.sprite.w > 0);
    this.spawnIn -= dist;
    if (this.spawnIn <= 0) this.spawnObstacle();

    for (const c of this.clouds) c.x -= this.speed * 0.2 * dt;
    this.clouds = this.clouds.filter((c) => c.x + sprites.cloud.w > 0);
    this.cloudIn -= this.speed * 0.2 * dt;
    if (this.cloudIn <= 0) {
      this.clouds.push(this.newCloud(this.width));
      this.cloudIn = randInt(30, 90);
    }

    const ds = this.dinoSprite();
    const dy = GROUND_Y - Math.round(d.alt) - ds.h;
    for (const o of this.obstacles) {
      const s = this.obstacleSprite(o);
      if (overlaps(ds, DINO_X, dy, s, Math.round(o.x), GROUND_Y - o.alt - s.h)) return this.gameOver();
    }
  }

  spawnObstacle() {
    const types = ['small', 'large'];
    if (this.speed >= BIRD_MIN_SPEED) types.push('bird');
    let type;
    do type = pick(types);
    while (this.lastTypes.length === 2 && this.lastTypes.every((t) => t === type));
    this.lastTypes = [...this.lastTypes, type].slice(-2);

    // Wide cactus groups only once the dino is fast enough to clear them.
    let o;
    if (type === 'bird') {
      o = { kind: 'bird', alt: pick(BIRD_ALTITUDES), extraSpeed: pick([-12, 12]), sprite: sprites.bird[0] };
    } else {
      const maxGroup =
        type === 'small' ? (this.speed < 110 ? 2 : 3) : this.speed < 120 ? 1 : this.speed < 150 ? 2 : 3;
      o = { kind: 'cactus', alt: 0, extraSpeed: 0, sprite: sprites.cactus[type][randInt(1, maxGroup) - 1] };
    }
    o.x = this.width;
    this.obstacles.push(o);
    this.spawnIn = o.sprite.w + this.speed * AIR_TIME + rand(30, 110);
  }

  gameOver() {
    this.state = 'over';
    this.overAt = this.time;
    if (this.score > this.hi) {
      this.hi = this.score;
      this.newBest = true;
      saveHiScore(this.hi);
    }
  }

  dinoSprite() {
    const frame = Math.floor(this.time * 10) % 2;
    if (this.state === 'ready' || this.dino.jumping) return sprites.dino.stand;
    if (this.isDucking()) return sprites.dino.duck[this.state === 'playing' ? frame : 0];
    return this.state === 'playing' ? sprites.dino.run[frame] : sprites.dino.stand;
  }

  obstacleSprite(o) {
    if (o.kind !== 'bird') return o.sprite;
    return sprites.bird[this.state === 'over' ? 0 : Math.floor(this.time * 6) % 2];
  }

  // --- rendering -----------------------------------------------------------

  render() {
    const sc = this.screen;
    sc.clear();

    if (this.tooSmall) {
      const msg = `Terminal too small: need ${MIN_COLS}x${MIN_ROWS}, have ${sc.cols}x${sc.rows}`;
      sc.text(Math.max(0, Math.floor((sc.cols - msg.length) / 2)), Math.floor(sc.rows / 2), msg);
      sc.flush();
      return;
    }

    const w = this.width;
    const buf = this.buf;
    buf.fill(C.BG);

    const offset = Math.floor(this.distance);
    if (this.night < 0.5) {
      for (const c of this.clouds)
        blit(buf, w, sprites.cloud, Math.round(c.x), GROUND_Y - c.alt - sprites.cloud.h, [C.SKY, C.SKY]);
    } else {
      for (let i = 0; i < 14; i++) {
        const x = (((i * 37 + 17 - Math.floor(this.distance * 0.025)) % w) + w) % w;
        buf[(3 + ((i * 7) % 20)) * w + x] = i % 3 ? C.SKY : C.MUTED;
      }
      blit(buf, w, sprites.moon, w - 20, 5, [C.MUTED, C.SKY]);
    }

    for (let x = 0; x < w; x++) if (hash(offset + x) % 41 > 1) buf[GROUND_Y * w + x] = C.MUTED;

    for (const o of this.obstacles) {
      const s = this.obstacleSprite(o);
      const colors = o.kind === 'bird' ? [C.ACCENT, C.SHADE] : [C.CACTUS, C.CACTUS_SHADE];
      blit(buf, w, s, Math.round(o.x), GROUND_Y - o.alt - s.h, colors);
    }

    const ds = this.dinoSprite();
    const eye = this.state === 'over' ? C.DANGER : C.BG;
    blit(buf, w, ds, DINO_X, GROUND_Y - Math.round(this.dino.alt) - ds.h, [C.INK, C.SHADE, eye]);

    sc.setPalette(mixPalettes(PALETTES.day, PALETTES.night, this.night));
    sc.pixels(buf, w, BUF_H, this.left, this.top);

    let ground = '';
    for (let x = 0; x < w; x++) {
      const h = hash((offset + x) * 7919);
      ground += h % 13 === 0 ? '·' : h % 29 === 0 ? '╴' : ' ';
    }
    sc.text(this.left, this.top + BUF_H / 2, ground, C.SKY);

    const flashing = this.time < this.flashUntil && Math.floor(this.time * 4) % 2 === 0;
    const scoreText = flashing ? '     ' : pad(this.score);
    const hiText = this.hi > 0 ? `HI ${pad(this.hi)}   ` : '';
    sc.text(this.left + 1, this.top, 'D I N O', C.INK);
    sc.text(this.left + w - 1 - hiText.length - 5, this.top, hiText, C.MUTED);
    sc.text(this.left + w - 1 - 5, this.top, scoreText, C.ACCENT);

    const center = (row, str, color) =>
      sc.text(this.left + Math.floor((w - [...str].length) / 2), this.top + row, str, color);
    if (this.state === 'ready') {
      center(7, 'T E R M I N A L   D I N O', C.ACCENT);
      center(9, 'press SPACE to start running', C.MUTED);
    } else if (this.state === 'paused') {
      center(8, 'P A U S E D', C.ACCENT);
      center(10, 'press P or SPACE to keep going', C.MUTED);
    } else if (this.state === 'over') {
      center(7, 'G A M E   O V E R', C.DANGER);
      if (this.newBest) center(9, 'a new personal best!', C.ACCENT);
      if (this.time - this.overAt >= RESTART_COOLDOWN) center(10, `SCORE ${pad(this.score)}   ·   SPACE to retry`, C.MUTED);
    }

    if (this.showHelp) center(BUF_H / 2 + 2, 'SPACE / ↑ jump   ↓ duck   P pause   Q quit', C.MUTED);

    sc.flush();
  }
}

module.exports = { Game };
