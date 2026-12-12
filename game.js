'use strict';
/* ============================================================
   ИСКРА — 2D P2P-дуэль. Хост — авторитет, гость шлёт инпуты.
   Персонажи — процедурные «чернильные люди» с полной анимацией.
   ============================================================ */

/* ---------- утилиты ---------- */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

/* ---------- константы мира ---------- */
const W = 1600, H = 900;
const GRAV = 2400, MOVE = 360, ACC = 3200, ACC_AIR = 1900;
const JUMP_V = 820, DJUMP_V = 700;
const DASH_V = 1000, DASH_T = 0.15, DASH_CD = 1.1;
const FIRE_CD = 0.34, SHOT_V = 760, DMG_SHOT = 14;
const STRIKE_CD = 0.55, STRIKE_DMG = 30, STRIKE_RANGE = 84, STRIKE_ANIM = 0.26;
const HP_MAX = 100, RESPAWN_T = 2.5, WIN_SCORE = 10;
const NAMES = ['КАРМИН', 'БИРЮЗА'];

const PLAT = [
  { x: 0,    y: 860, w: 1600, h: 40 },
  { x: -60,  y: -600, w: 60,  h: 1500 },
  { x: 1600, y: -600, w: 60,  h: 1500 },
  { x: 170,  y: 660,  w: 300, h: 26 },
  { x: 1130, y: 660,  w: 300, h: 26 },
  { x: 610,  y: 510,  w: 380, h: 26 },
  { x: 50,   y: 340,  w: 230, h: 26 },
  { x: 1320, y: 340,  w: 230, h: 26 },
  { x: 730,  y: 200,  w: 140, h: 26 },
];
const SPAWNS = [{ x: 230, y: 800 }, { x: 1370, y: 800 }];
const PICKUP_SPOTS = [{ x: 800, y: 470 }, { x: 160, y: 300 }, { x: 1440, y: 300 }, { x: 800, y: 160 }];

const PAL = [
  { body: '#ff2e4d', hi: '#ff5c73', dim: '#a3122a', ink: '#141826', skin: '#f0c290' },
  { body: '#23e0c8', hi: '#6ff2e2', dim: '#0e7a6d', ink: '#141826', skin: '#e8b98a' },
];

/* ---------- звук (WebAudio, без файлов) ---------- */
const SFX = (() => {
  let ac = null, muted = false;
  function ctx() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (ac && ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(f0, f1, dur, type, vol) {
    const a = ctx(); if (!a || muted) return;
    const o = a.createOscillator(), g = a.createGain(), t0 = a.currentTime;
    o.type = type;
    o.frequency.setValueAtTime(Math.max(1, f0), t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g).connect(a.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function noise(dur, vol, fc) {
    const a = ctx(); if (!a || muted) return;
    const n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = fc;
    const g = a.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination); src.start();
  }
  return {
    shoot:  () => tone(640, 130, 0.1, 'square', 0.09),
    hit:    () => { noise(0.1, 0.22, 1100); tone(200, 80, 0.1, 'square', 0.1); },
    strike: () => noise(0.15, 0.2, 2600),
    jump:   () => tone(230, 540, 0.12, 'sine', 0.07),
    dash:   () => noise(0.1, 0.12, 1600),
    death:  () => tone(300, 55, 0.42, 'sawtooth', 0.13),
    pickup: () => tone(520, 1040, 0.16, 'triangle', 0.1),
    win:    () => [440, 554, 659, 880].forEach((f, i) => setTimeout(() => tone(f, f, 0.2, 'triangle', 0.11), i * 130)),
    count:  () => tone(440, 440, 0.1, 'triangle', 0.09),
    toggle: () => { muted = !muted; return muted; },
  };
})();

/* ---------- ввод ---------- */
const Input = {
  mv: 0, jumpP: false, dashP: false, strikeP: false, shoot: false,
  ax: 1, ay: 0, isTouch: false,
  keys: {}, mouseX: W / 2, mouseY: 300, mouseDown: false,
  stick: { x: 0, y: 0 }, stickJumped: false,
};
addEventListener('keydown', e => {
  if (e.repeat) return;
  Input.keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'KeyW', 'KeyA', 'KeyD'].includes(e.code)) e.preventDefault();
  if (e.code === 'Space' || e.code === 'KeyW' || e.code === 'ArrowUp') Input.jumpP = true;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') Input.dashP = true;
  if (e.code === 'KeyE') Input.strikeP = true;
});
addEventListener('keyup', e => { Input.keys[e.code] = false; });
addEventListener('blur', () => { Input.keys = {}; Input.mouseDown = false; });
addEventListener('contextmenu', e => e.preventDefault());

/* ---------- тач-управление ---------- */
(function touchSetup() {
  const zone = document.getElementById('zone-l');
  const base = document.getElementById('stick-base');
  const knob = document.getElementById('stick-knob');
  let stickId = null, ox = 0, oy = 0;
  const R = 52;

  zone.addEventListener('touchstart', e => {
    e.preventDefault(); Input.isTouch = true;
    const t = e.changedTouches[0];
    stickId = t.identifier; ox = t.clientX; oy = t.clientY;
    base.style.display = 'block';
    base.style.left = (ox - 60) + 'px'; base.style.top = (oy - 60) + 'px';
  }, { passive: false });
  zone.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === stickId) {
      let dx = t.clientX - ox, dy = t.clientY - oy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx = dx / d * R; dy = dy / d * R; }
      Input.stick.x = dx / R; Input.stick.y = dy / R;
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      if (dy < -34 && !Input.stickJumped) { Input.jumpP = true; Input.stickJumped = true; }
      if (dy > -20) Input.stickJumped = false;
    }
  }, { passive: false });
  const endStick = e => {
    for (const t of e.changedTouches) if (t.identifier === stickId) {
      stickId = null; Input.stick.x = 0; Input.stick.y = 0; Input.stickJumped = false;
      base.style.display = 'none'; knob.style.transform = '';
    }
  };
  zone.addEventListener('touchend', endStick);
  zone.addEventListener('touchcancel', endStick);

  function bindBtn(id, down, up) {
    const el = document.getElementById(id);
    el.addEventListener('touchstart', e => {
      e.preventDefault(); Input.isTouch = true;
      el.classList.add('pressed'); down();
    }, { passive: false });
    const fin = e => { e.preventDefault(); el.classList.remove('pressed'); if (up) up(); };
    el.addEventListener('touchend', fin, { passive: false });
    el.addEventListener('touchcancel', fin, { passive: false });
  }
  bindBtn('tb-fire', () => { Input.shoot = true; }, () => { Input.shoot = false; });
  bindBtn('tb-jump', () => { Input.jumpP = true; });
  bindBtn('tb-strike', () => { Input.strikeP = true; });
  bindBtn('tb-dash', () => { Input.dashP = true; });
})();

/* ---------- канвас и вид ---------- */
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const view = { s: 1, ox: 0, oy: 0, cw: 0, ch: 0 };
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  view.cw = innerWidth; view.ch = innerHeight;
  cv.width = view.cw * dpr; cv.height = view.ch * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.s = Math.min(view.cw / W, view.ch / H);
  view.ox = (view.cw - W * view.s) / 2;
  view.oy = (view.ch - H * view.s) / 2;
}
addEventListener('resize', resize); resize();

