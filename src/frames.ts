/**
 * The engine's frames: named channels (no model format in them) on the call's audio clock, 37.5 a second and
 * a little ahead of now. They are kept here in order and read back at any time between them (in a straight line),
 * so the core can send a pose at its own rate.
 */
import type { BodyState, Pose } from '@arklight/nimbi-kernel';

type Turn3 = { yaw: number; pitch: number; roll: number };

/** One frame's channels, as the engine sends them (arms and shoulders only when it moves the arms). */
export type Channels = {
  head: Turn3;
  body: Turn3;
  gaze: { x: number; y: number };
  eyesClosed: number;
  eyeSmile?: { left: number; right: number };
  mouth: number;
  mouthForm?: number;
  brows?: Record<string, { y: number; angle: number; form: number }>;
  arms?: { left: number; right: number };
  shoulders?: number;
};

/** a and b mixed: k = 0 is a, 1 is b. Numbers in the same places of both are mixed; anything else is a's. */
export function mix<T>(a: T, b: T, k: number): T {
  if (typeof a === 'number' && typeof b === 'number') return (a + (b - a) * k) as T;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(a)) out[key] = mix(v, (b as Record<string, unknown>)[key], k);
    return out as T;
  }
  return a;
}

export class Frames {
  private ts: number[] = [];
  private chs: Channels[] = [];

  get size(): number {
    return this.ts.length;
  }

  /** The time of the last frame (seconds), or -Infinity with none. */
  get last(): number {
    return this.ts.length ? this.ts[this.ts.length - 1]! : -Infinity;
  }

  /** Adds a frame. One at or before the last replaces the frames from its time on (the engine went back). */
  push(t: number, ch: Channels): void {
    if (t <= this.last) {
      const i = this.index(t);
      this.ts.length = i;
      this.chs.length = i;
    }
    this.ts.push(t);
    this.chs.push(ch);
  }

  /** The channels at t: mixed between the frames around it, the first before them, the last after them (held). */
  at(t: number): Channels | null {
    const n = this.ts.length;
    if (n === 0) return null;
    if (t <= this.ts[0]!) return this.chs[0]!;
    if (t >= this.ts[n - 1]!) return this.chs[n - 1]!;
    const i = this.index(t); // ts[i - 1] < t <= ts[i]
    const t0 = this.ts[i - 1]!;
    const t1 = this.ts[i]!;
    return mix(this.chs[i - 1]!, this.chs[i]!, (t - t0) / (t1 - t0));
  }

  /** Forgets the frames before t, keeping the one just before it (to mix from). */
  dropBefore(t: number): void {
    const i = this.index(t) - 1;
    if (i > 0) {
      this.ts.splice(0, i);
      this.chs.splice(0, i);
    }
  }

