'use strict';

const omggif = require('omggif');

/**
 * Decode all GIF frames into full-canvas RGBA snapshots.
 * Handles disposal methods: keep (0/1), restore-to-bg (2), restore-to-prev (3).
 */
function decodeGifFrames(buffer) {
  const reader    = new omggif.GifReader(buffer);
  const { width, height } = reader;
  const numFrames = reader.numFrames();

  const canvas    = new Uint8Array(width * height * 4);
  let prevCanvas  = null;
  const frames    = [];

  for (let i = 0; i < numFrames; i++) {
    const info = reader.frameInfo(i);

    if (i > 0) {
      const prevInfo = reader.frameInfo(i - 1);
      switch (prevInfo.disposal) {
        case 2: canvas.fill(0); break;                          // restore to background
        case 3: if (prevCanvas) canvas.set(prevCanvas); break;  // restore to previous
        // 0, 1: leave canvas as-is
      }
    }

    prevCanvas = new Uint8Array(canvas);
    reader.decodeAndBlitFrameRGBA(i, canvas);

    frames.push({
      pixels: new Uint8Array(canvas),
      delay:  Math.max(20, (info.delay || 10) * 10), // centiseconds → ms
      width,
      height,
    });
  }

  return frames;
}

/**
 * Select every Nth frame, accumulating skipped delays into the kept frame.
 * Preserves total animation duration at a lower framerate.
 */
function selectFrames(frames, skip) {
  const selected = [];
  let accDelay   = 0;

  for (let i = 0; i < frames.length; i++) {
    accDelay += frames[i].delay;
    if (i % skip === 0) {
      selected.push({ ...frames[i], delay: accDelay });
      accDelay = 0;
    }
  }

  if (accDelay > 0 && selected.length > 0) {
    selected[selected.length - 1].delay += accDelay;
  }

  return selected;
}

module.exports = { decodeGifFrames, selectFrames };
