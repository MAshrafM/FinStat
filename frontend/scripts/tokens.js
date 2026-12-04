#!/usr/bin/env node
/**
 * Design Tokens CLI & Multi-Theme Contrast Verification Tool
 * FinStat Multi-Theme Expansion — Governed by MULTI-THEME-ACTION-PLAN.md (v1.8)
 *
 * Usage:
 *   node frontend/scripts/tokens.js --check --tables
 *   node frontend/scripts/tokens.js --check --fonts
 *   node frontend/scripts/tokens.js --check
 *   node frontend/scripts/tokens.js --write
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '../..');
const TOKENS_PATH = path.join(ROOT_DIR, 'frontend/src/styles/tokens.json');
const CSS_PATH = path.join(ROOT_DIR, 'frontend/src/styles/tokens.css');
const MANIFEST_PATH = path.join(ROOT_DIR, 'frontend/src/styles/themeManifest.generated.js');
const BOOTSTRAP_PATH = path.join(ROOT_DIR, 'frontend/public/theme-bootstrap.js');
const PLAN_PATH = path.join(ROOT_DIR, 'docs/archive/02-ui-dark-graphite/UI-UX-PLAN.md');
const FONTS_DIR = path.join(ROOT_DIR, 'frontend/src/assets/fonts');

// --- WCAG 2.1 Relative Luminance & Contrast Math (Gamma 2.4, threshold 0.04045) ---

function srgb(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
  const cleanHex = hex.replace('#', '');
  const r = parseInt(cleanHex.slice(0, 2), 16);
  const g = parseInt(cleanHex.slice(2, 4), 16);
  const b = parseInt(cleanHex.slice(4, 6), 16);
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
}

function calculateContrast(hex1, hex2) {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const max = Math.max(l1, l2);
  const min = Math.min(l1, l2);
  return ((max + 0.05) / (min + 0.05)).toFixed(2);
}

function compositeColor(rgbaStr, bgHex) {
  const match = rgbaStr.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/);
  if (!match) return null;
  const r = parseInt(match[1], 10);
  const g = parseInt(match[2], 10);
  const b = parseInt(match[3], 10);
  const a = match[4] !== undefined ? parseFloat(match[4]) : 1;

  const cleanBg = bgHex.replace('#', '');
  const bgR = parseInt(cleanBg.slice(0, 2), 16);
  const bgG = parseInt(cleanBg.slice(2, 4), 16);
  const bgB = parseInt(cleanBg.slice(4, 6), 16);

  const cR = Math.round(a * r + (1 - a) * bgR).toString(16).padStart(2, '0');
  const cG = Math.round(a * g + (1 - a) * bgG).toString(16).padStart(2, '0');
  const cB = Math.round(a * b + (1 - a) * bgB).toString(16).padStart(2, '0');

  return '#' + cR + cG + cB;
}

// --- Token Resolution ---

function mergeThemeTokens(tokensData, themeName) {
  if (!tokensData.themes) return tokensData;
  const themeObj = tokensData.themes[themeName];
  if (!themeObj) return null;
  return {
    ...(tokensData.shared || {}),
    ...themeObj,
    tables: tokensData.tables,
  };
}

function resolveHex(tokenOrHex, themeTokens) {
  if (!tokenOrHex) return null;
  if (/^#[0-9a-f]{6}$/i.test(tokenOrHex) || tokenOrHex.startsWith('rgba(') || tokenOrHex.startsWith('rgb(')) {
    return tokenOrHex;
  }
  if (tokenOrHex.startsWith('var(')) {
    const match = tokenOrHex.match(/var\(([^)]+)\)/);
    if (match) return resolveHex(match[1], themeTokens);
  }

  const sections = ['metaTheme', 'surfaces', 'borders', 'text', 'tones', 'actions', 'focus', 'platformSurfaces', 'accents', 'charts'];
  for (const s of sections) {
    if (themeTokens[s] && themeTokens[s][tokenOrHex]) {
      const val = themeTokens[s][tokenOrHex];
      if (/^#[0-9a-f]{6}$/i.test(val) || val.startsWith('rgba(') || val.startsWith('rgb(')) return val;
      if (val.startsWith('var(')) return resolveHex(val, themeTokens);
    }
  }
  return null;
}

function resolveOpaqueOnStops(valOrRgba, stops) {
  if (!valOrRgba) return [];
  if (/^#[0-9a-f]{6}$/i.test(valOrRgba)) return [valOrRgba];
  if (valOrRgba.startsWith('rgba(') || valOrRgba.startsWith('rgb(')) {
    return stops.map((s) => compositeColor(valOrRgba, s));
  }
  return [];
}

function extractBackdropStops(backdropVal, fallbackBgHex) {
  if (!backdropVal || backdropVal === 'none') {
    return [fallbackBgHex];
  }
  if (/rgba?\(|hsla?\(/i.test(backdropVal)) {
    throw new Error(`--fs-canvas-backdrop must use opaque 6-digit hex stops only (found rgb/hsl): ${backdropVal}`);
  }
  const hexes = backdropVal.match(/#[0-9a-fA-F]{6}\b/g);
  if (!hexes || hexes.length === 0) {
    throw new Error(`--fs-canvas-backdrop has no parseable 6-digit hex stops: ${backdropVal}`);
  }
  const sorted = [...new Set(hexes.map((h) => h.toLowerCase()))].sort(
    (a, b) => relativeLuminance(a) - relativeLuminance(b)
  );
  return [sorted[0], sorted[sorted.length - 1]];
}

// --- Table Generation matching UI-UX-PLAN.md §4.9 verbatim ---

function generateMarkdownTables(tokensData) {
  const tokens = mergeThemeTokens(tokensData, 'dark');
  const surfaceHex = tokens.surfaces['--fs-surface'];
  const bgHex = tokens.surfaces['--fs-bg'];
  const raisedHex = tokens.surfaces['--fs-surface-raised'];

  const textRows = [];
  textRows.push('| Pair | Surface | bg | Raised | Target | Status |');
  textRows.push('| :--- | ---: | ---: | ---: | ---: | :--- |');

  for (const item of tokens.tables.textPairs) {
    let surfaceVal = '—';
    let bgVal = '—';
    let raisedVal = '—';

    const fgHex = resolveHex(item.foreground, tokens);
    const bgOverride = item.background ? resolveHex(item.background, tokens) : null;

    if (bgOverride) {
      surfaceVal = calculateContrast(fgHex, bgOverride);
    } else if (fgHex) {
      surfaceVal = calculateContrast(fgHex, surfaceHex);
      bgVal = calculateContrast(fgHex, bgHex);
      raisedVal = calculateContrast(fgHex, raisedHex);
    }

    if (item.pair.includes('--fs-text-4')) {
      surfaceVal = `**${surfaceVal}**`;
    }

    textRows.push(`| ${item.pair} | ${surfaceVal} | ${bgVal} | ${raisedVal} | ${item.target} | ${item.status} |`);
  }

  const nonTextRows = [];
  nonTextRows.push('| Pair | Surface | bg | Raised | Status |');
  nonTextRows.push('| :--- | ---: | ---: | ---: | :--- |');

  for (const item of tokens.tables.nonTextPairs) {
    let surfaceVal = '—';
    let bgVal = '—';
    let raisedVal = '—';

    if (item.column === 'bg') {
      const fg = resolveHex(item.foreground, tokens);
      bgVal = calculateContrast(fg, bgHex);
    } else if (item.token) {
      const hex = resolveHex(item.token, tokens);
      surfaceVal = calculateContrast(hex, surfaceHex);
      bgVal = calculateContrast(hex, bgHex);
      raisedVal = calculateContrast(hex, raisedHex);
      if (item.pair.includes('--fs-border-control')) {
        raisedVal = `**${raisedVal}**`;
      }
    } else if (item.foreground && item.background) {
      const fg = resolveHex(item.foreground, tokens);
      const bg = resolveHex(item.background, tokens);
      const ratio = calculateContrast(fg, bg);
      if (item.pair.includes('--fs-focus-ring')) {
        surfaceVal = `**${ratio}**`;
      } else {
        surfaceVal = ratio;
      }
    } else if (item.foreground) {
      const fg = resolveHex(item.foreground, tokens);
      if (item.pair.startsWith('Chart grey')) {
        surfaceVal = calculateContrast(fg, surfaceHex);
        raisedVal = calculateContrast(fg, raisedHex);
        if (item.pair.startsWith('Chart grey 3')) {
          raisedVal = `**${raisedVal}**`;
        }
      }
    }

    nonTextRows.push(`| ${item.pair} | ${surfaceVal} | ${bgVal} | ${raisedVal} | ${item.status} |`);
  }

  const platformRows = [];
  platformRows.push('| Pair | Surface | Status |');
  platformRows.push('| :--- | ---: | :--- |');

  if (tokens.tables.platformSurfaces) {
    for (const item of tokens.tables.platformSurfaces) {
      const fgVal = resolveHex(item.foreground, tokens);
      const bgVal = resolveHex(item.background, tokens);
      let ratio = '—';

      if (fgVal && bgVal) {
        if (fgVal.startsWith('rgba(')) {
          const comp = compositeColor(fgVal, bgVal);
          ratio = calculateContrast(comp, bgVal);
        } else {
          ratio = calculateContrast(fgVal, bgVal);
        }
      }

      platformRows.push(`| ${item.pair} | ${ratio} | ${item.status} |`);
    }
  }

  return (
    `#### 4.9.1 Text pairs\n\n` +
    textRows.join('\n') +
    `\n\n` +
    `#### 4.9.2 Non-text pairs (WCAG 1.4.11, 3:1)\n\n` +
    nonTextRows.join('\n') +
    `\n\n` +
    `#### 4.9.3 Platform surfaces\n\n` +
    platformRows.join('\n')
  );
}

// --- Multi-Theme WCAG 2.1 AA Verification ---

function verifyAllThemesContrast(tokensData) {
  const errors = [];
  const themeNames = Object.keys(tokensData.themes || {});
  if (themeNames.length === 0) {
    errors.push('No themes found under tokens.themes');
    return errors;
  }

  for (const themeName of themeNames) {
    const t = mergeThemeTokens(tokensData, themeName);
    const scheme = t.metaTheme?.['--fs-color-scheme'];
    if (scheme !== 'dark' && scheme !== 'light') {
      errors.push(`[${themeName}] --fs-color-scheme must be 'dark' or 'light' (got: ${scheme})`);
    }
    const themeColor = t.metaTheme?.['--fs-theme-color'];
    if (!themeColor || !/^#[0-9a-f]{6}$/i.test(themeColor)) {
      errors.push(`[${themeName}] --fs-theme-color must be an opaque 6-digit hex (got: ${themeColor})`);
    }

    const bgHex = resolveHex('--fs-bg', t);
    let stops;
    try {
      stops = extractBackdropStops(t.surfaces?.['--fs-canvas-backdrop'], bgHex);
    } catch (err) {
      errors.push(`[${themeName}] ${err.message}`);
      continue;
    }

    const glassVal = resolveHex('--fs-surface-glass', t);
    const isTranslucent = Boolean(glassVal && glassVal.startsWith('rgba('));
    const minTextRatio = isTranslucent ? 4.8 : 4.5;
    const surfs = resolveOpaqueOnStops(glassVal, stops);

    const extraSurfaceKeys = ['--fs-surface-raised', '--fs-row-hover', '--fs-surface-sunken'];
    const allTextSurfaces = [{ key: '--fs-surface-glass', list: surfs }];
    for (const sk of extraSurfaceKeys) {
      const raw = resolveHex(sk, t);
      const resolved = resolveOpaqueOnStops(raw, stops);
      if (resolved.length === 0) {
        errors.push(`[${themeName}] Could not resolve ${sk} (got: ${raw})`);
      } else {
        allTextSurfaces.push({ key: sk, list: resolved });
      }
    }

    const textTokens = ['--fs-text', '--fs-text-2', '--fs-text-3', '--fs-positive', '--fs-negative', '--fs-warning'];
    for (const tok of textTokens) {
      const fg = resolveHex(tok, t);
      if (!fg) {
        errors.push(`[${themeName}] Missing text token ${tok}`);
        continue;
      }
      for (const surf of allTextSurfaces) {
        const minCr = Math.min(...surf.list.map((s) => parseFloat(calculateContrast(fg, s))));
        if (minCr < minTextRatio) {
          errors.push(`[${themeName}] ${tok} on ${surf.key} contrast ${minCr.toFixed(2)} < ${minTextRatio}:1`);
        }
      }
      if (isTranslucent) {
        const fallbackHex = resolveHex('--fs-glass-fallback-surface', t);
        const fallbackCr = parseFloat(calculateContrast(fg, fallbackHex));
        if (fallbackCr < 4.5) {
          errors.push(`[${themeName}] ${tok} on --fs-glass-fallback-surface contrast ${fallbackCr.toFixed(2)} < 4.5:1`);
        }
      }
    }

    // Light --fs-text-4 must meet 4.5:1 on all surfaces because Trades.css active hints use it (MT-3A m-1)
    if (themeName === 'light') {
      const text4 = resolveHex('--fs-text-4', t);
      const lightBg = resolveOpaqueOnStops(resolveHex('--fs-bg', t), stops);
      const lightText4Surfaces = [...allTextSurfaces, { key: '--fs-bg', list: lightBg }];
      for (const surf of lightText4Surfaces) {
        const minCr = Math.min(...surf.list.map((s) => parseFloat(calculateContrast(text4, s))));
        if (minCr < 4.5) {
          errors.push(`[${themeName}] --fs-text-4 on ${surf.key} contrast ${minCr.toFixed(2)} < 4.5:1`);
        }
      }
    }

    // Accent text on base, hover, and active accent surfaces (L-1)
    const accentText = resolveHex('--fs-accent-text', t);
    for (const accKey of ['--fs-accent', '--fs-accent-hover', '--fs-accent-active']) {
      const accBg = resolveHex(accKey, t);
      const accentCr = parseFloat(calculateContrast(accentText, accBg));
      if (accentCr < 4.5) {
        errors.push(`[${themeName}] --fs-accent-text on ${accKey} contrast ${accentCr.toFixed(2)} < 4.5:1`);
      }
    }

    // Focus ring vs surface & bg
    const focusColor = resolveHex('--fs-focus-ring-color', t);
    const focusSurfMin = Math.min(...surfs.map((s) => parseFloat(calculateContrast(focusColor, s))));
    const focusBgMin = Math.min(...stops.map((s) => parseFloat(calculateContrast(focusColor, s))));
    if (focusSurfMin < 3.0 || focusBgMin < 3.0) {
      errors.push(`[${themeName}] --fs-focus-ring-color contrast (surf=${focusSurfMin.toFixed(2)}, bg=${focusBgMin.toFixed(2)}) < 3.0:1`);
    }

    // Interactive border / glass highlight
    if (themeName !== 'dark') {
      const borderCtrl = resolveHex('--fs-border-control', t);
      const borderSurfs = resolveOpaqueOnStops(borderCtrl, stops);
      const borderMin = Math.min(
        ...borderSurfs.flatMap((b, idx) => [parseFloat(calculateContrast(b, stops[idx]))])
      );
      if (borderMin < 3.0) {
        errors.push(`[${themeName}] --fs-border-control contrast ${borderMin.toFixed(2)} < 3.0:1`);
      }
    }

    // Chart series >= 3.0:1 vs surface & >= 1.35:1 adjacent
    const greys = ['--fs-chart-grey-1', '--fs-chart-grey-2', '--fs-chart-grey-3', '--fs-chart-grey-4'].map((k) => resolveHex(k, t));
    for (let i = 0; i < greys.length; i++) {
      const gMin = Math.min(...surfs.map((s) => parseFloat(calculateContrast(greys[i], s))));
      if (gMin < 3.0) {
        errors.push(`[${themeName}] --fs-chart-grey-${i + 1} contrast ${gMin.toFixed(2)} < 3.0:1`);
      }
      if (i < greys.length - 1) {
        const adjCr = parseFloat(calculateContrast(greys[i], greys[i + 1]));
        if (adjCr < 1.35) {
          errors.push(`[${themeName}] --fs-chart-grey-${i + 1} vs ${i + 2} contrast ${adjCr.toFixed(2)} < 1.35:1`);
        }
      }
    }

    // Category-chart extension ([grey1..4, warning, positive] in ExpenditureAnalysisPage):
    // grey-4 <-> warning is the actual adjacent pair; grey-4 <-> positive is extra robustness.
    // Note: adjacent warning <-> positive (1.01-1.24) is a documented non-gated exception
    // mitigated by distinct amber vs green hues, legend, 1px surface arc borders, and bar gaps.
    const warnHex = resolveHex('--fs-warning', t);
    const posHex = resolveHex('--fs-positive', t);
    const g4WarnCr = parseFloat(calculateContrast(greys[3], warnHex));
    if (g4WarnCr < 1.35) {
      errors.push(`[${themeName}] --fs-chart-grey-4 vs --fs-warning contrast ${g4WarnCr.toFixed(2)} < 1.35:1`);
    }
    const g4PosCr = parseFloat(calculateContrast(greys[3], posHex));
    if (g4PosCr < 1.35) {
      errors.push(`[${themeName}] --fs-chart-grey-4 vs --fs-positive contrast ${g4PosCr.toFixed(2)} < 1.35:1`);
    }
  }

  return errors;
}

// --- Font Budget Verification ---

function checkFonts() {
  const requiredFiles = [
    'IBMPlexSans-Regular.woff2',
    'IBMPlexSans-Medium.woff2',
    'IBMPlexSans-SemiBold.woff2',
    'IBMPlexMono-Regular.woff2',
  ];
  const oflFile = 'OFL.txt';

  if (!fs.existsSync(FONTS_DIR)) {
    console.error(`✗ Font directory not found: ${FONTS_DIR}`);
    process.exit(1);
  }

  const oflPath = path.join(FONTS_DIR, oflFile);
  if (!fs.existsSync(oflPath) || fs.statSync(oflPath).size === 0) {
    console.error(`✗ OFL license file missing or empty: ${oflPath}`);
    process.exit(1);
  }

  let totalBytes = 0;
  for (const file of requiredFiles) {
    const filePath = path.join(FONTS_DIR, file);
    if (!fs.existsSync(filePath)) {
      console.error(`✗ Required font file missing: ${filePath}`);
      process.exit(1);
    }
    const stat = fs.statSync(filePath);
    if (stat.size === 0) {
      console.error(`✗ Font file empty: ${filePath}`);
      process.exit(1);
    }
    totalBytes += stat.size;
  }

  const budgetBytes = 90 * 1024;
  const totalKb = (totalBytes / 1024).toFixed(2);

  if (totalBytes > budgetBytes) {
    console.error(`✗ Font budget exceeded: ${totalKb} KB > 90.00 KB limit`);
    process.exit(1);
  }

  console.log(`✓ All 4 IBM Plex woff2 files present. Total: ${totalKb} KB (<= 90 KB budget). OFL verified.`);
  process.exit(0);
}

// --- CSS & Manifest Generators ---

function generateTokensCss(tokensData) {
  const sharedSections = [
    { key: 'radii', comment: 'Radii (8px ceiling)' },
    { key: 'motion', comment: 'Motion Durations & Curves' },
    { key: 'zIndex', comment: 'Z-Index Scale' },
    { key: 'breakpoints', comment: 'Breakpoints' },
    { key: 'typography', comment: 'Typography Tokens' },
    { key: 'swatches', comment: 'Static Settings Swatch Tokens (MT-2A / B14)' },
  ];

  const themeSections = [
    { key: 'metaTheme', comment: 'Theme Metadata' },
    { key: 'surfaces', comment: 'Surfaces' },
    { key: 'borders', comment: 'Borders' },
    { key: 'text', comment: 'Typography & Text Colors' },
    { key: 'tones', comment: 'Semantic Tones' },
    { key: 'charts', comment: 'Chart Series Tokens' },
    { key: 'accents', comment: 'Interactive Accent (FinStat Brand Teal)' },
    { key: 'actions', comment: 'Action Tokens' },
    { key: 'focus', comment: 'Focus Ring & Offset' },
    { key: 'platformSurfaces', comment: 'Platform Surfaces & Scrim' },
    { key: 'shadows', comment: 'Shadows' },
  ];

  const lines = [];
  lines.push('/* fs-tokens:start */');

  for (const [themeName, themeObj] of Object.entries(tokensData.themes)) {
    if (themeName === 'dark') {
      lines.push(':root,');
      lines.push(':root[data-fs-theme="dark"] {');
    } else {
      lines.push(`:root[data-fs-theme="${themeName}"] {`);
    }

    for (const { key, comment } of themeSections) {
      if (!themeObj[key]) continue;
      lines.push(`  /* ${comment} */`);
      for (const [prop, val] of Object.entries(themeObj[key])) {
        if (prop.startsWith('_')) continue;
        lines.push(`  ${prop}: ${val};`);
      }
      lines.push('');
    }

    if (themeName === 'dark' && tokensData.shared) {
      for (const { key, comment } of sharedSections) {
        if (!tokensData.shared[key]) continue;
        lines.push(`  /* ${comment} */`);
        for (const [prop, val] of Object.entries(tokensData.shared[key])) {
          if (prop.startsWith('_')) continue;
          lines.push(`  ${prop}: ${val};`);
        }
        lines.push('');
      }
    }

    if (lines[lines.length - 1] === '') lines.pop();
    lines.push('}');
    lines.push('');
  }

  if (lines[lines.length - 1] === '') lines.pop();
  lines.push('/* fs-tokens:end */\n');

  return lines.join('\n');
}

