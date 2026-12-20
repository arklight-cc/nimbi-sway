# nimbi-sway

How she moves from the voices, as a module of the core: the `sway` module (the package's `./kernel` entry,
`src/module.ts`) runs a speech-to-motion engine, gives it her voice and the owner's on one clock, and sends what
it works out as `body.pose` (the kernel's `Pose`, with `source` "sway") about 60 times a second. The body pages
(`nimbi-body`) follow it and draw it; nothing here knows a model format.

The engine is a program of its own (`arklight-ai-sway`, with its own weights and their own licence); nothing of it
is in this package. This package only starts it and talks to it, one JSON object a line over stdin and stdout.

```toml
[sway]
command = "C:/.../sway_engine.exe"   # the engine program
args = ["serve"]                     # what it is given (its own options too, e.g. "--device", "Vulkan0")
fps = 60
quietGain = 1        # while she is not speaking, her head, body and gaze move this much more
wholeRoll = 0        # the whole avatar tilts with her body's tilt, this x it (0.4: as nimbi-motion)
wholeSec = 0.15      # and this long after it
readySec = 120                       # how long it may take to load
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

What comes back is frames on that clock, a little ahead of now; the pose sent is the one for now, mixed between
the frames around it. The engine makes the head and body turns, the eyes (where they look, how closed), and the
mouth; the rest of the pose comes from the core's events (asleep: eyes shut; away: not seen; listening,
speaking, thinking) and a steady breath. Not sent yet: brows, eye smile and mouth shape (the pose has no place
for them yet) and the look of a feeling (`expressions` is empty).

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
