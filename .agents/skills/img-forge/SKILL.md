---
name: img-forge
description: "Generate or edit images with fal.ai models from the command line, then place them on a Figma canvas. Use when a task needs artwork, a hero image, a texture, an icon or a retouched photo — especially when it should end up inside a Figma frame or file. Every parameter is validated against the model's own OpenAPI schema, cost is estimated before any request, and identical runs are cached."
whenToUse: "The user asks to generate an image, produce visual assets, restyle or retouch an existing image, or fill a Figma canvas with generated artwork."
---

# img-forge

CLI over fal.ai. Repo: https://github.com/iggypcnfsky/img-forge The model's OpenAPI schema is the source of truth for parameters — ask the schema
instead of guessing what a model accepts.

## Preconditions

```bash
cd <tools>/img-forge
./img auth            # is a FAL_KEY available?
./img models          # which models are registered
```

No key → stop and ask the user for one (`FAL_KEY`, or `~/.config/img-forge/key`). Do not invent one
and do not silently skip the step.

## The loop

1. **Inspect.** `./img models inspect <endpoint-id>` lists the real parameters, enums and defaults.
   An unknown id returns 404, so verify before spending.
2. **Dry run.** `./img gen … --dry-run` prints the exact payload, the size and the cost estimate; it
   needs no key and spends nothing.
3. **Generate.** Drop `--dry-run`. If the estimate exceeds `--max-usd` (default `$0.5`) the CLI
   refuses before touching the network.
4. **Place (optional).** `cd ../figma-bridge && ./bin/figma image <nodeId> <file> FILL` renders it into
   the canvas; `./bin/figma export <nodeId> out/check.png PNG 2` verifies what came out.
5. **Report the manifest.** `<file>.json` next to the image holds the payload, seed and request id.

## Generating

The default model is **Nano Banana 3** (`google/nano-banana-3`): 1K–8K, `--thinking low|medium|high`,
`--resolution 1k|2k|4k|8k`, aspect-ratio sizes, up to four images.

```bash
./img gen --prompt "matte black desk lamp on concrete, soft window light" \
          --preset 16:9@2k --thinking high --dry-run
./img gen --prompt "…" --preset 1:1@1024 --yes
```

`--preset` is `<aspect>@<long-edge>` (`1:1@1k`, `16:9@2k`, `9:16@1080`, `1:1@1024`) or an explicit
`--size 1536x864`. The tool maps it onto whatever the model actually uses (`image_size` dims, an
`image_size` enum, or `aspect_ratio`).

## Editing an existing image

```bash
./img edit --prompt "make this card glassmorphism, keep the text" --ref out/card.png
./img edit --prompt "recolor to brand green" --ref out/card.png --ref palette.png --dry-run
./img edit --prompt "remove the logo" --ref shot.png --mask mask.png
```

References are local files (`--ref`, uploaded to the fal CDN for you) or URLs (`--ref-url`). Masks and
annotations: `--mask`, `--markup`. To edit what the user selected in Figma, export it first —
`./bin/figma export <nodeId> out/sel.png PNG 2` — and pass that file; always prefer the user's actual
selection over a guess.

## Nano Banana 3 knobs

- `--background auto|transparent|opaque` — `transparent` really returns RGBA, verified.
- `--set aspect_ratio=…` — ratio only (`auto`, 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9);
  there is no custom pixel size on this model.
- `--resolution 1k|2k|4k|8k` — cost jumps with the tier (1K ≈ $0.04, 8K ≈ $0.40).
- `--thinking low|medium|high` — more reasoning, more output tokens.

## The rest of the Nano Banana 3 family

| need | command |
|---|---|
| edit one or more images | `./img edit --prompt "…" --ref a.png [--ref b.png] [--mask m.png]` |
| enlarge | `./img upsample --ref a.png --resolution 4k` |
| cut objects out (transparent PNG) | `./img segment --ref a.png --objects "car,tree"` or `--prompt "the bottle"` |
| editable SVG layers | `./img svg --prompt "…" [--ref a.png]` |

`segment` writes one file per object (`…png`, `…-2.png`). `svg` writes `<name>.svg` plus
`<name>-preview.png`, and because fal bills it per produced layer the cost is unknown until it runs —
`--yes` is required, and `--max-usd` cannot guard it.

## Tracing an image into SVG

`img svg` designs layers from a prompt; `img trace` redraws an existing image as SVG with
[baidu/Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) on a Hugging Face Space (no local GPU):

```bash
IMG_TRACE_SPACE=you/unlimited-svg img trace --ref photo.png --max-tokens 5000
```

The Space must be a duplicate of `baidu/Unlimited-SVG` with ZeroGPU; a free HF account has 5 min of
GPU a day, so keep `--max-tokens` near 5000 and expect a couple of runs. Identical images are cached
(no GPU time). Result is `.svg` with named `<g>` layers, ready for `createFromSvg`.

## Cost discipline

- Estimates come from `models.json` pricing: a flat `costPerImageUsd`, or tokens per resolution tier
  (Nano Banana 3: 1K ≈ $0.0395, 2K ≈ $0.059, 4K ≈ $0.133, 8K ≈ $0.400) / per quality level scaled by
  pixel area (GPT Image). They are estimates, not invoices.
- `--yes` is only for accepting an unknown cost. Never raise `--max-usd` on your own initiative, and
  never run `--n 4` unless the user asked for variants.
- The cache keys on `sha256(model + payload + reference hashes)`: a repeat run costs nothing. Use
  `--no-cache` only when the user wants a fresh sample.
- `./img spend` summarises what was recorded.

## The Figma panel (for humans)

The Figma Bridge plugin window has a Generate / Edit panel that posts jobs to its local server, which
runs this same CLI. Agents should call the CLI directly — it is the full surface (mask, variants,
`--dry-run`, spend log), while the panel covers the everyday cases. Presets saved from the panel live
in `figma-bridge/presets.json` and are shared with this tool.

## Rules

- Dry run first when the model or the settings are new.
- Trust the schema, not memory: a rejected flag lists the parameters that do exist.
- Do not commit `out/`, `.env`, `.cache/` or `presets.json`.
- Report the file path and the manifest path, not just "it worked".

## Pitfalls

- `--preset` on an enum-size model only picks an aspect; the resolution in the name is ignored. Use
  `--size WxH` when exact pixels matter. On an aspect-ratio model (Nano Banana) pixels are rounded to
  the nearest ratio the endpoint accepts — a 2698×900 frame becomes `21:9`.
- Cached results return the old file. That is the point, but mention it to the user.
- `image_size` caps at 14142 px per side on most fal endpoints; the panel enforces 64–8192.
- A model without `costPerImageUsd` and without a `pricing` block makes the CLI refuse without
  `--yes` — that is deliberate.
