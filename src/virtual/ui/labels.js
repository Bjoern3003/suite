import { el, t, uiLang, locale, appStateText, appStateDetail, appStateKey, APPSTATE_ORDER, APPSTATE_TEXT, loadText, runText } from './bridge/editor-ui.mjs';

export function errorText(e) {
  if (e?.code === 'network') return t('OpenKNX Virtual ist nicht erreichbar');
  if (e?.status === 401) return t('Anmeldung erforderlich oder Passwort falsch.');
  if (e?.code === 'noPassword' && e.text) return t(e.text, e.params ?? undefined);
  if ((e?.code === 'password' || e?.code === 'locked') && e.text) return t(e.text, e.params ?? undefined);
  if (e?.status === 403) return t('Zugriff abgelehnt: die Seite muss über localhost oder eine IP-Adresse von diesem Rechner aus geöffnet werden.');
  if (e?.status === 429) return e.message;
  if (e?.text) return t(e.text, e.params ?? undefined);
  return e?.message ?? String(e);
}

export function plainPaths(text) {
  return String(text)
    .replace(/\bcouplers\[\d+\](?:\[\d+\]|\.\w+)*/g, () => t('einem Koppler'))
    .replace(/\bdevices\[\d+\](?:\[\d+\]|\.\w+)*/g, () => t('einem Gerät'))
    .replace(/\blines\[\d+\](?:\[\d+\]|\.\w+)*/g, () => t('einer Linie'));
}

export function fieldErrors(e) {
  return (e?.errors ?? []).map((x) => ({ field: /([A-Za-z]+)(?:\[\d+\])?$/.exec(x.path ?? '')?.[1] ?? '', text: plainPaths(x.text ? t(x.text, x.params ?? undefined) : (x.msg ?? '')) }));
}

export function errorDetail(e) {
  const errors = fieldErrors(e);
  return errors.length ? errors.map((x) => x.text).join('; ') : errorText(e);
}

export function serialEts(serial) {
  const s = String(serial ?? '').trim().toUpperCase();
  return /^[0-9A-F]{12}$/.test(s) ? `${s.slice(0, 4)}:${s.slice(4)}` : s;
}

export function busLabel(bus) {
  if (bus.kind === 'backbone') return t('{line} IP-Backbone', { line: bus.line });
  if (bus.kind === 'main') return t('{line} Hauptlinie', { line: bus.line });
  if (bus.kind === 'segment') return t('{line} Segment {n}', { line: bus.line, n: bus.segment });
  return t('{line} Linie', { line: bus.line });
}

export function externStateText(ep) {
  if (!ep.active) return { text: t('aus'), ok: false };
  if (ep.error === 'busy') return { text: t('Port belegt'), ok: false };
  if (ep.error) return { text: t('Fehler {code}', { code: ep.error }), ok: false };
  if (!ep.listening) return { text: t('aus'), ok: false };
  return { text: t('offen auf 127.0.0.1:{port}', { port: ep.port }), ok: true };
}

export function busShort(bus) {
  return bus.kind === 'segment' ? `${bus.line} #${bus.segment}` : bus.line;
}

const profileNames = () => ({
  'Koppler': t('Koppler'), 'Linienkoppler': t('Linienkoppler'), 'Bereichskoppler': t('Bereichskoppler'), 'Segmentkoppler': t('Segmentkoppler'), 'Medienkoppler': t('Medienkoppler'),
  'TP/RF-Segmentkoppler': t('TP/RF-Segmentkoppler'),
});
export function typeText(type) {
  const m = /^(.*?)( \([^)]*\))? ([0-9A-Fa-f]{4})$/.exec(type ?? '');
  if (!m) return type;
  const own = profileNames()[m[1]];
  return own ? `${own}${m[2] ?? ''} ${m[3]}` : type;
}

export function productText(entry, products) {
  if (!entry.product) return typeText(entry.type);
  if (entry.productMissing) return t('Produkt fehlt: {product}', { product: entry.product });
  const withVersion = (text) => [text, productVersionText(entry)].filter(Boolean).join(' · ');
  if (entry.productName !== undefined) {
    const name = entry.productName ?? typeText(entry.type);
    return withVersion(entry.productOrder ? `${name} · ${entry.productOrder}` : name);
  }
  const p = (products?.products ?? []).find((x) => x.key === entry.product);
  if (p?.missing) return t('Produkt fehlt: {product}', { product: entry.product });
  if (p) return [p.name ?? typeText(entry.type), p.orderNumber, productVersionText(p)].filter(Boolean).join(' · ');
  return typeText(entry.type);
}

