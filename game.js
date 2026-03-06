// ============================================================
// MARIO KART - Vanilla JS / HTML5 Canvas
// ============================================================
(function () {
'use strict';

// ============================================================
// CONFIG
// ============================================================
const CFG = {
  WORLD_W: 2400, WORLD_H: 1600,
  TRACK_WIDTH: 230,
  NUM_WAYPOINTS: 48,
  MAX_SPEED: 380,
  OFFTRACK_FRICTION: 0.84,
  FIXED_STEP: 1 / 60,
  TOTAL_LAPS: 3,
  ITEM_RESPAWN: 8000,
  MUSHROOM_BOOST: 1.75, MUSHROOM_DURATION: 2.0,
  STAR_BOOST: 1.5,   STAR_DURATION: 5.0,
  SPIN_DURATION: 1.5,
  SHRINK_DURATION: 4.0,
  KART_RADIUS: 18,
  GRAVITY: 700,
};

// ============================================================
// MATH
// ============================================================
function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi))
      inside = !inside;
  }
  return inside;
}
function pointInOBB(px, py, cx, cy, hw, hh, angle) {
  const cos = Math.cos(-angle), sin = Math.sin(-angle);
  const dx = px - cx, dy = py - cy;
  return Math.abs(dx * cos - dy * sin) < hw && Math.abs(dx * sin + dy * cos) < hh;
}
function darken(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(((n >> 16) & 255) * f | 0, 0, 255);
  const g = clamp(((n >> 8) & 255) * f | 0, 0, 255);
  const b = clamp((n & 255) * f | 0, 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ============================================================
// TRACK GENERATION
// ============================================================
const CX = CFG.WORLD_W / 2, CY = CFG.WORLD_H / 2;
const RX = 900, RY = 520;

function generateWaypoints() {
  const N = CFG.NUM_WAYPOINTS, pts = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2;
    const x = CX + RX * Math.cos(t);
    const y = CY + RY * Math.sin(t);
    const angle = Math.atan2(-RY * Math.cos(t), RX * Math.sin(t));
    pts.push({ x, y, angle });
  }
  return pts;
}
const WAYPOINTS = generateWaypoints();

function buildBoundary(offset) {
  return WAYPOINTS.map(wp => {
    const perp = wp.angle + Math.PI / 2;
    return { x: wp.x + Math.cos(perp) * offset, y: wp.y + Math.sin(perp) * offset };
  });
}
const OUTER_POLY = buildBoundary(CFG.TRACK_WIDTH / 2);
const INNER_POLY = buildBoundary(-CFG.TRACK_WIDTH / 2);

// ---- SHORTCUTS ----
// 縦型ショートカット: 内側の島を上から下へ突き抜ける橋 (x=1138〜1262, y=375〜1225)
// 左斜め型ショートカット: 左コーナーを斜めにカット (WP33→WP15付近)
const SHORTCUTS = [
  { cx: CX,  cy: CY,   hw: 62,  hh: 422, angle: 0 },     // 縦断ブリッジ
  { cx: 430, cy: 800,  hw: 55,  hh: 160, angle: 0 },     // 左側ストレート延長
];

function isOnTrack(x, y) {
  if (pointInPoly(x, y, OUTER_POLY) && !pointInPoly(x, y, INNER_POLY)) return true;
  for (const sc of SHORTCUTS) if (pointInOBB(x, y, sc.cx, sc.cy, sc.hw, sc.hh, sc.angle)) return true;
  return false;
}

// ---- JUMP RAMPS ----
// WP[2] right side, WP[22] left side, shortcut entrances
const RAMP_DEFS = [
  // { cx, cy, hw, hh, angle, launchAngle, launchZ }
  { cx: 2060, cy: 1020, hw: 40, hh: 25, angle: -0.5,  launchVz: 340 }, // right curve
  { cx: 330,  cy: 580,  hw: 40, hh: 25, angle: -0.5,  launchVz: 340 }, // left curve
  { cx: 880,  cy: 340,  hw: 35, hh: 22, angle:  0.3,  launchVz: 300 }, // top shortcut left entry
  { cx: 1520, cy: 340,  hw: 35, hh: 22, angle: -0.3,  launchVz: 300 }, // top shortcut right entry
];

// ============================================================
// ITEM BOXES
// ============================================================
const ITEM_BOX_WP = [2, 8, 16, 24, 32, 40, 4, 20];
const itemBoxes = ITEM_BOX_WP.map(idx => ({
  x: WAYPOINTS[idx].x, y: WAYPOINTS[idx].y,
  active: true, respawnAt: 0, angle: 0,
}));

// ============================================================
// PARTICLES
// ============================================================
const particles = [];
function emitP(x, y, vx, vy, color, size, life) {
  if (particles.length > 300) return;
  particles.push({ x, y, vx, vy, color, size, life, maxLife: life });
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
}

// ============================================================
// DROPPED ITEMS
// ============================================================
const droppedItems = [];

function dropBanana(x, y, owner) {
  droppedItems.push({ type: 'banana', x, y, vx: 0, vy: 0, active: true, ownerKart: owner, delay: 0.6 });
}
function fireShell(x, y, angle, owner, type) {
  const spd = type === 'blueshell' ? 580 : 520;
  droppedItems.push({
    type, x, y,
    vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd,
    active: true, ownerKart: owner,
    travelDist: 0, bounced: false, angle,
  });
}
function fireLightning(allKarts, shooter) {
  for (const k of allKarts) {
    if (k === shooter || k.invincible) continue;
    k.shrinkTimer = CFG.SHRINK_DURATION;
    for (let i = 0; i < 6; i++) emitP(k.x, k.y, (Math.random()-0.5)*150, (Math.random()-0.5)*150, '#FFFF00', 5, 0.5);
  }
}

function updateDroppedItems(dt, karts) {
  for (let i = droppedItems.length - 1; i >= 0; i--) {
    const item = droppedItems[i];
    if (!item.active) { droppedItems.splice(i, 1); continue; }
    if (item.delay > 0) { item.delay -= dt; }

    if (item.type === 'shell' || item.type === 'blueshell') {
      let target = null;
      if (item.type === 'blueshell') {
        // Blue shell: find kart in 1st place
        target = karts.slice().sort((a, b) => b.getRaceProgress() - a.getRaceProgress())[0];
        if (target === item.ownerKart) target = null;
      } else {
        target = findShellTarget(item, karts);
      }
      if (target && item.travelDist < 500) {
        const ta = Math.atan2(target.y - item.y, target.x - item.x);
        item.angle += angleDiff(item.angle, ta) * (item.type === 'blueshell' ? 0.12 : 0.07);
        const spd = item.type === 'blueshell' ? 600 : 540;
        item.vx = Math.cos(item.angle) * spd;
        item.vy = Math.sin(item.angle) * spd;
      }
      item.x += item.vx * dt; item.y += item.vy * dt;
      item.travelDist += Math.hypot(item.vx, item.vy) * dt;
      if (!item.bounced && !isOnTrack(item.x, item.y)) {
        item.vx *= -1; item.vy *= -1; item.bounced = true;
      }
      if (item.travelDist > 2000) { item.active = false; continue; }
    }

    // Hit detection
    for (const kart of karts) {
      if (item.delay > 0 && item.ownerKart === kart) continue;
      if (item.ownerKart === kart && item.type !== 'banana') continue;
      if (kart.invincible) continue;
      if (kart.jumpZ > 30 && (item.type === 'banana' || item.type === 'shell')) continue; // jump over
      if (dist(item.x, item.y, kart.x, kart.y) < CFG.KART_RADIUS + 14) {
        kart.spinOut();
        item.active = false;
        if (item.type === 'blueshell') {
          for (let j = 0; j < 16; j++) emitP(item.x, item.y, (Math.random()-0.5)*250, (Math.random()-0.5)*250, '#2196F3', 6+Math.random()*6, 0.6);
        }
        break;
      }
    }
  }
}

function findShellTarget(shell, karts) {
  let best = null, bestProg = -Infinity;
  const ownerProg = shell.ownerKart ? shell.ownerKart.getRaceProgress() : 0;
  for (const k of karts) {
    if (k === shell.ownerKart) continue;
    const prog = k.getRaceProgress();
    if (prog > ownerProg && prog > bestProg) { bestProg = prog; best = k; }
  }
  return best;
}

// ============================================================
// KART BASE
// ============================================================
class Kart {
  constructor(x, y, angle, color, name) {
    this.x = x; this.y = y; this.angle = angle;
    this.vx = 0; this.vy = 0; this.speed = 0;
    this.color = color; this.name = name;
    this.spinTimer = 0;
    this.boostTimer = 0; this.boostMult = 1;
    this.heldItem = null;
    this.lapCount = 0; this.waypointIndex = 0;
    this.rank = 1; this.finished = false; this.finishTime = 0;
    this.crossingCooldown = 0; this.offTrack = false;
    this.passedMidpoint = false;
    // Jump
    this.jumpZ = 0; this.jumpVz = 0; this.onRampCooldown = 0;
    // Status effects
    this.invincible = false; this.invincibleTimer = 0; this.invincibleFlash = 0;
    this.shrinkTimer = 0;
  }

  update(input, dt) {
    // Status effects
    if (this.invincibleTimer > 0) {
      this.invincibleTimer -= dt;
      this.invincible = this.invincibleTimer > 0;
      this.invincibleFlash += dt * 10;
    }
    if (this.shrinkTimer > 0) this.shrinkTimer -= dt;

    if (this.finished) {
      this.vx *= 0.85; this.vy *= 0.85;
      this.x += this.vx * dt; this.y += this.vy * dt;
      return;
    }
    if (this.spinTimer > 0) {
      this.spinTimer -= dt;
      this.angle += 7 * dt;
      this.vx *= 0.85; this.vy *= 0.85;
      this.x += this.vx * dt; this.y += this.vy * dt;
      return;
    }
    if (this.boostTimer > 0) { this.boostTimer -= dt; if (this.boostTimer <= 0) this.boostMult = 1; }

    const shrink = this.shrinkTimer > 0 ? 0.55 : 1;
    const maxSpeed = CFG.MAX_SPEED * this.boostMult * (this.speedMult || 1) * shrink;

    // 4-directional movement
    let targetVx = 0, targetVy = 0;
    if (input.up)    targetVy -= maxSpeed;
    if (input.down)  targetVy += maxSpeed;
    if (input.left)  targetVx -= maxSpeed;
    if (input.right) targetVx += maxSpeed;
    const tlen = Math.hypot(targetVx, targetVy);
    if (tlen > maxSpeed) { targetVx = targetVx / tlen * maxSpeed; targetVy = targetVy / tlen * maxSpeed; }

    const accel = 10;
    this.vx += (targetVx - this.vx) * clamp(accel * dt, 0, 1);
    this.vy += (targetVy - this.vy) * clamp(accel * dt, 0, 1);

    this.offTrack = !isOnTrack(this.x, this.y);
    if (this.offTrack) {
      this.vx *= Math.pow(CFG.OFFTRACK_FRICTION, dt * 60);
      this.vy *= Math.pow(CFG.OFFTRACK_FRICTION, dt * 60);
    }

    const spd = Math.hypot(this.vx, this.vy);
    if (spd > 15) {
      const ta = Math.atan2(this.vy, this.vx);
      this.angle += angleDiff(this.angle, ta) * clamp(dt * 12, 0, 1);
    }
    this.speed = spd;

    // Boost sparks
    if (this.boostTimer > 0 && Math.random() < 0.5) {
      emitP(this.x - Math.cos(this.angle)*16, this.y - Math.sin(this.angle)*16,
        (Math.random()-0.5)*80 - Math.cos(this.angle)*80,
        (Math.random()-0.5)*80 - Math.sin(this.angle)*80,
        this.invincible ? `hsl(${(this.invincibleFlash*30)%360},100%,60%)` : '#00FFFF', 4, 0.3);
    }

    // Wall collision (コース外にいる場合は自由に動いて復帰させる)
    const nx = this.x + this.vx * dt, ny = this.y + this.vy * dt;
    if (this.offTrack) {
      this.x = nx; this.y = ny; // コース外: 壁チェックなしで移動し復帰を優先
    } else if (!isOnTrack(nx, ny)) {
      if (isOnTrack(nx, this.y)) { this.x = nx; this.vy *= -0.3; }
      else if (isOnTrack(this.x, ny)) { this.y = ny; this.vx *= -0.3; }
      else { this.vx *= -0.5; this.vy *= -0.5; this.x += this.vx * dt; this.y += this.vy * dt; }
    } else {
      this.x = nx; this.y = ny;
    }

    // Jump physics
    if (this.onRampCooldown > 0) this.onRampCooldown -= dt;
    if (this.jumpZ > 0 || this.jumpVz > 0) {
      this.jumpVz -= CFG.GRAVITY * dt;
      this.jumpZ += this.jumpVz * dt;
      if (this.jumpZ < 0) { this.jumpZ = 0; this.jumpVz = 0; this.onRampCooldown = 0.4; }
    } else if (this.onRampCooldown <= 0) {
      for (const ramp of RAMP_DEFS) {
        if (pointInOBB(this.x, this.y, ramp.cx, ramp.cy, ramp.hw, ramp.hh, ramp.angle)) {
          this.jumpZ = 1; this.jumpVz = ramp.launchVz;
          this.onRampCooldown = 1.5;
          // Speed boost from ramp
          this.applyBoost(1.2, 0.6);
          for (let i = 0; i < 8; i++) emitP(this.x, this.y, (Math.random()-0.5)*120, -Math.random()*100, '#FFD700', 4, 0.4);
          break;
        }
      }
    }

    // Invincibility ram
    if (this.invincible) {
      for (const k of (this._allKarts || [])) {
        if (k === this || k.invincible) continue;
        if (dist(this.x, this.y, k.x, k.y) < CFG.KART_RADIUS * 2.2) k.spinOut();
      }
    }

    this.updateWaypoint();
    if (this.crossingCooldown > 0) this.crossingCooldown -= dt;
    this.checkFinishLine();

    if (this.offTrack && spd > 40 && Math.random() < 0.3)
      emitP(this.x, this.y, (Math.random()-0.5)*60, (Math.random()-0.5)*60, '#8B6914', 4, 0.3);
  }

  updateWaypoint() {
    for (let step = 1; step <= 3; step++) {
      const next = (this.waypointIndex + step) % CFG.NUM_WAYPOINTS;
      if (dist(this.x, this.y, WAYPOINTS[next].x, WAYPOINTS[next].y) < 170) {
        this.waypointIndex = next;
        const mid = CFG.NUM_WAYPOINTS / 2;
        if (next >= mid - 4 && next <= mid + 4) this.passedMidpoint = true;
      }
    }
  }

  checkFinishLine() {
    if (this.crossingCooldown > 0) return;
    const fw = WAYPOINTS[0];
    if (Math.abs(this.x - fw.x) < 130 && Math.abs(this.y - fw.y) < 130 && this.passedMidpoint) {
      this.lapCount++;
      this.passedMidpoint = false;
      this.crossingCooldown = 2;
      if (this.lapCount >= CFG.TOTAL_LAPS) {
        this.lapCount = CFG.TOTAL_LAPS;
        this.finished = true;
        this.finishTime = performance.now();
      }
    }
  }

  applyBoost(mult, duration) { this.boostMult = mult; this.boostTimer = duration; }

  spinOut() {
    if (this.spinTimer > 0 || this.invincible) return;
    this.spinTimer = CFG.SPIN_DURATION;
    this.heldItem = null;
    for (let i = 0; i < 8; i++) emitP(this.x, this.y, (Math.random()-0.5)*200, (Math.random()-0.5)*200, '#FFD700', 6, 0.6);
  }

  getRaceProgress() { return this.lapCount * CFG.NUM_WAYPOINTS + this.waypointIndex; }

  useItem(allKarts) {
    if (!this.heldItem) return;
    const item = this.heldItem; this.heldItem = null;
    switch (item) {
      case 'mushroom': this.applyBoost(CFG.MUSHROOM_BOOST, CFG.MUSHROOM_DURATION); break;
      case 'banana': { const b = this.angle + Math.PI; dropBanana(this.x + Math.cos(b)*28, this.y + Math.sin(b)*28, this); break; }
      case 'shell':     fireShell(this.x, this.y, this.angle, this, 'shell'); break;
      case 'blueshell': fireShell(this.x, this.y, this.angle, this, 'blueshell'); break;
      case 'star':
        this.invincibleTimer = CFG.STAR_DURATION;
        this.invincible = true;
        this.applyBoost(CFG.STAR_BOOST, CFG.STAR_DURATION);
        break;
      case 'lightning': fireLightning(allKarts, this); break;
    }
  }
}

// ============================================================
// PLAYER KART
// ============================================================
class PlayerKart extends Kart {
  constructor(x, y) {
    super(x, y, 0, '#E53935', 'Mario');
    this.input = { up: false, down: false, left: false, right: false };
  }

  update(keys, allKarts, dt) {
    this._allKarts = allKarts;
    this.input.up    = !!(keys['ArrowUp']    || keys['KeyW']);
    this.input.down  = !!(keys['ArrowDown']  || keys['KeyS']);
    this.input.left  = !!(keys['ArrowLeft']  || keys['KeyA']);
    this.input.right = !!(keys['ArrowRight'] || keys['KeyD']);
    if (keys['Space']) { this.useItem(allKarts); keys['Space'] = false; }
    super.update(this.input, dt);

    const now = performance.now();
    for (const box of itemBoxes) {
      if (!box.active) { if (now >= box.respawnAt) box.active = true; continue; }
      if (!this.heldItem && dist(this.x, this.y, box.x, box.y) < 32) {
        this.heldItem = randomItem(this.rank);
        box.active = false; box.respawnAt = now + CFG.ITEM_RESPAWN;
      }
    }
  }
}

// ============================================================
// AI KART
// ============================================================
const AI_PROFILES = [
  { name: 'Bowser', color: '#795548', speedMult: 1.00, lookahead: 4 },
  { name: 'Peach',  color: '#E91E63', speedMult: 0.96, lookahead: 7 },
  { name: 'Toad',   color: '#2196F3', speedMult: 0.98, lookahead: 5 },
];

class AIKart extends Kart {
  constructor(x, y, angle, profile) {
    super(x, y, angle, profile.color, profile.name);
    this.speedMult = profile.speedMult;
    this.lookahead = profile.lookahead;
    this.itemCooldown = 0;
  }

  update(player, allKarts, dt) {
    this._allKarts = allKarts;

    // Rubber-band
    const gap = player.getRaceProgress() - this.getRaceProgress();
    if (gap > CFG.NUM_WAYPOINTS * 2) this.speedMult = Math.min(this.speedMult + 0.002, 1.15);
    else if (gap < -CFG.NUM_WAYPOINTS) this.speedMult = Math.max(this.speedMult - 0.001, 0.85);

    // Item
    this.itemCooldown -= dt;
    if (this.heldItem && this.itemCooldown <= 0) {
      const d = dist(this.x, this.y, player.x, player.y);
      if (d < 400 || this.heldItem === 'lightning' || this.heldItem === 'blueshell') {
        this.useItem(allKarts);
        this.itemCooldown = 3 + Math.random() * 3;
      }
    }

    // Item box
    const now = performance.now();
    for (const box of itemBoxes) {
      if (!box.active) continue;
      if (!this.heldItem && dist(this.x, this.y, box.x, box.y) < 32) {
        this.heldItem = randomItem(this.rank);
        box.active = false; box.respawnAt = now + CFG.ITEM_RESPAWN;
      }
    }

    // Direct velocity navigation
    const tidx = (this.waypointIndex + this.lookahead) % CFG.NUM_WAYPOINTS;
    const target = WAYPOINTS[tidx];
    const desiredAngle = Math.atan2(target.y - this.y, target.x - this.x);
    const maxSpeed = CFG.MAX_SPEED * this.speedMult * (this.boostMult || 1) * (this.shrinkTimer > 0 ? 0.55 : 1);

    if (this.spinTimer > 0) {
      this.spinTimer -= dt;
      this.angle += 7 * dt;
      this.vx *= 0.85; this.vy *= 0.85;
      this.x += this.vx * dt; this.y += this.vy * dt;
      this.updateWaypoint();
      if (this.crossingCooldown > 0) this.crossingCooldown -= dt;
      this.checkFinishLine();
      return;
    }
    if (this.boostTimer > 0) { this.boostTimer -= dt; if (this.boostTimer <= 0) this.boostMult = 1; }
    if (this.invincibleTimer > 0) { this.invincibleTimer -= dt; this.invincible = this.invincibleTimer > 0; this.invincibleFlash += dt * 10; }
    if (this.shrinkTimer > 0) this.shrinkTimer -= dt;
    if (this.finished) { this.vx *= 0.85; this.vy *= 0.85; this.x += this.vx * dt; this.y += this.vy * dt; return; }

    const tvx = Math.cos(desiredAngle) * maxSpeed, tvy = Math.sin(desiredAngle) * maxSpeed;
    this.vx += (tvx - this.vx) * clamp(9 * dt, 0, 1);
    this.vy += (tvy - this.vy) * clamp(9 * dt, 0, 1);
    this.angle += angleDiff(this.angle, desiredAngle) * clamp(dt * 12, 0, 1);
    this.speed = Math.hypot(this.vx, this.vy);

    this.offTrack = !isOnTrack(this.x, this.y);
    if (this.offTrack) { this.vx *= 0.9; this.vy *= 0.9; }

    const nx = this.x + this.vx * dt, ny = this.y + this.vy * dt;
    if (!isOnTrack(nx, ny)) {
      if (isOnTrack(nx, this.y)) { this.x = nx; this.vy *= -0.3; }
      else if (isOnTrack(this.x, ny)) { this.y = ny; this.vx *= -0.3; }
      else { this.vx = Math.cos(desiredAngle) * maxSpeed * 0.5; this.vy = Math.sin(desiredAngle) * maxSpeed * 0.5; }
    } else { this.x = nx; this.y = ny; }

    // Ramp
    if (this.onRampCooldown > 0) this.onRampCooldown -= dt;
    if (this.jumpZ > 0 || this.jumpVz > 0) {
      this.jumpVz -= CFG.GRAVITY * dt;
      this.jumpZ += this.jumpVz * dt;
      if (this.jumpZ < 0) { this.jumpZ = 0; this.jumpVz = 0; this.onRampCooldown = 0.4; }
    } else if (this.onRampCooldown <= 0) {
      for (const ramp of RAMP_DEFS) {
        if (pointInOBB(this.x, this.y, ramp.cx, ramp.cy, ramp.hw, ramp.hh, ramp.angle)) {
          this.jumpZ = 1; this.jumpVz = ramp.launchVz;
          this.onRampCooldown = 1.5;
          this.applyBoost(1.2, 0.6);
          break;
        }
      }
    }

    this.updateWaypoint();
    if (this.crossingCooldown > 0) this.crossingCooldown -= dt;
    this.checkFinishLine();
  }
}

// ============================================================
// ITEMS
// ============================================================
function randomItem(rank) {
  const r = Math.random();
  if (rank <= 1) {
    if (r < 0.40) return 'banana';
    if (r < 0.60) return 'mushroom';
    if (r < 0.75) return 'shell';
    if (r < 0.88) return 'star';
    return 'lightning';
  } else if (rank === 2) {
    if (r < 0.20) return 'banana';
    if (r < 0.45) return 'mushroom';
    if (r < 0.65) return 'shell';
    if (r < 0.80) return 'star';
    if (r < 0.90) return 'blueshell';
    return 'lightning';
  } else {
    if (r < 0.10) return 'banana';
    if (r < 0.30) return 'mushroom';
    if (r < 0.50) return 'shell';
    if (r < 0.65) return 'star';
    if (r < 0.80) return 'blueshell';
    return 'lightning';
  }
}

// ============================================================
// RACE MANAGER
// ============================================================
const raceState = { phase: 'countdown', countdown: 3, countdownTimer: 0, goTimer: 0 };

function updateRaceManager(dt) {
  if (raceState.phase === 'countdown') {
    raceState.countdownTimer += dt;
    if (raceState.countdownTimer >= 1) {
      raceState.countdownTimer = 0;
      raceState.countdown--;
      if (raceState.countdown < 0) { raceState.goTimer = 1.2; raceState.phase = 'racing'; }
    }
  }
  if (raceState.goTimer > 0) raceState.goTimer -= dt;
}
function updateRanks(karts) {
  karts.slice().sort((a, b) => b.getRaceProgress() - a.getRaceProgress()).forEach((k, i) => k.rank = i + 1);
}
function checkFinish(karts) {
  if (raceState.phase !== 'racing') return;
  if (karts[0].finished) raceState.phase = 'finish';
}

// ============================================================
// CAMERA
// ============================================================
const camera = { x: CX, y: CY,
  update(target, dt) {
    this.x += (target.x - this.x) * clamp(dt * 6, 0, 1);
    this.y += (target.y - this.y) * clamp(dt * 6, 0, 1);
  }
};

// ============================================================
// RENDERER
// ============================================================
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// -- Track --
function drawTrack() {
  // Grass background already done; draw outer ring
  ctx.beginPath();
  ctx.moveTo(OUTER_POLY[0].x, OUTER_POLY[0].y);
  for (let i = 1; i < OUTER_POLY.length; i++) ctx.lineTo(OUTER_POLY[i].x, OUTER_POLY[i].y);
  ctx.closePath();
  ctx.fillStyle = '#3A3A3A';
  ctx.fill();

  // Inner island with elevated look
  ctx.beginPath();
  ctx.moveTo(INNER_POLY[0].x, INNER_POLY[0].y);
  for (let i = 1; i < INNER_POLY.length; i++) ctx.lineTo(INNER_POLY[i].x, INNER_POLY[i].y);
  ctx.closePath();
  ctx.fillStyle = '#2E7D32'; ctx.fill();

  // Inner island top highlight (pseudo-3D raised edge)
  ctx.strokeStyle = '#66BB6A'; ctx.lineWidth = 5;
  ctx.beginPath();
  for (let i = 0; i < INNER_POLY.length; i++) {
    const p = INNER_POLY[i];
    if (p.y < CY) { i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y); }
  }
  ctx.stroke();

  // Shortcuts (bridges)
  for (const sc of SHORTCUTS) {
    ctx.save();
    ctx.translate(sc.cx, sc.cy);
    ctx.rotate(sc.angle);
    // Bridge surface
    const grd = ctx.createLinearGradient(0, -sc.hh, 0, sc.hh);
    grd.addColorStop(0, '#607D8B');
    grd.addColorStop(0.5, '#78909C');
    grd.addColorStop(1, '#455A64');
    ctx.fillStyle = grd;
    ctx.fillRect(-sc.hw, -sc.hh, sc.hw*2, sc.hh*2);
    // Side rails (3D depth)
    ctx.fillStyle = '#37474F';
    ctx.fillRect(-sc.hw, sc.hh - 8, sc.hw*2, 8);
    ctx.fillStyle = '#90A4AE';
    ctx.fillRect(-sc.hw, -sc.hh, sc.hw*2, 6);
    // Arrow markings
    ctx.fillStyle = 'rgba(255,255,100,0.6)';
    ctx.font = 'bold 22px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let ox = -sc.hw + 60; ox < sc.hw; ox += 100) ctx.fillText('▶', ox, 0);
    ctx.restore();
  }

  // Ramps
  for (const ramp of RAMP_DEFS) {
    ctx.save();
    ctx.translate(ramp.cx, ramp.cy);
    ctx.rotate(ramp.angle);
    const rg = ctx.createLinearGradient(-ramp.hw, 0, ramp.hw, 0);
    rg.addColorStop(0, '#8D6E63'); rg.addColorStop(0.5, '#D4A853'); rg.addColorStop(1, '#8D6E63');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.moveTo(-ramp.hw, ramp.hh);
    ctx.lineTo(ramp.hw, ramp.hh);
    ctx.lineTo(ramp.hw, -ramp.hh);
    ctx.lineTo(-ramp.hw, -ramp.hh);
    ctx.closePath();
    ctx.fill();
    // Arrow
    ctx.fillStyle = '#fff'; ctx.font = 'bold 18px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('↑', 0, 0);
    // Front ramp edge (3D depth)
    ctx.fillStyle = '#5D4037';
    ctx.fillRect(-ramp.hw, ramp.hh, ramp.hw*2, 6);
    ctx.restore();
  }

  // Center dashed line
  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  WAYPOINTS.forEach((wp, i) => i === 0 ? ctx.moveTo(wp.x, wp.y) : ctx.lineTo(wp.x, wp.y));
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  // Finish line
  const fw = WAYPOINTS[0];
  const perp = fw.angle + Math.PI / 2;
  const hw = CFG.TRACK_WIDTH / 2;
  for (let s = -hw; s < hw; s += 13) {
    const even = Math.floor((s + hw) / 13) % 2 === 0;
    ctx.fillStyle = even ? '#fff' : '#000';
    ctx.fillRect(fw.x + Math.cos(perp)*s - 3, fw.y + Math.sin(perp)*s - 14, 7, 14);
  }

  // Track outer border (white line) + pseudo-3D curb
  for (let i = 0; i < OUTER_POLY.length; i++) {
    const p = OUTER_POLY[i], n = OUTER_POLY[(i+1)%OUTER_POLY.length];
    const even = i % 4 < 2;
    ctx.strokeStyle = even ? '#E53935' : '#fff';
    ctx.lineWidth = 7; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(n.x, n.y); ctx.stroke();
  }
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath();
  OUTER_POLY.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.closePath(); ctx.stroke();

  // Inner border curbs
  for (let i = 0; i < INNER_POLY.length; i++) {
    const p = INNER_POLY[i], n = INNER_POLY[(i+1)%INNER_POLY.length];
    const even = i % 4 < 2;
    ctx.strokeStyle = even ? '#E53935' : '#fff';
    ctx.lineWidth = 6; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(n.x, n.y); ctx.stroke();
  }

  // Track shadow depth (inner side of outer wall)
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  OUTER_POLY.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.closePath(); ctx.stroke();
}

