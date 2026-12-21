import { describe, expect, it } from 'vitest';
import { Frames, mix, Swing, toPose, type Channels } from '../src/index.ts';

const ch = (yaw: number, mouth = 0): Channels => ({ head: { yaw, pitch: 0, roll: 0 }, body: { yaw: 0, pitch: 0, roll: 0 }, gaze: { x: 0, y: 0 }, eyesClosed: 0, mouth });
const awake = { state: 'awake' as const, listening: false, speaking: false, thinking: false, breath: 0.5 };

describe('frames', () => {
  it('mixes between the frames around a time, and holds the ends', () => {
    const f = new Frames();
    expect(f.at(1)).toBeNull();
    f.push(1, ch(0));
    f.push(2, ch(10, 1));
    expect(f.at(0)!.head.yaw).toBe(0);
    expect(f.at(1.25)!.head.yaw).toBe(2.5);
    expect(f.at(1.25)!.mouth).toBe(0.25);
    expect(f.at(5)!.head.yaw).toBe(10);
  });

  it('a frame at or before the last replaces the ones from its time on', () => {
    const f = new Frames();
    for (const t of [1, 2, 3]) f.push(t, ch(t));
    f.push(2, ch(20));
    expect(f.size).toBe(2);
    expect(f.at(2)!.head.yaw).toBe(20);
  });

  it('forgets old frames but keeps the one to mix from', () => {
    const f = new Frames();
    for (const t of [1, 2, 3, 4]) f.push(t, ch(t));
    f.dropBefore(3.5);
    expect(f.size).toBe(2);
    expect(f.at(3.5)!.head.yaw).toBe(3.5);
  });

  it('mixes only what both have', () => {
    expect(mix({ a: 1, b: 'x', c: { d: 0 } }, { a: 3, b: 'y', c: { d: 4 } }, 0.5)).toEqual({ a: 2, b: 'x', c: { d: 2 } });
  });
});

describe('a pose from the channels', () => {
  it('names its source and keeps values in their ranges', () => {
    const p = toPose({ ...ch(40, 1.4), eyesClosed: -0.2, gaze: { x: 2, y: -2 }, arms: { left: 0.3, right: -0.1 }, shoulders: -1 }, awake);
    expect(p.source).toBe('sway');
    expect(p.head.yaw).toBe(40); // the body page keeps turns within limits
    expect(p.mouth).toBe(1);
    expect(p.eyesClosed).toBe(0);
    expect(p.gaze).toEqual({ x: 1, y: -1 });
    expect(p.arms).toEqual({ left: 0.3, right: -0.1 });
    expect(p.shoulders).toBe(0);
    expect(p.visible).toBe(true);
  });

  it('asleep the eyes are shut and the mouth closed; away she is not seen', () => {
    const asleep = toPose(ch(0, 0.8), { ...awake, state: 'asleep' });
    expect([asleep.eyesClosed, asleep.mouth]).toEqual([1, 0]);
    expect(toPose(ch(0), { ...awake, state: 'away' }).visible).toBe(false);
  });
});

describe('swing', () => {
  it('makes slow moves about the slow mean larger, not the lean she holds', () => {
    const s = new Swing(1000, 0.5, 0.0001);
    let out = s.apply(ch(10), 2, 0);
    expect(out.head.yaw).toBe(10);
    // she turns slowly 2 degrees more and stays: once the quick mean has caught up, shown as about 4 more
    for (let i = 0; i < 100; i++) out = s.apply(ch(12), 2, 0.05);
    expect(out.head.yaw).toBeCloseTo(14, 1);
  });

  it('a lean she holds for long stays as it is', () => {
    const s = new Swing(4, 0.5, 0.0001);
    let out = s.apply(ch(10), 2, 0);
    for (let i = 0; i < 1000; i++) out = s.apply(ch(10), 2, 0.05);
    expect(out.head.yaw).toBeCloseTo(10, 3);
  });

  it('a quick nod keeps its size', () => {
    const s = new Swing(1000, 0.5, 0.0001);
    s.apply(ch(0), 2, 0);
    for (let i = 0; i < 10; i++) s.apply(ch(0), 2, 0.05);
    // 20 degrees in 16 ms: shown as little more than 20
    const out = s.apply(ch(20), 2, 0.016);
    expect(out.head.yaw).toBeGreaterThan(20);
    expect(out.head.yaw).toBeLessThan(21);
  });

  it('with a gain of 1 gives the channels as they are', () => {
    const s = new Swing();
    const c = ch(5);
    expect(s.apply(c, 1, 0)).toBe(c);
    expect(s.apply(ch(20), 1, 0.05).head.yaw).toBe(20);
  });

  it('the gain changes slowly', () => {
    const s = new Swing(1000, 0.0001, 0.6);
    s.apply(ch(0), 1, 0);
    const first = s.apply(ch(10), 3, 0.016).head.yaw;
    expect(first).toBeGreaterThan(10);
    expect(first).toBeLessThan(11);
  });
});

describe('whole tilt', () => {
  it('the pose tilts the whole avatar about her bottom when given, else not at all', () => {
    expect(toPose(ch(0), awake).whole).toEqual({ x: 0, y: 0, roll: 0, pivot: 1 });
    expect(toPose(ch(0), { ...awake, wholeRoll: 2.5 }).whole).toEqual({ x: 0, y: 0, roll: 2.5, pivot: 1 });
    expect(toPose(ch(0), { ...awake, wholeRoll: Number.NaN }).whole.roll).toBe(0);
  });
});

describe('face', () => {
  const full = (): Channels => ({ ...ch(0), eyeSmile: { left: 0.4, right: 1.5 }, mouthForm: -2, brows: { left: { y: 0.3, angle: -0.2, form: 0.1 }, right: { y: 2, angle: 0, form: -0.5 } } });

  it('sends brows, the eyes smile and the mouth shape as the engine made them, within their ranges', () => {
    const p = toPose(full(), awake);
    expect(p.eyeSmile).toEqual({ left: 0.4, right: 1 });
    expect(p.mouthForm).toBe(-1);
    expect(p.brows).toEqual({ left: { y: 0.3, angle: -0.2, form: 0.1 }, right: { y: 1, angle: 0, form: -0.5 } });
  });

  it('a plain face while asleep, and none of them when the engine sent none', () => {
    const p = toPose(full(), { ...awake, state: 'asleep' });
    expect(p.mouthForm).toBe(0);
    expect(p.eyeSmile).toEqual({ left: 0, right: 0 });
    expect(p.brows!.right.y).toBe(0);
    const q = toPose(ch(0), awake);
    expect('brows' in q || 'eyeSmile' in q || 'mouthForm' in q).toBe(false);
  });
});
