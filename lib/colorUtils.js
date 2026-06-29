'use strict';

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
  return [Math.round(hue(h + 1/3) * 255), Math.round(hue(h) * 255), Math.round(hue(h - 1/3) * 255)];
}

/**
 * Tint a pixel toward dark or light while preserving its hue and saturation.
 * darkMax  — maximum lightness for dark modules  (e.g. 0.28)
 * lightMin — minimum lightness for light modules (e.g. 0.72)
 */
function tintModule(fR, fG, fB, isDark, darkMax, lightMin) {
  const [h, s, l] = rgbToHsl(fR, fG, fB);
  const newL = isDark ? Math.min(l, darkMax) : Math.max(l, lightMin);
  return hslToRgb(h, s, newL);
}

/**
 * Returns true for QR modules that must keep tight contrast so the scanner
 * can locate and orient the code: finder patterns (3 corners) + timing strips.
 */
function isStructuralModule(row, col, size) {
  if (row < 9 && col < 9)          return true; // top-left finder
  if (row < 9 && col >= size - 8)  return true; // top-right finder
  if (row >= size - 8 && col < 9)  return true; // bottom-left finder
  if (row === 6 || col === 6)       return true; // timing strips
  return false;
}

module.exports = { rgbToHsl, hslToRgb, tintModule, isStructuralModule };