function drawItemBoxes() {
  for (const box of itemBoxes) {
    if (!box.active) continue;
    box.angle += 0.04;
    const sz = 20;
    ctx.save();
    ctx.translate(box.x, box.y);

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(-sz - 2, 6, (sz+2)*2, 8);

    ctx.rotate(box.angle);
    // Faces (pseudo-3D cube)
    ctx.fillStyle = '#B8860B'; // bottom face
    ctx.fillRect(-sz, -sz + 10, sz*2, sz*2);
    ctx.fillStyle = '#FFD700'; // top face
    ctx.fillRect(-sz, -sz, sz*2, sz*2);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.strokeRect(-sz, -sz, sz*2, sz*2);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 22px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, -1);
    ctx.restore();
  }
}

function drawDroppedItems() {
  for (const item of droppedItems) {
    if (!item.active) continue;
    ctx.save();
    ctx.translate(item.x, item.y);
    if (item.type === 'banana') {
      ctx.fillStyle = '#FFD600';
      ctx.beginPath(); ctx.ellipse(0, 0, 11, 7, 0.4, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = '#5D4037';
      ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI*2); ctx.fill();
      // 3D shadow
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(2, 8, 10, 4, 0, 0, Math.PI*2); ctx.fill();
    } else if (item.type === 'shell' || item.type === 'blueshell') {
      const col = item.type === 'blueshell' ? '#1565C0' : '#C62828';
      const col2 = item.type === 'blueshell' ? '#2196F3' : '#F44336';
      ctx.rotate(item.angle || 0);
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 4, 10, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = col2; ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI*2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.stroke();
      if (item.type === 'blueshell') {
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath(); ctx.arc(-3, -3, 4, 0, Math.PI*2); ctx.fill();
      }
    }
    ctx.restore();
  }
}

