import { t } from './i18n.js';
import { BUS_ACCESS_MIN_SCHEMA, busAccessKey, busAccessLabel, busAccessSchemaOk, busAccessWritable } from '../core/bus-access.js';

const BUS_AUTO = 'auto';
const BUS_SAVED = '__saved';
const POLL_MS = 5000;

const REASON = {
  routing: () => t('Routing kann nicht als feste Verbindung des Backbones gespeichert werden.'),
  port: () => t('Nur Tunnel mit Port 3671 können als feste Verbindung gespeichert werden.'),
  serial: () => t('Die Suche liefert für diesen Tunnel keine Seriennummer und MAC-Adresse – ohne sie lässt sich die Verbindung nicht wie in der ETS6 speichern.'),
  secure: () => t('Gesicherte Tunnel (KNX IP Secure) können nicht als feste Verbindung des Backbones gespeichert werden.'),
  name: () => t('Der Name dieses Tunnels ist als feste Verbindung nicht geeignet.'),
};

export function createBackboneConnection({ ctx, RO = false, editingProps = () => false } = {}) {
  const live = { list: null, at: 0, busy: false, mod: null };
  const diagnostics = () => (RO || !ctx.config?.modules?.backboneConnection ? null : ctx.config?.api?.diagnostics ?? null);
  const choiceOf = (key) => live.list?.find((c) => c.key === key);

  function choices(project) {
    const saved = project?.backboneBusAccess ?? null;
    const savedKey = busAccessKey(saved);
    const options = [{ value: BUS_AUTO, label: t('Automatisch') }];
    const seen = new Set();
    for (const o of live.list ?? []) {
      if (seen.has(o.key)) continue;
      seen.add(o.key);
      if (o.routing) { options.push({ value: o.key, label: o.label, disabled: true, title: REASON.routing() }); continue; }
      if (o.unreachable) continue;
      const w = busAccessWritable({ ip: o.ip, port: o.port, serial: o.serial, mac: o.mac, name: o.name, secure: o.secure });
      options.push(w.ok ? { value: o.key, label: o.label } : { value: o.key, label: o.label, disabled: true, title: REASON[w.reason]() });
    }
    let value = BUS_AUTO;
    if (saved) {
      const name = busAccessLabel(saved);
      if (savedKey) {
        value = savedKey;
        if (!options.some((o) => o.value === savedKey)) options.push({ value: savedKey, label: live.list ? t('{name} (nicht verfügbar)', { name }) : name });
      } else {
        value = BUS_SAVED;
        options.push({ value: BUS_SAVED, label: name, hidden: true });
      }
    }
    return { value, options };
  }

  function refresh(project) {
    const api = diagnostics();
    if (!api?.state || live.busy || Date.now() - live.at < POLL_MS) return;
    live.busy = true;
    const sig = () => JSON.stringify(choices(project));
    const before = sig();
    Promise.resolve().then(async () => {
      live.mod ??= await ctx.config.modules.backboneConnection();
      const s = await api.state();
      if (s?.result && Array.isArray(s.result.devices)) live.list = live.mod.liveChoices(s.result, s.multicast);
    }).catch(() => {})
      .finally(() => { live.busy = false; live.at = Date.now(); if (sig() !== before && !editingProps()) ctx.renderProps(); });
  }

  function schemaLock(project) {
    if (RO || project?.etsSchema === undefined || project?.etsSchema === null || busAccessSchemaOk(project.etsSchema)) return { disabled: false, title: '' };
    return { disabled: true, title: t('Die feste Verbindung des Backbones gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.', { schema: BUS_ACCESS_MIN_SCHEMA }) };
  }

  return {
    field(d) {
      refresh(d.project);
      const { value, options } = choices(d.project);
      const lock = schemaLock(d.project);
      return { key: 'busAccess', label: t('Verbindung'), kind: 'select', value, options, readonly: RO, disabled: lock.disabled,
        title: lock.disabled ? lock.title : t('Unter „Automatisch“ nehmen Aufträge dieses Projekts zuerst diese Verbindung, solange sie erreichbar ist.') };
    },
    payload(value) {
      if (value === BUS_AUTO) return null;
      const o = choiceOf(value);
      if (!o || o.routing || o.unreachable || !busAccessWritable({ ip: o.ip, port: o.port, serial: o.serial, mac: o.mac, name: o.name, secure: o.secure }).ok) return undefined;
      return { ip: o.ip, port: o.port, serial: o.serial, mac: o.mac, name: o.name };
    },
  };
}
