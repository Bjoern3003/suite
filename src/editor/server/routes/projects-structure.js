import { handle } from './kit.js';
import { deviceLine, deviceSegment } from '../../../shared/core/topology.js';

export function structureRoutes({ app, json, P, projects, busyGuard, guardDevice }) {
  const T = `${P}/:prj/topology`;
  app.get(T, handle((req, res) => res.json(projects.getTopology(req.params.prj))));
  app.post(`${T}/areas`, json, handle((req, res) => res.status(201).json(projects.addArea(req.params.prj, req.body ?? {}, { t: req.t }))));
  const touchesMedium = (req) => req.body && (Object.hasOwn(req.body, 'domainAddress') || Object.hasOwn(req.body, 'medium'));
  const guardDevices = (req, devs) => { if (touchesMedium(req)) for (const d of devs) guardDevice(req.params.prj, d.id); };
  const devsOf = (req, line, seg) => (projects.readProjectShared(req.params.prj).devices ?? []).filter((d) => deviceLine(d) === line && deviceSegment(d) === seg);
  const renumbers = (req) => req.body && Object.hasOwn(req.body, 'address');
  const guardBelow = (req, inside) => { if (renumbers(req)) for (const d of projects.readProjectShared(req.params.prj).devices ?? []) { const l = deviceLine(d); if (l && inside(l)) guardDevice(req.params.prj, d.id); } };
  app.patch(`${T}/areas/:area`, json, busyGuard((req) => { guardDevices(req, devsOf(req, `${Number(req.params.area)}.0`, null)); guardBelow(req, (l) => l.split('.')[0] === String(Number(req.params.area))); }), handle((req, res) => res.json(projects.updateArea(req.params.prj, req.params.area, req.body ?? {}))));
  app.delete(`${T}/areas/:area`, handle((req, res) => res.json(projects.removeArea(req.params.prj, req.params.area))));
  app.post(`${T}/areas/:area/lines`, json, handle((req, res) => res.status(201).json(projects.addLine(req.params.prj, req.params.area, req.body ?? {}, { t: req.t }))));
  app.patch(`${T}/lines/:line`, json, busyGuard((req) => { guardDevices(req, devsOf(req, req.params.line, null)); guardBelow(req, (l) => l === req.params.line); }), handle((req, res) => res.json(projects.updateLine(req.params.prj, req.params.line, req.body ?? {}))));
  app.delete(`${T}/lines/:line`, handle((req, res) => res.json(projects.removeLine(req.params.prj, req.params.line))));
  app.post(`${T}/lines/:line/segments`, json, handle((req, res) => res.status(201).json(projects.addSegment(req.params.prj, req.params.line, req.body ?? {}))));
  app.patch(`${T}/lines/:line/segments/:segment`, json, busyGuard((req) => guardDevices(req, devsOf(req, req.params.line, Number(req.params.segment)))), handle((req, res) => res.json(projects.updateSegment(req.params.prj, req.params.line, req.params.segment, req.body ?? {}))));
  const segDevices = (req) => { const n = Number(req.params.segment); const p = projects.readProjectShared(req.params.prj); return (p.devices ?? []).filter((d) => deviceLine(d) === req.params.line && deviceSegment(d) === n); };
  const expectedDevices = (req) => (req.query.devices === undefined ? undefined : /^\d{1,4}$/.test(String(req.query.devices)) ? Number(req.query.devices) : NaN);
  app.delete(`${T}/lines/:line/segments/:segment`, busyGuard((req) => { if (req.query.devices !== undefined) for (const d of segDevices(req)) guardDevice(req.params.prj, d.id); }),
    handle((req, res) => res.json(projects.removeSegment(req.params.prj, req.params.line, req.params.segment, { devices: expectedDevices(req) }))));

  const B = `${P}/:prj/buildings`;
  app.get(B, handle((req, res) => res.json(projects.getBuildings(req.params.prj))));
  app.post(`${B}/spaces`, json, handle((req, res) => res.status(201).json(projects.addSpace(req.params.prj, req.body ?? {}, { t: req.t }))));
  app.patch(`${B}/spaces/:space`, json, handle((req, res) => res.json(projects.updateSpace(req.params.prj, req.params.space, req.body ?? {}))));
  app.post(`${B}/spaces/:space/copy`, json, handle((req, res) => res.status(201).json(projects.copySpace(req.params.prj, req.params.space, req.body ?? {}))));
  app.delete(`${B}/spaces/:space`, handle((req, res) => res.json(projects.removeSpace(req.params.prj, req.params.space))));

  app.post(`${B}/spaces/:space/functions`, json, handle((req, res) => res.status(201).json(projects.addFunction(req.params.prj, req.params.space, req.body ?? {}, { t: req.t }))));
  const F = `${P}/:prj/functions`;
  app.post(`${F}/:fn/copy`, json, handle((req, res) => res.status(201).json(projects.copyFunction(req.params.prj, req.params.fn, req.body ?? {}))));
  app.get(F, handle((req, res) => res.json(projects.listFunctions(req.params.prj))));
  app.get(`${F}/:fn`, handle((req, res) => res.json(projects.getFunction(req.params.prj, req.params.fn))));
  app.patch(`${F}/:fn`, json, handle((req, res) => res.json(projects.updateFunction(req.params.prj, req.params.fn, req.body ?? {}))));
  app.delete(`${F}/:fn`, handle((req, res) => res.json(projects.removeFunction(req.params.prj, req.params.fn))));
  app.post(`${F}/:fn/group-addresses`, json, handle((req, res) => res.status(201).json(projects.addFunctionGroupAddress(req.params.prj, req.params.fn, req.body ?? {}, { t: req.t }))));
  app.delete(`${F}/:fn/group-addresses/:ga`, handle((req, res) => res.json(projects.removeFunctionGroupAddress(req.params.prj, req.params.fn, req.params.ga))));
  app.post(`${F}/:fn/channels`, json, handle((req, res) => res.status(201).json(projects.addFunctionChannel(req.params.prj, req.params.fn, req.body ?? {}))));
  app.delete(`${F}/:fn/channels/:dev/:channel`, handle((req, res) => res.json(projects.removeFunctionChannel(req.params.prj, req.params.fn, req.params.dev, req.params.channel))));
  app.get(`${P}/:prj/devices/:dev/channels`, handle((req, res) => res.json(projects.deviceChannelList(req.params.prj, req.params.dev))));

  const TR = `${P}/:prj/trades`;
  app.get(TR, handle((req, res) => res.json(projects.getTrades(req.params.prj))));
  app.post(TR, json, handle((req, res) => res.status(201).json(projects.addTrade(req.params.prj, req.body ?? {}, { t: req.t }))));
  app.get(`${TR}/:trade`, handle((req, res) => res.json(projects.getTrade(req.params.prj, req.params.trade))));
  app.patch(`${TR}/:trade`, json, handle((req, res) => res.json(projects.updateTrade(req.params.prj, req.params.trade, req.body ?? {}))));
  app.delete(`${TR}/:trade`, handle((req, res) => res.json(projects.removeTrade(req.params.prj, req.params.trade))));
  app.post(`${TR}/:trade/copy`, json, handle((req, res) => res.status(201).json(projects.copyTrade(req.params.prj, req.params.trade, req.body ?? {}))));
  app.put(`${TR}/:trade/devices/:dev`, handle((req, res) => res.json(projects.setDeviceTrade(req.params.prj, req.params.trade, req.params.dev))));
  app.delete(`${TR}/:trade/devices/:dev`, handle((req, res) => res.json(projects.removeDeviceTrade(req.params.prj, req.params.trade, req.params.dev))));

  const TD = `${P}/:prj/todos`;
  app.post(TD, json, handle((req, res) => res.status(201).json(projects.addTodo(req.params.prj, req.body ?? {}))));
  app.patch(`${TD}/:todo`, json, handle((req, res) => res.json(projects.updateTodo(req.params.prj, req.params.todo, req.body ?? {}))));
  app.delete(`${TD}/:todo`, handle((req, res) => res.json(projects.removeTodo(req.params.prj, req.params.todo))));
}
