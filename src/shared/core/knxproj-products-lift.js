import { ConvertError, convertProducts, schemaOfXml, ETS5_SCHEMA, ETS6_SCHEMA } from '../knx-convert/src/index.js';
import { format, N_ } from './i18n.js';

export const MANUFACTURER_XML = /^M-[0-9A-Fa-f]{4}\/[^/]+\.xml$/;
const HASH_NOTE_CODES = new Set(['productHashComputed', 'hardware2ProgramHashComputed', 'hardware2ProgramHashSkipped']);

export function liftProductText(name, text, target = {}) {
  if (!MANUFACTURER_XML.test(name) || schemaOfXml(text) === null) return null;
  const r = convertProducts({ files: { [name]: text }, to: target.ets6Schema ?? ETS6_SCHEMA, extraSteps: target.extraSteps ?? null, options: { applicationHash: false, ...((target.ets6Schema ?? ETS6_SCHEMA) <= ETS5_SCHEMA && { head: null }) } });
  if (Array.isArray(target.report)) {
    target.report.push(...r.report.notes);
    if (r.changed.length && !r.report.notes.some((n) => HASH_NOTE_CODES.has(n.code))) {
      target.report.push({ code: 'productHashStale', file: name, params: null });
    }
  }
  return r.changed.length ? r.files[name] : null;
}

const PRODUCT_NAME = /(^|[\\/])M-[0-9A-Fa-f]+[\\/][^\\/]+\.xml$/;
const EMBEDDED_PROJECT = /^P-[0-9A-Fa-f]+(?:[\\/]|\.[^\\/]*$)/;

export function mergeIdMaps(into, from) {
  for (const [a, b] of Object.entries(from ?? {})) {
    if (into[a] !== undefined && into[a] !== b) throw new ConvertError('idsRenameConflict', `idsRenameConflict: ${a} -> ${into[a]} / ${b}`, { key: a });
    into[a] = b;
  }
  return into;
}

export function liftProductPackage({ files, embedded = [], baggages = null, to = ETS6_SCHEMA, extraSteps = null, deflateRaw = null, applicationHash = true, onProgress = null, knownApplications = null, ownApplications = null, pluginState = null }) {
  const input = { ...files };
  for (const n of embedded) input[n] = '';
  const options = { ...(to <= ETS5_SCHEMA && { head: null }), ...(applicationHash === false && { applicationHash: false }), ...(baggages && { baggages }), ...(deflateRaw && { deflateRaw }), ...(onProgress && { onProgress }), ...(knownApplications && { knownApplications }), ...(ownApplications && { ownApplications }), ...(pluginState && { pluginState }) };
  const r = convertProducts({ files: input, to, extraSteps, options });
  const order = Object.keys(files).filter((n) => PRODUCT_NAME.test(n) && !EMBEDDED_PROJECT.test(n));
  const moves = r.results.length === order.length
    ? order.map((n, i) => ({ from: n, to: r.results[i].file, changed: !!r.results[i].changed, removed: !!r.results[i].removed }))
    : null;
  let from = null;
  for (const m of r.results) if (m.changed && !m.removed) from = from === null ? m.from : Math.min(from, m.from);
  return { files: r.files, removed: r.removed ?? [], appIdMap: r.appIdMap ?? {}, notes: r.report.notes, changed: r.changed, moves, from };
}

export function liftFailureMessage(e, to = null) {
  return {
    text: N_('Die Produktdaten lassen sich nicht wie in der ETS auf Schema {to} anheben (Fehler {code}, Datei {file}). Die Datei wird nicht übernommen, gespeicherte Daten bleiben unverändert. Umweg: die Datei in einer ETS (auch die Demoversion) importieren, dort auf das aktuelle Schema heben und danach hier importieren.'),
    params: { to: to ?? ETS6_SCHEMA, code: e?.code ?? 'error', file: e?.details?.file ?? '–' },
  };
}
export function liftFailureError(e, to = null) {
  const m = liftFailureMessage(e, to);
  const err = new Error(format(m.text, m.params));
  err.text = m.text;
  err.params = m.params;
  err.code = 'PRODUCT_LIFT';
  err.cause = e;
  return err;
}

export function productRaisedWarning(from, to) {
  return { code: 'productRaised', text: N_('Die Produktdaten wurden von Schema {from} auf {to} angehoben. Das Anheben bildet die Umwandlung der ETS nach; dass das Gerät damit in jedem Punkt identisch arbeitet, ist nicht garantiert. Mit einer ETS (auch Demo) angehobene Produktdaten sind vorzuziehen.'), params: { from, to } };
}

