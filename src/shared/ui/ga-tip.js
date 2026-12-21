import { t, tn } from './i18n.js';
import { fitMiddle } from '../core/text-fit.js';

export const TIP_MAX = 10;

export const TIP_W_TITLE = 260;
export const TIP_W_DEVICE = 200;
export const TIP_W_OBJECT = 260;

export function tipMeasure() {
  if (typeof document === 'undefined') return null;
  const probe = document.createElement('div');
  probe.className = 'tip';
  probe.style.cssText = 'position:fixed;visibility:hidden;left:-9999px';
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  probe.remove();
  let ctx = null;
  try { ctx = document.createElement('canvas').getContext?.('2d') ?? null; } catch { }
  if (!ctx) return null;
  ctx.font = font;
  const measure = (s) => ctx.measureText(s).width;
  return measure('Mm') > 0 ? measure : null;
}

function fit(prefix, name, suffix, max, measure) {
  if (!measure || !name) return prefix + name + suffix;
  return prefix + fitMiddle(name, suffix, max - measure(prefix), measure);
}

export function gaTipContent({ text, name, dpt, res, skip, measure = tipMeasure() }) {
  const title = name ? fit(`${text} `, name, '', TIP_W_TITLE, measure) : text;
  const aside = dpt || undefined;
  const nowrap = true;
  if (!res) return { title, aside, nowrap, note: t('Wird geladen …') };
  if (res.failed) return { title, aside, nowrap, note: t('Verbundene Kommunikationsobjekte nicht lesbar') };
  const rest = skip ? res.rows.filter((r) => !skip(r)) : res.rows;
  if (!rest.length) return { title, aside, nowrap, note: t('Sonst mit keinem Kommunikationsobjekt verbunden') };
  const ordered = [...rest.filter((r) => r.send), ...rest.filter((r) => !r.send)];
  const rows = ordered.slice(0, TIP_MAX).map((r) => {
    const sp = String(r.device).indexOf(' ');
    const dev = sp < 0 ? r.device : fit(r.device.slice(0, sp + 1), r.device.slice(sp + 1), '', TIP_W_DEVICE, measure);
    const nr = String(r.object).indexOf(': ');
    const obj = nr < 0 ? r.object : fit(r.object.slice(0, nr + 2), r.object.slice(nr + 2), '', TIP_W_OBJECT, measure);
    return [dev, r.send ? { text: obj, icon: 'mdi-transfer-right', iconLabel: t('Sendend') } : { text: obj }];
  });
  const more = rest.length - TIP_MAX;
  return { title, aside, nowrap, rows, ...(more > 0 && { note: tn(more, '… und 1 weitere', '… und {n} weitere') }) };
}