export const productTitle = (entry) => (!entry.product ? '' : [entry.product, entry.appId, entry.productMissing ? entry.productError?.msg : ''].filter(Boolean).join(' · '));

export function hardwareText(entry) {
  const h = entry.hardware;
  if (!h) return '–';
  const name = h.name ?? h.type ?? '–';
  return Number.isInteger(h.version) ? t('{name} · Hardware-Version {version}', { name, version: h.version }) : name;
}

export const hardwareTitle = (entry) => [entry.hardware?.id, entry.hardware?.type].filter(Boolean).join(' · ');

export function applicationInfo(entry) {
  const a = entry.application;
  if (!a) return { text: entry.appId ?? '–', title: '', warn: false };
  const text = a.loaded?.text ?? '';
  if (a.state === 'none') return { text: '–', title: t('Keine Applikation geladen'), warn: false };
  if (a.state === 'noApplication') return { text: t('keine Applikation'), title: t('Das Produkt dieses Geräts hat kein Applikationsprogramm.'), warn: false };
  if (a.state === 'unchecked') return { text: t('{app} (nicht prüfbar)', { app: entry.appId ?? '–' }), title: t('Dieses Gerät hält keine Applikationskennung: gezeigt wird die Applikation des Produkts der Anlage, geladen sein kann auch eine andere Version.'), warn: false };
  if (a.state === 'ok') return { text, title: [a.key, a.appId].filter(Boolean).join(' · '), warn: false };
  if (a.state === 'foreign') return { text: t('{app} (gehört nicht zur Hardware)', { app: text }), title: t('Die Applikation {app} gehört im Manifest zu einer anderen Hardware als der dieses Geräts.', { app: text }), warn: true };
  return { text: t('{app} (unbekannt)', { app: text }), title: t('Zur Applikation {app} gibt es im Manifest kein Produkt.', { app: text }), warn: true };
}

export const productVersionText = (p) => (p?.appVersionText ? `v${p.appVersionText}` : '');

export function firmwareInfo(entry) {
  const own = productVersionText(entry);
  if (!own) return { text: '–', title: '', warn: false };
  const loaded = entry.application?.loaded;
  const other = loaded && loaded.versionText && loaded.versionText !== entry.appVersionText ? `v${loaded.versionText}` : '';
  if (!other) return { text: own, title: t('Version der Applikation des Produkts, für das dieses Gerät gebaut ist.'), warn: false };
  return { text: t('{own} (geladen: {loaded})', { own, loaded: other }), title: t('Die geladene Applikation hat eine andere Version als das Produkt, für das dieses Gerät gebaut ist.'), warn: true };
}

export const productCell = (entry, products) => el('span', entry.productMissing ? 'virtual-product-missing' : '', { text: productText(entry, products), title: productTitle(entry) });

export const iaCell = (entry) => (entry.factory ? `${entry.iaText} (${t('Werkszustand')})` : entry.iaText);

export const warnIcon = (warns) => el('span', 'mdi mdi-alert virtual-ia-warn-icon', { role: 'img', 'aria-label': t('Hinweis'), title: warns.map((w) => w.text).join('\n'), 'data-plant-warning': '' });

export const iaCellWarn = (entry, warns = []) => (warns.length
  ? el('span', 'virtual-ia-warn', {}, el('span', '', { text: iaCell(entry) }), warnIcon(warns))
  : iaCell(entry));

export const deviceName = (entry) => (entry.product && !entry.productMissing && entry.productName ? entry.productName : typeText(entry.type));

export const entryLabel = (entry) => (entry.factory ? `${deviceName(entry)} ${entry.serialText ?? entry.serial ?? entry.id}` : `${entry.iaText} ${deviceName(entry)}`);

export const serialLabel = (entry) => entry.serialText ?? entry.serial ?? NO_SERIAL_MARK;

export const noSerial = (entry) => !!entry && (entry.serial === null || entry.serial === undefined);

export const NO_SERIAL_MARK = '-';

export const noSerialText = () => t('keine (Gerät hat keine Seriennummer)');

export const noSerialHint = () => t('Gerät hat keine Seriennummer');

export const serialCell = (entry) => serialLabel(entry);

export const fdskText = (fdsk) => { const s = String(fdsk ?? '').replace(/\s+/g, '').toUpperCase(); return /^[0-9A-F]{32}$/.test(s) ? s.match(/.{4}/g).join(' ') : String(fdsk ?? ''); };