export function liftNoteWarnings(notes = [], target = {}) {
  const sum = new Map();
  for (const n of notes) {
    const key = `${n.code}|${n.params?.attribute ?? ''}`;
    const cur = sum.get(key) ?? { code: n.code, attribute: n.params?.attribute, count: 0, entries: 0, projectList: new Set() };
    for (const p of n.params?.projects ?? []) cur.projectList.add(p);
    cur.count += n.params?.count ?? 1;
    cur.entries += n.params?.entries ?? 0;
    sum.set(key, cur);
  }
  const isEts5 = (target.ets6Schema ?? ETS6_SCHEMA) <= ETS5_SCHEMA;
  const out = [];
  for (const { code, attribute, count, projectList } of sum.values()) {
    const projects = [...projectList].sort().join(', ');
    if (code === 'productIdsKept') out.push({ code, text: N_('Ids und Hash-Teile der Applikationen ({count}×) stammen aus dem alten Schema und weichen von denen ab, die die ETS beim Umwandeln selbst bildet.'), params: { count } });
    else if (code === 'baggageRefUnmapped') out.push({ code, text: N_('Der Verweis {attribute} am Applikationsprogramm ({count}×) ist im neuen Schema nicht belegt abbildbar und bleibt unverändert.'), params: { attribute, count } });
    else if (code === 'hardwareAttrUnmapped') out.push({ code, text: N_('Die Angabe {attribute} an der Hardware ({count}×) ist im neuen Schema nicht belegt abbildbar und bleibt unverändert.'), params: { attribute, count } });
    else if (code === 'productHashComputed') out.push({ code, text: N_('Product@Hash ({count}×) wurde aus den Hardware- und Produktattributen neu berechnet.'), params: { count } });
    else if (code === 'hardware2ProgramHashComputed') out.push({ code, text: N_('Hardware2Program@Hash ({count}×) wurde neu berechnet.'), params: { count } });
    else if (code === 'hardware2ProgramHashSkipped') out.push({ code, text: N_('Hardware2Program@Hash ({count}×) blieb unverändert, weil die referenzierte Applikation beim Export nicht im selben Vorgang vorlag (kein Raten).'), params: { count } });
    else if (code === 'embeddedProjectDropped') out.push({ code, text: N_('Eingebettete Projekte der knxprod ({projects}) wurden nicht übernommen, importiert werden nur die Produktdaten.'), params: { projects: projects ?? '' } });
    else if (code === 'productHashStale') out.push(isEts5
      ? { code, text: N_('Product-/Hardware2Program-Hash und RegistrationSignature konnten bei {count} Herstellerdatei(en) nicht neu berechnet werden (kein vorhandenes Hash-Attribut) und stammen aus dem alten Schema (ungeprüft in der ETS5).'), params: { count } }
      : { code, text: N_('Product-/Hardware2Program-Hash und RegistrationSignature konnten bei {count} Herstellerdatei(en) nicht neu berechnet werden (kein vorhandenes Hash-Attribut) und stammen aus dem alten Schema; die ETS6 nimmt sie beim Import an.'), params: { count } });
  }
  return out;
}

export function productLiftWarnings(count, target = {}) {
  if (!count) return [];
  const schemas = { from: target.from ?? ETS5_SCHEMA, to: target.ets6Schema ?? ETS6_SCHEMA };
  if (schemas.to <= ETS5_SCHEMA) return [
    { code: 'productRewritten', text: N_('Beim Export wurden {count} Herstellerdateien der Produktdaten von Schema {from} nach Schema {to} umgeschrieben (Namensraum, RF-Angaben ergänzt, leere Angaben entfernt); der Projektkatalog des Editors bleibt unverändert.'), params: { count, ...schemas } },
    { code: 'productSignature', text: N_('Die Herstellersignatur (M-XXXX.signature) entfällt, weil die Herstellerdateien umgeschrieben wurden; die Datei muss extern signiert werden.'), params: null },
  ];
  return [
    { code: 'productRewritten', text: N_('Beim Export wurden {count} Herstellerdateien der Produktdaten von Schema {from} nach Schema {to} umgeschrieben (Namensraum, Werkzeugkopf, in Schema {to} nicht vorgesehene Attribute entfernt); der Projektkatalog des Editors bleibt unverändert.'), params: { count, ...schemas } },
    { code: 'productSignature', text: N_('Die Herstellersignatur (M-XXXX.signature) entfällt, weil die Herstellerdateien umgeschrieben wurden; die Datei muss extern signiert werden.'), params: null },
  ];
}