function mouseWorld(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left - view.ox) / view.s, y: (e.clientY - r.top - view.oy) / view.s };
}
addEventListener('mousemove', e => { const p = mouseWorld(e); Input.mouseX = p.x; Input.mouseY = p.y; });
addEventListener('mousedown', e => {
  if (e.target === cv) {
    Input.mouseDown = true;
    if (e.button === 2) Input.strikeP = true;
  }
});
addEventListener('mouseup', () => { Input.mouseDown = false; });

/* зерно — пререндер */
const grain = document.createElement('canvas');
grain.width = grain.height = 256;
{
  const g = grain.getContext('2d'), im = g.createImageData(256, 256);
  for (let i = 0; i < im.data.length; i += 4) {
    const v = Math.random() * 255;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
    im.data[i + 3] = 14;
  }
  g.putImageData(im, 0, 0);
}

/* ---------- состояние партии ---------- */
let mode = 'menu';           // menu | host | guest | solo
let matchState = 'idle';     // idle | count | play | end
let countdown = 0, endDelay = 0, winShown = false;
let fighters = [], projectiles = [], particles = [], pickups = [];
let pickupTimer = 10, shake = 0, hitstop = 0;
const feedEl = document.getElementById('feed');

function mkFighter(i, bot) {
  return {
    idx: i, team: i, bot: !!bot,
    x: SPAWNS[i].x, y: SPAWNS[i].y, w: 30, h: 58, vx: 0, vy: 0,
    face: i === 0 ? 1 : -1, aimx: i === 0 ? 1 : -1, aimy: 0,
    hp: HP_MAX, score: 0, grounded: false, jumps: 1, coyote: 0,
    fireT: 0, strikeT: 0, dashT: 0, dashCd: 0, dashDir: 1,
    fireA: 0, strikeA: 0, hurtA: 0, landT: 0, walkPhase: 0, animT: Math.random() * 9,
    dead: false, deadT: 0, respawnT: 0, invuln: 0,
    scarf: Array.from({ length: 5 }, () => ({ x: SPAWNS[i].x, y: SPAWNS[i].y - 50, px: SPAWNS[i].x, py: SPAWNS[i].y - 50 })),
    blinkT: rand(1, 4),
  };
}

function resetFighter(f, i) {
  const s = SPAWNS[i];
  Object.assign(f, {
    x: s.x, y: s.y, vx: 0, vy: 0, hp: HP_MAX, grounded: false, jumps: 1, coyote: 0,
    fireT: 0, strikeT: 0, dashT: 0, fireA: 0, strikeA: 0, hurtA: 0, landT: 0,
    dead: false, deadT: 0, respawnT: 0, invuln: 1.5, face: i === 0 ? 1 : -1,
  });
  f.scarf.forEach(p => { p.x = p.px = s.x; p.y = p.py = s.y - 50; });
}

function startMatch() {
  fighters = [mkFighter(0, false), mkFighter(1, mode === 'solo')];
  projectiles = []; particles = []; pickups = [];
  pickupTimer = 9; countdown = 3.3; matchState = 'count'; endDelay = 0; winShown = false;
  feedEl.innerHTML = '';
  document.getElementById('hud').classList.remove('hidden');
  document.getElementById('touch').classList.remove('hidden');
  const hint = document.getElementById('hint');
  hint.style.opacity = 1;
  setTimeout(() => { hint.style.opacity = 0; }, 6000);
  buildPips();
}

function buildPips() {
  for (const i of [0, 1]) {
    const el = document.getElementById('pips' + i);
    el.innerHTML = '';
    for (let k = 0; k < WIN_SCORE; k++) el.appendChild(document.createElement('b'));
  }
}

function feed(msg) {
  const d = document.createElement('div');
  d.textContent = msg;
  feedEl.appendChild(d);
  while (feedEl.children.length > 3) feedEl.firstChild.remove();
  setTimeout(() => d.remove(), 3500);
}

/* ---------- частицы ---------- */
function spawnP(x, y, vx, vy, life, size, col, grav) {
  if (particles.length > 420) particles.shift();
  particles.push({ x, y, vx, vy, life, tot: life, size, col, grav: grav || 0 });
}
function burst(x, y, n, col, spd, size) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), v = rand(spd * 0.3, spd);
    spawnP(x, y, Math.cos(a) * v, Math.sin(a) * v - spd * 0.25, rand(0.25, 0.6), rand(size * 0.5, size), col, 900);
  }
}

/* ---------- физика ---------- */
function collide(f) {
  for (const p of PLAT) {
    if (f.x < p.x + p.w && f.x + f.w > p.x && f.y < p.y + p.h && f.y + f.h > p.y) {
      const ox1 = (p.x + p.w) - f.x, ox2 = (f.x + f.w) - p.x;
      const oy1 = (p.y + p.h) - f.y, oy2 = (f.y + f.h) - p.y;
      const m = Math.min(ox1, ox2, oy1, oy2);
      if (m === oy2 && f.vy >= 0) {
        f.y = p.y - f.h; f.vy = 0;
        if (!f.grounded) { f.landT = 0.16; burst(f.x + f.w / 2, f.y + f.h, 6, '#3a4157', 90, 3); }
        f.grounded = true; f.jumps = 1; f.coyote = 0.1;
      } else if (m === oy1 && f.vy < 0) { f.y = p.y + p.h; f.vy = 0; }
      else if (m === ox2) { f.x = p.x - f.w; f.vx = 0; }
      else { f.x = p.x + p.w; f.vx = 0; }
    }
  }
}