function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = p.life / p.maxLife;
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (p.life/p.maxLife), 0, Math.PI*2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Pseudo-3D kart drawing
function drawKart(kart) {
  const jumpOffsetY = -kart.jumpZ * 0.45;
  const shrink = kart.shrinkTimer > 0 ? 0.6 : 1.0;
  const w = 30 * shrink, h = 20 * shrink;

  // --- Ground shadow (stays at y=0) ---
  ctx.save();
  ctx.translate(kart.x, kart.y);
  ctx.rotate(kart.angle);
  const shadowAlpha = Math.max(0.05, 0.35 - kart.jumpZ * 0.001);
  const shadowScale = 1 + kart.jumpZ * 0.002;
  ctx.fillStyle = `rgba(0,0,0,${shadowAlpha})`;
  ctx.beginPath();
  ctx.ellipse(2, 5, w * 0.75 * shadowScale, h * 0.45 * shadowScale, 0, 0, Math.PI*2);
  ctx.fill();
  ctx.restore();

  // --- Kart body (elevated by jump) ---
  if (kart.invincible) {
    const hue = (kart.invincibleFlash * 30) % 360;
    ctx.save();
    ctx.translate(kart.x, kart.y + jumpOffsetY);
    ctx.rotate(kart.angle);
    ctx.scale(shrink, shrink);
    ctx.shadowColor = `hsl(${hue},100%,60%)`;
    ctx.shadowBlur = 14;
    ctx.restore();
  }

  ctx.save();
  ctx.translate(kart.x, kart.y + jumpOffsetY);
  ctx.rotate(kart.angle);
  ctx.scale(shrink, shrink);

  const col = kart.color;
  const colDark = darken(col, 0.55);
  const colDarker = darken(col, 0.35);

  // Wheels (back layer)
  ctx.fillStyle = '#111';
  const wheels = [[-w/2-5, -h/2-1, 9, 7], [w/2-4, -h/2-1, 9, 7],
                  [-w/2-5, h/2-5, 9, 7],  [w/2-4, h/2-5, 9, 7]];
  for (const [wx, wy, ww, wh] of wheels) {
    ctx.fillRect(wx, wy, ww, wh);
    // Wheel shine
    ctx.fillStyle = '#444'; ctx.fillRect(wx+2, wy+1, 3, 2); ctx.fillStyle = '#111';
  }

  // Side panel (3D bottom face)
  ctx.fillStyle = colDarker;
  ctx.beginPath();
  ctx.moveTo(-w/2, h/2);
  ctx.lineTo(w/2, h/2);
  ctx.lineTo(w/2, h/2 + 7);
  ctx.lineTo(-w/2, h/2 + 7);
  ctx.closePath();
  ctx.fill();

  // Right side face
  ctx.fillStyle = colDark;
  ctx.beginPath();
  ctx.moveTo(w/2, -h/2);
  ctx.lineTo(w/2 + 5, -h/2 + 4);
  ctx.lineTo(w/2 + 5, h/2 + 4);
  ctx.lineTo(w/2, h/2);
  ctx.closePath();
  ctx.fill();

  // Main body (top face)
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.roundRect(-w/2, -h/2, w, h, 4);
  ctx.fill();

  // Hood highlight
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath();
  ctx.moveTo(-w/2+4, -h/2+3);
  ctx.lineTo(w/2-4, -h/2+3);
  ctx.lineTo(w/2-8, -h/4);
  ctx.lineTo(-w/2+4, -h/4);
  ctx.closePath();
  ctx.fill();

  // Windshield
  ctx.fillStyle = 'rgba(150,220,255,0.75)';
  ctx.fillRect(2, -h/2+3, w/2-6, h/2-2);

  // Roll cage bar
  ctx.strokeStyle = darken(col, 0.45); ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-w/2+5, -h/2); ctx.lineTo(-w/2+5, h/2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(w/2-5, -h/2); ctx.lineTo(w/2-5, h/2); ctx.stroke();

  // Headlights
  ctx.fillStyle = '#FFFDE7';
  ctx.fillRect(w/2-3, -h/2+2, 4, 4);
  ctx.fillRect(w/2-3, h/2-6, 4, 4);

  // Spin stars
  if (kart.spinTimer > 0) {
    ctx.rotate(performance.now() * 0.012);
    ctx.fillStyle = '#FFD700';
    for (let i = 0; i < 5; i++) {
      const a = (i/5)*Math.PI*2;
      ctx.beginPath(); ctx.arc(Math.cos(a)*26, Math.sin(a)*26, 5, 0, Math.PI*2); ctx.fill();
    }
  }

  // Boost flames
  if (kart.boostTimer > 0) {
    const flames = ['#FF5722','#FF9800','#FFEB3B'];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = flames[i];
      const fl = 10 + Math.random()*14;
      ctx.beginPath();
      ctx.moveTo(-w/2 - fl - i*4, (i-1)*5);
      ctx.lineTo(-w/2, -5+i*4);
      ctx.lineTo(-w/2, 5-i*4);
      ctx.closePath(); ctx.fill();
    }
  }

  // Invincible star glow
  if (kart.invincible) {
    const hue = (kart.invincibleFlash * 30) % 360;
    ctx.strokeStyle = `hsla(${hue},100%,60%,0.8)`;
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(-w/2-3, -h/2-3, w+6, h+6, 6); ctx.stroke();
  }

  // Shrink indicator
  if (kart.shrinkTimer > 0) {
    ctx.fillStyle = 'rgba(255,255,0,0.6)';
    ctx.font = 'bold 16px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('⚡', 0, -h/2 - 10);
  }

  ctx.restore();

  // Name label (not affected by jump scale)
  ctx.fillStyle = kart.invincible ? `hsl(${(kart.invincibleFlash*30)%360},100%,70%)` : '#fff';
  ctx.font = `bold ${Math.round(11*shrink)}px Arial`;
  ctx.textAlign = 'center';
  ctx.fillText(kart.name, kart.x, kart.y + jumpOffsetY - 26 * shrink);
}

