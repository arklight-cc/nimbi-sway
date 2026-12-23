// A stand-in for the engine's serve: ready, then for each line it is sent, a frame at the line's t whose
// head.yaw is that t (so a test can tell where the pose comes from), and a "seen" line on stderr.
import { createInterface } from 'node:readline';

const ch = (t) => ({ head: { yaw: t, pitch: 0, roll: 0 }, body: { yaw: 0, pitch: 0, roll: 0 }, gaze: { x: 0, y: 0 }, eyesClosed: 0, mouth: 0.5 });
if (process.argv.includes('--fail')) process.exit(3);
process.stdout.write(JSON.stringify({ type: 'ready', fps: 37.5, lead: 0.3 }) + '\n');
for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  process.stderr.write(`seen ${m.type} ${m.stream ?? m.tag ?? ''}${m.w === undefined ? '' : ` ${m.w}`}\n`);
  if (m.type === 'stop') break;
  if (typeof m.t === 'number') process.stdout.write(JSON.stringify({ type: 'frame', t: m.t + 0.3, pose: ch(m.t + 0.3) }) + '\n');
}
