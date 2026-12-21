import { t } from './i18n.js';
import { ETS5_SCHEMA, etsCaps, productSchemaAllowed, productSchemaBlock, SCHEMA_MIN_PRODUCT } from '../core/schema-caps.js';
import { usageMinSchema, functionTypeMinSchema, featureMinSchema } from '../core/schema-need.js';
import { usageWriteState } from '../core/buildings.js';
import { functionTypeInSchema } from '../core/functions.js';

export function ets6Only(project, { feature, viewer = false } = {}) {
  const open = { disabled: false, title: '' };
  if (viewer || project?.etsSchema === undefined || project?.etsSchema === null) return open;
  const caps = etsCaps(project.etsSchema);
  if (typeof caps[feature] !== 'boolean' || caps[feature]) return open;
  return { disabled: true, title: t('Nur in ETS6-Projekten verfügbar. Projekt auf ETS6 anheben, um dies zu nutzen.') };
}

const OPEN = () => ({ disabled: false, title: '' });

function notYetText(projectSchema, need) {
  if (Number(projectSchema) <= ETS5_SCHEMA || need === null) return t('Nur in ETS6-Projekten verfügbar. Projekt auf ETS6 anheben, um dies zu nutzen.');
  return t('Erst ab Schema {schema} verfügbar. Projekt mit „Schema anheben …“ anheben, um dies zu nutzen.', { schema: need });
}

export function usageLock(project, key, { viewer = false, current = '' } = {}) {
  if (viewer || project?.etsSchema === undefined || project?.etsSchema === null || !key) return OPEN();
  const state = usageWriteState(key, project.etsSchema);
  if (state === 'ok') return OPEN();
  if (key === current) {
    const need = usageMinSchema(key);
    if (Number(project.etsSchema) > ETS5_SCHEMA && need !== null) return { disabled: false, title: t('Diese Nutzung wird erst ab Schema {schema} gespeichert. Projekt mit „Schema anheben …“ anheben, um sie zu speichern.', { schema: need }) };
    return { disabled: false, title: t('Diese Nutzung wird in ETS5-Projekten nicht gespeichert. Projekt auf ETS6 anheben, um sie zu speichern.') };
  }
  return { disabled: true, title: notYetText(project.etsSchema, usageMinSchema(key)) };
}

export function functionTypeLock(project, id, { viewer = false } = {}) {
  if (viewer || project?.etsSchema === undefined || project?.etsSchema === null || functionTypeInSchema(id, project.etsSchema)) return OPEN();
  return { disabled: true, title: notYetText(project.etsSchema, functionTypeMinSchema(id)) };
}

export function productSchemaLock(project, entry, { viewer = false, fassungen = null, item = null } = {}) {
  const fits = (e) => productSchemaAllowed(project?.etsSchema, e?.schema);
  if (viewer || project?.etsSchema === undefined || project?.etsSchema === null) return OPEN();
  if (fassungen?.length ? fassungen.some(fits) : fits(entry)) return segmentCouplerLock(project, item);
  const sample = fassungen?.length ? [...fassungen].sort((a, b) => (Number(a.schema) || 0) - (Number(b.schema) || 0))[0] : entry;
  if (productSchemaBlock(project.etsSchema, sample?.schema) === 'tooOld') return { disabled: true, title: t('Produktdaten älter als Schema {min} (ETS4) – im ETS6-Projekt nicht verwendbar, nur im ETS5-Projekt.', { min: SCHEMA_MIN_PRODUCT }) };
  return { disabled: true, title: t('Produktdaten in Schema {schema} – das Projekt hat Schema {project}. Neuere Produktdaten lassen sich erst nach dem Anheben des Projekts übernehmen.', { schema: sample?.schema, project: project.etsSchema }) };
}

function segmentCouplerLock(project, item) {
  if (!item?.segmentCoupler || etsCaps(project.etsSchema).segmentCoupler !== false) return OPEN();
  return { disabled: true, title: t('Segmentkoppler gibt es erst ab Schema {schema} (ETS6) – das Projekt hat Schema {project}. Projekt mit „Schema anheben …“ anheben, um dieses Produkt zu verwenden.', { schema: featureMinSchema('segmentCoupler'), project: project.etsSchema }) };
}

export function secureLock(project, feature, { viewer = false } = {}) {
  if (viewer || project?.etsSchema === undefined || project?.etsSchema === null || etsCaps(project.etsSchema)[feature] !== false) return OPEN();
  const schema = featureMinSchema(feature);
  if (feature === 'busInterfaces') return { disabled: true, title: t('Verknüpfungen von Tunneln mit Gruppenadressen gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.', { schema }) };
  if (feature === 'routingLatency') return { disabled: true, title: t('Die Netzwerklatenz des Backbones gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.', { schema }) };
  if (feature === 'groupSecurity') return { disabled: true, title: t('Die Sicherheit von Gruppenadressen gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.', { schema }) };
  if (feature === 'subnetIsolation') return { disabled: true, title: t('Die Subnetz-Isolierung gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um sie zu setzen.', { schema }) };
  return { disabled: true, title: t('KNX Secure gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um es zu nutzen.', { schema }) };
}
