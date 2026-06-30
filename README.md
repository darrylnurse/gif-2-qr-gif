# qrGif 🎨📱

Convert any GIF or video into an animated GIF of **artistic, scannable QR codes** — each frame is a real QR code whose modules are colored using pixels from the original source.

---

## How it works

1. Frames are extracted from the source (GIF or MP4/MOV/WebM)
2. A QR code matrix is generated for each frame (encoding your URL)
3. Every QR module is colored using the corresponding region of the original frame — **full hue and saturation preserved**, lightness clamped so it stays scannable
4. Finder patterns (the three corner squares) use tighter contrast to guarantee detection
5. Frames are reassembled into an output GIF

---

## Examples

| Input | Output |
|-------|--------|
| `input/haaland.gif` | `output/haaland.gif` |
| `input/amogus.gif` | `output/amogus.gif` |
| `input/giga.gif` | `output/giga.gif` |

> Each frame of the output is a real scannable QR code. Scan any frame with your phone camera to get the encoded URL.

---

## Installation

**Prerequisites:** Node.js 18+ and (for MP4/video) ffmpeg

```bash
# Clone the repo
git clone https://github.com/darrylnurse/gif-2-qr-gif.git
cd gif-2-qr-gif

# Install dependencies
npm install

# Install ffmpeg (for video support)
brew install ffmpeg   # macOS
```

---

## Usage

Drop your GIF or video into the `input/` folder, then run:

```bash
# Process all supported files in ./input/
node qrGif.js

# Process a single file
node qrGif.js haaland.gif

# Full options
node qrGif.js [filename] [baseUrl] [frameSkip] [modulePx] [border]
```

Output is always written to `./output/` as a `.gif`.

---

## Arguments

| Argument | Default | Description |
|----------|---------|-------------|
| `filename` | *(all files)* | File inside `./input/` to convert. Omit to process everything. |
| `baseUrl` | `https://example.com/frame/` | URL encoded in each QR code. **Trailing slash** = append frame index (`/0001`, `/0002`…). **No trailing slash** = same URL in every frame, only colors animate. |
| `frameSkip` | `3` | Keep every Nth frame (reduces framerate). Auto-reduced for short sources so you always get at least 8 output frames. |
| `modulePx` | `10` | Pixel size of each QR module. Larger = bigger output, more frame detail per module. |
| `border` | `0` | Quiet zone thickness in modules. `0` = no border. `4` = standard QR spec border. |

---

## Examples

```bash
# Basic — all GIFs in input/, default settings
node qrGif.js

# Single file, custom URL (same QR in every frame, colors animate)
node qrGif.js haaland.gif https://youtube.com/watch?v=abc123

# Per-frame deep links (QR pattern changes each frame)
node qrGif.js haaland.gif https://mysite.com/frame/

# High detail, bigger modules, white border
node qrGif.js amogus.gif https://example.com 2 14 4

# Keep all frames (skip=1), fine-grain QR (higher version via MIN_QR_VERSION)
node qrGif.js giga.gif https://example.com 1 10 0
```

---

## Supported formats

| Input | Output |
|-------|--------|
| `.gif` | `.gif` |
| `.mp4` | `.gif` |
| `.mov` | `.gif` |
| `.webm` | `.gif` |
| `.avi` | `.gif` |

---

## Tuning for scannability

If frames aren't scanning, try these knobs in `lib/config.js`:

| Constant | Default | Effect |
|----------|---------|--------|
| `MIN_QR_VERSION` | `15` | Higher = more QR squares = more detail. Range 1–40. |
| `STRUCTURAL_DARK_L_MAX` | `0.28` | Lower = darker finder patterns = more scannable |
| `STRUCTURAL_LIGHT_L_MIN` | `0.72` | Higher = lighter finder patterns = more scannable |
| `DATA_DARK_L_MAX` | `0.42` | Higher = more vivid dark modules (less contrast) |
| `DATA_LIGHT_L_MIN` | `0.58` | Lower = more vivid light modules (less contrast) |

Or just increase `modulePx` in the CLI — larger modules are always easier to scan.

---

## Project structure

```
qrGif.js               — entry point: CLI args, convert loop
lib/
  config.js            — all constants and CLI arg parsing
  gifDecoder.js        — GIF frame extraction with disposal handling
  videoDecoder.js      — video frame extraction via ffmpeg
  colorUtils.js        — HSL color helpers and structural module detection
  qrRenderer.js        — QR version detection, matrix generation, frame rendering
  gifEncoder.js        — GIF encoding and scannability verification
input/                 — drop source files here
output/                — converted GIFs appear here
```

---

## How the coloring works

Each QR module (square) is colored using pixels sampled directly from the source frame at that position — not an average, but per-pixel sampling, so the frame's actual texture shows through inside every module.

The lightness is then clamped in HSL space:
- **Dark modules** → L ≤ 42% (colored but definitely dark)
- **Light modules** → L ≥ 58% (colored but definitely light)
- **Finder patterns** → tighter clamp (L ≤ 28% / ≥ 72%) so the scanner can always locate the code

This preserves full hue and saturation from the original while guaranteeing the QR decoder can read it.

---

## License

MIT
