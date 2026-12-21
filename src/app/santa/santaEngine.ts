// Santa CCTV composite renderer.
// Everything runs in the browser: the customer's photo never leaves the device.

export type SantaAspect = "16:9" | "9:16";
export type SantaMode = "ir" | "color";
export type SantaScenario = "gift" | "gift_wave";
export type GiftColor = "red" | "green" | "blue" | "gold";

export interface SantaConfig {
  aspect: SantaAspect;
  mode: SantaMode;
  scenario: SantaScenario;
  direction: "ltr" | "rtl";
  floorY: number; // 0..1, where Santa's feet touch the floor
  giftX: number; // 0..1, where the gift is placed
  santaScale: number; // Santa height as a fraction of frame height
  giftColor: GiftColor;
  camLabel: string;
  childName: string;
  startTime: string; // "YYYY-MM-DDTHH:MM"
  endingCaption: boolean;
  watermark: boolean;
}

export const DEFAULT_CONFIG: SantaConfig = {
  aspect: "16:9",
  mode: "ir",
  scenario: "gift_wave",
  direction: "ltr",
  floorY: 0.86,
  giftX: 0.58,
  santaScale: 0.5,
  giftColor: "red",
  camLabel: "거실",
  childName: "",
  startTime: "2026-12-25T02:13",
  endingCaption: true,
  watermark: true,
};

export function frameSize(aspect: SantaAspect) {
  return aspect === "16:9" ? { w: 1280, h: 720 } : { w: 720, h: 1280 };
}

// ---------- small math helpers ----------
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => {
  t = clamp(t);
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
};
type P = { x: number; y: number };

function ik(a: P, target: P, l1: number, l2: number, bend: 1 | -1): P {
  const dx = target.x - a.x;
  const dy = target.y - a.y;
  let d = Math.hypot(dx, dy);
  d = Math.min(d, l1 + l2 - 0.01);
  d = Math.max(d, Math.abs(l1 - l2) + 0.01);
  const base = Math.atan2(dy, dx);
  const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const ang = Math.acos(clamp(cosA, -1, 1));
  const t = base - bend * ang;
  return { x: a.x + l1 * Math.cos(t), y: a.y + l1 * Math.sin(t) };
}

// ---------- palette ----------
const C = {
  red: "#c8102e",
  redLight: "#e23a4f",
  redDark: "#7d0a1c",
  fur: "#f4f2ee",
  furShade: "#cfcac2",
  boot: "#151515",
  belt: "#101010",
  gold: "#d9b54a",
  skin: "#efc39c",
  skinShade: "#d9a37c",
  glove: "#e6e1d8",
  sack: "#7b5230",
  sackDark: "#5a3a1f",
};

const GIFT_COLORS: Record<GiftColor, { box: string; dark: string; ribbon: string }> = {
  red: { box: "#c41e3a", dark: "#8c1328", ribbon: "#f2d35b" },
  green: { box: "#1f7a3e", dark: "#145229", ribbon: "#e8403f" },
  blue: { box: "#2459b8", dark: "#173b7c", ribbon: "#f4f4f4" },
  gold: { box: "#d9a93a", dark: "#a47a1d", ribbon: "#c41e3a" },
};

// ---------- pose ----------
export interface Pose {
  phase: number; // walk cycle phase
  walk: number; // 0..1 walk amount
  crouch: number; // 0..1
  reach: number; // 0..1 near arm reaching to the floor
  wave: number; // 0..1 near arm waving
  waveT: number; // seconds, for wave oscillation
  holdGift: boolean;
  look: number; // 0..1 head turned towards camera
}

const L_THIGH = 20.5;
const L_SHIN = 20.5;
const L_UPPER = 14;
const L_FORE = 13;
const STRIDE = 9;
export const CYCLE_UNITS = 36; // local units travelled per walk cycle
const GIFT_W = 22;
const GIFT_H = 17;

function torsoParams(pose: Pose) {
  const bob = -Math.abs(Math.cos(pose.phase)) * 1.6 * pose.walk;
  const dy = pose.crouch * 15 + bob + 1.2 * pose.walk;
  const lean = pose.crouch * 0.32 + pose.walk * 0.05;
  return { dy, lean };
}

// torso frame (standing coords, hip at (0,-40)) -> santa local coords
function torsoToLocal(p: P, pose: Pose): P {
  const { dy, lean } = torsoParams(pose);
  const ox = p.x;
  const oy = p.y + 40;
  const c = Math.cos(lean);
  const s = Math.sin(lean);
  return { x: ox * c - oy * s, y: ox * s + oy * c - 40 + dy };
}
function localToTorso(p: P, pose: Pose): P {
  const { dy, lean } = torsoParams(pose);
  const x = p.x;
  const y = p.y + 40 - dy;
  const c = Math.cos(-lean);
  const s = Math.sin(-lean);
  return { x: x * c - y * s, y: x * s + y * c - 40 };
}

const REACH_LOCAL: P = { x: 27, y: -GIFT_H - 1 }; // where the hand is when the gift touches the floor

function nearHandTarget(pose: Pose): P {
  const sh = { x: 3, y: -68 };
  // natural swing
  const swing = { x: sh.x + 2 - Math.sin(pose.phase) * 8 * pose.walk, y: sh.y + 25 };
  const fullReach: Pose = { ...pose, crouch: 1, walk: 0 };
  const reachT = localToTorso(REACH_LOCAL, fullReach);
  const waveTarget = { x: sh.x + 21 + Math.sin(pose.waveT * 10) * 4, y: sh.y - 20 + Math.cos(pose.waveT * 10) * 1.5 };
  let h = swing;
  h = { x: lerp(h.x, reachT.x, pose.reach), y: lerp(h.y, reachT.y, pose.reach) };
  h = { x: lerp(h.x, waveTarget.x, pose.wave), y: lerp(h.y, waveTarget.y, pose.wave) };
  return h;
}

