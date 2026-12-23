/**
 * What goes to the engine, on one clock: the call's audio time in seconds from when the engine was ready
 * (performance.now() based, so the core's event times map onto it).
 */

export const RATE = 16_000;

/** The engine's lines (one JSON object each). pcm: base64 float32 little-endian, 16 kHz mono. */
export type ToEngine =
  | { type: 'audio'; stream: 'self' | 'other'; t: number; pcm: string }
  | { type: 'vad'; stream: 'self' | 'other'; t: number; on: boolean }
  | { type: 'tag'; t: number; end: number; tag: string; w: number }
  | { type: 'cut'; stream: 'self'; t: number }
  | { type: 'tick'; t: number }
  | { type: 'reset' }
  | { type: 'stop' };

export const pcm = (samples: Float32Array): string => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64');

/** performance.now() (ms) as the engine's time (s). */
export class Clock {
  constructor(readonly startedAt: number) {}
  sec(at: number): number {
    return Math.round(((at - this.startedAt) / 1000) * 1e6) / 1e6;
  }
}

/**
 * The other voice as one unbroken stream: the engine takes the end of each piece as now, so the gaps between
 * packets (nobody speaking) are filled with silence, and packets that come close together (jitter, a burst)
 * go on one after another. Once the stream is more than `aheadSec` past the clock, packets are dropped (the
 * voice would land later and later).
 */
export class OtherFeed {
  /** Where the stream has reached (seconds). */
  end = 0;

  constructor(
    private readonly send: (m: ToEngine) => void,
    private readonly gapSec = 0.04,
    private readonly aheadSec = 0.5,
  ) {}

  /** A piece of voice that ended at t (seconds; when it came). */
  audio(samples: Float32Array, t: number): void {
    const start = t - samples.length / RATE;
    if (start > this.end + this.gapSec) this.silence(start);
    else if (this.end > t + this.aheadSec) return;
    this.put(samples);
  }

  /** Nothing came: silence up to t, so now keeps moving. */
  silence(t: number): void {
    let n = Math.round((t - this.end) * RATE);
    // at most a second at a time
    while (n > 0) {
      const k = Math.min(n, RATE);
      this.put(new Float32Array(k));
      n -= k;
    }
  }

  private put(samples: Float32Array): void {
    this.send({ type: 'audio', stream: 'other', t: this.end, pcm: pcm(samples) });
    this.end = Math.round((this.end + samples.length / RATE) * 1e6) / 1e6;
  }
}

/** Her queued sentences (start and end, seconds), to tell whether she is speaking at a time. */
export class SelfTrack {
  private spans: { from: number; to: number }[] = [];

  add(from: number, to: number): void {
    this.spans.push({ from, to });
  }

  /** Nothing of hers plays from t on. */
  cut(t: number): void {
    this.spans = this.spans.filter((s) => s.from < t).map((s) => ({ from: s.from, to: Math.min(s.to, t) }));
  }

  speaking(t: number): boolean {
    this.spans = this.spans.filter((s) => s.to > t - 1);
    return this.spans.some((s) => s.from <= t && t < s.to);
  }
}