function stepFighter(f, inp, dt, foe) {
  f.animT += dt; f.blinkT -= dt;
  if (f.blinkT < -0.12) f.blinkT = rand(1.5, 4.5);
  f.fireT = Math.max(0, f.fireT - dt);
  f.strikeT = Math.max(0, f.strikeT - dt);
  f.dashCd = Math.max(0, f.dashCd - dt);
  f.fireA = Math.max(0, f.fireA - dt * 5);
  f.strikeA = Math.max(0, f.strikeA - dt / STRIKE_ANIM);
  f.hurtA = Math.max(0, f.hurtA - dt * 4);
  f.landT = Math.max(0, f.landT - dt);
  f.invuln = Math.max(0, f.invuln - dt);
  f.coyote = Math.max(0, f.coyote - dt);

  if (f.dead) {
    f.deadT += dt;
    f.vx *= Math.max(0, 1 - 4 * dt); f.vy = Math.min(1300, f.vy + GRAV * dt);
    f.x += f.vx * dt; f.y += f.vy * dt; collide(f);
    f.respawnT -= dt;
    if (f.respawnT <= 0 && (mode === 'host' || mode === 'solo')) {
      resetFighter(f, f.idx);
      pushEv(['sp', f.idx, Math.round(f.x), Math.round(f.y)]);
    }
    return;
  }

  if (inp.ax || inp.ay) { f.aimx = inp.ax; f.aimy = inp.ay; }
  else f.aimx = f.face;
  const al = Math.hypot(f.aimx, f.aimy) || 1;
  f.aimx /= al; f.aimy /= al;
  if (Math.abs(f.aimx) > 0.25) f.face = f.aimx > 0 ? 1 : -1;

  if (inp.dash && f.dashCd <= 0 && f.dashT <= 0) {
    f.dashT = DASH_T; f.dashCd = DASH_CD;
    f.dashDir = inp.mv !== 0 ? Math.sign(inp.mv) : f.face;
    SFX.dash();
  }
  if (f.dashT > 0) {
    f.dashT -= dt;
    f.vx = f.dashDir * DASH_V; f.vy = 0;
  } else {
    const target = inp.mv * MOVE;
    const acc = f.grounded ? ACC : ACC_AIR;
    f.vx += clamp(target - f.vx, -acc * dt, acc * dt);
    f.vy = Math.min(1300, f.vy + GRAV * dt);
    if (inp.jump && (f.grounded || f.coyote > 0)) {
      f.vy = -JUMP_V; f.grounded = false; f.coyote = 0; SFX.jump();
      burst(f.x + f.w / 2, f.y + f.h, 5, '#3a4157', 80, 2.5);
    } else if (inp.jump && f.jumps > 0) {
      f.vy = -DJUMP_V; f.jumps--; SFX.jump();
      for (let i = 0; i < 8; i++) {
        const a = rand(0, TAU);
        spawnP(f.x + f.w / 2 + Math.cos(a) * 14, f.y + f.h * 0.6 + Math.sin(a) * 8, Math.cos(a) * 60, Math.sin(a) * 60 + 40, 0.3, 2.5, PAL[f.team].hi, 0);
      }
    }
  }

  const wasG = f.grounded;
  f.grounded = false;
  f.x += f.vx * dt; collide(f);
  f.y += f.vy * dt; collide(f);
  if (!f.grounded && wasG && f.vy >= 0) f.coyote = 0.1;
  if (f.grounded) f.jumps = 1;
  if (f.grounded) f.walkPhase += Math.abs(f.vx) * dt * 0.03;

  if (inp.shoot && f.fireT <= 0) {
    f.fireT = FIRE_CD; f.fireA = 1;
    let dx = f.aimx, dy = f.aimy;
    if (Input.isTouch && !f.bot && foe && !foe.dead) {
      const tx = foe.x + foe.w / 2 - (f.x + f.w / 2), ty = foe.y + foe.h / 2 - (f.y + f.h / 2);
      const td = Math.hypot(tx, ty) || 1;
      const dot = (dx * tx + dy * ty) / td;
      if (dot > 0.55) {
        dx = lerp(dx, tx / td, 0.55); dy = lerp(dy, ty / td, 0.55);
        const nl = Math.hypot(dx, dy) || 1; dx /= nl; dy /= nl;
      }
    }
    const px = f.x + f.w / 2 + dx * 22, py = f.y + 20 + dy * 22;
    projectiles.push({ x: px, y: py, px, py, vx: dx * SHOT_V, vy: dy * SHOT_V, owner: f.idx, life: 1.6 });
    f.vx -= dx * 60;
    pushEv(['sh', f.idx, Math.round(px), Math.round(py), +dx.toFixed(2), +dy.toFixed(2)]);
    SFX.shoot();
  }

  if (inp.strike && f.strikeT <= 0) {
    f.strikeT = STRIKE_CD; f.strikeA = 1;
    SFX.strike();
    if (foe && !foe.dead) {
      const dx = (foe.x + foe.w / 2) - (f.x + f.w / 2);
      const dy = (foe.y + foe.h / 2) - (f.y + f.h / 2);
      if (Math.abs(dx) < STRIKE_RANGE && Math.abs(dy) < 64 && Math.sign(dx || f.face) === f.face) {
        damage(foe, f, STRIKE_DMG, f.face * 520, -330);
      }
    }
    for (let i = 0; i < 6; i++) {
      const a = f.face > 0 ? rand(-0.7, 0.7) : rand(Math.PI - 0.7, Math.PI + 0.7);
      spawnP(f.x + f.w / 2 + Math.cos(a) * 30, f.y + 24 + Math.sin(a) * 30, Math.cos(a) * 160, Math.sin(a) * 160, 0.2, 2, '#f3efe4', 0);
    }
  }
}

function damage(f, from, dmg, kx, ky) {
  if (f.dead || f.invuln > 0) return;
  f.hp -= dmg;
  f.hurtA = 1;
  f.vx += kx; f.vy += ky;
  hitstop = Math.max(hitstop, 0.05);
  shake = Math.max(shake, 6);
  SFX.hit();
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  burst(cx, cy, 10, PAL[f.team].body, 260, 3.5);
  pushEv(['ht', f.idx, Math.round(cx), Math.round(cy), Math.sign(kx) || 1]);
  if (f.hp <= 0) {
    f.hp = 0; f.dead = true; f.deadT = 0; f.respawnT = RESPAWN_T;
    f.vx = kx * 0.8; f.vy = ky * 0.6 - 200;
    from.score++;
    shake = 14; SFX.death();
    burst(cx, cy, 26, PAL[f.team].body, 380, 4.5);
    pushEv(['de', f.idx, Math.round(cx), Math.round(cy), Math.sign(kx) || 1]);
    pushEv(['kl', from.idx, f.idx]);
    feed(NAMES[from.idx] + ' ✸ ' + NAMES[f.idx]);
    if (from.score >= WIN_SCORE) {
      matchState = 'end'; endDelay = 1.2;
      pushEv(['wn', from.idx]);
      SFX.win();
    }
  }
}

/* ---------- бот ---------- */
function botInput(f, foe, dt) {
  const inp = { mv: 0, jump: false, dash: false, strike: false, shoot: false, ax: 0, ay: 0 };
  if (!foe || foe.dead) { inp.ax = f.face; return inp; }
  const dx = (foe.x + foe.w / 2) - (f.x + f.w / 2);
  const adx = Math.abs(dx);
  const dir = Math.sign(dx) || 1;
  inp.ax = dir; inp.ay = clamp((foe.y - f.y) / 400, -0.7, 0.7);
  if (adx > 430) inp.mv = dir;
  else if (adx < 210) inp.mv = -dir;
  else {
    const s = Math.sin(f.animT * 1.7);
    inp.mv = s > 0.2 ? dir : (s < -0.2 ? -dir : 0);
  }
  if (foe.y < f.y - 90 && f.grounded && Math.random() < dt * 2.2) inp.jump = true;
  if (f.grounded && Math.random() < dt * 0.25) inp.jump = true;
  if (adx < 560 && Math.abs(foe.y - f.y) < 110) inp.shoot = true;
  if (adx < 74 && Math.abs(foe.y - f.y) < 60) inp.strike = true;
  if (Math.random() < dt * 0.35 && adx > 250) inp.dash = true;
  return inp;
}

/* ---------- протокол ---------- */
let evQueue = [];
function pushEv(e) { evQueue.push(e); }

let hostAcc = 0, guestAcc = 0;
const guestSnapshots = [];
const remoteInp = { mv: 0, jump: false, dash: false, strike: false, shoot: false, ax: 1, ay: 0 };

