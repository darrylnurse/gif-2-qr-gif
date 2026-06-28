#!/usr/bin/env node
'use strict';

/**
 * gifToQRGif.js
 *
 * Converts a GIF into a GIF of artistic QR codes.
 * Each output frame is a scannable QR code whose modules are
 * colored using pixels from the corresponding input frame.
 *
 * Reads from ./input/ (GIF and MP4), writes to ./output/ (always GIF)
 *
 * Usage:
 *   node gifToQRGif.js [filename] [baseUrl] [frameSkip] [modulePx]
 *
 * Args:
 *   filename  - GIF or MP4 inside ./input/ (omit to process ALL supported files)
 *   baseUrl   - URL prefix encoded in each QR (default: https://example.com/frame/)
 *   frameSkip - keep every Nth frame (default: 3, reduces framerate)
 *   modulePx  - pixels per QR module (default: 10, output ~650px square)
 *
 * MP4 support requires ffmpeg installed on your system (brew install ffmpeg).
 *
 * Examples:
 *   node gifToQRGif.js                              # process all GIF/MP4s in ./input/
 *   node gifToQRGif.js cat.gif                      # ./input/cat.gif  → ./output/cat.gif
 *   node gifToQRGif.js clip.mp4                     # ./input/clip.mp4 → ./output/clip.gif
 *   node gifToQRGif.js clip.mp4 https://mysite.com/frame/ 2 12
 */

const fs      = require('fs');
const os      = require('os');
const path    = require('path');
const omggif  = require('omggif');
const QRCode  = require('qrcode');
const GifEncoder = require('gif-encoder-2');
const sharp   = require('sharp');
const jsQR    = require('jsqr');
const ffmpeg  = require('fluent-ffmpeg');

// ── Dirs ──────────────────────────────────────────────────────────────────────
const INPUT_DIR  = path.join(__dirname, 'input');
const OUTPUT_DIR = path.join(__dirname, 'output');

// ── CLI args ──────────────────────────────────────────────────────────────────
// First arg is optional filename; detect by checking for .gif extension
const firstArg   = process.argv[2];
const SUPPORTED  = ['.gif', '.mp4', '.mov', '.webm', '.avi'];
const FILE_ARG   = (firstArg && SUPPORTED.some(e => firstArg.toLowerCase().endsWith(e))) ? firstArg : null;
const argOffset  = FILE_ARG ? 1 : 0;
const BASE_URL   = process.argv[2 + argOffset] || 'https://example.com/frame/';
const FRAME_SKIP     = Math.max(1, parseInt(process.argv[3 + argOffset] || '3', 10));
const MODULE_PX      = Math.max(6, parseInt(process.argv[4 + argOffset] || '10', 10));
const MIN_OUT_FRAMES = 8; // if skip would leave fewer frames than this, reduce skip automatically

// QR config
const QR_ECC        = 'H';  // High error correction — 30% of modules can differ
const QUIET_MODULES = 0;    // quiet zone (0 = no white border)
const MIN_QR_VERSION = 15;  // minimum QR version → 77×77 modules (1–40, higher = more squares)

// Ensure output dir exists
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// ── Color config ──────────────────────────────────────────────────────────────
// Every module gets frame color — structural regions use tighter clamping so
// the finder pattern shape is still legible, data modules use looser clamping
// for maximum color vibrancy.
const STRUCTURAL_DARK_L_MAX  = 0.28; // finder/timing dark  — tight, ensures contrast
const STRUCTURAL_LIGHT_L_MIN = 0.72; // finder/timing light — tight, ensures contrast
const DATA_DARK_L_MAX        = 0.42; // data dark  — looser = more vivid color
const DATA_LIGHT_L_MIN       = 0.58; // data light — looser = more vivid color

// ── HSL helpers ───────────────────────────────────────────────────────────────
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  switch (max) {
    case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
    case g: h = ((b - r) / d + 2) / 6; break;
    default: h = ((r - g) / d + 4) / 6;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q - p) * 6 * t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
    return p;
  };
  return [Math.round(hue(h+1/3)*255), Math.round(hue(h)*255), Math.round(hue(h-1/3)*255)];
}

function tintModule(fR, fG, fB, isDark, darkMax, lightMin) {
  const [h, s, l] = rgbToHsl(fR, fG, fB);
  const newL = isDark ? Math.min(l, darkMax) : Math.max(l, lightMin);
  return hslToRgb(h, s, newL);
}

