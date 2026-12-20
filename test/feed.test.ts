import { describe, expect, it } from 'vitest';
import { Clock, OtherFeed, SelfTrack, type ToEngine } from '../src/index.ts';

const audioOf = (sent: ToEngine[]) => sent.filter((m): m is Extract<ToEngine, { type: 'audio' }> => m.type === 'audio');
const len = (m: { pcm: string }) => Buffer.from(m.pcm, 'base64').length / 4;

describe('the clock', () => {
  it('counts seconds from when the engine was ready', () => {
    expect(new Clock(1000).sec(3500)).toBe(2.5);
  });
});

describe("the owner's voice as one stream", () => {
  it('fills the gaps with silence and puts packets one after another', () => {
    const sent: ToEngine[] = [];
    const f = new OtherFeed((m) => sent.push(m));
    f.audio(new Float32Array(320), 1.02); // started at 1.0: a second of silence first
    const a = audioOf(sent);
    expect(a.map((m) => [m.t, len(m)])).toEqual([
      [0, 16000],
      [1, 320],
    ]);
    expect(f.end).toBe(1.02);
    f.audio(new Float32Array(320), 1.03); // early (jitter): goes on after the last
    f.audio(new Float32Array(320), 1.03); // a burst
    expect(audioOf(sent).slice(2).map((m) => m.t)).toEqual([1.02, 1.04]);
    expect(f.end).toBe(1.06);
  });

  it('drops packets once the stream is well ahead of the clock', () => {
    const sent: ToEngine[] = [];
    const f = new OtherFeed((m) => sent.push(m));
    for (let i = 0; i < 40; i++) f.audio(new Float32Array(320), 0.02); // all at once
    expect(f.end).toBeCloseTo(0.54, 6); // the first past 0.5 ahead of the clock still goes in
  });

  it('silence keeps now moving, a second at a time at most', () => {
    const sent: ToEngine[] = [];
    const f = new OtherFeed((m) => sent.push(m));
    f.silence(2.5);
    expect(audioOf(sent).map(len)).toEqual([16000, 16000, 8000]);
    expect(f.end).toBe(2.5);
  });
});

describe('when she is speaking', () => {
  it('follows her queued sentences and where they were cut', () => {
    const s = new SelfTrack();
    s.add(1, 2);
    s.add(2, 3);
    expect([s.speaking(0.5), s.speaking(1.5), s.speaking(2.5), s.speaking(3)]).toEqual([false, true, true, false]);
    s.cut(2.2);
    expect([s.speaking(2.1), s.speaking(2.5)]).toEqual([true, false]);
  });
});
