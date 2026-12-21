import { handle } from './kit.js';
import { PROGRAM_FIELDS } from './projects-guard.js';

export function deviceRoutes({ app, json, P, projects, busyGuard, guardDevice, aheadRun }) {
  app.get(`${P}/:prj/devices`, handle((req, res) => res.json(projects.listDevices(req.params.prj))));
  app.post(`${P}/:prj/devices`, json, handle(async (req, res) => {
    const body = req.body ?? {};
    const wait = projects.appAhead(req.params.prj, body.pid, body.appId, { uiLang: req.uiLang });
    res.status(201).json(await aheadRun(req, wait, () => projects.addDevice(req.params.prj, body, { t: req.t, lang: req.uiLang })));
  }));
  app.get(`${P}/:prj/devices/:dev`, handle((req, res) => res.json(projects.getDevice(req.params.prj, req.params.dev))));
  app.patch(`${P}/:prj/devices/:dev`, json, busyGuard((req) => { if (PROGRAM_FIELDS.some((k) => req.body && Object.hasOwn(req.body, k))) guardDevice(req.params.prj, req.params.dev); }), handle((req, res) => {
    const dv = projects.updateDevice(req.params.prj, req.params.dev, req.body ?? {}, { t: req.t });
    res.json(req.body && Object.hasOwn(req.body, 'secureCommissioning') ? { ...dv, backboneKeyed: !!projects.backboneKeyOf(req.params.prj) } : dv);
  }));
  app.delete(`${P}/:prj/devices/:dev`, busyGuard((req) => guardDevice(req.params.prj, req.params.dev)), handle((req, res) => res.json(projects.removeDevice(req.params.prj, req.params.dev, { batch: req.get('X-OpenKNX-Batch') ?? undefined }))));
  app.post(`${P}/:prj/devices/:dev/certificate`, json, busyGuard((req) => guardDevice(req.params.prj, req.params.dev)), handle((req, res) => res.json(projects.addDeviceCertificate(req.params.prj, req.params.dev, req.body ?? {}))));
  app.get(`${P}/:prj/devices/:dev/secure-impact`, handle((req, res) => res.json(projects.secureImpact(req.params.prj, req.params.dev))));
  app.get(`${P}/:prj/devices/:dev/passwords`, handle((req, res) => { res.set('Cache-Control', 'no-store'); res.json(projects.getDevicePasswords(req.params.prj, req.params.dev)); }));
}
