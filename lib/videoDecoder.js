'use strict';

const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const sharp  = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const { FRAME_SKIP } = require('./config');

/**
 * Extracts frames from a video file (MP4, MOV, WebM, AVI) using ffmpeg.
 * Applies FRAME_SKIP by outputting at source_fps / FRAME_SKIP.
 * Returns frames in the same shape as decodeGifFrames().
 * Requires ffmpeg installed on the system: brew install ffmpeg
 */
async function extractVideoFrames(inputPath) {
  const meta = await new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, data) => err ? reject(err) : resolve(data));
  });

  const videoStream = meta.streams.find(s => s.codec_type === 'video');
  if (!videoStream) throw new Error('No video stream found in ' + inputPath);

  const [num, den] = (videoStream.r_frame_rate || '30/1').split('/').map(Number);
  const sourceFps  = num / den;
  const outputFps  = sourceFps / FRAME_SKIP;
  const frameDelay = Math.max(20, Math.round(1000 / outputFps));
  const { width, height } = videoStream;

  console.log(`   source: ${sourceFps.toFixed(1)} fps  →  output: ${outputFps.toFixed(1)} fps  (delay ${frameDelay}ms)`);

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

  const frameFiles = fs.readdirSync(tmpDir).filter(f => f.endsWith('.png')).sort();

  const frames = [];
  for (const file of frameFiles) {
    const buf = await sharp(path.join(tmpDir, file))
      .ensureAlpha()
      .raw()
      .toBuffer();
    frames.push({ pixels: new Uint8Array(buf), delay: frameDelay, width, height });
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });

  return frames;
}

module.exports = { extractVideoFrames };
