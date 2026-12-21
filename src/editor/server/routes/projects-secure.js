import { handle, sendError } from './kit.js';
import { attachmentHeader } from '../../../shared/core/download.js';
import { exportTunnelKeyring } from '../knxproj/export.js';
import { exportProjectKeyring, readProjectKeyring } from '../knxproj/project-keyring.js';

export function secureRoutes({ app, json, P, projects, catalog, busyGuard, guardDevice }) {
  app.patch(`${P}/:prj/devices/:dev/tunnels/:index`, json, busyGuard((req) => guardDevice(req.params.prj, req.params.dev)), handle((req, res) => {
    res.json(projects.updateDeviceTunnel(req.params.prj, req.params.dev, req.params.index, req.body ?? {}));
  }));
  app.patch(`${P}/:prj/devices/:dev/tunnels/:index/groups`, json, busyGuard((req) => guardDevice(req.params.prj, req.params.dev)), handle((req, res) => {
    res.json(projects.updateTunnelGroups(req.params.prj, req.params.dev, req.params.index, req.body ?? {}));
  }));
  app.get(`${P}/:prj/devices/:dev/tunnels/:index/password`, handle((req, res) => {
    res.set('Cache-Control', 'no-store').json(projects.getTunnelPassword(req.params.prj, req.params.dev, req.params.index));
  }));
  app.post(`${P}/:prj/devices/:dev/tunnels/:index/keyring`, json, async (req, res) => {
    try {
      const { buffer, fileName } = await exportTunnelKeyring({ projects, catalog, prj: req.params.prj, dev: req.params.dev, index: req.params.index, password: req.body?.password, t: req.t });
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(fileName), 'Cache-Control': 'no-store' });
      res.send(buffer);
    } catch (e) {
      sendError(req, res, e);
    }
  });
  app.post(`${P}/:prj/keyring`, json, async (req, res) => {
    try {
      const { buffer, fileName } = await exportProjectKeyring({ projects, catalog, prj: req.params.prj, password: req.body?.password, withCertificates: req.body?.withCertificates === true, t: req.t });
      res.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': attachmentHeader(fileName), 'Cache-Control': 'no-store' });
      res.send(buffer);
    } catch (e) {
      sendError(req, res, e);
    }
  });
  app.post(`${P}/:prj/keyring/import`, json, handle((req, res) => {
    const b = req.body ?? {};
    const parsed = readProjectKeyring(Buffer.from(typeof b.file === 'string' ? b.file : '', 'base64'), b.password);
    res.set('Cache-Control', 'no-store').json(projects.importKeyring(req.params.prj, parsed));
  }));
  app.get(`${P}/:prj/certificates`, handle((req, res) => res.set('Cache-Control', 'no-store').json(projects.certificateList(req.params.prj))));
  app.post(`${P}/:prj/certificates`, json, handle((req, res) => res.json(projects.addProjectCertificate(req.params.prj, req.body ?? {}))));
  app.delete(`${P}/:prj/certificates/:serial`, handle((req, res) => res.json(projects.removeDeviceCertificate(req.params.prj, req.params.serial))));
}
