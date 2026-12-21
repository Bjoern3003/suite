import { LAYOUT } from '../repo/layout.mjs';

export const GREEN = '#449841';
export const WHITE = '#fff';

export const num = (v) => String(Math.round(v * 1e4) / 1e4);
export const ev = (v) => 2 * Math.round(v / 2);
const SCHWELLE_STARK = 30;
export const th = (S) => (S >= 66 ? 6 : S >= SCHWELLE_STARK ? 4 : 2);
export const thGross = (S) => (S >= 66 ? ev(S / 16) : th(S));
export const mx = (S, [x, y, w, h]) => [S - x - w, y, w, h];
export const my = (S, [x, y, w, h]) => [x, S - y - h, w, h];
export const mp = (S, r) => mx(S, my(S, r));
export const tr = ([x, y, w, h]) => [y, x, h, w];

export const GLYPHS = {
  editor: (S) => {
    const t = thGross(S), sp = Math.max(t + 2, ev(S * 0.26)), r = Math.max(1, ev(S / 32));
    const linien = [[0, 0, S, t], [0, S - t, S, t], [0, 0, t, S], [S - t, 0, t, S], [sp, 0, t, S]];
    const x = sp + t + r, w = S - t - r - x;
    for (const f of [0.3, 0.55]) linien.push([x, ev(S * f) - t / 2, w, t]);
    return { linien, flaechen: [] };
  },
  virtual: (S) => {
    const t = thGross(S), c = Math.max(2 * t, ev(S * 0.26)), m = Math.max(t, ev(S * 0.2));
    const r = [];
    const corner = [[0, 0, c, t], [0, 0, t, c]];
    corner.forEach((q) => r.push(q, mx(S, q), my(S, q), mp(S, q)));
    const mid = [(S - m) / 2, 0, m, t];
    r.push(mid, my(S, mid), tr(mid), mx(S, tr(mid)));
    const n = Math.max(2 * t, ev(S * 0.36));
    return { linien: r, flaechen: [[(S - n) / 2, (S - n) / 2, n, n]] };
  },
  devices: (S) => {
    const t = th(S), g = S < 20 ? 1 : Math.max(2, ev(S / 14));
    const w = Math.max(t + 2, 2 * Math.floor((S - 2 * g) / 6));
    const breite = 3 * w + 2 * g, x0 = Math.floor((S - breite) / 2);
    const stub = Math.max(t, ev(S / 9));
    const yOben = Math.floor((S - (2 * w + 2 * stub + t)) / 2), by = yOben + w + stub, yUnten = by + t + stub;
    const drei = [0, 1, 2].map((i) => x0 + i * (w + g));
    const z0 = Math.floor((drei[0] + drei[1]) / 2), zwei = [z0, S - w - z0];
    const linien = [[x0, by, breite, t]], flaechen = [];
    const kopf = (x, oben) => {
      const sx = x + w / 2 - t / 2;
      if (oben) { flaechen.push([x, yOben, w, w]); linien.push([sx, yOben + w, t, by - (yOben + w)]); }
      else { flaechen.push([x, yUnten, w, w]); linien.push([sx, by + t, t, yUnten - (by + t)]); }
    };
    drei.forEach((x) => kopf(x, false)); zwei.forEach((x) => kopf(x, true));
    return { linien, flaechen };
  },
};

export const TOOLS = {
  editor: { glyph: 'editor', dir: LAYOUT.apps.editor.web, favicon: true, appIcon: true },
  virtual: { glyph: 'virtual', dir: LAYOUT.apps.virtual.ui, favicon: true, appIcon: true },
  devices: { glyph: 'devices', dir: LAYOUT.apps.devices.ui, favicon: true, appIcon: true },
};
export const ICONS_DIR = 'icons';
export const FILES = { logo: 'tool-logo.svg', favicon: 'tool-favicon.svg', appIcon: 'tool-app-icon.svg' };

export const teileOf = (tool, S) => (GLYPHS[TOOLS[tool].glyph] ? GLYPHS[TOOLS[tool].glyph](S) : { linien: [], flaechen: [] });
export const rectsOf = (tool, S) => { const t = teileOf(tool, S); return [...t.linien, ...t.flaechen]; };
export const rxFlaeche = ([, , w, h]) => Math.min(1, w / 2, h / 2);

export function glyphTags(tool, S, indent) {
  const { linien, flaechen } = teileOf(tool, S);
  const tag = (r, rx) => `${indent}<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" rx="${num(rx)}"/>`;
  return [...linien.map((r) => tag(r, 0)), ...flaechen.map((r) => tag(r, rxFlaeche(r)))].join('\n');
}

function kopf(tool, was, groesse) {
  return `<!-- ${was} von OpenKNX ${tool.charAt(0).toUpperCase()}${tool.slice(1)}, ${groesse}, Flächen mit weichen Ecken, Linien eckig (TITEL-20); erzeugt von scripts/shared/werkzeug-icons.mjs (npm run icons), nicht von Hand ändern. -->`;
}

export function glyphSvg(tool, S, was = 'Zeichen') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
${kopf(tool, was, `${S} × ${S}`)}
  <g fill="${WHITE}">
${glyphTags(tool, S, '    ')}
  </g>
</svg>
`;
}

export const LOGO_GLYPH = { editor: 16, virtual: 16, devices: 20 };
export function logoSvg(tool) {
  const S = LOGO_GLYPH[tool] ?? 20, v = (20 - S) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">
${kopf(tool, 'Titelleisten-Zeichen', `20 × 20, Zeichen ${S} px`)}
  <g fill="${WHITE}"${v ? ` transform="translate(${v} ${v})"` : ''}>
${glyphTags(tool, S, '    ')}
  </g>
</svg>
`;
}

function kachel(tool, T, S, rx, was) {
  const v = (T - S) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${T}" height="${T}" viewBox="0 0 ${T} ${T}">
${kopf(tool, was, `${T} × ${T}`)}
  <rect width="${T}" height="${T}" rx="${rx}" fill="${GREEN}"/>
  <g fill="${WHITE}" transform="translate(${v} ${v})">
${glyphTags(tool, S, '    ')}
  </g>
</svg>
`;
}

export const STUFEN = [
  { T: 16, S: 14, v: 1, rx: 2 },
  { T: 24, S: 20, v: 2, rx: 3 },
  { T: 32, S: 26, v: 3, rx: 4 },
  { T: 48, S: 36, v: 6, rx: 6 },
  { T: 256, S: 192, v: 32, rx: 32 },
  { T: 512, S: 384, v: 64, rx: 64 },
];
export function stufeSvg(tool, T) {
  const st = STUFEN.find((x) => x.T === T);
  if (!st) throw new Error(`Unbekannte Stufe ${T}`);
  return kachel(tool, st.T, st.S, st.rx, T === 16 ? 'Favicon' : 'Programmsymbol');
}
export const faviconSvg = (tool) => stufeSvg(tool, 16);
export const appIconSvg = (tool) => stufeSvg(tool, 48);

export function iconFiles() {
  const out = new Map();
  for (const [tool, { dir, favicon, appIcon }] of Object.entries(TOOLS)) {
    out.set(`${dir}/${ICONS_DIR}/${FILES.logo}`, logoSvg(tool));
    if (favicon) out.set(`${dir}/${ICONS_DIR}/${FILES.favicon}`, faviconSvg(tool));
    if (appIcon) out.set(`${dir}/${ICONS_DIR}/${FILES.appIcon}`, appIconSvg(tool));
  }
  return out;
}