export const fdskCopyHint = () => t('Gerätezertifikat (Seriennummer und FDSK) im Format der ETS in die Zwischenablage kopieren');

export function couplerTypeText(type) {
  if (type === 'bridge') return t('TP1-Brücke');
  if (type === 'repeater') return t('TP1-Repeater');
  if (type === 'segment') return t('Segmentkoppler');
  return t('Standard der Maske');
}

export const doaText = (doa) => { const h = String(doa ?? '').toUpperCase(); return /^[0-9A-F]{12}$/.test(h) ? `${h.slice(0, 4)}:${h.slice(4)}` : h; };

export const domainText = (doa) => (!doa ? '–' : String(doa).toUpperCase() === 'FFFFFFFFFFFF' ? `${doaText(doa)} (${t('Werkszustand')})` : doaText(doa));

export const mediumText = (medium) => (medium === 'RF' ? 'RF' : medium === 'IP' ? 'IP' : 'TP');

export function couplerKindText(kind) {
  if (kind === 'ipRouter') return t('IP-Router');
  if (kind === 'line') return t('Linienkoppler');
  if (kind === 'segment') return t('Segmentkoppler');
  if (kind === 'area') return t('Bereichskoppler');
  return t('Koppler');
}

export function loadStateText(n) {
  return [t('nicht geladen'), t('geladen'), t('wird geladen'), t('Ladefehler'), t('wird entladen'), t('wird abgeschlossen')][n] ?? String(n);
}

const objectName = (id, name, routers) => {
  if (name === 'addressTable') return t('Adresstabelle');
  if (name === 'associationTable') return t('Assoziationstabelle');
  if (name === 'groupObjectTable') return t('Objekttabelle');
  if (name === 'application') return t('Applikation');
  if (name === 'peiProgram') return t('PEI-Programm');
  if (name === 'device') return t('Gerät');
  if (/^router/.test(name ?? '')) return routers > 1 ? `${t('Router')} ${id}` : t('Router');
  return t('Objekt {n}', { n: id });
};

export function deviceState(entry) {
  const ids = [...new Set([...Object.keys(entry.lsm ?? {}), ...Object.keys(entry.run ?? {})])].sort((a, b) => Number(a) - Number(b));
  if (!ids.length) {
    const r = { loadState: entry.loaded ? 1 : 0, memoryApp: !!entry.loaded };
    return { key: appStateKey(r), text: appStateText(r), title: appStateDetail(r) };
  }
  const routers = ids.filter((id) => /^router/.test(entry.lsmNames?.[id] ?? '')).length;
  const rows = ids.map((id) => {
    const r = { loadState: entry.lsm?.[id], runState: entry.run?.[id] };
    const name = entry.lsmNames?.[id];
    const state = appStateKey(r);
    const detail = [Number.isInteger(r.loadState) ? loadText(r.loadState) : null, Number.isInteger(r.runState) && (!Number.isInteger(r.loadState) || r.loadState === 1) ? runText(r.runState) : null].filter(Boolean).join(', ');
    return { state: name === 'peiProgram' && r.loadState === 0 ? null : state, line: `${objectName(id, name, routers)}: ${detail}` };
  });
  const key = APPSTATE_ORDER.find((k) => rows.some((r) => r.state === k)) ?? null;
  return { key, text: key ? t(APPSTATE_TEXT[key]) : '', title: rows.map((r) => r.line).join(' · ') };
}
export const deviceStateRank = (entry) => { const i = APPSTATE_ORDER.indexOf(deviceState(entry).key); return i < 0 ? APPSTATE_ORDER.length : APPSTATE_ORDER.length - 1 - i; };

const TIME_FORMATS = new Map();