function sendSnapshot() {
  const enc = f => [
    Math.round(f.x), Math.round(f.y), Math.round(f.vx), Math.round(f.vy),
    f.face, +f.aimx.toFixed(2), +f.aimy.toFixed(2),
    (f.fireA > 0.25 ? 1 : 0) | (f.strikeA > 0 ? 2 : 0) | (f.hurtA > 0.3 ? 4 : 0) |
    (f.dead ? 8 : 0) | (f.dashT > 0 ? 16 : 0) | (f.grounded ? 32 : 0),
    f.hp, f.score,
  ];
  Net.send({
    t: 's', cd: Math.max(0, Math.round(countdown * 10) / 10), st: matchState,
    p: fighters.map(enc),
    pr: projectiles.map(p => [Math.round(p.x), Math.round(p.y), p.owner]),
    pk: pickups.map(p => [Math.round(p.x), Math.round(p.y)]),
    ev: evQueue,
  });
  evQueue = [];
}

function applySnapshot(m) {
  guestSnapshots.push({ t: performance.now() / 1000, data: m });
  while (guestSnapshots.length > 4) guestSnapshots.shift();

  if (m.cd > 0 && matchState !== 'count' && matchState !== 'end') {
    matchState = 'count'; countdown = m.cd;
  } else if (m.cd === 0 && matchState === 'count') {
    matchState = 'play';
  }
  if (m.st === 'end' && matchState !== 'end') {
    matchState = 'end';
    SFX.win();
  }
  for (const e of (m.ev || [])) handleEv(e);
}

function handleEv(e) {
  const k = e[0];
  if (k === 'sh') {
    const who = e[1], x = e[2], y = e[3], dx = e[4], dy = e[5];
    if (who === 1 && mode === 'guest') return;
    const f = fighters[who];
    if (f) f.fireA = 1;
    projectiles.push({ x, y, px: x, py: y, vx: dx * SHOT_V, vy: dy * SHOT_V, owner: who, life: 1.6 });
    SFX.shoot();
  } else if (k === 'ht') {
    const who = e[1], x = e[2], y = e[3];
    burst(x, y, 10, PAL[who].body, 260, 3.5);
    shake = Math.max(shake, 6); hitstop = Math.max(hitstop, 0.04);
    const f = fighters[who]; if (f) f.hurtA = 1;
    SFX.hit();
  } else if (k === 'de') {
    const who = e[1], x = e[2], y = e[3];
    const f = fighters[who];
    if (f) { f.dead = true; f.deadT = 0; f.hp = 0; }
    burst(x, y, 26, PAL[who].body, 380, 4.5);
    shake = 14; SFX.death();
  } else if (k === 'kl') {
    feed(NAMES[e[1]] + ' ✸ ' + NAMES[e[2]]);
  } else if (k === 'sp') {
    const who = e[1], x = e[2], y = e[3];
    const f = fighters[who];
    if (f) {
      Object.assign(f, { x, y, vx: 0, vy: 0, dead: false, deadT: 0, hp: HP_MAX, invuln: 1.5 });
      f.scarf.forEach(p => { p.x = p.px = x; p.y = p.py = y - 50; });
      for (let i = 0; i < 14; i++) {
        const a = rand(0, TAU);
        spawnP(x + 15 + Math.cos(a) * 20, y + 29 + Math.sin(a) * 30, Math.cos(a) * 120, Math.sin(a) * 120, 0.4, 3, PAL[who].hi, 0);
      }
    }
  } else if (k === 'pk') {
    const who = e[1];
    SFX.pickup();
    const f = fighters[who];
    if (f) burst(f.x + 15, f.y + 20, 14, '#ffb020', 200, 3);
  } else if (k === 'wn') {
    showWin(e[1]);
  }
}

const connHooks = {
  onOpen() {
    if (mode === 'host') startMatch();
  },
  onMsg(m) {
    if (mode === 'host' && m.t === 'in') {
      if (m.j) remoteInp.jump = true;
      if (m.d) remoteInp.dash = true;
      if (m.k) remoteInp.strike = true;
      remoteInp.shoot = !!m.s;
      remoteInp.mv = m.mv; remoteInp.ax = m.ax; remoteInp.ay = m.ay;
    } else if (mode === 'guest' && m.t === 's') {
      applySnapshot(m);
    } else if (mode === 'guest' && m.t === 'rs') {
      startMatch();
    }
  },
  onClose() {
    if (mode === 'host' || mode === 'guest') {
      showError('СОЕДИНЕНИЕ ОБОРВАНО', 'Прямой канал закрыт: вторая вкладка закрылась или сеть стала недоступна. Создай дуэль заново.');
    }
  },
};

/* ---------- аптечки ---------- */
function stepPickups(dt) {
  pickupTimer -= dt;
  if (pickupTimer <= 0 && pickups.length < 2) {
    const spot = PICKUP_SPOTS[Math.floor(Math.random() * PICKUP_SPOTS.length)];
    pickups.push({ x: spot.x, y: spot.y, t: 0 });
    pickupTimer = rand(10, 16);
  }
  for (const p of pickups) p.t += dt;
  for (const f of fighters) {
    if (f.dead) continue;
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i];
      if (Math.abs(p.x - (f.x + f.w / 2)) < 34 && Math.abs(p.y - (f.y + f.h / 2)) < 50) {
        pickups.splice(i, 1);
        f.hp = Math.min(HP_MAX, f.hp + 40);
        SFX.pickup();
        burst(p.x, p.y, 16, '#ffb020', 220, 3);
        pushEv(['pk', f.idx]);
      }
    }
  }
}

/* ---------- инпут ---------- */
function buildLocalInp(f) {
  let mv = 0;
  if (Input.keys.KeyA || Input.keys.ArrowLeft) mv -= 1;
  if (Input.keys.KeyD || Input.keys.ArrowRight) mv += 1;
  let ax = f.aimx, ay = f.aimy;
  if (!Input.isTouch) {
    ax = Input.mouseX - (f.x + f.w / 2);
    ay = Input.mouseY - (f.y + 20);
    const l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l;
  } else {
    if (Math.abs(Input.stick.x) > 0.25) ax = Math.sign(Input.stick.x);
    ay = clamp(Input.stick.y * 1.2, -1, 1);
    if (Math.abs(ax) < 0.3) ax = f.face;
  }
  return {
    mv: Input.isTouch ? clamp(Input.stick.x * 1.4, -1, 1) : mv,
    jump: Input.jumpP, dash: Input.dashP, strike: Input.strikeP,
    shoot: (Input.mouseDown && !Input.isTouch) || Input.shoot,
    ax, ay,
  };
}

