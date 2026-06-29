#!/usr/bin/env node
'use strict';

/**
 * qrGif.js — entry point
 *
 * Converts GIF / MP4 / MOV / WebM / AVI into an animated GIF of artistic QR codes.
 * Each output frame is a scannable QR whose modules are colored using the
 * corresponding source frame pixels (HSL lightness clamped for scannability).
 *
 * Reads from ./input/, writes to ./output/ (always .gif)
 *
 * Usage:
 *   node qrGif.js [filename] [baseUrl] [frameSkip] [modulePx] [border]
 *
 *   filename  — file inside ./input/ (omit to process ALL supported files)
 *   baseUrl   — URL encoded in each QR (trailing slash = append frame index)
 *   frameSkip — keep every Nth frame, default 3 (auto-reduced for short sources)
 *   modulePx  — pixels per QR module, default 10
 *   border    — quiet zone in modules, default 0 (e.g. 4 = standard QR border)
 *
 * MP4/video requires ffmpeg: brew install ffmpeg
 *
 * Examples:
 *   node qrGif.js
 *   node qrGif.js cat.gif
 *   node qrGif.js clip.mp4 https://mysite.com/watch 3 10 4
 */

const fs   = require('fs');
const path = require('path');

const {
  INPUT_DIR, OUTPUT_DIR, SUPPORTED, FILE_ARG,
  BASE_URL, FRAME_SKIP, MODULE_PX, QUIET_MODULES, MIN_OUT_FRAMES,
} = require('./lib/config');
const { decodeGifFrames, selectFrames } = require('./lib/gifDecoder');
const { extractVideoFrames }            = require('./lib/videoDecoder');
const { detectQRVersion, getQRMatrix, renderQRFrame } = require('./lib/qrRenderer');
const { verifyQRFrame, encodeGif }      = require('./lib/gifEncoder');

fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// ── Convert one file ──────────────────────────────────────────────────────────
async function convertFile(inputPath, outputPath) {
  console.log(`\n📂 ${path.basename(inputPath)}`);
  const ext = path.extname(inputPath).toLowerCase();

  // 1. Decode frames
  console.log('🎞️  Decoding frames...');
  let frames;
  if (ext === '.gif') {
    const allFrames    = decodeGifFrames(fs.readFileSync(inputPath));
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
  console.log(`   ${frames.length} kept`);

  // 2. Lock QR version
  const qrVersion = await detectQRVersion(BASE_URL, frames.length - 1);
  const qrModules = 17 + qrVersion * 4;
  const outPx     = qrModules * MODULE_PX + QUIET_MODULES * MODULE_PX * 2;
  console.log(`🔳 QR v${qrVersion} (${qrModules}×${qrModules} modules → ${outPx}px)`);

  // 3. Render frames
  console.log('🎨 Rendering...');
  const appendFrame = BASE_URL.endsWith('/');
  const qrFrames    = [];
  let outSize       = 0;
  let warnCount     = 0;

  for (let i = 0; i < frames.length; i++) {
    const url      = appendFrame ? BASE_URL + String(i).padStart(4, '0') : BASE_URL;
    const qrMatrix = await getQRMatrix(url, qrVersion);
    const rendered = await renderQRFrame(frames[i], qrMatrix);
    outSize = rendered.size;

    const check = verifyQRFrame(rendered.pixels, rendered.size, url);
    if (!check.ok) { console.warn(`   ⚠️  Frame ${i}: ${check.reason}`); warnCount++; }

    qrFrames.push({ pixels: rendered.pixels, delay: frames[i].delay });

    if ((i + 1) % 5 === 0 || i === frames.length - 1) {
      process.stdout.write(`\r   ${i + 1}/${frames.length} frames`);
    }
  }
  console.log('');

  if (warnCount > 0) {
    console.warn(`   ⚠️  ${warnCount}/${frames.length} frames may not scan`);
  } else {
    console.log(`   ✅ All ${frames.length} frames verified`);
  }

  // 4. Encode GIF
  console.log('📼 Encoding...');
  const gifBuf = await encodeGif(qrFrames, outSize);
  fs.writeFileSync(outputPath, gifBuf);
  console.log(`✨ → ${outputPath} (${(gifBuf.length / 1024).toFixed(1)} KB)`);
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  const files = FILE_ARG
    ? [FILE_ARG]
    : fs.readdirSync(INPUT_DIR).filter(f => SUPPORTED.some(e => f.toLowerCase().endsWith(e)));

  if (files.length === 0) {
    console.error(`❌ No supported files found in ${INPUT_DIR}`);
    console.error(`   Supported: ${SUPPORTED.join(', ')}`);
    process.exit(1);
  }

  console.log(`qrGif  |  ${files.length} file(s)  |  skip=${FRAME_SKIP}  |  module=${MODULE_PX}px  |  border=${QUIET_MODULES}`);
  console.log(`URL: ${BASE_URL}`);

  for (const filename of files) {
    const inputPath  = path.join(INPUT_DIR, filename);
    const outputName = path.basename(filename, path.extname(filename)) + '.gif';
    const outputPath = path.join(OUTPUT_DIR, outputName);
    await convertFile(inputPath, outputPath);
  }

  console.log('\nDone. Output files are in ./output/');
}

main().catch(err => {
  console.error('❌', err.message);
  process.exit(1);
});
