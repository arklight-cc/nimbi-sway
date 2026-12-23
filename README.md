# nimbi-sway

How she moves from the voices, as a module of the core: the `sway` module (the package's `./kernel` entry,
`src/module.ts`) runs a speech-to-motion engine, gives it her voice and the owner's on one clock, and sends what
it works out as `body.pose` (the kernel's `Pose`, with `source` "sway") about 60 times a second. The body pages
(`nimbi-body`) follow it and draw it; nothing here knows a model format.

The engine is a separate project, [sway-engine](https://github.com/arklight-cc/sway-engine), with its own weights and
their own licence; nothing of it is in this package. This package only starts it and talks to it, one JSON object a
line over stdin and stdout.

## Setting it up

1. Build the engine as its README says (tested on Windows 11 with a Vulkan GPU).
2. Get the weights, [sway-1-0.17B](https://huggingface.co/arklight-cc/sway-1-0.17B), into one folder, laid out as they are there.
3. In the core's config, add this package and the module, and say where the two are:

```toml
packages = [".../nimbi-sway/src/module.ts"]   # with the ones already there
modules = ["sway"]                            # likewise

[sway]
command = "C:/.../sway_engine.exe"   # the engine program
args = ["serve", "--engine-dir", "C:/.../sway-1-0.17B"]   # what it is given (its own options too, e.g. "--device", "Vulkan0")
fps = 60
quietGain = 1        # while she is not speaking, her head, body and gaze move this much more
wholeRoll = 0        # the whole avatar tilts with her body's tilt, this x it (0.4: as nimbi-motion)
wholeSec = 0.15      # and this long after it
readySec = 120                       # how long it may take to load
feelingWeight = 0.3                  # how far her feeling is mixed in (below)

[sway.feelings]                      # off unless set: the persona's mood word = the engine's tag
happy = "happy"
```

It is not needed: `nimbi-motion` can move her instead, and with both loaded the body page follows the one
`body.json` `sources` ranks first (`["sway", "motion"]`: sway while it sends, motion when it goes quiet). The
model's limits (`limits`, `softLimit`) are kept by the body page, so the turns sent from here are as the engine
made them.

What goes to the engine:

- **Her voice, ahead of time.** Each sentence goes in as it is queued for playback (`speech.queued`, from the
  speech module), with when it is due to start; so the engine has the whole sentence before it is heard, and
  her movement keeps time with her voice. A stop (`speech.cut`) tells it where her voice ends.
- **The owner's voice, as it comes** (`voice.audio`), as one unbroken stream: the gaps between packets are
  filled with silence, so the engine's now keeps moving. When they start and stop speaking (`hear.start`,
  `hear.stop`) go in too.

- **Her feeling, mixed in** (`body.feeling`, when `[sway.feelings]` gives the engine's tag for that mood word).
  What the engine learned to hear in her voice leads; the tag is added at `feelingWeight` (0.3; never 1, as a tag
  alone moves her the same way every time).

What comes back is frames on that clock, a little ahead of now; the pose sent is the one for now, mixed between
the frames around it. The engine makes the head and body turns, the eyes (where they look, how closed, their
smile), the brows, and the mouth (how open, its shape); the rest of the pose comes from the core's events
(asleep: eyes shut, face plain; away: not seen; listening, speaking, thinking) and a steady breath. Not sent
yet: the look of a feeling (`expressions` is empty).

If the engine does not start, or is not ready within `readySec`, the module is left off and the rest of the
core runs. If it stops later, that is logged and no more poses are sent (the body page then follows the next
source).

A module of nimbi. It depends only on the kernel (`@arklight/nimbi-kernel`), which is expected next to this
folder (`../nimbi-kernel`) during development.

```
pnpm install
pnpm test
```

The tests run a stand-in engine (`test/fake-engine.mjs`), not the real one.

## License

nimbi-sway is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General
Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option)
any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the
implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE).

If you run a changed version for others to use over a network (a bot, a service), you must offer them its source
(the license's section 13). The engine it runs is under its own licence.
