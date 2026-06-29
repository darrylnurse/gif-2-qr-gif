'use strict';

const QRCode = require('qrcode');
const sharp  = require('sharp');
const {
  QR_ECC, MIN_QR_VERSION, MODULE_PX, QUIET_MODULES,
  STRUCTURAL_DARK_L_MAX, STRUCTURAL_LIGHT_L_MIN,
  DATA_DARK_L_MAX, DATA_LIGHT_L_MIN,
} = require('./config');
const { tintModule, isStructuralModule } = require('./colorUtils');

/**
 * Find the minimum QR version ≥ MIN_QR_VERSION that fits the longest URL.
 * Locking the version ensures every frame shares the same grid size.
 */
async function detectQRVersion(baseUrl, maxFrameIndex) {
  const longestUrl = baseUrl.endsWith('/')
    ? baseUrl + String(maxFrameIndex).padStart(4, '0')
    : baseUrl;

  for (let v = MIN_QR_VERSION; v <= 40; v++) {
    try {
      QRCode.create(longestUrl, { errorCorrectionLevel: QR_ECC, version: v });
      return v;
    } catch (_) { /* version too small, try next */ }
  }
  throw new Error('URL too long for any QR version: ' + longestUrl);
}

/** Build the QR bit matrix for a given data string and locked version. */
async function getQRMatrix(data, version) {
  const qr = QRCode.create(data, { errorCorrectionLevel: QR_ECC, version });
  return qr.modules; // { size, data: Uint8Array }
}

/**
 * Render one QR frame:
 * - Frame is resized to full pixel resolution (MODULE_PX px per module) so each
 *   module shows real frame texture rather than a solid color block.
 * - Structural modules (finder patterns, timing) get tight lightness clamping.
 * - Data modules get looser clamping for maximum color vibrancy.
 */
async function renderQRFrame(frame, qrMatrix) {
  const qrSize  = qrMatrix.size;
  const qzPx    = QUIET_MODULES * MODULE_PX;
  const gridPx  = qrSize * MODULE_PX;
  const outSize = gridPx + qzPx * 2;

  const sampledBuf = await sharp(Buffer.from(frame.pixels), {
    raw: { width: frame.width, height: frame.height, channels: 4 },
  })
    .resize(gridPx, gridPx, { fit: 'fill', kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer();

  const out = new Uint8Array(outSize * outSize * 4);
  out.fill(255); // white background / quiet zone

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
          const sx = col * MODULE_PX + px;
          const sy = row * MODULE_PX + py;
          const si = (sy * gridPx + sx) * 4;

          const [r, g, b] = tintModule(
            sampledBuf[si], sampledBuf[si + 1], sampledBuf[si + 2],
            isDark, darkMax, lightMin,
          );

          const oi = ((baseY + py) * outSize + (baseX + px)) * 4;
          out[oi] = r; out[oi + 1] = g; out[oi + 2] = b; out[oi + 3] = 255;
        }
      }
    }
  }

  return { pixels: out, size: outSize };
}

module.exports = { detectQRVersion, getQRMatrix, renderQRFrame };
