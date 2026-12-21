import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { normalizeDpt, dptInfo } from '../core/dpt-spec.js';

const DIMMING = [
  [N_('Dunkler 100 %'), 0x01], [N_('Dunkler 50 %'), 0x02], [N_('Dunkler 25 %'), 0x03], [N_('Dunkler 13 %'), 0x04], [N_('Dunkler 6 %'), 0x05], [N_('Dunkler 3 %'), 0x06], [N_('Dunkler 2 %'), 0x07],
  [N_('Heller 2 %'), 0xf], [N_('Heller 3 %'), 0xe], [N_('Heller 6 %'), 0xd], [N_('Heller 13 %'), 0xc], [N_('Heller 25 %'), 0xb], [N_('Heller 50 %'), 0xa], [N_('Heller 100 %'), 0x9],
];
const BLINDS = [
  [N_('Auf 100 %'), 0x01], [N_('Auf 50 %'), 0x02], [N_('Auf 25 %'), 0x03], [N_('Auf 13 %'), 0x04], [N_('Auf 6 %'), 0x05], [N_('Auf 3 %'), 0x06], [N_('Auf 2 %'), 0x07],
  [N_('Ab 2 %'), 0xf], [N_('Ab 3 %'), 0xe], [N_('Ab 6 %'), 0xd], [N_('Ab 13 %'), 0xc], [N_('Ab 25 %'), 0xb], [N_('Ab 50 %'), 0xa], [N_('Ab 100 %'), 0x9],
];
const MAX_LIST = 12;
const PRIORITY = [[N_('Keine Priorität, Aus'), 0], [N_('Keine Priorität, Ein'), 1], [N_('Priorität, Aus'), 2], [N_('Priorität, Ein'), 3]];

export function directValues(dpt, bitTexts = ['0', '1'], values = null, { codable = true } = {}) {
  const id = normalizeDpt(dpt, 'number');
  if (!id) return null;
  const main = Number(id.split('.')[0]);
  const sub = id.includes('.') ? Number(id.split('.')[1]) : null;
  const list = (rows) => rows.map(([label, raw]) => ({ raw, label: t(label) }));
  if (main === 1 && dptInfo(dpt)?.bits === 1) return [{ raw: 0, label: bitTexts[0] }, { raw: 1, label: bitTexts[1] }];
  if (main === 2) return list(PRIORITY);
  if (main === 3) return (sub === 8 ? BLINDS : DIMMING).map(([label, raw]) => ({ raw, label: t(label), hold: true }));
  if (main === 17 || main === 18 || !codable) return null;
  if (main !== 1 && values?.length && values.length <= MAX_LIST) return values.map((v) => ({ value: Number(v.value), label: v.text || String(v.value) }));
  if (values?.length) return null;
  if (main === 5 && sub === 1) return [0, 20, 40, 60, 80, 100].map((v) => ({ value: v, label: `${v} %` }));
  if ((main === 10 || main === 11 || main === 19) && sub === 1) return [{ now: true, label: t('Jetzt') }];
  return null;
}
