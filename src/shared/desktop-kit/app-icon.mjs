import fs from 'node:fs';
import path from 'node:path';

export const ICO_SIZES = [16, 24, 32, 48, 256];
export const PNG_SIZE = 512;

export function buildIco(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.data)]);
}

export async function mitWiederholung(fn, { versuche = 3, pause = 1000, log = (t) => console.warn(t), warte = (ms) => new Promise((r) => setTimeout(r, ms)), name = 'Aktion' } = {}) {
  let fehler;
  for (let v = 1; v <= versuche; v++) {
    try { return await fn(v); } catch (e) {
      fehler = e;
      if (v < versuche) { log(`${name} fehlgeschlagen (Versuch ${v} von ${versuche}): ${e?.message ?? e} – wiederhole`); await warte(pause); }
    }
  }
  throw fehler;
}

export async function renderStufen(svgBySize, { launch, versuche = 3, pause = 1000, log, warte } = {}) {
  const start = launch ?? (async () => (await import('@playwright/test')).chromium.launch());
  let browser = await start();
  const out = {};
  try {
    for (const [size, svg] of Object.entries(svgBySize)) {
      const n = Number(size);
      out[n] = await mitWiederholung(async (versuch) => {
        if (versuch >= 3) { await browser.close().catch(() => {}); browser = await start(); }
        const page = await browser.newPage({ viewport: { width: n, height: n }, deviceScaleFactor: 1 });
        try {
          await page.setContent(`<html><body style="margin:0;background:transparent">
        <img style="width:${n}px;height:${n}px;display:block" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`);
          return await page.screenshot({ omitBackground: true });
        } finally {
          await page.close().catch(() => {});
        }
      }, { versuche, pause, log, warte, name: `Symbol ${n} px: Screenshot` });
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return out;
}

export async function writeAppIcons(dir, svgFor) {
  const sizes = [...ICO_SIZES, PNG_SIZE];
  const pngs = await renderStufen(Object.fromEntries(sizes.map((s) => [s, svgFor(s)])));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'icon.ico'), buildIco(ICO_SIZES.map((size) => ({ size, data: pngs[size] }))));
  fs.writeFileSync(path.join(dir, 'icon.png'), pngs[PNG_SIZE]);
}