// ============================================================
// HUD
// ============================================================
const RANK_LABELS = ['1ST','2ND','3RD','4TH'];
const RANK_COLORS = ['#FFD700','#C0C0C0','#CD7F32','#ffffff'];

function drawHUD(player, allKarts) {
  // Lap counter
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.beginPath(); ctx.roundRect(10, 10, 150, 55, 8); ctx.fill();
  ctx.fillStyle = '#aaa'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'left';
  ctx.fillText('LAP', 24, 32);
  ctx.fillStyle = '#FFD700'; ctx.font = 'bold 30px Arial';
  ctx.fillText(`${Math.min(player.lapCount, CFG.TOTAL_LAPS)} / ${CFG.TOTAL_LAPS}`, 60, 50);

  // Speed bar
  const spd = Math.round(player.speed);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath(); ctx.roundRect(10, 72, 150, 28, 5); ctx.fill();
  const sbar = clamp(player.speed / CFG.MAX_SPEED, 0, 1);
  const sbcol = player.boostTimer > 0 ? '#00FFFF' : (player.invincible ? '#FFD700' : '#4CAF50');
  ctx.fillStyle = sbcol;
  ctx.beginPath(); ctx.roundRect(12, 74, 146 * sbar, 24, 3); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center';
  ctx.fillText(`${spd} km/h`, 85, 90);

  // Rank badge
  const rankIdx = player.rank - 1;
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.beginPath(); ctx.roundRect(canvas.width/2 - 65, 10, 130, 60, 8); ctx.fill();
  ctx.fillStyle = RANK_COLORS[rankIdx] || '#fff';
  ctx.font = 'bold 40px Arial Black'; ctx.textAlign = 'center';
  ctx.fillText(RANK_LABELS[rankIdx] || '?', canvas.width/2, 56);

  // Item box
  if (player.heldItem) {
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.beginPath(); ctx.roundRect(10, canvas.height - 85, 76, 76, 10); ctx.fill();
    ctx.strokeStyle = '#FFD700'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(10, canvas.height - 85, 76, 76, 10); ctx.stroke();
    const icons = { banana:'🍌', shell:'🔴', mushroom:'🍄', star:'⭐', blueshell:'💙', lightning:'⚡' };
    ctx.font = '38px Arial'; ctx.textAlign = 'center';
    ctx.fillText(icons[player.heldItem]||'?', 48, canvas.height - 30);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Arial';
    ctx.fillText('SPACE', 48, canvas.height - 14);
  }

  drawMinimap(allKarts, player);
}