function drawGift(ctx: CanvasRenderingContext2D, cx: number, bottomY: number, color: GiftColor, s = 1) {
  const g = GIFT_COLORS[color];
  const w = GIFT_W * s;
  const h = GIFT_H * s;
  const x = cx - w / 2;
  const y = bottomY - h;
  // side face (fake 3D)
  ctx.fillStyle = g.dark;
  ctx.beginPath();
  ctx.moveTo(x + w, y);
  ctx.lineTo(x + w + 4 * s, y - 3 * s);
  ctx.lineTo(x + w + 4 * s, bottomY - 3 * s);
  ctx.lineTo(x + w, bottomY);
  ctx.closePath();
  ctx.fill();
  // top
  ctx.fillStyle = g.box;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 4 * s, y - 3 * s);
  ctx.lineTo(x + w + 4 * s, y - 3 * s);
  ctx.lineTo(x + w, y);
  ctx.closePath();
  ctx.fill();
  // front
  const grd = ctx.createLinearGradient(x, y, x, bottomY);
  grd.addColorStop(0, g.box);
  grd.addColorStop(1, g.dark);
  ctx.fillStyle = grd;
  ctx.fillRect(x, y, w, h);
  // ribbon
  ctx.fillStyle = g.ribbon;
  ctx.fillRect(cx - 1.6 * s, y, 3.2 * s, h);
  ctx.fillRect(x, y + h * 0.42, w, 3 * s);
  // bow
  ctx.beginPath();
  ctx.ellipse(cx - 3.5 * s, y - 2.5 * s, 4 * s, 2.4 * s, -0.5, 0, Math.PI * 2);
  ctx.ellipse(cx + 3.5 * s, y - 2.5 * s, 4 * s, 2.4 * s, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, y - 1.5 * s, 1.8 * s, 0, Math.PI * 2);
  ctx.fill();
}

