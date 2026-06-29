'use strict';

const path = require('path');

const SUPPORTED = ['.gif', '.mp4', '.mov', '.webm', '.avi'];
const firstArg  = process.argv[2];
const FILE_ARG  = (firstArg && SUPPORTED.some(e => firstArg.toLowerCase().endsWith(e))) ? firstArg : null;
const argOffset = FILE_ARG ? 1 : 0;

const QUIET_MODULES = Math.max(0, parseInt(process.argv[5 + argOffset] || '0', 10));

module.exports = {
  // ── Paths ────────────────────────────────────────────────────────────────────
  INPUT_DIR:  path.join(__dirname, '..', 'input'),
  OUTPUT_DIR: path.join(__dirname, '..', 'output'),
  SUPPORTED,
  FILE_ARG,

  // ── CLI args ─────────────────────────────────────────────────────────────────
  BASE_URL:       process.argv[2 + argOffset] || 'https://example.com/frame/',
  FRAME_SKIP:     Math.max(1, parseInt(process.argv[3 + argOffset] || '3', 10)),
  MODULE_PX:      Math.max(6, parseInt(process.argv[4 + argOffset] || '10', 10)),
  QUIET_MODULES,

  // ── Frame selection ───────────────────────────────────────────────────────────
  MIN_OUT_FRAMES: 8, // auto-reduce skip if result would have fewer frames than this

  // ── QR ───────────────────────────────────────────────────────────────────────
  QR_ECC:          'H', // High — 30% of modules can differ
  MIN_QR_VERSION:  15,  // 77×77 modules; increase for more squares / detail

  // ── Color ─────────────────────────────────────────────────────────────────────
  // Structural modules (finder patterns, timing) use tighter clamping so the
  // scanner can still orient itself. Data modules use looser clamping for vibrancy.
  STRUCTURAL_DARK_L_MAX:  0.28,
  STRUCTURAL_LIGHT_L_MIN: 0.72,
  DATA_DARK_L_MAX:        0.42,
  DATA_LIGHT_L_MIN:       0.58,
};
