import { t, ask, messageBox } from './bridge/editor-ui.mjs';
import { busShort, busLabel, errorDetail } from './labels.js';

const YES_NO_SAFE = () => [{ label: t('Ja'), value: true }, { label: t('Nein'), value: false, primary: true }];

export function removeLineProblem(state, bus) {
  if (!bus) return '';
  if (bus.kind === 'backbone') return t('Die Hauptlinie {line} lässt sich nicht löschen', { line: bus.line });
  if (bus.kind === 'segment') {
    const all = (state?.lines ?? []).filter((b) => b.line === bus.line);
    const last = Math.max(bus.segment, ...all.map((b) => b.segment ?? 0));
    if (bus.segment !== last) return t('{bus}: nur das letzte Segment einer Linie lässt sich löschen ({last})', { bus: busShort(bus), last: `${bus.line} #${last}` });
  }
  return '';
}

export function lineContent(state, bus) {
  const area = bus.kind === 'main' ? bus.line.split('.')[0] : null;
  const scope = bus.kind === 'segment' ? [bus]
    : (state?.lines ?? []).filter((b) => (area !== null ? b.line.split('.')[0] === area && b.kind !== 'backbone' : b.line === bus.line));
  if (!scope.some((b) => b.id === bus.id)) scope.push(bus);
  const keys = (field) => new Set(scope.flatMap((b) => b[field] ?? []));
  const kinds = {};
  for (const key of keys('couplers')) { const k = state?.entries?.get?.(key)?.couplerKind ?? 'coupler'; kinds[k] = (kinds[k] ?? 0) + 1; }
  return {
    kinds, couplers: keys('couplers').size, devices: keys('devices').size,
    segments: scope.filter((b) => b.kind === 'segment' && b.id !== bus.id).length,
    lines: area !== null ? new Set(scope.filter((b) => b.kind === 'line').map((b) => b.line)).size : 0,
  };
}

function contentText(c) {
  const one = (n, single, many) => (n === 1 ? single() : many({ count: n }));
  const parts = [
    c.lines ? one(c.lines, () => t('1 Linie'), (p) => t('{count} Linien', p)) : '',
    ...Object.entries(c.kinds ?? { coupler: c.couplers }).filter(([, n]) => n).map(([kind, n]) => {
      if (kind === 'line') return one(n, () => t('1 Linienkoppler'), (p) => t('{count} Linienkopplern', p));
      if (kind === 'segment') return one(n, () => t('1 Segmentkoppler'), (p) => t('{count} Segmentkopplern', p));
      if (kind === 'ipRouter') return one(n, () => t('1 IP-Router'), (p) => t('{count} IP-Routern', p));
      if (kind === 'area') return one(n, () => t('1 Bereichskoppler'), (p) => t('{count} Bereichskopplern', p));
      return one(n, () => t('1 Koppler'), (p) => t('{count} Kopplern', p));
    }),
    c.devices ? one(c.devices, () => t('1 Gerät'), (p) => t('{count} Geräten', p)) : '',
    c.segments ? one(c.segments, () => t('1 Segment'), (p) => t('{count} Segmenten', p)) : '',
  ].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ${t('und')} ${parts.at(-1)}` : parts[0] ?? '';
}

export async function askRemoveLine({ api, store, bus }) {
  const problem = removeLineProblem(store.state, bus);
  if (problem) { await messageBox(problem, { title: t('OpenKNX Virtual') }); return 'failed'; }
  const content = lineContent(store.state, bus);
  const text = contentText(content);
  const recursive = text !== '' || bus.kind === 'main';
  let question;
  if (recursive) {
    const what = text ? t('mit {content}', { content: text }) : '';
    const name = busShort(bus);
    question = bus.kind === 'segment' ? t('Das Segment {name} {what} löschen? Alles darauf wird mitgelöscht, das lässt sich nicht rückgängig machen.', { name, what })
      : bus.kind === 'main' ? t('Den Bereich {name} (Hauptlinie) {what} löschen? Alles darin wird mitgelöscht, das lässt sich nicht rückgängig machen.', { name, what })
        : t('Die Linie {name} {what} löschen? Alles darauf wird mitgelöscht, das lässt sich nicht rückgängig machen.', { name, what });
    question = question.replace('  ', ' ');
  } else {
    question = bus.kind === 'segment'
      ? t('Das Segment „{name}“ löschen? Es ist leer; die Config verliert das Segment. Ein neues Segment entsteht mit seinem Segmentkoppler (Medium TP oder RF).', { name: busLabel(bus) })
      : t('Die Linie „{name}“ löschen? Sie ist leer; die Config verliert die Linie samt ihrer Segmente. Eine neue Linie entsteht mit ihrem Koppler (Medium TP oder RF).', { name: busLabel(bus) });
  }
  if (!(await ask(question, { title: recursive ? (bus.kind === 'segment' ? t('Segment löschen') : bus.kind === 'main' ? t('Bereich löschen') : t('Linie löschen')) : undefined, kind: recursive ? 'danger' : undefined, icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return 'cancelled';
  try {
    await api.removeLine(bus.id, recursive ? { recursive: true } : undefined);
    await store.reload();
    return 'removed';
  } catch (err) {
    await messageBox(errorDetail(err), { title: t('OpenKNX Virtual') });
    return 'failed';
  }
}