function getThemeColorMap(tokensData) {
  const map = {};
  for (const [id, themeObj] of Object.entries(tokensData.themes || {})) {
    map[id] = themeObj.metaTheme['--fs-theme-color'];
  }
  return map;
}

function generateManifestJs(tokensData) {
  const map = getThemeColorMap(tokensData);
  const ids = Object.keys(map);
  return [
    '/* eslint-disable no-restricted-syntax */',
    '// AUTO-GENERATED by frontend/scripts/tokens.js --write. Do not edit manually.',
    `export const THEME_MAP = ${JSON.stringify(map, null, 2)};`,
    `export const THEME_IDS = ${JSON.stringify(ids)};`,
    '',
  ].join('\n');
}

function generateBootstrapSentinelBlock(tokensData) {
  const map = getThemeColorMap(tokensData);
  return [
    '/* fs-theme-map:start */',
    `  window.__FS_THEME_MAP__ = ${JSON.stringify(map)};`,
    '  /* fs-theme-map:end */',
  ].join('\n');
}

function verifyBootstrapSync(tokensData) {
  if (!fs.existsSync(BOOTSTRAP_PATH)) {
    return { skipped: true, errors: [] };
  }
  const content = fs.readFileSync(BOOTSTRAP_PATH, 'utf8');
  const startMatches = content.match(/\/\* fs-theme-map:start \*\//g) || [];
  const endMatches = content.match(/\/\* fs-theme-map:end \*\//g) || [];
  if (startMatches.length !== 1 || endMatches.length !== 1) {
    return {
      skipped: false,
      errors: [`theme-bootstrap.js must contain exactly one fs-theme-map:start and fs-theme-map:end sentinel (found ${startMatches.length}/${endMatches.length})`],
    };
  }
  const match = content.match(/window\.__FS_THEME_MAP__\s*=\s*(\{[^}]+\})/);
  if (!match) {
    return { skipped: false, errors: ['Could not parse window.__FS_THEME_MAP__ in theme-bootstrap.js'] };
  }
  let parsed;
  try {
    parsed = JSON.parse(match[1]);
  } catch (e) {
    return { skipped: false, errors: [`Invalid JSON in window.__FS_THEME_MAP__: ${e.message}`] };
  }
  const expected = getThemeColorMap(tokensData);
  const expKeys = Object.keys(expected).sort();
  const actKeys = Object.keys(parsed).sort();
  if (JSON.stringify(expKeys) !== JSON.stringify(actKeys)) {
    return { skipped: false, errors: [`Theme ID mismatch in theme-bootstrap.js: expected [${expKeys}], got [${actKeys}]`] };
  }
  const errs = [];
  for (const k of expKeys) {
    if (parsed[k] !== expected[k]) {
      errs.push(`theme-bootstrap.js color mismatch for '${k}': expected ${expected[k]}, got ${parsed[k]}`);
    }
  }
  return { skipped: false, errors: errs };
}

// --- Main Execution Modes ---

function main() {
  const args = process.argv.slice(2);
  const isCheckTables = args.includes('--check') && args.includes('--tables');
  const isCheckFonts = args.includes('--check') && args.includes('--fonts');
  const isCheck = args.includes('--check') && !isCheckTables && !isCheckFonts;
  const isWrite = args.includes('--write');

  if (isCheckFonts) {
    checkFonts();
    return;
  }

  if (!isCheckTables && !isCheck && !isWrite) {
    console.log('Usage:');
    console.log('  node frontend/scripts/tokens.js --check');
    console.log('  node frontend/scripts/tokens.js --check --tables');
    console.log('  node frontend/scripts/tokens.js --check --fonts');
    console.log('  node frontend/scripts/tokens.js --write');
    process.exit(1);
  }

  if (!fs.existsSync(TOKENS_PATH)) {
    console.error(`Error: tokens.json not found at ${TOKENS_PATH}`);
    process.exit(1);
  }
  if (!fs.existsSync(PLAN_PATH)) {
    console.error(`Error: UI-UX-PLAN.md not found at ${PLAN_PATH}`);
    process.exit(1);
  }

  const tokensData = JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8'));
  const generatedMarkdown = generateMarkdownTables(tokensData);
  const generatedCss = generateTokensCss(tokensData);
  const generatedManifest = generateManifestJs(tokensData);

  const planContent = fs.readFileSync(PLAN_PATH, 'utf8').replace(/\r\n/g, '\n');
  const startMarker = '#### 4.9.1 Text pairs';
  const endMarker = '**Rules derived from the table:**';
  const startIndex = planContent.indexOf(startMarker);
  const endIndex = planContent.indexOf(endMarker);

  if (startIndex === -1 || endIndex === -1) {
    console.error(`Error: Could not locate §4.9 table markers in ${PLAN_PATH}`);
    process.exit(1);
  }

  const currentTablesBlock = planContent.substring(startIndex, endIndex).trim();
  const expectedTablesBlock = generatedMarkdown.trim();

  if (isCheckTables) {
    if (currentTablesBlock === expectedTablesBlock) {
      console.log('✓ All §4.9 contrast tables (including §4.9.3) match tokens.json exactly! (0 drift)');
      process.exit(0);
    } else {
      console.error('✗ Contrast tables drift detected in §4.9.');
      process.exit(1);
    }
  }

  if (isCheck) {
    let hasError = false;

    if (currentTablesBlock === expectedTablesBlock) {
      console.log('✓ All §4.9 contrast tables match tokens.json (0 drift).');
    } else {
      console.error('✗ Contrast tables drift detected in §4.9.');
      hasError = true;
    }

    if (!fs.existsSync(CSS_PATH) || fs.readFileSync(CSS_PATH, 'utf8').replace(/\r\n/g, '\n') !== generatedCss) {
      console.error('✗ tokens.css drift detected.');
      hasError = true;
    } else {
      console.log('✓ tokens.css matches tokens.json verbatim (0 drift).');
    }

    if (!fs.existsSync(MANIFEST_PATH) || fs.readFileSync(MANIFEST_PATH, 'utf8').replace(/\r\n/g, '\n') !== generatedManifest) {
      console.error('✗ themeManifest.generated.js drift detected.');
      hasError = true;
    } else {
      console.log('✓ themeManifest.generated.js matches tokens.json verbatim (0 drift).');
    }

    const bootstrapRes = verifyBootstrapSync(tokensData);
    if (bootstrapRes.skipped) {
      console.log('• theme-bootstrap.js not yet created (MT-2B); parity check skipped cleanly.');
    } else if (bootstrapRes.errors.length > 0) {
      bootstrapRes.errors.forEach((e) => console.error(`✗ ${e}`));
      hasError = true;
    } else {
      console.log('✓ theme-bootstrap.js matches tokens.json verbatim (0 drift).');
    }

    const contrastErrors = verifyAllThemesContrast(tokensData);
    if (contrastErrors.length > 0) {
      contrastErrors.forEach((e) => console.error(`✗ Contrast check: ${e}`));
      hasError = true;
    } else {
      console.log(`✓ Multi-theme WCAG 2.1 AA contrast passed (${Object.keys(tokensData.themes).join(', ')}).`);
    }

    if (hasError) process.exit(1);
    console.log('✓ All tokens checks passed successfully.');
    process.exit(0);
  }

  if (isWrite) {
    const updatedPlan =
      planContent.substring(0, startIndex) +
      generatedMarkdown +
      '\n\n' +
      planContent.substring(endIndex);
    fs.writeFileSync(PLAN_PATH, updatedPlan, 'utf8');
    fs.writeFileSync(CSS_PATH, generatedCss, 'utf8');
    fs.writeFileSync(MANIFEST_PATH, generatedManifest, 'utf8');
    console.log(`✓ Generated tokens.css and themeManifest.generated.js`);

    if (fs.existsSync(BOOTSTRAP_PATH)) {
      const bContent = fs.readFileSync(BOOTSTRAP_PATH, 'utf8');
      const updatedB = bContent.replace(
        /\/\* fs-theme-map:start \*\/[\s\S]*?\/\* fs-theme-map:end \*\//,
        generateBootstrapSentinelBlock(tokensData)
      );
      fs.writeFileSync(BOOTSTRAP_PATH, updatedB, 'utf8');
      console.log('✓ Updated fs-theme-map sentinel in theme-bootstrap.js');
    }
    process.exit(0);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  relativeLuminance,
  calculateContrast,
  compositeColor,
  generateMarkdownTables,
  generateTokensCss,
  verifyAllThemesContrast,
  resolveHex,
};