/* ---------- симуляция хоста / соло ---------- */
function simulateHost(dt) {
  const inp0 = buildLocalInp(fighters[0]);
  const inp1 = fighters[1].bot ? botInput(fighters[1], fighters[0], dt) : remoteInp;
  if (matchState === 'play') {
    stepFighter(fighters[0], inp0, dt, fighters[1]);
    stepFighter(fighters[1], inp1, dt, fighters[0]);
    stepProjectiles(dt);
    stepPickups(dt);
  } else {
    const idle = { mv: 0, jump: false, dash: false, strike: false, shoot: false };
    stepFighter(fighters[0], Object.assign({ ax: inp0.ax, ay: 0 }, idle), dt, fighters[1]);
    stepFighter(fighters[1], Object.assign({ ax: inp1.ax || 1, ay: 0 }, idle), dt, fighters[0]);
  }
  Input.jumpP = Input.dashP = Input.strikeP = false;
  remoteInp.jump = remoteInp.dash = remoteInp.strike = false;

  if (matchState === 'count') {
    const prev = Math.ceil(countdown);
    countdown -= dt;
    const nowc = Math.ceil(countdown);
    if (nowc !== prev && nowc > 0) { SFX.count(); popCd(String(nowc)); }
    if (countdown <= 0) { matchState = 'play'; popCd('В БОЙ!'); SFX.count(); }
  }
  if (matchState === 'end') {
    endDelay -= dt;
    if (endDelay <= 0 && !winShown) {
      showWin(fighters[0].score >= WIN_SCORE ? 0 : 1);
    }
  }

  hostAcc += dt;
  if (hostAcc >= 0.05) { hostAcc = 0; if (mode === 'host' && Net.isOpen()) sendSnapshot(); }
}

function stepProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.px = p.x; p.py = p.y;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.life -= dt;
    let dead = p.life <= 0;
    for (const pl of PLAT) {
      if (p.x > pl.x && p.x < pl.x + pl.w && p.y > pl.y && p.y < pl.y + pl.h) { dead = true; break; }
    }
    if (!dead) for (const f of fighters) {
      if (f.idx === p.owner || f.dead || f.invuln > 0) continue;
      if (p.x > f.x - 4 && p.x < f.x + f.w + 4 && p.y > f.y - 4 && p.y < f.y + f.h + 4) {
        damage(f, fighters[p.owner], DMG_SHOT, Math.sign(p.vx) * 160, -80);
        dead = true; break;
      }
    }
    if (dead) {
      burst(p.x, p.y, 6, PAL[p.owner].hi, 160, 2.5);
      projectiles.splice(i, 1);
    }
  }
}

/* ---------- гость ---------- */
function simulateGuest(dt) {
  const me = fighters[1];
  const inp = buildLocalInp(me);

  if (!me.dead && matchState === 'play') {
    const keep = { hp: me.hp, score: me.score, dead: me.dead, respawnT: me.respawnT };
    stepFighter(me, inp, dt, fighters[0]);
    me.hp = keep.hp; me.score = keep.score; me.dead = keep.dead; me.respawnT = keep.respawnT;
  } else {
    me.animT += dt;
    me.fireA = Math.max(0, me.fireA - dt * 5);
    me.strikeA = Math.max(0, me.strikeA - dt / STRIKE_ANIM);
    me.hurtA = Math.max(0, me.hurtA - dt * 4);
    me.blinkT -= dt;
    if (me.blinkT < -0.12) me.blinkT = rand(1.5, 4.5);
  }
  Input.jumpP = Input.dashP = Input.strikeP = false;

  guestAcc += dt;
  if (guestAcc >= 1 / 30) {
    guestAcc = 0;
    if (Net.isOpen()) Net.send({ t: 'in', mv: +inp.mv.toFixed(2), j: !!inp.jump, d: !!inp.dash, k: !!inp.strike, s: !!inp.shoot, ax: +inp.ax.toFixed(2), ay: +inp.ay.toFixed(2) });
  }

  const now = performance.now() / 1000;
  const RT = 0.12;
  if (guestSnapshots.length >= 2) {
    let a = guestSnapshots[0], b = guestSnapshots[guestSnapshots.length - 1];
    for (let i = 0; i < guestSnapshots.length - 1; i++) {
      if (guestSnapshots[i].t <= now - RT && guestSnapshots[i + 1].t >= now - RT) { a = guestSnapshots[i]; b = guestSnapshots[i + 1]; break; }
    }
    const span = Math.max(0.001, b.t - a.t);
    const k = clamp(((now - RT) - a.t) / span, 0, 1);
    interpFighter(fighters[0], a.data.p[0], b.data.p[0], k);
    applyRemoteWorld(b.data);
  }
}

function applyRemoteWorld(data) {
  projectiles = (data.pr || []).map(p => ({ x: p[0], y: p[1], px: p[0], py: p[1], vx: 0, vy: 0, owner: p[2], life: 1 }));
  const old = pickups;
  pickups = (data.pk || []).map(p => ({ x: p[0], y: p[1], t: 0 }));
  for (const np of pickups) {
    const op = old.find(o => o.x === np.x && o.y === np.y);
    if (op) np.t = op.t + 1 / 60;
  }
}

function interpFighter(f, a, b, k) {
  f.x = lerp(a[0], b[0], k); f.y = lerp(a[1], b[1], k);
  f.vx = lerp(a[2], b[2], k); f.vy = lerp(a[3], b[3], k);
  f.face = b[4]; f.aimx = b[5]; f.aimy = b[6];
  f.fireA = (b[7] & 1) ? Math.max(f.fireA, 0.5) : Math.max(0, f.fireA - 0.06);
  f.strikeA = (b[7] & 2) ? Math.max(f.strikeA, 0.4) : Math.max(0, f.strikeA - 0.06);
  f.hurtA = (b[7] & 4) ? 1 : Math.max(0, f.hurtA - 0.1);
  f.dead = !!(b[7] & 8);
  f.deadT = f.dead ? Math.min(f.deadT + 0.016, 3) : 0;
  f.dashT = (b[7] & 16) ? DASH_T * 0.5 : 0;
  f.grounded = !!(b[7] & 32);
  f.hp = b[8]; f.score = b[9];
  if (f.grounded) f.walkPhase += Math.abs(f.vx) * 0.0005;
}

function reconcileOwn() {
  if (!guestSnapshots.length) return;
  const last = guestSnapshots[guestSnapshots.length - 1].data.p[1];
  const me = fighters[1];
  me.hp = last[8]; me.score = last[9];
  const wasDead = me.dead;
  me.dead = !!(last[7] & 8);
  if (me.dead && !wasDead) me.deadT = 0;
  if (!me.dead && wasDead) me.deadT = 0;
  me.deadT = me.dead ? Math.min(me.deadT + 0.016, 3) : 0;
  if (!me.dead) {
    const dx = last[0] - me.x, dy = last[1] - me.y;
    if (Math.abs(dx) > 90 || Math.abs(dy) > 90) { me.x = last[0]; me.y = last[1]; }
    else { me.x += dx * 0.12; me.y += dy * 0.12; }
  }
}

/* ---------- рендер: человек ---------- */
function ik(sx, sy, tx, ty, l1, l2) {
  let dx = tx - sx, dy = ty - sy;
  const dl = Math.hypot(dx, dy) || 1;
  const d = clamp(dl, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.01);
  dx = dx / dl * d; dy = dy / dl * d;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const mx = sx + dx / d * a, my = sy + dy / d * a;
  return { x: mx + (-dy / d) * h, y: my + (dx / d) * h, ex: sx + dx, ey: sy + dy };
}

