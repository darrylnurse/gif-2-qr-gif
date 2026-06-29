'use strict';

const GifEncoder = require('gif-encoder-2');
const jsQR       = require('jsqr');

/**
 * Verify a rendered QR frame is actually scannable and encodes the expected data.
 * Run before GIF encoding so quantization artifacts don't mask render bugs.
 */
function verifyQRFrame(pixels, size, expectedData) {
  const code = jsQR(new Uint8ClampedArray(pixels.buffer), size, size);
  if (!code)                   return { ok: false, reason: 'not detected' };
  if (code.data !== expectedData) return { ok: false, reason: `data mismatch: got "${code.data}"` };
  return { ok: true };
}

/** Encode an array of { pixels, delay } frames into a GIF buffer. */
async function encodeGif(qrFrames, outSize) {
  return new Promise((resolve, reject) => {
    const encoder = new GifEncoder(outSize, outSize, 'neuquant', true);
    const chunks  = [];

    encoder.createReadStream()
      .on('data',  d => chunks.push(d))
      .on('end',   () => resolve(Buffer.concat(chunks)))
      .on('error', reject);

    encoder.start();
    encoder.setRepeat(0);    // loop forever
    encoder.setQuality(10);  // 1–20, lower = better quality

    for (const f of qrFrames) {
      encoder.setDelay(f.delay);
      encoder.addFrame(new Uint8ClampedArray(f.pixels.buffer));
    }

    encoder.finish();
  });
}

module.exports = { verifyQRFrame, encodeGif };
