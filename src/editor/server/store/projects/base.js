
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { comSettingsOf } from '../../../../shared/core/com-settings.js';
import { format } from '../../../../shared/core/i18n.js';
import { splitComObjectRef } from '../../../../shared/core/knxproj-read.js';
import { projectLayout } from '../../../../shared/repo/data-layout.mjs';

export const CACHE_MAX = 4;
export const ID_RE = /^[A-Za-z0-9_-]{6,32}$/;
export const PID_RE = /^[0-9a-f]{8,64}$/;
export const APP_RE = /^[A-Za-z0-9_.-]{1,200}$/;
export const ADDRESS_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/;
export const NAME_MAX = 200;
export const TEXT_MAX = 10_000;
export const RTF_MAX = 1_000_000;

export class StoreError extends Error {
  constructor(status, message, extra = {}, params = null) {
    super(format(message, fillParts(params, format)));
    this.status = status;
    this.extra = extra;
    this.text = message;
    this.params = params;
  }

  translate(t) { return t(this.text, fillParts(this.params, t)); }

  deviceParts(t) {
    if (!this.params || !Object.keys(this.params).some((k) => isDeviceRef(k))) return null;
    return { text: this.text, params: fillParts(this.params, t) };
  }
}

export const hasXmlRoot = (text) => /<[A-Za-z_]/.test(text);
export const emptyXmlError = () => new StoreError(409, 'Die Datei ist beschädigt: XML unvollständig (abgeschnitten).', { code: 'rawCorrupt' });

export const corruptXmlError = (e) => (e?.code === 'CORRUPT' ? new StoreError(409, e.text, { code: 'rawCorrupt' }, e.params) : e);

export const isDeviceRef = (k) => k.endsWith('Device') || k.endsWith('DeviceLabel');
export const isPart = (v) => !!v && typeof v === 'object' && typeof v.text === 'string';
export function fillParts(params, t) {
  if (!params) return params;
  const fill = (v) => (typeof v === 'function' ? v(t) : isPart(v) ? t(v.text, fillParts(v.params, t)) : v);
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, fill(v)]));
}

export const newId = () => crypto.randomBytes(8).toString('base64url');
export const isId = (id) => typeof id === 'string' && ID_RE.test(id);
export const productId = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16);
export const now = () => new Date().toISOString();
export const nextAt = (...olds) => {
  const t = Date.now();
  const m = Math.max(t - 1, ...olds.map((o) => (o ? Date.parse(o) : NaN)).filter(Number.isFinite));
  return new Date(Math.max(t, m + 1)).toISOString();
};
export function runSteps(it) {
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
export async function runStepsPaced(it, pause) {
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    try { await pause(r.value); } catch (e) { it.return(undefined); throw e; }
  }
}
export function sameValues(a = {}, b = {}) {
  const ka = Object.keys(a ?? {}), kb = Object.keys(b ?? {});
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

export const changedKeys = (a, b) => [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter((k) => !sameValues({ v: a?.[k] }, { v: b?.[k] }));

export const REKEY = 'rekey';
export const RESTORE = 'restore';
export const UPGRADE = 'upgrade';
export const workDir = (projectDir, name) => projectLayout(projectDir).work[name];
export function clearWork(root) {
  fs.rmSync(root, { recursive: true, force: true });
  try { fs.rmdirSync(path.dirname(root)); } catch { }
}
export const DETAIL_KEYS = ['projectNumber', 'contractNumber', 'projectType', 'status', 'projectEnd', 'archivedVersion'];

export function rawComs(x, appId) {
  if (!x?.comOverrides?.length) return {};
  if (x.appId && x.appId !== appId) return null;
  return rawComSettings(x);
}
export const rawComSettings = (x) => comSettingsOf(x.comOverrides.map((o) => ({ ref: splitComObjectRef(o.refId).ref, attrs: o.attrs })));

export const RENAMED = Symbol.for('openknx.renamedIds');
export const afterSave = (p, id) => p?.[RENAMED]?.get(id) ?? id;