  /** The first index whose time is t or later. */
  private index(t: number): number {
    let lo = 0;
    let hi = this.ts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ts[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

/** The channels Swing makes larger: the turns of head and body, and the gaze. */
const SWUNG = [
  ['head', 'yaw'],
  ['head', 'pitch'],
  ['head', 'roll'],
  ['body', 'yaw'],
  ['body', 'pitch'],
  ['body', 'roll'],
  ['gaze', 'x'],
  ['gaze', 'y'],
] as const;

/**
 * Makes the slow part of how the turns and the gaze move larger by a gain: where they have been in the last
 * half second or so (a quick mean), away from where they have been lately (a slow mean). Quick moves (a nod)
 * keep their size, so a gain does not make them jerks; a lean she holds is not made larger either. The gain
 * changes slowly, so no jump is seen when it does.
 */
export class Swing {
  private base: number[] | null = null;
  private slow: number[] = [];
  private gain = 1;

  /** baseSec: how slowly the slow mean follows; slowSec: the quick mean's; changeSec: how slowly the gain changes. */
  constructor(
    private readonly baseSec = 4,
    private readonly slowSec = 0.5,
    private readonly changeSec = 0.6,
  ) {}

  /** ch with the gain toward `target`, dt seconds after the last call. */
  apply(ch: Channels, target: number, dt: number): Channels {
    const now = SWUNG.map(([a, b]) => (ch[a] as Record<string, number>)[b]!);
    if (!this.base) {
      this.base = [...now];
      this.slow = [...now];
    }
    const kb = 1 - Math.exp(-dt / this.baseSec);
    const ks = 1 - Math.exp(-dt / this.slowSec);
    const kg = 1 - Math.exp(-dt / this.changeSec);
    this.base = this.base.map((m, i) => m + (now[i]! - m) * kb);
    this.slow = this.slow.map((m, i) => m + (now[i]! - m) * ks);
    this.gain += (target - this.gain) * kg;
    if (Math.abs(this.gain - 1) < 1e-3) return ch;
    const out = { ...ch, head: { ...ch.head }, body: { ...ch.body }, gaze: { ...ch.gaze } };
    SWUNG.forEach(([a, b], i) => {
      (out[a] as Record<string, number>)[b] = now[i]! + (this.slow[i]! - this.base![i]!) * (this.gain - 1);
    });
    return out;
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));
const brow = (b: { y: number; angle: number; form: number } | undefined) => ({ y: clamp(b?.y ?? 0, -1, 1), angle: clamp(b?.angle ?? 0, -1, 1), form: clamp(b?.form ?? 0, -1, 1) });

/** The face's finer parts from the engine, plain while asleep; none of them when the engine sent none. */
function face(ch: Channels, asleep: boolean): Pick<Pose, 'eyeSmile' | 'brows' | 'mouthForm'> {
  const out: Pick<Pose, 'eyeSmile' | 'brows' | 'mouthForm'> = {};
  const k = (v: number) => (asleep ? 0 : v);
  if (ch.eyeSmile) out.eyeSmile = { left: k(clamp(ch.eyeSmile.left, 0, 1)), right: k(clamp(ch.eyeSmile.right, 0, 1)) };
  if (ch.brows) {
    const l = brow(ch.brows.left);
    const r = brow(ch.brows.right);
    out.brows = { left: { y: k(l.y), angle: k(l.angle), form: k(l.form) }, right: { y: k(r.y), angle: k(r.angle), form: k(r.form) } };
  }
  if (typeof ch.mouthForm === 'number') out.mouthForm = k(clamp(ch.mouthForm, -1, 1));
  return out;
}

const turn = (t: Turn3): Pose['head'] => ({ yaw: t.yaw, pitch: t.pitch, roll: t.roll });

/** What the engine does not know, from the core's events. */
export type Situation = {
  state: BodyState;
  listening: boolean;
  speaking: boolean;
  thinking: boolean;
  /** Breathing, 0 to 1 and back. */
  breath: number;
  /** The whole avatar's tilt (degrees, as Pose.whole.roll), turned about her bottom; 0 when not given. */
  wholeRoll?: number;
};

/**
 * A frame's channels as a pose for the body pages. The turns are left as the engine made them (the body page
 * keeps them within the model's limits). Asleep, the eyes are shut and the face plain; away, she is not seen.
 * Brows, the eyes' smile and the mouth's shape go as the engine sends them (left out when it sends none).
 */
export function toPose(ch: Channels, s: Situation): Pose {
  return {
    mouth: s.state === 'asleep' ? 0 : clamp(ch.mouth, 0, 1),
    expressions: {},
    eyesClosed: s.state === 'asleep' ? 1 : clamp(ch.eyesClosed, 0, 1),
    gaze: { x: clamp(ch.gaze.x, -1, 1), y: clamp(ch.gaze.y, -1, 1) },
    ...face(ch, s.state === 'asleep'),
    head: turn(ch.head),
    body: turn(ch.body),
    whole: { x: 0, y: 0, roll: Number.isFinite(s.wholeRoll) ? s.wholeRoll! : 0, pivot: 1 },
    arms: { left: clamp(ch.arms?.left ?? 0, -1, 1), right: clamp(ch.arms?.right ?? 0, -1, 1) },
    shoulders: clamp(ch.shoulders ?? 0, 0, 1),
    breath: clamp(s.breath, 0, 1),
    state: s.state,
    listening: s.listening,
    speaking: s.speaking,
    thinking: s.thinking,
    visible: s.state !== 'away',
    source: 'sway',
  };
}