function computePose(f) {
  const sp = Math.abs(f.vx), run = clamp(sp / MOVE, 0, 1.3);
  const moving = f.grounded && sp > 40;
  const ph = f.walkPhase;
  const breath = Math.sin(f.animT * 2.1) * 1.3;
  const bob = moving ? -Math.abs(Math.sin(ph)) * 3.2 : breath;

  const hip = { x: 0, y: -27 + bob };
  const neck = { x: 2 + run * 3, y: -47 + bob * 0.7 };

  const L1 = 14, L2 = 15;
  const legs = [];
  for (let i = 0; i < 2; i++) {
    let a, bend;
    if (!f.grounded) { a = i ? 0.5 : -0.4; bend = i ? 1.2 : 0.45; }
    else if (moving) {
      const s = Math.sin(ph + i * Math.PI);
      a = s * 0.62; bend = Math.max(0, Math.sin(ph + i * Math.PI + 2.2)) * 0.95;
    } else { a = i ? 0.14 : -0.14; bend = 0.07; }
    const knee = { x: hip.x + Math.sin(a) * L1, y: hip.y + Math.cos(a) * L1 };
    const foot = { x: knee.x + Math.sin(a - bend) * L2, y: knee.y + Math.cos(a - bend) * L2 };
    legs.push({ knee, foot, back: i === 1 });
  }

  const sh = { x: neck.x, y: neck.y + 4 };
  const A1 = 11, A2 = 12;
  const aimA = Math.atan2(f.aimy, f.aimx * f.face);
  const arms = [];

  let rear;
  if (f.fireA > 0.35) {
    const a2 = aimA + 0.45;
    rear = ik(sh.x, sh.y, sh.x + Math.cos(a2) * 19, sh.y + Math.sin(a2) * 19, A1, A2);
  } else if (moving) {
    const sw = Math.sin(ph + Math.PI) * 0.65;
    rear = ik(sh.x, sh.y, sh.x + Math.sin(sw) * 13, sh.y + Math.cos(sw) * 13, A1, A2);
  } else {
    const sway = Math.sin(f.animT * 2.1) * 1.5;
    rear = ik(sh.x, sh.y, sh.x + 3 + sway, sh.y + 20, A1, A2);
  }
  rear.back = true;
  arms.push(rear);

  let front;
  if (f.strikeA > 0) {
    const k = 1 - f.strikeA;
    const sw = lerp(-2.3, 1.15, Math.min(1, k * 1.6));
    front = ik(sh.x, sh.y, sh.x + Math.cos(sw) * 21, sh.y + Math.sin(sw) * 21, A1, A2);
  } else {
    const recoil = f.fireA * 5;
    front = ik(sh.x, sh.y, sh.x + Math.cos(aimA) * (19 - recoil), sh.y + Math.sin(aimA) * (19 - recoil), A1, A2);
  }
  front.back = false;
  arms.push(front);

  const head = { x: neck.x + 1.5 + run * 1.5, y: neck.y - 9 };
  return { hip, neck, sh, legs, arms, head, run, moving };
}

