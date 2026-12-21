import { handle } from './kit.js';
import { StoreError } from '../store/projects.js';

const noFastAckOption = (o) => (o && typeof o === 'object' ? { ...o, fastAck: undefined } : o);

export function groupRoutes({ app, json, P, projects, busyGuard, guardDevice, guardGroup, aheadRun }) {
  const linked = (req, devs, core, extra) => aheadRun(req, projects.devicesAhead(req.params.prj, devs, { facts: true }), core, extra);
  const G = `${P}/:prj/group-addresses`;
  app.get(G, handle((req, res) => res.json(projects.getGroupAddresses(req.params.prj))));
  const styleGuard = (req) => {
    if (req.body?.style !== 'TwoLevel') return;
    for (const m of projects.readProjectShared(req.params.prj).groupAddresses?.mains ?? []) for (const mi of m.middles ?? []) if ((mi.security ?? 'auto') !== 'auto') guardGroup(req.params.prj, mi.id);
  };
  app.put(`${G}/style`, json, busyGuard(styleGuard), handle((req, res) => res.json(projects.setGroupAddressStyle(req.params.prj, req.body?.style))));
  app.post(G, json, handle((req, res) => res.status(201).json(projects.addGroupAddress(req.params.prj, req.body ?? {}, { t: req.t }))));
  app.post(`${G}/import/plan`, json, handle((req, res) => res.json(projects.planGroupAddressImport(req.params.prj, req.body?.parsed))));
  const importGuard = (req) => {
    for (const o of Array.isArray(req.body?.ops) ? req.body.ops : []) if (o?.op === 'updateGa' && typeof o.id === 'string' && o.set && Object.hasOwn(o.set, 'security')) guardGroup(req.params.prj, o.id);
  };
  app.post(`${G}/import`, json, busyGuard(importGuard), handle((req, res) => res.json(projects.importGroupAddresses(req.params.prj, req.body ?? {}))));
  const regroups = (req) => req.body && ['address', 'security', 'parent'].some((k) => Object.hasOwn(req.body, k));
  app.patch(`${G}/:id`, json, busyGuard((req) => { if (regroups(req)) guardGroup(req.params.prj, req.params.id); }), handle((req, res) => res.json(projects.updateGroupAddress(req.params.prj, req.params.id, req.body ?? {}))));
  app.post(`${G}/:id/copy`, json, handle((req, res) => res.status(201).json(projects.copyGroupAddress(req.params.prj, req.params.id, req.body ?? {}))));
  app.post(`${G}/:id/move`, json, busyGuard((req) => guardGroup(req.params.prj, req.params.id)), handle((req, res) => res.json(projects.moveGroupAddress(req.params.prj, req.params.id, req.body ?? {}))));
  app.delete(`${G}/:id`, busyGuard((req) => guardGroup(req.params.prj, req.params.id)), handle((req, res) => res.json(projects.removeGroupAddress(req.params.prj, req.params.id, { batch: req.get('X-OpenKNX-Batch') ?? undefined }))));
  app.get(`${G}/:id/associations`, handle((req, res) => res.json(projects.groupAddressAssociations(req.params.prj, req.params.id))));
  app.get(`${G}/lengths`, handle((req, res) => {
    const q = req.query.gas;
    const gas = q === undefined ? undefined : typeof q === 'string' ? q.split(',') : null;
    res.json(projects.groupAddressLengths(req.params.prj, gas === null ? [] : gas));
  }));
  app.get(`${G}/:id/references`, handle((req, res) => res.json(projects.groupAddressReferences(req.params.prj, req.params.id))));
  app.post(`${G}/references`, json, handle((req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    res.json(projects.groupAddressReferences(req.params.prj, ids));
  }));
  app.post(`${P}/:prj/devices/:dev/links`, json, handle(async (req, res) => res.json(await linked(req, [req.params.dev], () => projects.linkDevice(req.params.prj, req.params.dev, noFastAckOption(req.body ?? {}))))));
  app.delete(`${P}/:prj/devices/:dev/links/:com`, handle(async (req, res) => res.json(await linked(req, [req.params.dev], () => projects.unlinkDevice(req.params.prj, req.params.dev, req.params.com)))));
  app.delete(`${P}/:prj/devices/:dev/links/:com/:ga`, handle(async (req, res) => {
    res.json(await linked(req, [req.params.dev], () => projects.unlinkDevice(req.params.prj, req.params.dev, req.params.com, req.params.ga)));
  }));
  app.patch(`${P}/:prj/devices/:dev/links/:com/:ga`, json, handle(async (req, res) => {
    res.json(await linked(req, [req.params.dev], () => projects.moveLink(req.params.prj, req.params.dev, req.params.com, req.params.ga, req.body ?? {})));
  }));
  const batchDevices = (req) => (Array.isArray(req.body?.ops) ? req.body.ops : []).map((o) => o?.device).filter((x) => typeof x === 'string');
  const batchGuard = (req) => { for (const dev of batchDevices(req)) guardDevice(req.params.prj, dev); };
  app.post(`${P}/:prj/links/batch`, json, busyGuard(batchGuard), handle(async (req, res) => {
    const body = { ...(req.body ?? {}), ops: Array.isArray(req.body?.ops) ? req.body.ops.map(noFastAckOption) : req.body?.ops };
    res.json(await linked(req, [...new Set(batchDevices(req))], () => projects.batchLinks(req.params.prj, body), batchGuard));
  }));
  app.patch(`${P}/:prj/devices/:dev/coms/:ref`, json, handle((req, res) => {
    res.json(projects.updateDeviceCom(req.params.prj, req.params.dev, req.params.ref, req.body ?? {}));
  }));
}
