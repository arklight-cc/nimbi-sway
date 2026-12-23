import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kernel, LogHub, type Pose } from '@arklight/nimbi-kernel';
import { describe, expect, it } from 'vitest';
import { SwayModule } from '../src/module.ts';

const fake = fileURLToPath(new URL('./fake-engine.mjs', import.meta.url));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('sway in the core', () => {
  it("runs the engine, gives it both voices, and sends what it makes as body.pose (source sway)", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nimbi-sway-'));
    const k = new Kernel({ config: { sway: { command: process.execPath, args: [fake], fps: 50 } }, dataRoot: dir, logs: new LogHub({ level: 'debug', keep: 10_000 }) });
    k.add(new SwayModule());
    const poses: Pose[] = [];
    k.bus.on('body.pose', (p) => {
      poses.push(p);
    });
    await k.start();
    k.bus.emit('voice.audio', { samples: new Float32Array(320), at: performance.now() });
    k.bus.emit('hear.start', { at: performance.now() });
    k.bus.emit('speech.queued', { samples: new Float32Array(1600), startsAt: performance.now() + 50, durationMs: 100 });
    await wait(400);
    k.bus.emit('speech.cut', { at: performance.now() });
    await wait(300);
    await k.stop();
    expect(poses.length).toBeGreaterThan(10);
    const last = poses.at(-1)!;
    expect(last.source).toBe('sway');
    expect(last.listening).toBe(true);
    expect(last.mouth).toBe(0.5);
    const logs = k.logs.recent(10_000).map((r) => r.msg);
    const seen = logs.filter((l) => l.includes('seen')).join('\n');
    for (const what of ['audio other', 'vad other', 'audio self', 'vad self', 'cut self', 'stop']) expect(seen).toContain(`seen ${what}`);
    const n = poses.length;
    await wait(150);
    expect(poses.length).toBe(n); // stopped
  }, 15_000);

  it('mixes her feeling in for the moods given a tag, and leaves the others to her voice', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nimbi-sway-'));
    const sway = { command: process.execPath, args: [fake], feelings: { sulky: 'sulk' }, feelingWeight: 0.25 };
    const k = new Kernel({ config: { sway }, dataRoot: dir, logs: new LogHub({ level: 'debug', keep: 10_000 }) });
    k.add(new SwayModule());
    await k.start();
    const say = () => k.bus.emit('speech.queued', { samples: new Float32Array(1600), startsAt: performance.now(), durationMs: 100 });
    say(); // no feeling yet
    k.bus.emit('body.feeling', { feeling: 'sulky' });
    say();
    k.bus.emit('body.feeling', { feeling: 'smug' });
    say();
    await wait(300);
    await k.stop();
    const tags = k.logs.recent(10_000).map((r) => r.msg).filter((l) => l.includes('seen tag'));
    expect(tags).toHaveLength(1);
    expect(tags[0]).toContain('seen tag sulk 0.25');
  }, 15_000);

  it('is left off when the engine does not start, and the rest of the core runs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nimbi-sway-'));
    const k = new Kernel({ config: { sway: { command: process.execPath, args: [fake, '--fail'] } }, dataRoot: dir });
    k.add(new SwayModule());
    await k.start();
    expect(k.status()[0]).toMatchObject({ state: 'failed', why: expect.stringMatching(/exited \(3\)/) });
    await k.stop();
  });
});
