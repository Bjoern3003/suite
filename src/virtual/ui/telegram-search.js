import { GROUP_FIELDS, BUS_FIELDS } from './bridge/editor-ui.mjs';
import { timeText, prioText, flagsText, hexText, transportText, plainView, rfText } from './labels.js';

const N_ = (text) => text;
const DROP = new Set(['richtung', 'name', 'dpt', 'teil', 'funktion', 'ack', 'ts']);
const LINE_FIELD = { key: 'linie', aliases: ['line'], kind: 'text', label: N_('Linie'), desc: N_('Bus, auf dem das Telegramm gesehen wurde') };

export function searchFields(kind) {
  return [...(kind === 'group' ? GROUP_FIELDS : BUS_FIELDS).filter((f) => !DROP.has(f.key)), LINE_FIELD];
}

const valueOf = (tg) => (tg.value === null || tg.value === undefined ? '' : tg.size === 'small' ? `$${tg.value}` : hexText(tg.value));
const nonEmpty = (...a) => { const o = a.filter((x) => x !== '' && x !== undefined && x !== null); return o.length ? o : undefined; };

export function searchValue(key, raw, busName) {
  const tg = plainView(raw);
  const group = tg.dstType === 'group';
  switch (key) {
    case 'nr': return String(tg.seq);
    case 'zeit': return timeText(tg.time);
    case 'flags': return flagsText(tg);
    case 'prio': return prioText(tg.prio);
    case 'pa': return nonEmpty(tg.src, group ? '' : tg.dst);
    case 'ga': return group && tg.dst ? tg.dst : undefined;
    case 'quelle': return tg.src || undefined;
    case 'typ': return tg.service || undefined;
    case 'wert': return nonEmpty(valueOf(tg), tg.service ? String(tg.summary ?? '') : '', transportText(tg), rfText(tg), tg.rf?.aet ? tg.rf.doa : '');
    case 'hops': return String(tg.hops);
    case 'rahmen': return hexText(tg.hex);
    case 'linie': return nonEmpty(busName, tg.line);
    default: return undefined;
  }
}