export function timeText(ms) {
  const loc = locale();
  let f = TIME_FORMATS.get(loc);
  if (!f) {
    f = new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hour12: false });
    TIME_FORMATS.set(loc, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const de = uiLang() === 'de';
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.day}${de ? '.' : '/'}${p.month}${de ? '.' : '/'}${p.year} ${hour}:${p.minute}:${p.second}${de ? ',' : '.'}${p.fractionalSecond}`;
}

export const hexText = (hex) => String(hex ?? '').replace(/\s+/g, '').replace(/(..)(?=.)/g, '$1 ');

export function prioText(prio) {
  return { system: t('System'), normal: t('Normal'), urgent: t('Dringend'), low: t('Niedrig') }[prio] ?? String(prio ?? '');
}

export function dstTypeText(type) {
  return { individual: t('Einzeladresse'), group: t('Gruppe'), broadcast: t('Broadcast') }[type] ?? String(type ?? '');
}

export function transportText(tg) {
  const base = { connect: 'T_Connect', disconnect: 'T_Disconnect', ack: 'T_ACK', nak: 'T_NAK', data: 'T_Data', unnumbered: 'T_Data' }[tg.transport] ?? '';
  return tg.tseq !== null && tg.tseq !== undefined && (tg.transport === 'ack' || tg.transport === 'nak' || tg.transport === 'data') ? `${base} ${tg.tseq}` : base;
}

export function rfText(tg) {
  const rf = tg?.rf;
  if (!rf) return '';
  return [rf.aet ? t('DoA {addr}', { addr: doaText(rf.doa) }) : t('SN {addr}', { addr: rf.sn }), t('AET {aet}', { aet: rf.aet }), rf.routeLast ? t('Route Last') : '', rf.unidir ? t('Unidirektional') : '',
    t('LFN {n}', { n: rf.lfn }), t('RC {n}', { n: rf.rc })].filter(Boolean).join(' · ');
}

export const flagsText = (tg) => `${tg.repeat ? 'W' : ''}${tg.ack ? 'A' : ''}`;

const SECURE_SERVICE_NAMES = { data: 'S-A_Data', syncReq: 'S-A_Sync_Request', syncRes: 'S-A_Sync_Response' };
export const secureServiceText = (sec) => SECURE_SERVICE_NAMES[sec?.service] ?? 'S-A';

export function plainView(tg) {
  const sec = tg?.secure;
  if (!sec) return tg;
  if (sec.known && sec.plain) return { ...tg, apci: sec.plain.apci, service: sec.plain.service, summary: sec.plain.summary, value: sec.plain.value, size: sec.plain.size };
  return { ...tg, service: secureServiceText(sec), summary: '', value: undefined, size: undefined };
}

export function secureTitle(sec) {
  if (!sec) return '';
  const parts = [`KNX Secure · ${secureServiceText(sec)}`, sec.conf ? t('authentisiert und verschlüsselt') : t('nur authentisiert'), ...(sec.tool ? [t('Tool Key')] : []), ...(sec.seq !== null && sec.seq !== undefined ? [t('Sequenz {seq}', { seq: sec.seq })] : [])];
  parts.push(sec.known ? t('entschlüsselt mit einem Schlüssel der Anlage') : t('Schlüssel unbekannt'));
  return parts.join(' · ');
}

export function secureCell(tg) {
  const sec = tg?.secure;
  if (!sec) return '';
  return el('span', `secure-icon mdi ${sec.known ? 'mdi-shield-lock' : 'mdi-shield-lock-outline is-off'}`, { role: 'img', 'aria-label': secureTitle(sec), title: secureTitle(sec), 'data-secure': sec.known ? 'known' : 'unknown' });
}

export const maxApduFixedHint = () => t('Diese Maske kennt nur Standardrahmen (größte APDU 15); mehr kann sie nicht.');

export const maxApduPathTitle = (e) => {
  const lim = e.maxApduLimiter;
  const why = lim ? t('Begrenzt durch den Koppler {ia} (Weiterleitung höchstens {value}).', { ia: lim.iaText, value: lim.value }) : t('Kein Koppler auf dem Weg begrenzt; es gilt der Wert des Geräts.');
  return `${t('Kleinster Wert aus dem Gerät und allen Kopplern bis zum IP-Backbone 0.0, einschließlich des IP-Routers des Bereichs – so lang kann ein Rahmen von der IP-Seite bis zu diesem Gerät tatsächlich sein.')}
${why}`;
};

export const apduSecureWarningText = () => t('Zu klein für KNX Secure');

export const apduSecureWarningTitle = (w) => (w.limiter
  ? t('KNX Secure braucht auf dem ganzen Weg mindestens die APDU {min}. Der Koppler {ia} leitet höchstens {value} weiter: die gesicherten Telegramme kommen nicht an, das Gerät ist über diesen Weg nicht sicher in Betrieb zu nehmen.', { min: w.min, ia: w.limiter.iaText, value: w.limiter.value })
  : t('KNX Secure braucht auf dem ganzen Weg mindestens die APDU {min}. Das Gerät selbst ist auf {value} eingestellt: es nimmt die gesicherten Telegramme nicht an und ist so nicht sicher in Betrieb zu nehmen.', { min: w.min, value: w.path }));

export const apduSecureWarningIcon = (w) => el('span', 'mdi mdi-alert virtual-ia-warn-icon', { role: 'img', 'aria-label': apduSecureWarningText(), title: apduSecureWarningTitle(w) });