// ── Finder / timing region detection ─────────────────────────────────────────
// Returns true for modules that must stay pure black/white for reliable scanning.
function isStructuralModule(row, col, size) {
  // Finder patterns + separators (9×9 corners)
  if (row < 9 && col < 9)            return true; // top-left
  if (row < 9 && col >= size - 8)    return true; // top-right
  if (row >= size - 8 && col < 9)    return true; // bottom-left
  // Timing strips (row 6 / col 6 between finders)
  if (row === 6 || col === 6)         return true;
  return false;
}

// ── GIF decoding ──────────────────────────────────────────────────────────────
/**
 * Decode all GIF frames into full-canvas RGBA snapshots.
 * Handles disposal methods (keep / restore-to-bg / restore-to-previous).
 */
function decodeGifFrames(buffer) {
  const reader = new omggif.GifReader(buffer);
  const { width, height } = reader;
  const numFrames = reader.numFrames();

  // Persistent compositing canvas
  const canvas   = new Uint8Array(width * height * 4);
  let prevCanvas = null;

  const frames = [];

  for (let i = 0; i < numFrames; i++) {
    const info = reader.frameInfo(i);

    // Apply previous frame's disposal before drawing this frame
    if (i > 0) {
      const prevInfo = reader.frameInfo(i - 1);
      switch (prevInfo.disposal) {
        case 2:
          // Restore to background — clear canvas to transparent
          canvas.fill(0);
          break;
        case 3:
          // Restore to state before previous frame
          if (prevCanvas) canvas.set(prevCanvas);
          break;
        // 0, 1, undefined: leave canvas as-is
      }
    }

    // Save canvas state BEFORE drawing this frame (needed for disposal 3 on next frame)
    prevCanvas = new Uint8Array(canvas);

    // Composite this frame onto canvas (handles x/y offset, transparency)
    reader.decodeAndBlitFrameRGBA(i, canvas);

    // Snapshot the composited canvas
    frames.push({
      pixels: new Uint8Array(canvas),
      delay:  Math.max(20, (info.delay || 10) * 10), // centiseconds → ms
      width,
      height,
    });
  }

  return frames;
}

// ── MP4 / video frame extraction ─────────────────────────────────────────────
/**
 * Extracts frames from a video file using ffmpeg.
 * Applies FRAME_SKIP by setting the output fps = source_fps / FRAME_SKIP.
 * Returns frames in the same shape as decodeGifFrames().
 * Requires ffmpeg installed on the system (brew install ffmpeg).
 */