function drawScarf(f) {
  const P = PAL[f.team];
  const pts = f.scarf;
  pts[0].x = f.x + f.face * 1;
  pts[0].y = f.y - 50 + (f.dead ? Math.min(20, f.deadT * 30) : 0);
  const wind = (-f.vx * 0.05 - f.face * 6) / 60 * 12;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    const vx = (p.x - p.px) * 0.86 + wind;
    const vy = (p.y - p.py) * 0.86 + 0.4;
    p.px = p.x; p.py = p.y;
    p.x += vx; p.y += vy;
    const prev = pts[i - 1];
    const dx = p.x - prev.x, dy = p.y - prev.y;
    const d = Math.hypot(dx, dy) || 1;
    p.x = prev.x + dx / d * 7; p.y = prev.y + dy / d * 7;
  }
  ctx.save();
  ctx.strokeStyle = P.body; ctx.lineCap = 'round'; ctx.globalAlpha *= 0.92;
  for (let i = 1; i < pts.length; i++) {
    ctx.lineWidth = 5.5 - i * 0.9;
    ctx.beginPath(); ctx.moveTo(pts[i - 1].x, pts[i - 1].y); ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function shadowFor(f) {
  let best = null;
  for (const p of PLAT) {
    if (f.x + f.w > p.x && f.x < p.x + p.w && p.y >= f.y + f.h - 5) {
      if (best === null || p.y < best) best = p.y;
    }
  }
  return best;
}

function drawFighter(f) {
  const P = PAL[f.team];
  const pose = computePose(f);
  drawScarf(f);

  const gy = shadowFor(f);
  if (gy !== null && !f.dead) {
    const d = clamp(1 - (gy - f.y - f.h) / 260, 0.15, 1);
    ctx.save();
    ctx.globalAlpha = 0.3 * d;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(f.x + f.w / 2, gy - 2, 16 * d + 6, 4 * d + 1.5, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(f.x + f.w / 2, f.y + f.h);
  if (f.dead) {
    ctx.rotate(-f.face * Math.min(1.5, f.deadT * 3.2));
    ctx.globalAlpha *= Math.max(0, 1 - Math.max(0, f.deadT - 1.1));
  }
  if (f.invuln > 0 && !f.dead) ctx.globalAlpha *= (Math.sin(f.animT * 22) > 0 ? 0.45 : 0.9);
  const squash = f.landT > 0 ? f.landT / 0.16 : 0;
  ctx.scale(f.face * (1 + squash * 0.18), 1 - squash * 0.2);

  let tilt = clamp(f.vx / 1300, -0.4, 0.4) * 0.34;
  if (f.dashT > 0) tilt += f.face * 0.42 * (f.dashT / DASH_T);
  if (f.hurtA > 0) tilt -= f.face * 0.26 * f.hurtA;
  ctx.translate(0, -f.h / 2);
  ctx.rotate(clamp(tilt, -0.8, 0.8));
  ctx.translate(0, f.h / 2);

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const leg of pose.legs) {
    ctx.save();
    if (leg.back) ctx.globalAlpha *= 0.75;
    ctx.strokeStyle = P.ink; ctx.lineWidth = leg.back ? 6 : 7;
    ctx.beginPath();
    ctx.moveTo(pose.hip.x, pose.hip.y);
    ctx.lineTo(leg.knee.x, leg.knee.y); ctx.lineTo(leg.foot.x, leg.foot.y);
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(leg.foot.x, leg.foot.y); ctx.lineTo(leg.foot.x + 4.5, leg.foot.y); ctx.stroke();
    ctx.restore();
  }

  ctx.strokeStyle = P.body; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(pose.hip.x, pose.hip.y + 2); ctx.lineTo(pose.neck.x, pose.neck.y); ctx.stroke();
  ctx.strokeStyle = '#f3efe4'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(pose.hip.x - 5, pose.hip.y + 3); ctx.lineTo(pose.hip.x + 5, pose.hip.y + 3); ctx.stroke();

  for (const arm of pose.arms) {
    ctx.save();
    if (arm.back) ctx.globalAlpha *= 0.72;
    ctx.strokeStyle = P.ink; ctx.lineWidth = arm.back ? 5.5 : 6.5;
    ctx.beginPath();
    ctx.moveTo(pose.sh.x, pose.sh.y);
    ctx.lineTo(arm.x, arm.y); ctx.lineTo(arm.ex, arm.ey);
    ctx.stroke();
    ctx.fillStyle = P.skin;
    ctx.beginPath(); ctx.arc(arm.ex, arm.ey, 3.4, 0, TAU); ctx.fill();
    ctx.restore();
  }

  if (f.strikeA > 0.05) {
    ctx.save();
    ctx.globalAlpha *= f.strikeA * 0.5;
    ctx.strokeStyle = '#f3efe4'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(pose.sh.x, pose.sh.y, 26, -1.9, 1.0);
    ctx.stroke();
    ctx.restore();
  }

  if (f.fireA > 0.1) {
    const hand = pose.arms[1];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(hand.ex, hand.ey, 0, hand.ex, hand.ey, 14 * f.fireA + 4);
    g.addColorStop(0, '#fff7e0');
    g.addColorStop(0.4, P.hi);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(hand.ex, hand.ey, 14 * f.fireA + 4, 0, TAU); ctx.fill();
    ctx.restore();
  }

  const hd = pose.head;
  ctx.fillStyle = P.skin;
  ctx.beginPath(); ctx.arc(hd.x, hd.y, 8, 0, TAU); ctx.fill();
  ctx.fillStyle = P.ink;
  ctx.beginPath();
  ctx.arc(hd.x, hd.y, 8.3, Math.PI * 1.02, Math.PI * 2.05);
  ctx.fill();
  ctx.strokeStyle = P.body; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.moveTo(hd.x - 8, hd.y - 2); ctx.lineTo(hd.x + 8, hd.y - 2); ctx.stroke();
  if (f.blinkT > 0) {
    ctx.fillStyle = '#0b0e17';
    ctx.beginPath(); ctx.arc(hd.x + 3.4, hd.y + 0.5, 1.4, 0, TAU); ctx.fill();
  } else {
    ctx.strokeStyle = '#0b0e17'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(hd.x + 2, hd.y + 0.5); ctx.lineTo(hd.x + 5, hd.y + 0.5); ctx.stroke();
  }

  ctx.restore();
}

/* ---------- рендер мира ---------- */
function drawWorld(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a0d16');
  g.addColorStop(1, '#12172a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = '#ffb020';
  for (let i = 0; i < 4; i++) {
    const x = 200 + i * 400 + Math.sin(t * 0.2 + i) * 30;
    ctx.beginPath();
    ctx.moveTo(x, -50); ctx.lineTo(x + 90, -50); ctx.lineTo(x + 330, H + 50); ctx.lineTo(x + 190, H + 50);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = 'rgba(232,230,223,0.045)'; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 100) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 100) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();

  for (const p of PLAT) {
    if (p.h > 100) {
      ctx.fillStyle = '#171c2e';
      ctx.fillRect(p.x, p.y, p.w, p.h);
      continue;
    }
    ctx.fillStyle = '#1b2136';
    ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.fillStyle = '#2a3352';
    ctx.fillRect(p.x, p.y, p.w, 4);
    ctx.fillStyle = 'rgba(255,176,32,0.5)';
    ctx.fillRect(p.x, p.y, p.w, 1.5);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(p.x, p.y + p.h - 5, p.w, 5);
  }

  ctx.save();
  ctx.globalAlpha = 0.07;
  ctx.strokeStyle = '#f3efe4'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(W / 2, 860, 190, Math.PI, TAU); ctx.stroke();
  ctx.beginPath(); ctx.arc(W / 2, 860, 150, Math.PI, TAU); ctx.stroke();
  ctx.restore();
}

function drawPickups(t) {
  for (const p of pickups) {
    const y = p.y + Math.sin(t * 2.4 + p.x) * 5;
    ctx.save();
    ctx.translate(p.x, y);
    ctx.rotate(t * 1.4);
    ctx.globalCompositeOperation = 'lighter';
    const gg = ctx.createRadialGradient(0, 0, 0, 0, 0, 22);
    gg.addColorStop(0, 'rgba(255,176,32,0.55)');
    gg.addColorStop(1, 'rgba(255,176,32,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(-22, -22, 44, 44);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffb020';
    ctx.fillRect(-7, -7, 14, 14);
    ctx.fillStyle = '#0b0e17';
    ctx.fillRect(-2, -5, 4, 10);
    ctx.fillRect(-5, -2, 10, 4);
    ctx.restore();
  }
}

function drawProjectiles() {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of projectiles) {
    const C = PAL[p.owner] || PAL[0];
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 12);
    g.addColorStop(0, '#fff7e0');
    g.addColorStop(0.35, C.hi);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, TAU); ctx.fill();
    const d = Math.hypot(p.vx, p.vy);
    if (d > 1) {
      ctx.strokeStyle = C.hi; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.5;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx / d * 26, p.y - p.vy / d * 26); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

function drawParticles() {
  ctx.save();
  for (const p of particles) {
    const a = clamp(p.life / p.tot, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.col;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.5 + a * 0.5), 0, TAU); ctx.fill();
  }
  ctx.restore();
}

function drawMenuBackdrop(t) {
  drawWorld(t);
  if (Math.random() < 0.35) spawnP(rand(0, W), H + 10, rand(-20, 20), rand(-130, -50), rand(2, 5), rand(1.5, 3.5), Math.random() < 0.5 ? '#ffb020' : '#ff2e4d', -20);
  drawParticles();
}

function render(t) {
  ctx.save();
  ctx.fillStyle = '#070910';
  ctx.fillRect(0, 0, view.cw, view.ch);

  let sx = 0, sy = 0;
  if (shake > 0.1) { sx = rand(-shake, shake); sy = rand(-shake, shake); }
  ctx.translate(view.ox + sx, view.oy + sy);
  ctx.scale(view.s, view.s);

  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();

  if (mode === 'menu') {
    drawMenuBackdrop(t);
  } else {
    drawWorld(t);
    drawPickups(t);
    for (const f of fighters) if (!(f.dead && f.deadT > 2.2)) drawFighter(f);
    drawProjectiles();
    drawParticles();
  }
  ctx.restore();

  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.85);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(4,6,12,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.5;
  for (let x = 0; x < W; x += 256) for (let y = 0; y < H; y += 256) ctx.drawImage(grain, x, y);
  ctx.globalAlpha = 1;

  ctx.restore();
}

/* ---------- HUD ---------- */
function updateHUD() {
  if (!fighters.length) return;
  for (const f of fighters) {
    const bar = document.getElementById('hp' + f.idx);
    if (bar) bar.style.width = (f.hp / HP_MAX * 100) + '%';
    const pips = document.getElementById('pips' + f.idx);
    if (pips) {
      const kids = pips.children;
      for (let i = 0; i < kids.length; i++) kids[i].classList.toggle('on', i < f.score);
    }
  }
  const me = mode === 'guest' ? fighters[1] : fighters[0];
  if (me) {
    setCd('tb-fire', 1 - me.fireT / FIRE_CD);
    setCd('tb-strike', 1 - me.strikeT / STRIKE_CD);
    setCd('tb-dash', 1 - me.dashCd / DASH_CD);
  }
}
function setCd(id, k) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle('cool', k < 1);
}