function limb(ctx: CanvasRenderingContext2D, pts: P[], width: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

function drawLeg(ctx: CanvasRenderingContext2D, hip: P, foot: P, far: boolean) {
  const knee = ik(hip, foot, L_THIGH, L_SHIN, 1);
  const pant = far ? C.redDark : C.red;
  limb(ctx, [hip, knee], 10, pant);
  // shin: upper red, lower boot
  const mid = { x: lerp(knee.x, foot.x, 0.5), y: lerp(knee.y, foot.y, 0.5) };
  limb(ctx, [knee, mid], 9, pant);
  limb(ctx, [mid, { x: foot.x, y: foot.y - 3 }], 9.5, far ? "#0b0b0b" : C.boot);
  // boot cuff fur: a short band across the shin
  const ang = Math.atan2(foot.y - knee.y, foot.x - knee.x);
  ctx.save();
  ctx.translate(mid.x, mid.y);
  ctx.rotate(ang);
  ctx.fillStyle = far ? C.furShade : C.fur;
  ctx.beginPath();
  ctx.roundRect(-1.8, -6, 3.6, 12, 1.5);
  ctx.fill();
  ctx.restore();
  // boot foot
  ctx.fillStyle = far ? "#0b0b0b" : C.boot;
  ctx.beginPath();
  ctx.moveTo(foot.x - 5, foot.y - 7);
  ctx.quadraticCurveTo(foot.x + 4, foot.y - 8, foot.x + 10, foot.y - 3);
  ctx.quadraticCurveTo(foot.x + 12, foot.y, foot.x + 8, foot.y);
  ctx.lineTo(foot.x - 5, foot.y);
  ctx.closePath();
  ctx.fill();
  if (!far) {
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(foot.x - 1, foot.y - 6.5);
    ctx.quadraticCurveTo(foot.x + 5, foot.y - 6.5, foot.x + 9, foot.y - 3);
    ctx.stroke();
  }
}

function drawArm(ctx: CanvasRenderingContext2D, sh: P, hand: P, far: boolean, bend: 1 | -1) {
  const elbow = ik(sh, hand, L_UPPER, L_FORE, bend);
  const col = far ? C.redDark : C.red;
  limb(ctx, [sh, elbow], 9, col);
  const cuff = { x: lerp(elbow.x, hand.x, 0.78), y: lerp(elbow.y, hand.y, 0.78) };
  limb(ctx, [elbow, cuff], 8.5, col);
  limb(ctx, [cuff, { x: lerp(elbow.x, hand.x, 0.86), y: lerp(elbow.y, hand.y, 0.86) }], 10, far ? C.furShade : C.fur);
  ctx.fillStyle = far ? C.furShade : C.glove;
  ctx.beginPath();
  ctx.arc(hand.x, hand.y, 4.3, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draw Santa. Local units: 100 = full height, feet at y=0, facing +x.
 */
export function drawSanta(
  ctx: CanvasRenderingContext2D,
  x: number,
  footY: number,
  height: number,
  facing: 1 | -1,
  pose: Pose,
  giftColor: GiftColor
) {
  const s = height / 100;
  ctx.save();
  ctx.translate(x, footY);
  ctx.scale(facing * s, s);

  const { dy, lean } = torsoParams(pose);
  const hip: P = { x: 0, y: -40 + dy };

  // feet positions
  const nearFootX = Math.sin(pose.phase) * STRIDE * pose.walk;
  const farFootX = -nearFootX;
  const lift = (ph: number) => Math.max(0, Math.cos(ph)) * 4 * pose.walk;
  const crouchSpread = pose.crouch * 5;
  const nearFoot = { x: nearFootX + 2 + crouchSpread, y: -lift(pose.phase) };
  const farFoot = { x: farFootX - 2 - crouchSpread * 0.6, y: -lift(pose.phase + Math.PI) };

  // ---- upper body (torso frame) ----
  const torso = (fn: () => void) => {
    ctx.save();
    ctx.translate(0, dy);
    ctx.translate(0, -40);
    ctx.rotate(lean);
    ctx.translate(0, 40);
    fn();
    ctx.restore();
  };

  // sack (behind everything)
  torso(() => {
    const sway = Math.sin(pose.phase * 2) * 1.2 * pose.walk;
    ctx.save();
    ctx.translate(-20, -55);
    ctx.rotate(0.1 + sway * 0.02);
    const sg = ctx.createRadialGradient(-3, -6, 2, 0, 0, 20);
    sg.addColorStop(0, "#9a6a3e");
    sg.addColorStop(1, C.sackDark);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(8, -17);
    ctx.bezierCurveTo(-6, -20, -16, -8, -15, 4);
    ctx.bezierCurveTo(-14, 16, -2, 20, 8, 16);
    ctx.bezierCurveTo(16, 12, 16, -6, 8, -17);
    ctx.fill();
    // folds
    ctx.strokeStyle = "rgba(40,22,8,0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-8, -6);
    ctx.quadraticCurveTo(-4, 4, -9, 12);
    ctx.moveTo(2, -10);
    ctx.quadraticCurveTo(6, 2, 2, 14);
    ctx.stroke();
    // a gift peeking out of the sack
    ctx.fillStyle = "#2a8a4a";
    ctx.fillRect(2, -24, 8, 7);
    ctx.fillStyle = "#e8c860";
    ctx.fillRect(5.3, -24, 1.6, 7);
    // neck of sack
    ctx.fillStyle = C.sack;
    ctx.beginPath();
    ctx.ellipse(9, -18, 5, 3, 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // far arm holding the sack
  torso(() => {
    drawArm(ctx, { x: -3, y: -69 }, { x: -12, y: -72 }, true, 1);
  });

  // legs
  drawLeg(ctx, { x: hip.x - 2, y: hip.y }, farFoot, true);
  drawLeg(ctx, { x: hip.x + 2, y: hip.y }, nearFoot, false);

  // coat + head
  torso(() => {
    // coat
    const coat = new Path2D();
    coat.moveTo(-9, -73);
    coat.bezierCurveTo(-15, -62, -17, -44, -16, -30);
    coat.lineTo(19, -30);
    coat.bezierCurveTo(22, -40, 23, -50, 18, -60);
    coat.bezierCurveTo(15, -67, 9, -73, 1, -75);
    coat.closePath();
    const cg = ctx.createLinearGradient(-16, 0, 22, 0);
    cg.addColorStop(0, C.redDark);
    cg.addColorStop(0.45, C.red);
    cg.addColorStop(0.8, C.redLight);
    cg.addColorStop(1, C.red);
    ctx.fillStyle = cg;
    ctx.fill(coat);
    // belly highlight
    ctx.save();
    ctx.clip(coat);
    const hg = ctx.createRadialGradient(12, -50, 1, 12, -50, 14);
    hg.addColorStop(0, "rgba(255,120,130,0.35)");
    hg.addColorStop(1, "rgba(255,120,130,0)");
    ctx.fillStyle = hg;
    ctx.fillRect(-20, -80, 50, 60);
    // belt
    ctx.fillStyle = C.belt;
    ctx.fillRect(-20, -50, 45, 6.5);
    ctx.restore();
    // buckle
    ctx.strokeStyle = C.gold;
    ctx.lineWidth = 1.8;
    ctx.strokeRect(14.5, -51.2, 6, 9);
    // hem fur
    ctx.fillStyle = C.fur;
    ctx.beginPath();
    ctx.moveTo(-17, -34);
    ctx.lineTo(20.5, -34);
    ctx.quadraticCurveTo(22, -31, 20.5, -27.5);
    ctx.lineTo(-17, -27.5);
    ctx.quadraticCurveTo(-18.5, -31, -17, -34);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.fillRect(-17, -29.3, 37.5, 1.8);
    // front edge fur
    ctx.strokeStyle = C.fur;
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(19, -33);
    ctx.bezierCurveTo(22, -42, 22, -50, 18, -58);
    ctx.stroke();

    // ---- head ----
    const look = pose.look;
    ctx.save();
    ctx.translate(5, -82);
    ctx.rotate(-0.05 + Math.sin(pose.phase * 2) * 0.015 * pose.walk);
    // face
    ctx.fillStyle = C.skin;
    ctx.beginPath();
    ctx.ellipse(1, 0, 8.6, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    // ear
    ctx.fillStyle = C.skinShade;
    ctx.beginPath();
    ctx.ellipse(-5 + look * 2, 0, 2.2, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    // hair at back
    ctx.fillStyle = C.fur;
    ctx.beginPath();
    ctx.ellipse(-6, 1, 3.5, 6, 0.2, 0, Math.PI * 2);
    ctx.fill();
    // beard
    const bg = ctx.createLinearGradient(0, 0, 0, 26);
    bg.addColorStop(0, C.fur);
    bg.addColorStop(1, "#dcd7cf");
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-5, -1);
    ctx.bezierCurveTo(-7, 10, -2, 20, 5, 25);
    ctx.bezierCurveTo(9, 21, 13, 14, 12.5, 5);
    ctx.bezierCurveTo(12, 2, 10, 1, 8, 2);
    ctx.bezierCurveTo(4, 5, 0, 4, -1, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.08)";
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(2, 8);
    ctx.quadraticCurveTo(4, 15, 4, 21);
    ctx.moveTo(7, 7);
    ctx.quadraticCurveTo(8, 13, 7, 19);
    ctx.stroke();
    // nose & cheek
    ctx.fillStyle = "#e79a86";
    ctx.beginPath();
    ctx.arc(9.6 - look * 1.5, -0.5, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(230,120,110,0.45)";
    ctx.beginPath();
    ctx.arc(5, 1, 2.4, 0, Math.PI * 2);
    ctx.fill();
    // mustache
    ctx.fillStyle = C.fur;
    ctx.beginPath();
    ctx.ellipse(8.8, 2.8, 4.4, 2.1, 0.25, 0, Math.PI * 2);
    ctx.ellipse(4.2 + look * 1.5, 3.1, 3.6, 1.9, -0.25, 0, Math.PI * 2);
    ctx.fill();
    // eye(s)
    ctx.fillStyle = "#2a1a12";
    ctx.beginPath();
    ctx.arc(6.3, -3.2, 1.15, 0, Math.PI * 2);
    if (look > 0.4) ctx.arc(2.4, -3.2, 1.05, 0, Math.PI * 2);
    ctx.fill();
    // eyebrows
    ctx.strokeStyle = C.fur;
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(4.5, -5.6);
    ctx.lineTo(8.5, -5.4);
    if (look > 0.4) {
      ctx.moveTo(0.6, -5.4);
      ctx.lineTo(3.4, -5.6);
    }
    ctx.stroke();
    // hat
    const tipSway = Math.sin(pose.phase) * 1.5 * pose.walk + Math.sin(pose.waveT * 5) * pose.wave;
    ctx.fillStyle = C.red;
    ctx.beginPath();
    ctx.moveTo(-8, -6.5);
    ctx.bezierCurveTo(-6, -18, 6, -21, 9, -6.5);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-6, -10);
    ctx.bezierCurveTo(-4, -20, -10, -22, -15 + tipSway, -16);
    ctx.lineTo(-12 + tipSway, -13);
    ctx.bezierCurveTo(-9, -15, -5, -14, 2, -14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.beginPath();
    ctx.moveTo(-8, -6.5);
    ctx.bezierCurveTo(-7, -12, -4, -16, 0, -17);
    ctx.lineTo(-2, -8);
    ctx.closePath();
    ctx.fill();
    // pompom
    ctx.fillStyle = C.fur;
    ctx.beginPath();
    ctx.arc(-15.5 + tipSway, -14, 3.6, 0, Math.PI * 2);
    ctx.fill();
    // fur band
    ctx.beginPath();
    ctx.moveTo(-9.5, -9);
    ctx.quadraticCurveTo(1, -12.5, 11, -8.5);
    ctx.quadraticCurveTo(12, -6, 11, -4);
    ctx.quadraticCurveTo(1, -7.5, -9.5, -4);
    ctx.quadraticCurveTo(-10.5, -6.5, -9.5, -9);
    ctx.fill();
    ctx.restore();
  });

  // near arm (in front)
  torso(() => {
    const sh = { x: 3, y: -68 };
    const hand = nearHandTarget(pose);
    drawArm(ctx, sh, hand, false, pose.wave > 0.5 ? -1 : 1);
  });

  // held gift, drawn upright in local coords (so it doesn't tilt with the torso)
  if (pose.holdGift) {
    const handLocal = torsoToLocal(nearHandTarget(pose), pose);
    drawGift(ctx, handLocal.x, handLocal.y + GIFT_H + 1, giftColor);
    // fingers over the box top
    ctx.fillStyle = C.glove;
    ctx.beginPath();
    ctx.arc(handLocal.x, handLocal.y, 4.3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

// ---------- timeline ----------
export interface Timeline {
  duration: number;
  mainEnd: number;
  sample: (t: number) => {
    santaX: number | null; // px
    pose: Pose;
    facing: 1 | -1;
    giftPlaced: boolean;
  };
  giftWorldX: number;
}

const WALK_SPEED = 62; // local units / s

export function buildTimeline(cfg: SantaConfig, W: number, H: number): Timeline {
  const santaH = cfg.santaScale * H;
  const s = santaH / 100;
  const facing: 1 | -1 = cfg.direction === "ltr" ? 1 : -1;
  const giftWorldX = cfg.giftX * W;
  // Santa stands so that his hand at full reach is above the gift
  const standX = giftWorldX - facing * REACH_LOCAL.x * s;
  const margin = 40 * s;
  const startX = facing === 1 ? -margin : W + margin;
  const endX = facing === 1 ? W + margin : -margin;

  const tIdle = 1.4;
  const walkIn = Math.abs(standX - startX) / s / WALK_SPEED;
  const tArrive = tIdle + walkIn;
  const settle = 0.35;
  const crouchDur = 0.8;
  const reachDur = 0.9;
  const releaseHold = 0.35;
  const standDur = 0.8;
  const wave = cfg.scenario === "gift_wave" ? 2.6 : 0;
  const tCrouchStart = tArrive + settle;
  const tCrouchEnd = tCrouchStart + crouchDur;
  const tRelease = tCrouchEnd + reachDur;
  const tStandStart = tRelease + releaseHold;
  const tStandEnd = tStandStart + standDur;
  const tWaveEnd = tStandEnd + wave;
  const walkOut = Math.abs(endX - standX) / s / WALK_SPEED;
  const tGone = tWaveEnd + 0.3 + walkOut;
  const mainEnd = tGone + 2.6;
  const duration = mainEnd + (cfg.endingCaption ? 4 : 0);

  const distIn = Math.abs(standX - startX) / s;

  const sample = (t: number) => {
    const pose: Pose = {
      phase: 0,
      walk: 0,
      crouch: 0,
      reach: 0,
      wave: 0,
      waveT: t,
      holdGift: false,
      look: 0,
    };
    let santaX: number | null = null;
    const giftPlaced = t >= tRelease;

    if (t < tIdle) {
      santaX = null;
    } else if (t < tArrive) {
      const k = (t - tIdle) / walkIn;
      // ease out the last steps
      const kk = k < 0.85 ? k : 0.85 + (1 - Math.pow(1 - (k - 0.85) / 0.15, 2)) * 0.15;
      santaX = lerp(startX, standX, kk);
      const dist = Math.abs(santaX - startX) / s;
      pose.phase = (dist / CYCLE_UNITS) * Math.PI * 2;
      pose.walk = k > 0.9 ? (1 - k) / 0.1 : 1;
    } else if (t < tWaveEnd + 0.3) {
      santaX = standX;
      pose.phase = (distIn / CYCLE_UNITS) * Math.PI * 2;
      const c1 = ease((t - tCrouchStart) / crouchDur);
      const c2 = 1 - ease((t - tStandStart) / standDur);
      pose.crouch = t < tStandStart ? c1 : c2;
      const r1 = ease((t - tCrouchStart - 0.2) / (crouchDur + reachDur - 0.2));
      pose.reach = t < tStandStart ? r1 : c2;
      pose.holdGift = t >= tCrouchStart - 0.2 && t < tRelease;
      if (wave > 0) {
        const w1 = ease((t - tStandEnd + 0.2) / 0.5);
        const w2 = 1 - ease((t - tWaveEnd + 0.4) / 0.5);
        pose.wave = Math.min(w1, w2);
        pose.look = pose.wave;
      }
    } else if (t < tGone) {
      const k = (t - tWaveEnd - 0.3) / walkOut;
      santaX = lerp(standX, endX, k);
      const dist = distIn + Math.abs(santaX - standX) / s;
      pose.phase = (dist / CYCLE_UNITS) * Math.PI * 2;
      pose.walk = k < 0.08 ? k / 0.08 : 1;
    }
    return { santaX, pose, facing, giftPlaced };
  };

  return { duration, mainEnd, sample, giftWorldX };
}

// ---------- background ----------
export function drawSampleRoom(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const floorTop = H * 0.62;
  // wall
  const wg = ctx.createLinearGradient(0, 0, 0, floorTop);
  wg.addColorStop(0, "#3d4250");
  wg.addColorStop(1, "#5b6070");
  ctx.fillStyle = wg;
  ctx.fillRect(0, 0, W, floorTop);
  // wainscot
  ctx.fillStyle = "#4a4f5c";
  ctx.fillRect(0, floorTop - H * 0.08, W, H * 0.08);
  ctx.fillStyle = "#6c7180";
  ctx.fillRect(0, floorTop - H * 0.085, W, H * 0.006);
  // floor (wood planks with perspective)
  const fg = ctx.createLinearGradient(0, floorTop, 0, H);
  fg.addColorStop(0, "#6b5236");
  fg.addColorStop(1, "#8a6a45");
  ctx.fillStyle = fg;
  ctx.fillRect(0, floorTop, W, H - floorTop);
  ctx.strokeStyle = "rgba(40,25,12,0.45)";
  ctx.lineWidth = 1.2;
  const vx = W / 2;
  const vy = -H * 0.6;
  for (let i = -14; i <= 14; i++) {
    const bx = W / 2 + i * W * 0.09;
    const k = (floorTop - vy) / (H - vy);
    ctx.beginPath();
    ctx.moveTo(vx + (bx - vx) * k, floorTop);
    ctx.lineTo(bx, H);
    ctx.stroke();
  }
  for (let j = 1; j < 8; j++) {
    const y = floorTop + (H - floorTop) * Math.pow(j / 8, 1.4);
    ctx.strokeStyle = "rgba(40,25,12,0.18)";
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  // rug
  ctx.fillStyle = "#7d2f35";
  ctx.beginPath();
  ctx.ellipse(W * 0.5, floorTop + (H - floorTop) * 0.55, W * 0.3, (H - floorTop) * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#c9a55a";
  ctx.lineWidth = Math.max(2, W * 0.003);
  ctx.beginPath();
  ctx.ellipse(W * 0.5, floorTop + (H - floorTop) * 0.55, W * 0.27, (H - floorTop) * 0.23, 0, 0, Math.PI * 2);
  ctx.stroke();
  // window with moonlight
  const wx = W * 0.62;
  const wy = H * 0.1;
  const ww = W * 0.2;
  const wh = H * 0.3;
  const mg = ctx.createLinearGradient(wx, wy, wx, wy + wh);
  mg.addColorStop(0, "#1b2a4a");
  mg.addColorStop(1, "#3a4f78");
  ctx.fillStyle = mg;
  ctx.fillRect(wx, wy, ww, wh);
  ctx.fillStyle = "#f3f0d8";
  ctx.beginPath();
  ctx.arc(wx + ww * 0.72, wy + wh * 0.28, Math.min(ww, wh) * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#e8eef8";
  for (let i = 0; i < 40; i++) {
    const sx = wx + ((i * 97) % 100) / 100 * ww;
    const sy = wy + ((i * 53) % 100) / 100 * wh;
    ctx.fillRect(sx, sy, 2, 2);
  }
  ctx.strokeStyle = "#d8d4cc";
  ctx.lineWidth = Math.max(4, W * 0.006);
  ctx.strokeRect(wx, wy, ww, wh);
  ctx.beginPath();
  ctx.moveTo(wx + ww / 2, wy);
  ctx.lineTo(wx + ww / 2, wy + wh);
  ctx.moveTo(wx, wy + wh / 2);
  ctx.lineTo(wx + ww, wy + wh / 2);
  ctx.stroke();
  // curtains
  ctx.fillStyle = "#6e3b3f";
  ctx.fillRect(wx - ww * 0.18, wy - H * 0.03, ww * 0.16, wh + H * 0.08);
  ctx.fillRect(wx + ww * 1.02, wy - H * 0.03, ww * 0.16, wh + H * 0.08);
  // sofa
  const sx = W * 0.06;
  const sy = floorTop - H * 0.14;
  const sw = W * 0.3;
  ctx.fillStyle = "#3e5866";
  ctx.fillRect(sx, sy, sw, H * 0.16);
  ctx.fillStyle = "#4d6c7c";
  ctx.fillRect(sx - W * 0.015, sy + H * 0.05, W * 0.035, H * 0.13);
  ctx.fillRect(sx + sw - W * 0.02, sy + H * 0.05, W * 0.035, H * 0.13);
  ctx.fillStyle = "#567888";
  ctx.fillRect(sx + W * 0.02, sy + H * 0.08, sw - W * 0.04, H * 0.06);
  ctx.fillStyle = "#c9b48a";
  ctx.fillRect(sx + W * 0.05, sy + H * 0.02, W * 0.05, H * 0.06);
  // christmas tree
  const tx = W * 0.88;
  const tb = floorTop + H * 0.06;
  const th = H * 0.5;
  ctx.fillStyle = "#4a3020";
  ctx.fillRect(tx - W * 0.012, tb - H * 0.04, W * 0.024, H * 0.05);
  ctx.fillStyle = "#8a2a2a";
  ctx.fillRect(tx - W * 0.03, tb - H * 0.01, W * 0.06, H * 0.04);
  for (let i = 0; i < 4; i++) {
    const ly = tb - H * 0.04 - (th / 4) * i;
    const lw = W * 0.09 * (1 - i * 0.2);
    ctx.fillStyle = i % 2 ? "#1e4a2e" : "#23553a";
    ctx.beginPath();
    ctx.moveTo(tx - lw, ly);
    ctx.lineTo(tx, ly - th * 0.38);
    ctx.lineTo(tx + lw, ly);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = "#f6d55c";
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? H * 0.012 : H * 0.028;
    ctx.lineTo(tx + Math.cos(a) * r, tb - H * 0.04 - th * 0.75 - H * 0.075 + Math.sin(a) * r);
  }
  ctx.fill();
  const bulbs = ["#ffd86b", "#ff6b6b", "#6bd0ff", "#ffffff"];
  for (let i = 0; i < 26; i++) {
    const fy = (i * 37) % 100 / 100;
    const ly = tb - H * 0.06 - fy * th * 0.78;
    const half = W * 0.085 * (1 - fy * 0.85);
    const lx = tx + (((i * 61) % 100) / 100 - 0.5) * 2 * half * 0.85;
    ctx.fillStyle = bulbs[i % bulbs.length];
    ctx.beginPath();
    ctx.arc(lx, ly, Math.max(2, H * 0.005), 0, Math.PI * 2);
    ctx.fill();
  }
  // lamp glow
  const lg = ctx.createRadialGradient(W * 0.88, H * 0.45, 0, W * 0.88, H * 0.45, W * 0.35);
  lg.addColorStop(0, "rgba(255,220,150,0.18)");
  lg.addColorStop(1, "rgba(255,220,150,0)");
  ctx.fillStyle = lg;
  ctx.fillRect(0, 0, W, H);
}

function drawCover(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, W: number, H: number) {
  const iw = (img as HTMLImageElement).naturalWidth || img.width;
  const ih = (img as HTMLImageElement).naturalHeight || img.height;
  const k = Math.max(W / iw, H / ih);
  const dw = iw * k;
  const dh = ih * k;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

// pixel grading
function gradeImage(data: Uint8ClampedArray, mode: SantaMode, isActor: boolean, ambient: number) {
  for (let i = 0; i < data.length; i += 4) {
    if (isActor && data[i + 3] === 0) continue;
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];
    if (mode === "ir") {
      // near-IR: red fabric and skin reflect strongly, so they look bright
      let v = isActor ? 0.38 * r + 0.42 * g + 0.2 * b + 0.25 * r : 0.3 * r + 0.59 * g + 0.11 * b;
      if (isActor) v = v * 0.8 + 16;
      else v = Math.pow(v / 255, 0.85) * 255 * 1.08;
      v = (v - 128) * 1.12 + 128;
      r = v * 0.97;
      g = v;
      b = v * 1.03;
    } else {
      const l = 0.3 * r + 0.59 * g + 0.11 * b;
      const sat = isActor ? 0.8 : 0.78;
      r = l + (r - l) * sat;
      g = l + (g - l) * sat;
      b = l + (b - l) * sat;
      const k = isActor ? ambient : 0.86;
      r = r * k * 1.04 + 4;
      g = g * k * 0.99 + 3;
      b = b * k * 0.9;
    }
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

// ---------- renderer ----------
export class SantaRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  W = 1280;
  H = 720;
  cfg: SantaConfig = { ...DEFAULT_CONFIG };
  photo: HTMLImageElement | null = null;
  private bg: HTMLCanvasElement;
  private actors: HTMLCanvasElement;
  private actorsCtx: CanvasRenderingContext2D;
  private noise: HTMLCanvasElement[] = [];
  private ambient = 0.75;
  private tl: Timeline;
  showGuide = false;
  /** When set, frames come from this (AI-generated) video instead of the drawn Santa. */
  video: HTMLVideoElement | null = null;
  /** Show only the graded room (no Santa) - used as the free preview of the AI product. */
  hideSanta = false;
  private vLow: HTMLCanvasElement | null = null;

  get mainEnd() {
    if (this.video && isFinite(this.video.duration)) return this.video.duration;
    return this.tl.mainEnd;
  }

  private drawVideoFrame() {
    const v = this.video!;
    const lowW = Math.round(this.W * 0.75);
    const lowH = Math.round(this.H * 0.75);
    if (!this.vLow) this.vLow = document.createElement("canvas");
    if (this.vLow.width !== lowW || this.vLow.height !== lowH) {
      this.vLow.width = lowW;
      this.vLow.height = lowH;
    }
    const lc = this.vLow.getContext("2d", { willReadFrequently: true })!;
    const iw = v.videoWidth || lowW;
    const ih = v.videoHeight || lowH;
    const k = Math.max(lowW / iw, lowH / ih);
    lc.drawImage(v, (lowW - iw * k) / 2, (lowH - ih * k) / 2, iw * k, ih * k);
    const id = lc.getImageData(0, 0, lowW, lowH);
    gradeImage(id.data, this.cfg.mode, false, this.ambient);
    lc.putImageData(id, 0, 0);
    const ctx = this.ctx;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.vLow, 0, 0, this.W, this.H);
    const vg = ctx.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.35, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, this.W, this.H);
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.bg = document.createElement("canvas");
    this.actors = document.createElement("canvas");
    this.actorsCtx = this.actors.getContext("2d", { willReadFrequently: true })!;
    for (let n = 0; n < 4; n++) {
      const c = document.createElement("canvas");
      c.width = c.height = 256;
      const x = c.getContext("2d")!;
      const id = x.createImageData(256, 256);
      for (let i = 0; i < id.data.length; i += 4) {
        const v = Math.random() * 255;
        id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
        id.data[i + 3] = 255;
      }
      x.putImageData(id, 0, 0);
      this.noise.push(c);
    }
    this.tl = buildTimeline(this.cfg, this.W, this.H);
    this.rebuild();
  }

  get duration() {
    if (this.video && isFinite(this.video.duration)) return this.video.duration + (this.cfg.endingCaption ? 4 : 0);
    return this.tl.duration;
  }

  setConfig(cfg: SantaConfig) {
    const prev = this.cfg;
    this.cfg = { ...cfg };
    if (prev.aspect !== cfg.aspect || prev.mode !== cfg.mode || this.bg.width === 0) {
      this.rebuild();
    }
    this.tl = buildTimeline(this.cfg, this.W, this.H);
  }

  setPhoto(img: HTMLImageElement | null) {
    this.photo = img;
    this.rebuild();
  }

  private rebuild() {
    const { w, h } = frameSize(this.cfg.aspect);
    this.W = w;
    this.H = h;
    this.canvas.width = w;
    this.canvas.height = h;
    // Background at reduced resolution then upscaled = consistent CCTV softness
    const lowW = Math.round(w * 0.62);
    const lowH = Math.round(h * 0.62);
    const low = document.createElement("canvas");
    low.width = lowW;
    low.height = lowH;
    const lc = low.getContext("2d", { willReadFrequently: true })!;
    if (this.photo) {
      drawCover(lc, this.photo, lowW, lowH);
    } else {
      lc.save();
      lc.scale(lowW / w, lowH / h);
      drawSampleRoom(lc, w, h);
      lc.restore();
    }
    const id = lc.getImageData(0, 0, lowW, lowH);
    // ambient brightness for matching Santa to the room
    let sum = 0;
    for (let i = 0; i < id.data.length; i += 16) sum += 0.3 * id.data[i] + 0.59 * id.data[i + 1] + 0.11 * id.data[i + 2];
    const avg = sum / (id.data.length / 16) / 255;
    this.ambient = clamp(0.55 + avg * 0.6, 0.55, 0.95);
    gradeImage(id.data, this.cfg.mode, false, this.ambient);
    lc.putImageData(id, 0, 0);
    this.bg.width = w;
    this.bg.height = h;
    const bc = this.bg.getContext("2d")!;
    bc.imageSmoothingQuality = "high";
    bc.drawImage(low, 0, 0, w, h);
    // vignette baked in
    const vg = bc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.55)");
    bc.fillStyle = vg;
    bc.fillRect(0, 0, w, h);

    this.actors.width = Math.round(w * 0.55);
    this.actors.height = Math.round(h * 0.55);
    this.tl = buildTimeline(this.cfg, this.W, this.H);
  }

  render(t: number) {
    const { ctx, W, H, cfg } = this;
    const tl = this.tl;
    const st = tl.sample(Math.min(t, tl.mainEnd));
    const santaH = cfg.santaScale * H;
    const floorPx = cfg.floorY * H;
    const giftScale = santaH / 100;

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    const actorsOn = !this.video && !this.hideSanta;
    if (this.video) this.drawVideoFrame();
    else ctx.drawImage(this.bg, 0, 0);

    // shadows (direct, soft)
    const shadow = (cx: number, rw: number) => {
      const g = ctx.createRadialGradient(cx, floorPx, 0, cx, floorPx, rw);
      g.addColorStop(0, "rgba(0,0,0,0.45)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save();
      ctx.translate(cx, floorPx);
      ctx.scale(1, 0.22);
      ctx.translate(-cx, -floorPx);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, floorPx, rw, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    if (actorsOn && st.giftPlaced) shadow(tl.giftWorldX + 2 * giftScale, 17 * giftScale);
    if (actorsOn && st.santaX !== null) shadow(st.santaX + st.facing * 2 * giftScale, 30 * giftScale);

    // actors on low-res layer
    const ac = this.actorsCtx;
    const aw = this.actors.width;
    const ah = this.actors.height;
    const ks = aw / W;
    ac.setTransform(1, 0, 0, 1, 0, 0);
    ac.clearRect(0, 0, aw, ah);
    ac.setTransform(ks, 0, 0, ks, 0, 0);
    let any = false;
    if (actorsOn && st.giftPlaced) {
      ac.save();
      ac.translate(tl.giftWorldX, floorPx);
      ac.scale(giftScale, giftScale);
      drawGift(ac, 0, 0, cfg.giftColor);
      ac.restore();
      any = true;
    }
    if (actorsOn && st.santaX !== null) {
      drawSanta(ac, st.santaX, floorPx, santaH, st.facing, st.pose, cfg.giftColor);
      any = true;
    }
    if (any) {
      ac.setTransform(1, 0, 0, 1, 0, 0);
      const id = ac.getImageData(0, 0, aw, ah);
      gradeImage(id.data, cfg.mode, true, this.ambient);
      ac.putImageData(id, 0, 0);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(this.actors, 0, 0, W, H);
    }

    // sensor noise
    const nz = this.noise[Math.floor(Math.random() * this.noise.length)];
    const pat = ctx.createPattern(nz, "repeat");
    if (pat) {
      ctx.save();
      ctx.globalAlpha = cfg.mode === "ir" ? 0.085 : 0.06;
      ctx.globalCompositeOperation = "overlay";
      ctx.translate(Math.random() * 256, Math.random() * 256);
      ctx.fillStyle = pat;
      ctx.fillRect(-256, -256, W + 512, H + 512);
      ctx.restore();
    }
    // scanlines
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = "#000";
    for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
    ctx.restore();
    // exposure flicker
    const fl = (Math.sin(t * 7.3) + Math.sin(t * 13.1)) * 0.012;
    if (fl > 0) {
      ctx.fillStyle = `rgba(255,255,255,${fl})`;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = `rgba(0,0,0,${-fl})`;
      ctx.fillRect(0, 0, W, H);
    }

    this.drawHud(t);
    if (this.showGuide) this.drawGuide();
    if (cfg.endingCaption && t > this.mainEnd) this.drawEnding(t - this.mainEnd);
    if (cfg.watermark) this.drawWatermark();
    ctx.restore();
  }

  private drawGuide() {
    const { ctx, W, H, cfg } = this;
    const y = cfg.floorY * H;
    ctx.save();
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = "rgba(255,215,0,0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    ctx.setLineDash([]);
    const gx = cfg.giftX * W;
    ctx.fillStyle = "rgba(255,215,0,0.9)";
    ctx.beginPath();
    ctx.arc(gx, y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `bold ${Math.round(Math.min(W, H) * 0.03)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("🎁 선물 위치", gx, y - 16);
    ctx.restore();
  }

  private drawHud(t: number) {
    const { ctx, W, H, cfg } = this;
    const base = Math.min(W, H);
    const fs = Math.round(base * 0.042);
    ctx.save();
    ctx.font = `bold ${fs}px "Courier New", ui-monospace, monospace`;
    ctx.textBaseline = "top";
    ctx.lineWidth = Math.max(2, fs * 0.14);
    ctx.strokeStyle = "rgba(0,0,0,0.75)";
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    const pad = base * 0.035;

    // timestamp
    const start = new Date(cfg.startTime || DEFAULT_CONFIG.startTime);
    const valid = !isNaN(start.getTime());
    const d = new Date((valid ? start.getTime() : Date.now()) + Math.floor(Math.min(t, this.mainEnd) + 17) * 1000);
    const p2 = (n: number) => String(n).padStart(2, "0");
    const wd = ["일", "월", "화", "수", "목", "금", "토"][d.getDay()];
    const ts = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} (${wd}) ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    const tsFs = W > H ? fs : Math.round(fs * 0.85);
    ctx.font = `bold ${tsFs}px "Courier New", ui-monospace, monospace`;
    ctx.strokeText(ts, pad, pad);
    ctx.fillText(ts, pad, pad);

    // REC + cam
    ctx.font = `bold ${fs}px "Courier New", ui-monospace, monospace`;
    ctx.textAlign = "right";
    const cam = "CAM 01";
    ctx.strokeText(cam, W - pad, pad + tsFs * 1.35);
    ctx.fillText(cam, W - pad, pad + tsFs * 1.35);
    if (Math.floor(t * 1.4) % 2 === 0) {
      ctx.fillStyle = "#ff2b2b";
      ctx.beginPath();
      const rw = ctx.measureText("REC").width;
      ctx.arc(W - pad - rw - fs * 0.6, pad + tsFs * 0.5, fs * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = `bold ${tsFs}px "Courier New", ui-monospace, monospace`;
    ctx.strokeText("REC", W - pad, pad);
    ctx.fillText("REC", W - pad, pad);

    // bottom labels
    ctx.textBaseline = "bottom";
    ctx.font = `bold ${Math.round(fs * 0.9)}px "Pretendard", "Apple SD Gothic Neo", sans-serif`;
    ctx.textAlign = "left";
    const label = (cfg.camLabel || "거실").slice(0, 16);
    ctx.strokeText(label, pad, H - pad);
    ctx.fillText(label, pad, H - pad);
    ctx.textAlign = "right";
    ctx.font = `bold ${Math.round(fs * 0.8)}px "Courier New", ui-monospace, monospace`;
    const info = cfg.mode === "ir" ? "IR ON  1080P" : "HDR  1080P";
    ctx.strokeText(info, W - pad, H - pad);
    ctx.fillText(info, W - pad, H - pad);
    ctx.restore();
  }

  private drawEnding(te: number) {
    const { ctx, W, H, cfg } = this;
    const a = clamp(te / 0.8);
    ctx.save();
    ctx.fillStyle = `rgba(5,10,25,${0.72 * a})`;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const base = Math.min(W, H);
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${Math.round(base * 0.075)}px "Pretendard", "Apple SD Gothic Neo", sans-serif`;
    ctx.fillText("🎅 산타 할아버지가 다녀가셨어요!", W / 2, H / 2 - base * 0.06);
    const name = (cfg.childName || "").trim();
    let line2 = "메리 크리스마스! 🎄";
    if (name) {
      const last = name.charCodeAt(name.length - 1);
      const hasBatchim = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0;
      line2 = `${name}${hasBatchim ? "아" : "야"}, 메리 크리스마스! 🎄`;
    }
    ctx.fillStyle = "#ffd66b";
    ctx.font = `700 ${Math.round(base * 0.058)}px "Pretendard", "Apple SD Gothic Neo", sans-serif`;
    ctx.fillText(line2, W / 2, H / 2 + base * 0.06);
    ctx.restore();
  }

  private drawWatermark() {
    const { ctx, W, H } = this;
    const base = Math.min(W, H);
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = "#ffffff";
    ctx.font = `900 ${Math.round(base * 0.07)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-0.35);
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) {
        ctx.fillText("SAMPLE 미리보기", x * base * 0.75 + (y % 2) * base * 0.37, y * base * 0.24);
      }
    }
    ctx.restore();
    ctx.save();
    ctx.fillStyle = "rgba(200,16,46,0.9)";
    const bh = base * 0.075;
    ctx.fillRect(0, H * 0.5 - bh / 2, W, bh);
    ctx.fillStyle = "#fff";
    ctx.font = `800 ${Math.round(bh * 0.48)}px "Pretendard", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("미리보기 · 결제하면 AI가 이 장면에 진짜 산타를 등장시켜요", W / 2, H * 0.5);
    ctx.restore();
  }
}

// ---------- recording ----------
export function pickMime(): { mime: string; ext: string } {
  const cands = [
    { mime: "video/mp4;codecs=avc1.42E01F", ext: "mp4" },
    { mime: "video/mp4;codecs=avc1", ext: "mp4" },
    { mime: "video/mp4", ext: "mp4" },
    { mime: "video/webm;codecs=vp9", ext: "webm" },
    { mime: "video/webm;codecs=vp8", ext: "webm" },
    { mime: "video/webm", ext: "webm" },
  ];
  if (typeof MediaRecorder === "undefined") return { mime: "", ext: "webm" };
  for (const c of cands) if (MediaRecorder.isTypeSupported(c.mime)) return c;
  return { mime: "", ext: "webm" };
}

export function recordVideo(
  renderer: SantaRenderer,
  onProgress: (p: number) => void
): Promise<{ blob: Blob; ext: string }> {
  return new Promise((resolve, reject) => {
    const { mime, ext } = pickMime();
    const canvas = renderer.canvas;
    if (typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      reject(new Error("이 브라우저는 영상 녹화를 지원하지 않아요. 크롬 또는 사파리 최신 버전에서 이용해 주세요."));
      return;
    }
    const stream = canvas.captureStream(30);
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : { videoBitsPerSecond: 8_000_000 });
    } catch (e) {
      reject(e);
      return;
    }
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((tr) => tr.stop());
      const type = rec.mimeType || mime || "video/webm";
      resolve({ blob: new Blob(chunks, { type }), ext: type.includes("mp4") ? "mp4" : ext });
    };
    rec.onerror = (e) => reject((e as unknown as { error?: Error }).error || new Error("녹화 오류"));
    const D = renderer.duration;
    const v = renderer.video;
    const begin = () => {
      renderer.render(0);
      rec.start(250);
      const t0 = performance.now();
      let endedAt = 0;
      const tick = () => {
        let t: number;
        if (v) {
          // follow the real playback clock of the AI video, then the ending caption
          if (v.ended || v.currentTime >= v.duration - 0.03) {
            if (!endedAt) endedAt = performance.now();
            t = v.duration + (performance.now() - endedAt) / 1000;
          } else t = v.currentTime;
        } else t = (performance.now() - t0) / 1000;
        renderer.render(Math.min(t, D));
        onProgress(Math.min(1, t / D));
        if (t < D + 0.15) requestAnimationFrame(tick);
        else rec.stop();
      };
      requestAnimationFrame(tick);
    };
    if (v) {
      v.pause();
      v.muted = true;
      v.loop = false;
      v.currentTime = 0;
      v.play().then(begin, reject);
    } else begin();
  });
}