async function extractVideoFrames(inputPath) {
  // Get video metadata (fps + dimensions)
  const meta = await new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, data) => err ? reject(err) : resolve(data));
  });

  const videoStream = meta.streams.find(s => s.codec_type === 'video');
  if (!videoStream) throw new Error('No video stream found in ' + inputPath);

  const [num, den]  = (videoStream.r_frame_rate || '30/1').split('/').map(Number);
  const sourceFps   = num / den;
  const outputFps   = sourceFps / FRAME_SKIP;
  const frameDelay  = Math.max(20, Math.round(1000 / outputFps));
  const { width, height } = videoStream;

  console.log(`   source: ${sourceFps.toFixed(1)} fps  →  output: ${outputFps.toFixed(1)} fps  (delay ${frameDelay}ms)`);

  // Extract frames to a temp dir
  const tmpDir = path.join(os.tmpdir(), `gif-qr-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  await new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .outputOptions([`-vf fps=${outputFps}`, '-pix_fmt rgba'])
      .output(path.join(tmpDir, 'frame-%05d.png'))
      .on('end', resolve)
      .on('error', reject)
      .run();
  });

  const frameFiles = fs.readdirSync(tmpDir)
    .filter(f => f.endsWith('.png'))
    .sort();

  const frames = [];
  for (const file of frameFiles) {
    const buf = await sharp(path.join(tmpDir, file))
      .ensureAlpha()
      .raw()
      .toBuffer();
    frames.push({ pixels: new Uint8Array(buf), delay: frameDelay, width, height });
  }

  // Clean up temp files
  fs.rmSync(tmpDir, { recursive: true, force: true });

  return frames;
}

// ── Frame selection with delay accumulation ───────────────────────────────────
/**
 * Select every Nth frame, summing skipped delays into the kept frame's delay.
 * This preserves total animation duration at a lower framerate.
 */
function selectFrames(frames, skip) {
  const selected = [];
  let accDelay = 0;

  for (let i = 0; i < frames.length; i++) {
    accDelay += frames[i].delay;
    if (i % skip === 0) {
      selected.push({ ...frames[i], delay: accDelay });
      accDelay = 0;
    }
  }

  // Flush any remaining delay onto the last kept frame
  if (accDelay > 0 && selected.length > 0) {
    selected[selected.length - 1].delay += accDelay;
  }

  return selected;
}

// ── QR version detection ──────────────────────────────────────────────────────
/**
 * Find the minimum QR version that fits the longest URL we'll encode.
 * Lock it so every frame has the same grid size.
 */
async function detectQRVersion(baseUrl, maxFrameIndex) {
  const longestUrl = baseUrl.endsWith('/')
    ? baseUrl + String(maxFrameIndex).padStart(4, '0')
    : baseUrl;
  for (let v = MIN_QR_VERSION; v <= 40; v++) {
    try {
      QRCode.create(longestUrl, { errorCorrectionLevel: QR_ECC, version: v });
      return v;
    } catch (_) {
      // version too small, try next
    }
  }
  throw new Error('URL too long for any QR version: ' + longestUrl);
}

// ── QR matrix ────────────────────────────────────────────────────────────────
async function getQRMatrix(data, version) {
  const qr = QRCode.create(data, {
    errorCorrectionLevel: QR_ECC,
    version,
  });
  return qr.modules; // { size, data: Uint8Array }
}

// ── QR frame renderer ────────────────────────────────────────────────────────
/**
 * - Finder patterns + timing strips → pure black/white (scanner anchor points)
 * - All data modules                → frame color with HSL lightness clamped
 *                                     dark ≤ DARK_L_MAX, light ≥ LIGHT_L_MIN
 */
async function renderQRFrame(frame, qrMatrix) {
  const qrSize  = qrMatrix.size;
  const qzPx    = QUIET_MODULES * MODULE_PX;
  const outSize = qrSize * MODULE_PX + qzPx * 2;

  // Resize frame to full pixel resolution — one sample per output pixel.
  // Each module gets MODULE_PX × MODULE_PX unique color samples from the frame,
  // giving far more detail than solid-color blocks.
  const gridPx = qrSize * MODULE_PX;
  const sampledBuf = await sharp(Buffer.from(frame.pixels), {
    raw: { width: frame.width, height: frame.height, channels: 4 },
  })
    .resize(gridPx, gridPx, { fit: 'fill', kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer();

  // Output: RGBA, white background
  const out = new Uint8Array(outSize * outSize * 4);
  out.fill(255);

  for (let row = 0; row < qrSize; row++) {
    for (let col = 0; col < qrSize; col++) {
      const isDark     = qrMatrix.data[row * qrSize + col] !== 0;
      const structural = isStructuralModule(row, col, qrSize);
      const darkMax    = structural ? STRUCTURAL_DARK_L_MAX  : DATA_DARK_L_MAX;
      const lightMin   = structural ? STRUCTURAL_LIGHT_L_MIN : DATA_LIGHT_L_MIN;

      const baseX = qzPx + col * MODULE_PX;
      const baseY = qzPx + row * MODULE_PX;

      for (let py = 0; py < MODULE_PX; py++) {
        for (let px = 0; px < MODULE_PX; px++) {
          // Sample the individual pixel from the full-res resized frame
          const sx = col * MODULE_PX + px;
          const sy = row * MODULE_PX + py;
          const si = (sy * gridPx + sx) * 4;
          const fR = sampledBuf[si];
          const fG = sampledBuf[si + 1];
          const fB = sampledBuf[si + 2];

          const [r, g, b] = tintModule(fR, fG, fB, isDark, darkMax, lightMin);

          const oi = ((baseY + py) * outSize + (baseX + px)) * 4;
          out[oi]     = r;
          out[oi + 1] = g;
          out[oi + 2] = b;
          out[oi + 3] = 255;
        }
      }
    }
  }

  return { pixels: out, size: outSize };
}

// ── QR scannability check ────────────────────────────────────────────────────
function verifyQRFrame(pixels, size, expectedData) {
  const code = jsQR(new Uint8ClampedArray(pixels.buffer), size, size);
  if (!code) return { ok: false, reason: 'not detected' };
  if (code.data !== expectedData) return { ok: false, reason: `data mismatch: got "${code.data}"` };
  return { ok: true };
}

// ── GIF encoding ──────────────────────────────────────────────────────────────
async function encodeGif(qrFrames, outSize) {
  return new Promise((resolve, reject) => {
    const encoder = new GifEncoder(outSize, outSize, 'neuquant', true);
    const chunks  = [];

    encoder.createReadStream()
      .on('data',  d => chunks.push(d))
      .on('end',   () => resolve(Buffer.concat(chunks)))
      .on('error', reject);

    encoder.start();
    encoder.setRepeat(0);   // loop forever
    encoder.setQuality(10); // 1–20, lower = better quality

    for (const f of qrFrames) {
      encoder.setDelay(f.delay);
      encoder.addFrame(new Uint8ClampedArray(f.pixels.buffer));
    }

    encoder.finish();
  });
}

// ── Convert one file (GIF or video) ──────────────────────────────────────────
async function convertGif(inputPath, outputPath) {
  console.log(`\n📂 ${path.basename(inputPath)}`);
  const ext = path.extname(inputPath).toLowerCase();

  // 1. Decode frames (GIF or video)
  console.log('🎞️  Decoding frames...');
  let frames;
  if (ext === '.gif') {
    const inputBuf = fs.readFileSync(inputPath);
    const allFrames = decodeGifFrames(inputBuf);
    console.log(`   ${allFrames.length} frames (${allFrames[0].width}×${allFrames[0].height})`);
    const effectiveSkip = Math.max(1, Math.min(FRAME_SKIP, Math.floor(allFrames.length / MIN_OUT_FRAMES)));
    if (effectiveSkip !== FRAME_SKIP) {
      console.log(`   ⚡ skip reduced ${FRAME_SKIP}→${effectiveSkip} (too few frames)`);
    }
    frames = selectFrames(allFrames, effectiveSkip);
  } else {
    frames = await extractVideoFrames(inputPath);
    console.log(`   ${frames.length} frames extracted (${frames[0].width}×${frames[0].height})`);
  }
  console.log(`   ${frames.length} kept (every ${FRAME_SKIP})`);

  // 3. Detect and lock QR version
  const qrVersion = await detectQRVersion(BASE_URL, frames.length - 1);
  const qrModules = 17 + qrVersion * 4;
  const outPx     = qrModules * MODULE_PX + QUIET_MODULES * MODULE_PX * 2;
  console.log(`🔳 QR v${qrVersion} (${qrModules}×${qrModules} modules → ${outPx}px output)`);

  // 4. Render each frame as a QR code
  console.log('🎨 Rendering...');
  const qrFrames = [];
  let outSize    = 0;
  let warnCount  = 0;

  // If BASE_URL ends with '/', append zero-padded frame index.
  // If it doesn't, encode the URL as-is (same in every frame).
  const appendFrame = BASE_URL.endsWith('/');

  for (let i = 0; i < frames.length; i++) {
    const url = appendFrame
      ? BASE_URL + String(i).padStart(4, '0')
      : BASE_URL;

    const qrMatrix = await getQRMatrix(url, qrVersion);
    const { pixels, size } = await renderQRFrame(frames[i], qrMatrix);
    outSize = size;

    const check = verifyQRFrame(pixels, size, url);
    if (!check.ok) {
      console.warn(`   ⚠️  Frame ${i}: ${check.reason}`);
      warnCount++;
    }

    qrFrames.push({ pixels, delay: frames[i].delay });

    if ((i + 1) % 5 === 0 || i === frames.length - 1) {
      process.stdout.write(`\r   ${i + 1}/${frames.length} frames`);
    }
  }
  console.log('');

  if (warnCount > 0) {
    console.warn(`   ⚠️  ${warnCount}/${frames.length} frames may not scan — try larger modulePx`);
  } else {
    console.log(`   ✅ All ${frames.length} frames verified`);
  }

  // 5. Encode output GIF
  console.log('📼 Encoding...');
  const gifBuf = await encodeGif(qrFrames, outSize);

  fs.writeFileSync(outputPath, gifBuf);
  console.log(`✨ → ${outputPath} (${(gifBuf.length / 1024).toFixed(1)} KB)`);
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  // Collect input files
  let files;
  if (FILE_ARG) {
    files = [FILE_ARG];
  } else {
    files = fs.readdirSync(INPUT_DIR)
      .filter(f => SUPPORTED.some(e => f.toLowerCase().endsWith(e)));
    if (files.length === 0) {
      console.error(`❌ No supported files found in ${INPUT_DIR}`);
      console.error(`   Supported: ${SUPPORTED.join(', ')}`);
      process.exit(1);
    }
  }

  console.log(`gif-to-qr-code  |  ${files.length} file(s)  |  skip=${FRAME_SKIP}  |  module=${MODULE_PX}px`);
  console.log(`URL prefix: ${BASE_URL}`);

  for (const filename of files) {
    const inputPath  = path.join(INPUT_DIR, filename);
    // Always output as .gif regardless of input format
    const outputName = path.basename(filename, path.extname(filename)) + '.gif';
    const outputPath = path.join(OUTPUT_DIR, outputName);
    await convertGif(inputPath, outputPath);
  }

  console.log('\nDone. Output files are in ./output/');
}

main().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