function popCd(txt) {
  const el = document.getElementById('cd-big');
  el.textContent = txt;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
}

/* ---------- экраны ---------- */
const $ = id => document.getElementById(id);
function showScreen(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.add('hidden');
  if (id) $(id).classList.remove('hidden');
}
function showError(title, msg) {
  mode = 'menu'; matchState = 'idle'; winShown = false;
  $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
  $('err-title').textContent = title;
  $('err-msg').textContent = msg;
  showScreen('scr-err');
}
function showWin(winner) {
  winShown = true;
  $('win-title').textContent = winner === 0 ? 'КАРМИН ВПЕРЁДИ' : 'БИРЮЗА ВПЕРЁДИ';
  $('win-title').style.color = winner === 0 ? '#ff5c73' : '#4dede0';
  $('win-sub').textContent = mode === 'solo'
    ? (winner === 0 ? 'БОТ УНИЧТОЖЕН' : 'БОТ ОКАЗАЛСЯ СИЛЬНЕЕ')
    : (winner === (mode === 'host' ? 0 : 1) ? 'эта победа — твоя' : 'поражение… реванш?');
  $('btn-rematch').textContent = mode === 'guest' ? 'ЖДЁМ ХОСТА…' : 'РЕВАНШ';
  $('btn-rematch').disabled = (mode === 'guest');
  for (let i = 0; i < 40; i++) {
    const col = ['#ffb020', '#ff2e4d', '#23e0c8', '#f3efe4'][i % 4];
    spawnP(rand(W * 0.2, W * 0.8), rand(H * 0.15, H * 0.5), rand(-120, 120), rand(-60, 160), rand(0.8, 1.8), rand(2.5, 5), col, 500);
  }
  showScreen('scr-win');
}
function toMenu() {
  Net.close();
  mode = 'menu'; matchState = 'idle'; winShown = false;
  fighters = []; projectiles = []; particles = []; pickups = [];
  $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
  showScreen('scr-title');
}

/* ---------- кнопки ---------- */
$('btn-howto').onclick = () => showScreen('scr-howto');
$('btn-howto-back').onclick = () => showScreen('scr-title');
$('btn-host-back').onclick = () => showScreen('scr-title');
$('btn-join-back').onclick = () => showScreen('scr-title');
$('btn-err-back').onclick = toMenu;
$('btn-menu2').onclick = toMenu;
$('btn-mute').onclick = () => { $('btn-mute').textContent = SFX.toggle() ? '🔇' : '🔊'; };

$('btn-solo').onclick = () => { mode = 'solo'; startMatch(); showScreen(null); };

$('btn-create').onclick = () => {
  showScreen('scr-host');
  $('host-code').value = ''; $('host-reply').value = '';
  $('host-status').textContent = ''; $('host-status').classList.remove('err');
  $('btn-host-connect').disabled = false;
};
$('btn-gen').onclick = async () => {
  const st = $('host-status');
  st.textContent = 'Генерирую код…'; st.classList.remove('err');
  $('btn-gen').disabled = true;
  try {
    mode = 'host';
    const code = await Net.createHost(connHooks);
    $('host-code').value = code;
    st.textContent = 'Код готов. Отправь другу — и жми «Соединиться», когда пришлёт код-ответ.';
  } catch (e) {
    mode = 'menu';
    st.textContent = 'Ошибка: ' + e.message; st.classList.add('err');
  }
  $('btn-gen').disabled = false;
};
$('btn-copy-host').onclick = () => copyText($('host-code').value, $('btn-copy-host'));
$('btn-host-connect').onclick = async () => {
  const st = $('host-status');
  try {
    st.textContent = 'Соединяюсь…'; st.classList.remove('err');
    await Net.acceptReply($('host-reply').value);
    st.textContent = 'Есть контакт! Ждём открытия канала…';
  } catch (e) {
    st.textContent = 'Ошибка: ' + e.message; st.classList.add('err');
  }
};
$('btn-join').onclick = () => {
  showScreen('scr-join');
  $('join-code').value = ''; $('join-reply').value = '';
  $('join-status').textContent = ''; $('join-status').classList.remove('err');
  $('btn-copy-join').disabled = true;
  $('btn-join-connect').disabled = false;
};
$('btn-join-connect').onclick = async () => {
  const st = $('join-status');
  try {
    st.textContent = 'Устанавливаю канал…'; st.classList.remove('err');
    $('btn-join-connect').disabled = true;
    mode = 'guest';
    const code = await Net.join($('join-code').value, connHooks);
    $('join-reply').value = code;
    $('btn-copy-join').disabled = false;
    st.textContent = 'Готово! Отправь код-ответ хосту — бой начнётся сам.';
  } catch (e) {
    mode = 'menu';
    st.textContent = 'Ошибка: ' + e.message; st.classList.add('err');
    $('btn-join-connect').disabled = false;
  }
};
$('btn-copy-join').onclick = () => copyText($('join-reply').value, $('btn-copy-join'));
$('btn-rematch').onclick = () => {
  if (mode === 'host' || mode === 'solo') {
    if (mode === 'host') Net.send({ t: 'rs' });
    startMatch();
    showScreen(null);
  }
};

function copyText(text, btn) {
  if (!text) return;
  const invite = '⚡ Место в дуэли «ИСКРА» ждёт!\nОткрой игру, выбери «Подключиться по коду» и вставь это:\n\n' + text;
  const done = () => {
    const old = btn.textContent;
    btn.textContent = '✓ СКОПИРОВАНО';
    setTimeout(() => { btn.textContent = old; }, 1600);
  };
  function fallback() {
    const ta = document.createElement('textarea');
    ta.value = invite;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) {}
    ta.remove();
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(invite).then(done).catch(fallback);
  } else fallback();
}

/* ---------- главный цикл ---------- */
let lastT = performance.now() / 1000, acc = 0;
const STEP = 1 / 60;

function loop() {
  requestAnimationFrame(loop);
  const now = performance.now() / 1000;
  let dt = Math.min(0.1, now - lastT);
  lastT = now;

  if (hitstop > 0) { hitstop -= dt; dt *= 0.12; }
  shake = Math.max(0, shake - dt * 40);

  if ((mode === 'host' || mode === 'solo') && fighters.length === 2) {
    acc += dt;
    let n = 0;
    while (acc >= STEP && n < 5) { simulateHost(STEP); acc -= STEP; n++; }
    if (acc > STEP) acc = 0;
  } else if (mode === 'guest' && fighters.length === 2) {
    simulateGuest(dt);
    reconcileOwn();
    if (matchState === 'count') {
      countdown -= dt;
      if (countdown <= 0) matchState = 'play';
    }
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.vy += p.grav * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
  for (const p of projectiles) {
    if (Math.random() < 0.6) spawnP(p.x, p.y, rand(-30, 30), rand(-30, 30), 0.25, 2, (PAL[p.owner] || PAL[0]).hi, 0);
  }

  updateHUD();
  render(now);
}

loop();
