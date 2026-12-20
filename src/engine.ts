/**
 * The speech-to-motion engine as a child process: one JSON object a line both ways over stdin and stdout
 * (arklight-ai-sway's `serve`). It prints {"type":"ready",...} once it has loaded, then a frame line for each
 * frame it works out. Its stderr is its log.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Channels } from './frames.ts';
import type { ToEngine } from './feed.ts';

export type FromEngine =
  | { type: 'ready'; fps?: number; lead?: number; arms?: boolean }
  | { type: 'frame'; t: number; pose: Channels }
  | { type: 'error'; msg: string };

export type EngineLog = { debug(msg: string): void; warn(msg: string): void };

/** Splits a stream into lines (a line may come in pieces). */
export function lines(onLine: (line: string) => void): (chunk: Buffer | string) => void {
  let rest = '';
  return (chunk) => {
    rest += chunk.toString();
    let i: number;
    while ((i = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, i).trim();
      rest = rest.slice(i + 1);
      if (line) onLine(line);
    }
  };
}

export class Engine {
  onFrame: (t: number, pose: Channels) => void = () => {};
  /** It stopped by itself (crashed, or was closed from outside). */
  onExit: (code: number | null) => void = () => {};
  private stopping = false;

  private constructor(private readonly proc: ChildProcessWithoutNullStreams) {}

  /** Starts it and resolves once it is ready. Rejects when it fails to start, exits, or is not ready within readyMs. */
  static start(command: string, args: string[], log: EngineLog, readyMs = 120_000): Promise<{ engine: Engine; ready: FromEngine & { type: 'ready' } }> {
    return new Promise((resolve, reject) => {
      const proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      const engine = new Engine(proc);
      let ready = false;
      const fail = (why: string) => {
        if (ready) return;
        ready = true;
        clearTimeout(timer);
        proc.kill();
        reject(new Error(why));
      };
      const timer = setTimeout(() => fail(`the engine was not ready in ${Math.round(readyMs / 1000)} s`), readyMs);
      proc.on('error', (e) => fail(`the engine did not start: ${e.message}`));
      proc.stderr.on('data', lines((l) => log.debug(`engine: ${l}`)));
      proc.stdin.on('error', () => {}); // it may close while lines are being written; exit says why
      proc.stdout.on(
        'data',
        lines((l) => {
          let m: FromEngine;
          try {
            m = JSON.parse(l) as FromEngine;
          } catch {
            return log.warn(`engine: not a line it should send: ${l.slice(0, 80)}`);
          }
          if (m.type === 'frame') engine.onFrame(m.t, m.pose);
          else if (m.type === 'error') log.warn(`engine: ${m.msg}`);
          else if (m.type === 'ready' && !ready) {
            ready = true;
            clearTimeout(timer);
            resolve({ engine, ready: m });
          }
        }),
      );
      proc.on('exit', (code) => {
        fail(`the engine exited (${code}) before it was ready`);
        if (!engine.stopping) engine.onExit(code);
      });
    });
  }

  send(m: ToEngine): void {
    if (this.stopping || !this.proc.stdin.writable) return;
    this.proc.stdin.write(`${JSON.stringify(m)}\n`);
  }

  /** Asks it to stop, and kills it if it has not within ms. */
  async stop(ms = 3000): Promise<void> {
    if (this.stopping) return;
    this.send({ type: 'stop' });
    this.stopping = true;
    this.proc.stdin.end();
    if (this.proc.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.proc.kill();
        resolve();
      }, ms);
      this.proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
