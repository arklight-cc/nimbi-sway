import { describe, expect, it } from 'vitest';
import { Frames, mix, toPose, type Channels } from '../src/index.ts';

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
