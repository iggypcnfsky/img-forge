# img-forge

Image generation through [fal.ai](https://fal.ai), driven by each model's own **OpenAPI schema**.

Every fal endpoint exposes a different input contract: one model has `quality` + `reasoning_effort`,
another has `num_inference_steps` + `guidance_scale`, a third only knows `aspect_ratio`. Instead of
hard-coding a mapping per model, img-forge downloads the endpoint's OpenAPI spec and validates what
you pass against it — so you get every knob the model actually has, and an error listing them when
you typo one.

Zero dependencies. Node ≥ 20.

The default is **Nano Banana 3** (`google/nano-banana-3`) — Google's Gemini 3 image model, with edit,
upsample, segmentation and layered-SVG endpoints all driven from the same CLI.

Pairs with [Figma Bridge](https://github.com/iggypcnfsky/figma-bridge): generate here, place there with
`./bin/figma image <nodeId> <file>`, or use the plugin's Generate / Edit panel, which runs this CLI
through the bridge server.

## Install

```bash
# key from https://fal.ai/dashboard/keys
export FAL_KEY="key-id:key-secret"
# or keep it on disk:
mkdir -p ~/.config/img-forge && printf '%s' "key-id:key-secret" > ~/.config/img-forge/key && chmod 600 ~/.config/img-forge/key
```

Optional `.env` next to the `img` script (gitignored) pins local paths and the key:

```
IMG_FORGE_CONFIG=./.config
IMG_FORGE_CACHE=./.cache
FAL_KEY=key-id:key-secret
```

## Use

```bash
./img models                       # registry + default model
./img models inspect openai/gpt-image-2.6/sunburst/text-to-image
./img gen --prompt "matte black desk lamp on concrete, soft window light" \
          --preset 16:9@2k --reasoning high --quality xhigh --dry-run
./img gen --prompt "..." --preset 16:9@2k --thinking high --resolution 2k
./img edit --prompt "make it dusk" --ref cover.png
./img upsample --ref logo.png --resolution 4k
./img segment --ref photo.jpg --objects "car,tree" --out out/cut
./img svg --prompt "flat icon set, two layers" --out out/icons.svg
./img spend --days 7
```

`--dry-run` prints the exact payload and the cost estimate without spending anything. Run it first;
it is the cheapest way to see whether a parameter is real.

### Model shortcuts

| flag | maps to | note |
|---|---|---|
| `--reasoning low\|medium\|high` | `reasoning_effort` | only if the model has it |
| `--quality auto…max` | `quality` | enum comes from the schema |
| `--background auto\|transparent\|opaque` | `background` | |
| `--format png\|jpeg\|webp\|gif\|svg` | `output_format` | |
| `--n 3` | `num_images` | |
| `--seed 42` | `seed` | |
| `--thinking low\|medium\|high` | `thinking_level` | Gemini models |
| `--resolution 1k\|2k\|4k\|8k` | `resolution` | maps to the model's own enum (`2K`) |
| `--set key=value` | that literal field | validated like everything else |

### Editing an existing image

```bash
./img edit --prompt "make it a glassmorphism panel, keep the text" \
           --ref out/cover.png --reasoning high --quality high
./img edit --prompt "recolor to deep green" --ref a.png --ref b.png --dry-run
./img edit --prompt "remove the logo" --ref shot.png --mask mask.png
```

`edit` models take `image_urls` (required) plus optional `mask_url` / `markup_image_url`. Local files
are uploaded to the fal CDN first (initiate + PUT, no SDK), URLs pass through untouched. The cache key
includes a hash of every local reference, so re-running the same edit costs nothing.

### Nano Banana 3: edit, upsample, segment, layered SVG

`models.json` registers the whole family, and each endpoint has its own command because their inputs
are not interchangeable:

| command | endpoint | input | output |
|---|---|---|---|
| `img gen` | `google/nano-banana-3` | prompt, `aspect_ratio`, `resolution` | image(s) up to 8K |
| `img edit` | `google/nano-banana-3/edit` | prompt + `--ref` (repeatable), optional `--mask` | edited image |
| `img upsample` | `google/nano-banana-3/upsample` | `--ref` (repeatable), `--resolution 2k\|4k\|8k` | one upscaled image per input |
| `img segment` | `google/nano-banana-3/segment` | `--ref` + `--prompt` and/or `--objects car,tree`, optional `--markup` | one transparent PNG per object |
| `img svg` | `google/nano-banana-3/svg-layering` | prompt, optional `--ref` | `.svg` with named layers + a PNG preview |

```bash
./img upsample --ref hero.png --resolution 4k
./img segment --ref product.jpg --objects "bottle,label" --out out/cut/bottle.png
./img svg --prompt "isometric desk, foreground and background as separate layers" --yes
```

The generation knobs this model actually has (the schema is still the source of truth):

| knob | values | note |
|---|---|---|
| `--background` | `auto` · `transparent` · `opaque` | `transparent` returns a real RGBA PNG |
| `--set aspect_ratio=…` | `auto`, `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9` | ratio only — there is no custom pixel size |
| `--resolution` | `1k` · `2k` · `4k` · `8k` | passed as the model's `1K…8K` enum |
| `--thinking` | `low` · `medium` · `high` | reasoning budget; costs extra output tokens |

```bash
./img gen --prompt "flat sticker of a yellow star, thick outline" \
          --background transparent --set aspect_ratio=1:1 --set resolution=1K
```

`segment` names its outputs `…-2.png`, `…-3.png` when more than one object comes back. `svg` writes
`<name>.svg` plus `<name>-preview.png` and, because fal bills it per produced layer, its cost is
unknown up front — pass `--yes` (and a `--max-usd` is not enforced when nothing can be estimated).

### Tracing an image into SVG (Unlimited-SVG on a Hugging Face Space)

`google/nano-banana-3/svg-layering` *designs* layers from a prompt. For a faithful redraw of an
existing picture there is a third path: [baidu/Unlimited-SVG](https://github.com/baidu/Unlimited-SVG),
a 0.5B-active model that traces any image into structured, editable SVG. It needs a CUDA GPU, so
img-forge talks to a **Hugging Face Space** instead of running it locally:

```bash
export IMG_TRACE_SPACE=you/unlimited-svg      # a duplicate of baidu/Unlimited-SVG
img trace --ref out/cover.png --max-tokens 5000 -o out/trace/cover.svg
```

- the Space must exist first — duplicate `baidu/Unlimited-SVG` (ZeroGPU hardware, free accounts can
  host two), and keep its `GPU_WINDOW` inside your daily quota,
- results are cached by image hash, so a repeat costs no GPU time,
- `--temperature` 0–0.3 for CAD/UI, 0.5–0.8 for photos (per the model card),
- a window that ends mid-SVG is resumed automatically (`--continuations`, default 1),
- no prompt: the model redraws what it sees, as `<g>` layers with paths.

### Size presets

`--preset <aspect>@<long-edge>` — e.g. `1:1@1k`, `16:9@2k`, `9:16@1080`. The tool converts it to
whatever the model wants:

- `sizeMode: "dims"` → `image_size: {width, height}` (GPT Image, FLUX)
- `sizeMode: "enum"` → `image_size: "landscape_16_9"`
- `sizeMode: "aspect"` → `aspect_ratio: "16:9"` (Nano Banana)

or pass pixels directly with `--size 1536x864`. On an `aspect` model pixels are not literal: the size
is rounded to the closest ratio the endpoint accepts (`2698×900` → `21:9`), because Gemini takes a
ratio, not a width.

## Money and repetition

- **Cost estimate** comes from `costPerImageUsd` (flat) or, when the endpoint bills tokens, from
  `pricing.imageTokensByResolution` / `pricing.baseImageTokens`. If neither exists, the command refuses
  to spend unless you pass `--yes`, and `--max-usd` (default `0.5`) blocks anything above the estimate.
  Nano Banana 3 at 1K is ≈ $0.0395, 2K ≈ $0.059, 4K ≈ $0.133, 8K ≈ $0.400 (fal rates, 2026-12-09).
- **Cache** keys on `sha256(endpoint + payload)`: an identical second run copies the cached bytes and
  costs nothing. `--no-cache` bypasses it.
- **Manifest** — every result lands next to a `<file>.json` with the full payload, seed, size and
  request id, so a run is reproducible.
- **Spend log** — `~/.config/img-forge/spend.jsonl`, summarised by `./img spend`.

## Pairing with Figma

Generation and canvas are separate on purpose: the plugin must never hold an API key or block the
Figma UI for 40 seconds. Compose the two tools instead:

```bash
./img gen --prompt "abstract gradient cover, purple to black" --preset 16:9@2k --out out/cover.png
cd ../figma-bridge && ./bin/figma image 12:34 ../img-forge/out/cover.png FILL
```

`./bin/figma image <nodeId> <file> [FILL|FIT|TILE|CROP]` base64-encodes the file and applies it as a
fill through `figma.createImage` — no upload to Figma's cloud.

There is also a UI for the same engine: the Figma Bridge plugin window has a Generate / Edit panel
that posts jobs to its local server, which in turn runs this CLI — so the panel and the terminal share
one implementation. Presets saved from the panel live in `figma-bridge/presets.json` and appear here
too. See [the bridge README](../figma-bridge/README.md#image-generation).

## Other agents (opencode, Claude Code, Codex)

`img` is a plain CLI, so any agent that can run a shell already has it — put it on `PATH` once:

```bash
ln -s "$PWD/img" ~/.local/bin/img
```

Agents that speak MCP can instead use the three image tools exposed by the sibling bridge
(`figma-bridge/mcp.mjs`): `img_models`, `img_generate`, `img_edit`. They shell out to this same
script, so cost estimation, `--dry-run`, the payload cache and the spend log behave identically.

The operating manual for agents is `.agents/skills/img-forge/SKILL.md`; opencode loads it from
`~/.opencode/skills`, DSH from the repo:

```bash
ln -s "$PWD/.agents/skills/img-forge" ~/.opencode/skills/img-forge
```

## Adding a model

`models.json` in this directory (or `~/.config/img-forge/models.json`, which wins):

```json
{
  "models": {
    "fal-ai/some/new-model": {
      "label": "Some New Model",
      "sizeMode": "dims",
      "sizeParam": "image_size",
      "costPerImageUsd": 0.04
    }
  }
}
```

Optional keys:

| key | meaning |
|---|---|
| `sizeMode` | how the endpoint takes a size: `dims` (`{width,height}`), `size` (`"WxH"`), `aspect` (`"16:9"`), `enum` |
| `sizeParam` | the field carrying it, when it is not `image_size` |
| `aspectRange` | `[min, max]` ratios the model accepts, e.g. `[0.3333, 3]` — a request outside it is rejected **before** anything is uploaded or billed |

Nothing else is needed — presets, validation and help text come from the schema. Verify the id with
`./img models inspect <id>`; a 404 means the endpoint does not exist.

## Security

- The key never enters this repo: `.env`, `.config/` and `.cache/` are gitignored.
- Dry runs and schema fetches work without a key; only `gen` (and only when spending) requires it.
- Generated files and manifests stay under `out/` unless you pass `--out`.