function drawMinimap(karts, player) {
  const mx = canvas.width - 175, my = canvas.height - 125;
  const mw = 165, mh = 115;
  const sx = mw / CFG.WORLD_W, sy = mh / CFG.WORLD_H;

  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.beginPath(); ctx.roundRect(mx-5, my-5, mw+10, mh+10, 7); ctx.fill();

  ctx.strokeStyle = '#666'; ctx.lineWidth = 4;
  ctx.beginPath();
  OUTER_POLY.forEach((p,i) => i===0 ? ctx.moveTo(mx+p.x*sx, my+p.y*sy) : ctx.lineTo(mx+p.x*sx, my+p.y*sy));
  ctx.closePath(); ctx.stroke();

  ctx.strokeStyle = '#444'; ctx.lineWidth = 2;
  ctx.beginPath();
  INNER_POLY.forEach((p,i) => i===0 ? ctx.moveTo(mx+p.x*sx, my+p.y*sy) : ctx.lineTo(mx+p.x*sx, my+p.y*sy));
  ctx.closePath(); ctx.stroke();

  for (const sc of SHORTCUTS) {
    ctx.fillStyle = '#607D8B';
    ctx.fillRect(mx+(sc.cx-sc.hw)*sx, my+(sc.cy-sc.hh)*sy, sc.hw*2*sx, sc.hh*2*sy);
  }

  for (const k of karts) {
    const isPlayer = k === player;
    ctx.fillStyle = k.invincible ? `hsl(${(k.invincibleFlash*30)%360},100%,60%)` : (isPlayer ? '#fff' : k.color);
    ctx.beginPath(); ctx.arc(mx+k.x*sx, my+k.y*sy, isPlayer ? 5 : 4, 0, Math.PI*2); ctx.fill();
    if (isPlayer) { ctx.strokeStyle = '#FFD700'; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
}

function drawCountdown() {
  if (raceState.phase === 'countdown') {
    const num = raceState.countdown > 0 ? raceState.countdown : '!';
    const scale = 1 + raceState.countdownTimer * 0.45;
    ctx.save(); ctx.translate(canvas.width/2, canvas.height/2); ctx.scale(scale, scale);
    ctx.fillStyle = raceState.countdown > 0 ? '#FF5722' : '#4CAF50';
    ctx.font = 'bold 120px Arial Black'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#000'; ctx.lineWidth = 8;
    ctx.strokeText(String(num), 0, 0); ctx.fillText(String(num), 0, 0);
    ctx.restore();
  } else if (raceState.goTimer > 0) {
    const scale = 1 + (1.2 - raceState.goTimer) * 0.3;
    ctx.save(); ctx.translate(canvas.width/2, canvas.height/2); ctx.scale(scale, scale);
    ctx.globalAlpha = raceState.goTimer / 1.2;
    ctx.fillStyle = '#4CAF50'; ctx.font = 'bold 100px Arial Black'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#000'; ctx.lineWidth = 8;
    ctx.strokeText('GO!', 0, 0); ctx.fillText('GO!', 0, 0);
    ctx.restore(); ctx.globalAlpha = 1;
  }
}

function drawFinishScreen(allKarts) {
  ctx.fillStyle = 'rgba(0,0,0,0.78)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#FFD700'; ctx.font = 'bold 64px Arial Black'; ctx.textAlign = 'center';
  ctx.fillText('FINISH!', canvas.width/2, 140);
  const sorted = [...allKarts].sort((a,b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1; if (b.finished) return 1;
    return b.getRaceProgress() - a.getRaceProgress();
  });
  ctx.font = 'bold 32px Arial';
  sorted.forEach((k, i) => {
    ctx.fillStyle = i === 0 ? '#FFD700' : '#fff';
    ctx.fillText(`${RANK_LABELS[i]}  ${k.name}${k instanceof PlayerKart ? ' ← YOU' : ''}`, canvas.width/2, 230 + i*65);
  });
  ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = '20px Arial';
  ctx.fillText('ページを更新してもう一度プレイ', canvas.width/2, 510);
}

// ============================================================
// INIT KARTS
// ============================================================
const startWP = WAYPOINTS[0];
const startAngle = startWP.angle;
const startPerp = startAngle + Math.PI / 2;

function startPos(lane) {
  const back = -55 * Math.floor(lane / 2);
  const side = (lane % 2 === 0 ? 1 : -1) * 48;
  return {
    x: startWP.x + Math.cos(startPerp)*side + Math.cos(startAngle)*back,
    y: startWP.y + Math.sin(startPerp)*side + Math.sin(startAngle)*back,
  };
}

const player = new PlayerKart(startPos(0).x, startPos(0).y);
player.angle = startAngle;
const aiKarts = AI_PROFILES.map((p, i) => {
  const pos = startPos(i + 1);
  const k = new AIKart(pos.x, pos.y, startAngle, p);
  return k;
});
const allKarts = [player, ...aiKarts];

// ============================================================
// INPUT
// ============================================================
const keys = {};
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

// ============================================================
// GAME LOOP
// ============================================================
let lastTime = performance.now(), accumulator = 0;
const FIXED = CFG.FIXED_STEP;

function loop(now) {
  requestAnimationFrame(loop);
  let dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  accumulator += dt;
  while (accumulator >= FIXED) { tick(FIXED); accumulator -= FIXED; }
  render(now);
}

function tick(dt) {
  updateRaceManager(dt);
  if (raceState.phase !== 'racing') return;
  player.update(keys, allKarts, dt);
  for (const ai of aiKarts) ai.update(player, allKarts, dt);
  updateDroppedItems(dt, allKarts);
  updateParticles(dt);
  updateRanks(allKarts);
  checkFinish(allKarts);
}

function render(_now) {
  ctx.fillStyle = '#388E3C';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  camera.update(player, 1/60);
  ctx.translate(canvas.width/2 - camera.x, canvas.height/2 - camera.y);

  drawTrack();
  drawItemBoxes();
  drawDroppedItems();
  drawParticles();

  const sortedKarts = [...allKarts].sort((a, b) => (a.y - a.jumpZ*0.45) - (b.y - b.jumpZ*0.45));
  for (const k of sortedKarts) drawKart(k);

  ctx.restore();

  drawHUD(player, allKarts);
  drawCountdown();
  if (raceState.phase === 'finish') drawFinishScreen(allKarts);
}

camera.x = player.x; camera.y = player.y;
requestAnimationFrame(loop);

})();
