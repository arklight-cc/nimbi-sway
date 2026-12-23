/**
 * How she moves from the voices, as a module of the core: it runs a speech-to-motion engine (sway-engine,
 * a program of its own with its own weights; nothing of it is in this package), gives it both voices on one
 * clock, and sends what it works out as `body.pose` (source "sway") about `fps` times a second. The body pages
 * (nimbi-body) choose between sources by their settings' `sources` and keep the turns within the model's limits.
 *
 * Her voice goes in as each sentence is queued, before it plays (speech.queued), so her movement keeps time
 * with what is heard; the owner's voice goes in as it comes (voice.audio), as one unbroken stream.
 *
 *   [sway]
 *   command = "C:/.../sway_engine.exe"   # the engine program
 *   args = ["serve"]                     # and what it is given (its own options too, e.g. "--device", "Vulkan0")
 *   fps = 60
 *   quietGain = 1                        # while she is not speaking, how much larger her head, body and gaze move
 *   wholeRoll = 0                        # the whole avatar tilts with her body's tilt, this x it (0.4: as nimbi-motion)
 *   wholeSec = 0.15                      # and this long after it
 *   feelingWeight = 0.3                  # how far her own feeling is mixed into what the engine hears in her voice
 *   [sway.feelings]                      # the persona's mood words and the engine's tags; a word left out: her voice alone
 *   happy = "happy"
 *
 * In the core's config, the package is this file:
 *   packages = [".../nimbi-sway/src/module.ts"]  and  modules = ["sway"]
 */
import { parseSection, z, type BodyState, type ModuleCatalog, type ModuleContext, type NimbiModule } from '@arklight/nimbi-kernel';
import { Engine } from './engine.ts';
import { Clock, OtherFeed, pcm, SelfTrack, type ToEngine } from './feed.ts';
import { Frames, Swing, toPose } from './frames.ts';

const swaySectionSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).default(['serve']),
  fps: z.number().min(10).max(120).default(60),
  /** How long the engine may take to load (seconds). */
  readySec: z.number().min(1).default(120),
  /** While she is not speaking, her turns and gaze move this much more about where they have been lately. */
  quietGain: z.number().min(0).max(5).default(1),
  /** The whole avatar tilts with her body's tilt (about her bottom), this many times it; 0: it does not. */
  wholeRoll: z.number().min(-2).max(2).default(0),
  /** How long after the body the whole avatar follows (seconds). */
  wholeSec: z.number().min(0).max(2).default(0.15),
  /** The persona's mood words and the engine's tag for each; a sentence said in another mood goes by her voice alone. */
  feelings: z.record(z.string()).default({}),
  /**
   * How far the tag is mixed into what the engine hears in her voice. Below 1 on purpose: what it learned
   * from voices leads, as a tag alone moves her the same way every time.
   */
  feelingWeight: z.number().min(0).max(0.9).default(0.3),
});

/** Breaths a minute, for the pose's breath (the engine does not make one). */
const BREATHS_PER_MINUTE = 15;
/** With no voice of the owner's for this long, silence is sent so the engine's now keeps moving (seconds). */
const QUIET_SEC = 0.1;

export class SwayModule implements NimbiModule {
  readonly id = 'sway';
  readonly provides = [] as const;
  private engine: Engine | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private offs: (() => void)[] = [];

  async start(ctx: ModuleContext): Promise<void> {
    const cfg = parseSection(swaySectionSchema, ctx.config, 'sway');
    const { engine, ready } = await Engine.start(cfg.command, cfg.args, ctx.log, cfg.readySec * 1000);
    this.engine = engine;
    const clock = new Clock(performance.now());
    const send = (m: ToEngine) => engine.send(m);
    const frames = new Frames();
    const other = new OtherFeed(send);
    const self = new SelfTrack();
    engine.onFrame = (t, ch) => frames.push(t, ch);
    engine.onExit = (code) => ctx.log.error(`the engine stopped (${code}): she no longer moves by it`);

    let state: BodyState = 'awake';
    let listening = false;
    let thinkingSince = -1;
    let feeling = '';
    this.offs.push(
      ctx.bus.on('speech.queued', ({ samples, startsAt, durationMs }) => {
        const t = clock.sec(startsAt);
        const end = t + durationMs / 1000;
        send({ type: 'audio', stream: 'self', t, pcm: pcm(samples) });
        send({ type: 'vad', stream: 'self', t, on: true });
        send({ type: 'vad', stream: 'self', t: end, on: false });
        const tag = cfg.feelings[feeling];
        if (tag && cfg.feelingWeight > 0) send({ type: 'tag', t, end, tag, w: cfg.feelingWeight });
        self.add(t, end);
      }),
      ctx.bus.on('speech.cut', ({ at }) => {
        const t = clock.sec(at);
        send({ type: 'cut', stream: 'self', t });
        send({ type: 'vad', stream: 'self', t, on: false });
        self.cut(t);
      }),
      ctx.bus.on('voice.audio', ({ samples, at }) => other.audio(samples, clock.sec(at))),
      ctx.bus.on('hear.start', ({ at }) => {
        listening = true;
        thinkingSince = -1;
        send({ type: 'vad', stream: 'other', t: clock.sec(at), on: true });
      }),
      ctx.bus.on('hear.stop', ({ at, voiceEndedAt }) => {
        listening = false;
        thinkingSince = clock.sec(at);
        send({ type: 'vad', stream: 'other', t: clock.sec(voiceEndedAt ?? at), on: false });
      }),
      ctx.bus.on('body.feeling', ({ feeling: f }) => {
        feeling = f;
      }),
      ctx.bus.on('body.state', ({ state: s }) => {
        state = s;
      }),
    );

    const frameMs = 1000 / cfg.fps;
    const swing = new Swing();
    let lastTick = -1;
    let whole = 0;
    this.timer = setInterval(() => {
      const now = clock.sec(performance.now());
      if (now - other.end > QUIET_SEC) other.silence(now);
      const ch = frames.at(now);
      frames.dropBefore(now - 1);
      if (!ch) return;
      const speaking = self.speaking(now);
      if (speaking) thinkingSince = -1;
      const thinking = thinkingSince >= 0 && now - thinkingSince < 10;
      const dt = lastTick < 0 ? 0 : now - lastTick;
      lastTick = now;
      const moved = swing.apply(ch, speaking ? 1 : cfg.quietGain, dt);
      // the whole of her follows the body's tilt a moment later
      const kw = cfg.wholeSec > 0.02 ? 1 - Math.exp(-dt / cfg.wholeSec) : 1;
      whole += (moved.body.roll * cfg.wholeRoll - whole) * kw;
      const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * now * BREATHS_PER_MINUTE) / 60);
      ctx.bus.emit('body.pose', toPose(moved, { state, listening, speaking, thinking, breath, wholeRoll: whole }));
    }, frameMs);
    ctx.log.info(`the engine is ready (${ready.fps ?? '?'} frames a second from it, sent at ${cfg.fps})`);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const off of this.offs) off();
    this.offs = [];
    await this.engine?.stop();
    this.engine = null;
  }
}

export const nimbiModules: ModuleCatalog = { sway: () => new SwayModule() };
