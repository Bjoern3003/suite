import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { startSim, lanAddress, formatLogLine } from '../plant/start-sim.mjs';
import { defaultConfig, loadConfig, buildDevice } from '../plant/legacy-config.mjs';
import { createPlant } from '../plant/plant.mjs';
import { createProducts } from '../plant/products.mjs';
import { emptyPlant } from '../plant/area.mjs';
import { normalizeSerial } from '../plant/schema.mjs';
import { FORMAT } from '../plant/schema.mjs';
import { ConfigError } from '../plant/errors.mjs';
import { enEntry, enErrorLine, enMessage, enText } from '../plant/console-text.mjs';
import { N_ } from '../bridge/editor-core.mjs';
import { suiteRoot, dataLayout } from '../bridge/data-layout.mjs';
import { readFileSync as readFileRetry } from '../plant/fs-atomic.mjs';
import { parsePlantXml, readXmlFile, isXmlPath, xmlFileFor, DEFAULT_STATE_NAME } from '../plant/xml-file.mjs';
import { classifyUnreadable, recoverUnreadable } from '../plant/unreadable.mjs';

const transportText = (sim) => (sim.tcp?.listening || (sim.dormant && sim.offersTcp) ? 'UDP + TCP' : 'UDP');
export const rfInterfaceLine = (r) => { const s = r.iface.snapshot(); return `  RF interface ${iaText(r.ia)}: ${r.advertise}:${r.port} (${transportText(r.sim)})  tunnel ${r.tunnelIas.map(iaText).join(', ') || '–'}  on RF bus ${r.bus}, domain ${s.doa} – a tool there sits in the RF domain`; };

export const ETS_PORT = 3671;

export const HELP = `OpenKNX virtual KNX bus (simulator)

  npm run virtual:sim -- [options]

  --data-plant        plant file of the data folder (<data>/virtual/states/<name>.xml; if the file is missing, an EMPTY plant is created and saved: no devices, no couplers, no router – add them in the management UI, VIR-58;
                      a file that is not readable as a plant is renamed aside with a time stamp, never deleted, and the start continues with an empty saved plant; if it is only temporarily unreadable or the rename fails, it stays untouched and the plant runs in memory only, VIR-58.3); --standard is an alias (older name)
  --manifest <file>   manifest of the test products, offered when adding devices (default via npm run virtual:sim: tests/fixtures/out/testdevices/signed/manifest.json in the repo; openknx-virtual uses src/virtual/products/manifest.json)
  --config <file>     plant file: XML (extension .xml, plant and state in one file) or JSON plant config (format "openknx-virtual", examples src/virtual/examples/anlage-*.json;
                      it is read and adopted into <name>.xml on the first save, the JSON files stay unchanged) or the old format (src/virtual/examples/knx-sim*.json);
                      without --config and --data-plant: old default format
  --host <IP|lan|all> binding: IP address, "lan" (first LAN address of the computer), "all" (0.0.0.0); default 127.0.0.1
                      ETS6 only finds interfaces in the LAN: start with --host lan; the interfaces then also join the KNXnet/IP search group
                      for searching only (Editor and ETS6 find them by multicast search; routing frames are ignored, never sent)
  --port <port>       UDP port of the central interface (default 0 = chosen freely; never 3671: ETS6 needs it on the same computer)
  --router-port <P>   overrides the UDP port of the FIRST IP router (not saved; otherwise the port from the plant file applies – if it is missing, Virtual picks a free port on the first start
                      and writes it there, afterwards it stays the same; ETS6 finds the routers by multicast search with --host lan)
  --no-central        switch the central interface off (loopback only, no port in the LAN); the IP router stays
  --advertise <IP>    address named in responses (default: the binding, with "all" the LAN address)
  --max-apdu <n>      APDU length of the interface: 15 (default) or 254
  --reset             plant config: start all devices in factory state, clear the state
  --data <folder>     data folder of the suite (default: data in the repo); the plant files are in <folder>/virtual/states/
  --name <name>       file name (without .xml) of the plant file for --data-plant: <data>/virtual/states/<name>.xml (default: ${DEFAULT_STATE_NAME}; several plant files can exist side by side; if the file is missing, it is created as an empty plant at start, afterwards it applies)
  --xml <file>        plant file (XML) for --data-plant at any place (replaces --data and --name)
  --state <file>      old JSON state file from which an existing state is adopted (default: <config>.state.json next to the JSON config)
  --no-state          do not read or write a plant file (plant in memory only)
  --isolated          purely virtual, not connected to the real KNX bus (stronger than --routing); on 127.0.0.1 and under VITEST/CI it never is
  --routing           couple the IP backbone to the real KNX bus (KNXnet/IP routing on the multicast group) on a LAN card (default off, like the setting "routing" of Virtual)
  --no-routing        do not couple (the default; explicit counterpart of --routing)
  --log-knxip         log of the KNXnet/IP services per interface in the console (direction, udp/tcp, service, length, briefly decoded; unknown requests as NOT SUPPORTED; diagnosis, e.g. for ETS6)
  --help              this help

Commands while running: prog <serial|id>, list, restart <…>, power <…> on|off, factory <…>, coupling, help, quit`;

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`Missing value for ${a}`); return v; };
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--config') out.config = value();
    else if (a === '--data-plant' || a === '--standard') out.dataPlant = true;
    else if (a === '--manifest') out.manifest = value();
    else if (a === '--host') out.host = value();
    else if (a === '--port') out.port = Number(value());
    else if (a === '--router-port') out.routerPort = Number(value());
    else if (a === '--no-central') out.noCentral = true;
    else if (a === '--isolated') out.isolated = true;
    else if (a === '--routing') out.routing = true;
    else if (a === '--no-routing') out.routing = false;
    else if (a === '--log-knxip') out.logKnxip = true;
    else if (a === '--advertise') out.advertise = value();
    else if (a === '--max-apdu') out.maxApdu = Number(value());
    else if (a === '--reset') out.reset = true;
    else if (a === '--state') out.state = value();
    else if (a === '--xml') out.xml = value();
    else if (a === '--data') out.data = value();
    else if (a === '--name') out.name = value();
    else if (a === '--no-state') out.noState = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  const port = (v) => v === undefined || (Number.isInteger(v) && v >= 0 && v < 65536);
  if (!port(out.port) || !port(out.routerPort)) throw new Error('Invalid port');
  if (out.maxApdu !== undefined && ![15, 254].includes(out.maxApdu)) throw new Error('--max-apdu: 15 or 254');
  if (out.dataPlant && out.config) throw new Error('--data-plant and --config are mutually exclusive');
  if (out.name !== undefined) out.name = stateName(out.name);
  return out;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function stateName(name) {
  const n = String(name ?? '').replace(/\.xml$/i, '');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,99}$/u.test(n) || n.includes('..')) throw new Error(`Invalid plant file name "${name}" (letters, digits, space, dot, hyphen, underscore; no path, no dot at the start)`);
  return n;
}

export function virtualData(data) {
  return dataLayout(data ? path.resolve(data) : suiteRoot({ mode: 'dev', repoRoot: REPO_ROOT }));
}

export function plantFileOf({ data, name } = {}) {
  const l = virtualData(data).virtual;
  return path.resolve(name ? path.join(l.states, `${name}.xml`) : l.defaultState);
}

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const iaText = (a) => `${a >> 12}.${(a >> 8) & 15}.${a & 255}`;
const hostOf = (h) => (h === 'lan' ? lanAddress() : h === 'all' ? '0.0.0.0' : h);

export function searchLine(search) {
  if (search?.joined) return `Multicast search: answering on ${search.group}:${search.port} via ${search.interface} (search only, no routing frames) – Editor and ETS6 find the interfaces automatically.`;
  if (search?.reason === 'tests') return `Multicast search: off (${search.env} is set – under tests Virtual never joins a multicast group).`;
  if (search?.reason === 'error') return `Note: multicast search not possible (${search.error.code ?? search.error.message}) – unicast search and manual address still work.`;
  return null;
}

export function choosePorts({ port, routerPort, configPort = 0, hasRouter }) {
  const router = routerPort ?? 0;
  let central = port ?? configPort;
  if (hasRouter && central !== 0 && central === router) central = router + 1;
  return { central, router };
}

const productText = (d) => {
  if (!d.product) return d.appId ?? 'no product';
  if (d.productMissing) return `Product missing: ${d.product}${d.productError ? ` (${enEntry(d.productError)})` : ''}`;
  return `${d.productName ?? d.product}${d.productOrder ? ` · ${d.productOrder}` : ''} (${d.product}${d.appId ? ` · ${d.appId}` : ''})`;
};
const paText = (d) => (d.ia === 0xffff ? 'factory state 15.15.255' : d.iaText);

export function deviceLines(plant) {
  return plant.devices().map((d) => `  ${d.kind === 'coupler' ? 'Coupler' : 'Device '} ${String(d.line).padEnd(5)} ${paText(d).padEnd(24)} ${d.serialText ? `SN ${d.serialText}` : 'no serial number'}  mask ${d.mask}  ${productText(d)}  [${d.id}]${d.progMode ? '  programming mode on' : ''}${d.powered ? '' : '  NO POWER'}`);
}

const label = (d) => (d.key === d.id ? d.id : `${d.key} (${d.id})`);

function unconnectedText(info) {
  switch (info.reason) {
    case 'option': return 'started without a connection to the bus (automatic tests and own runs only)';
    case 'tests': return `${info.env ?? 'VITEST or CI'} is set: under tests the plant is never coupled to the real bus`;
    case 'interface': return 'no LAN network card in use (loopback is not enough; choose a card in the settings of the management UI)';
    case 'disabled': return 'Virtual is switched off (switch it on in the management UI)';
    case 'off': return 'KNXnet/IP routing is switched off (default; switch it on in the settings of the management UI or start with --routing)';
    case 'error': return `coupling could not be established: ${info.error?.code ?? info.error?.message ?? 'error'}`;
    default: return 'no reason';
  }
}

export function couplingLine(info) {
  if (info.coupled) return `Coupled to the REAL KNX bus via ${info.interface} (KNXnet/IP routing ${info.group}:${info.port}): the IP backbone lets external traffic in and out, the virtual IP routers route it like real ones.`;
  return `Not connected to the real KNX bus (purely virtual): ${unconnectedText(info)}.`;
}

export function enabledLine(plant, { changed = false } = {}) {
  if (!plant.enabled) return `Virtual is switched OFF: nothing is reachable on the network (no search, no tunnelling, no bridge to the real KNX bus, no external access); the plant keeps running${changed ? '' : ' – switch it on in the management UI'}.`;
  if (!changed) return null;
  const open = plant.sim.endpoints?.().filter((r) => !r.sim.dormant).map((r) => `${r.advertise}:${r.port}`) ?? [];
  return `Virtual is switched ON: ${open.length ? `interfaces reachable at ${open.join(', ')}` : 'no interface in the plant yet'}.`;
}

export function sendLimitLine(info, { changed = false } = {}) {
  if (info?.sendLimit === false) return 'Send limit OFF: frames to the real network go out without the fixed minimum gap of 20 ms (50 frames per second); ROUTING_BUSY and ROUTING_LOST_MESSAGE of the other side still pause sending.';
  return changed && info ? 'Send limit ON: at most 50 frames per second go to the real network.' : null;
}

export function backboneKeyLine(info) {
  if (!info?.backboneKey) return null;
  const from = info.backboneKeySource === 'plant' ? 'from the plant file (old entry, read only)' : 'from the shared keyring';
  return `Backbone key set (${from}): the bridge to the real bus holds the key of the secured routing group; only participants with their own backbone key receive its frames, participants without a key keep routing plain.`;
}

export function createCouplingConsole(plant) {
  return {
    status() {
      const i = plant.sim.couplingInfo?.();
      if (!i) return 'The plant runs without KNXnet/IP interfaces: there is no coupling.';
      if (!i.coupled) return couplingLine(i);
      const st = i.stats ?? {};
      return `Coupled to the real KNX bus via ${i.interface} (${i.group}:${i.port}): ${st.out ?? 0} frames sent, ${st.in ?? 0} received, ${st.echo ?? 0} echoes${i.sendLimit === false ? ', send limit off' : ''}.`;
    },
  };
}

export async function runCommand(plant, line, { coupling = null } = {}) {
  const [cmd, target, arg] = line.trim().split(/\s+/);
  if (!cmd) return null;
  const find = () => {
    const serial = normalizeSerial(target ?? '');
    return plant.devices().find((d) => (serial && d.serial === serial) || d.id === target || d.key === target);
  };
  const need = () => { const d = find(); if (!d) throw new Error(target ? `No device "${target}" (serial number or id, see list)` : `${cmd}: serial number or id is missing`); return d; };
  const noCoupling = () => new Error('Coupling status is not available here');
  switch (cmd) {
    case 'prog': { const d = plant.progButton(need().key); return `${label(d)}: programming mode ${d.progMode ? 'on' : 'off'}${d.powered ? '' : ' – the button has no effect without power'}`; }
    case 'restart': { const d = plant.restart(need().key); return `${label(d)}: restart`; }
    case 'power': {
      if (arg !== 'on' && arg !== 'off') throw new Error('power <serial|id> on|off');
      const d = plant.power(need().key, arg === 'on');
      return `${label(d)}: power ${d.powered ? 'on' : 'off'}`;
    }
    case 'factory': { const d = await plant.factoryReset(need().key); return `${label(d)}: factory state (${paText(d)})`; }
    case 'list': return deviceLines(plant).join('\n');
    case 'coupling': if (!coupling) throw noCoupling(); return coupling.status();
    case 'help': return 'Commands: prog <SN|id> (programming button), list, restart <…>, power <…> on|off, factory <…>, coupling (status), help, quit';
    default: throw new Error(`Unknown command "${cmd}" (help)`);
  }
}

const ADDRESS_HINT_PLANT = N_('Die Adresse {host} gehört nicht zu diesem Rechner (die gespeicherte oder gewählte Netzwerkkarte gibt es nicht mehr).');

function refuse(e, host, port, caller = 'sim') {
  const own = caller === 'virtual';
  if (e?.endpoint) {
    const w = e.endpoint;
    const was = `${w.kind === 'ipRouter' ? `IP router ${w.ia}` : w.kind === 'ipDevice' ? `IP device ${w.ia}` : 'Interface'} (${w.host}:${w.port || 'free port'})`;
    const hint = e.code === 'EADDRINUSE' ? (own ? '' : ' The port is in use (is ETS running, an Editor with an interface or a second simulator?). Choose another port: --router-port <port> (overrides the first router only, is not saved) or change the port of the router in the plant file (`endpoint.port` or <endpoint port=…>); if you delete it there, Virtual picks a free one on the next start.')
      : e.code === 'EACCES' ? ' Access denied (port in use by another program without sharing, or blocked).'
        : e.code === 'EADDRNOTAVAIL' ? (own ? ` ${enText(ADDRESS_HINT_PLANT, { host: w.host })}` : ` The address ${w.host} does not belong to this computer (--host lan uses the first LAN address).`) : '';
    return new Error(`${was} cannot be opened: ${e.code ?? 'error'}${e.message ? ` – ${e.message}` : ''}.${hint}`);
  }
  if (e?.code === 'EADDRINUSE') return new Error(own ? `Port ${port} is in use.` : `Port ${port} is in use (is ETS running, an Editor with an interface or a second simulator?). Choose another port: --port <port> or --router-port <port>`);
  if (e?.code === 'EADDRNOTAVAIL') return new Error(own ? enText(ADDRESS_HINT_PLANT, { host }) : `Address ${host} does not belong to this computer (--host lan uses the first LAN address)`);
  return e;
}

const PRODUCTS_MANIFEST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'products', 'manifest.json');
export const regenerateHint = (manifestPath) => (manifestPath && path.resolve(manifestPath) === PRODUCTS_MANIFEST ? 'npm run fixtures:virtual' : 'npm run fixtures:testdevices && npm run fixtures:sign');

export async function mainPlant(args, { out, input, signals, defaultManifest, attach = null, simExtra = null, caller = 'sim', knxprodWorker = null, keyring = null, baseDir = process.cwd() }) {
  let source;
  const options = { log: (e) => out(`${e.level === 'warn' ? 'Warning' : 'Note'}: ${enEntry(e)}`), exitHook: signals, reset: !!args.reset };
  if (knxprodWorker) options.importedProducts = { workerFile: knxprodWorker };
  let raw;
  let pending = null;
  const dataPlant = !!(args.dataPlant || args.standard);
  if (dataPlant) {
    const manifestPath = args.manifest ?? defaultManifest ? path.resolve(args.manifest ?? defaultManifest) : null;
    const present = !!manifestPath && fs.existsSync(manifestPath);
    const products = present ? createProducts({ manifest: manifestPath, baseDir }) : null;
    if (products?.manifestError) throw new Error(`The manifest of the test products cannot be read: ${enMessage(products.manifestError)}`);
    source = emptyPlant({ manifest: present ? manifestPath : null });
    if (!present) out(`Note: The manifest of the test products is missing${manifestPath ? ` (${manifestPath})` : ' (specify --manifest <file>)'} – the test products are not offered when adding devices. Generate it: ${regenerateHint(manifestPath)}.`);
    raw = source;
    options.baseDir = baseDir;
    if (products) options.products = products;
  } else {
    source = path.resolve(args.config);
    if (isXmlPath(source)) {
      try { raw = parsePlantXml(String(readFileRetry(source))).raw; } catch (e) {
        const c = e?.code === 'ENOENT' ? null : classifyUnreadable(e);
        if (!c) throw e;
        pending = { file: source, c };
        raw = emptyPlant({ manifest: null });
      }
    } else raw = JSON.parse(fs.readFileSync(source, 'utf8'));
  }
  if (args.noState) { options.stateFile = false; options.xmlFile = false; }
  else {
    if (dataPlant) options.xmlFile = args.xml ? path.resolve(args.xml) : plantFileOf(args);
    else if (!isXmlPath(source)) options.xmlFile = path.resolve(args.xml ?? xmlFileFor(source));
    else if (args.xml) options.xmlFile = path.resolve(args.xml);
    if (pending) options.xmlFile = path.resolve(pending.file);
    if (args.state) options.stateFile = path.resolve(args.state);
  }

  let created = false;
  const recover = (file, c) => {
    const r = recoverUnreadable(file, c);
    options.recovery = r.recovery;
    if (!dataPlant) source = emptyPlant({ manifest: null });
    raw = source;
    if (r.memoryOnly) { options.xmlFile = false; options.stateFile = false; } else { options.xmlFile = path.resolve(file); created = true; }
  };
  if (!pending && options.xmlFile) {
    try { created = !readXmlFile(options.xmlFile); } catch (e) {
      const c = classifyUnreadable(e);
      if (!c) throw e;
      pending = { file: options.xmlFile, c };
    }
  }
  if (pending) recover(pending.file, pending.c);

  const hasRouter = (raw.couplers ?? []).some((c) => c.kind === 'ipRouter');
  const ports = choosePorts({ port: args.port, routerPort: args.routerPort, configPort: raw.interface?.port ?? 0, hasRouter });
  options.sim = { port: ports.central, routerPort: ports.router, ...(simExtra ?? {}) };
  if (args.host !== undefined) options.sim.host = hostOf(args.host);
  if (args.host === 'lan' || args.multicast) options.sim.multicastSearch = true;
  if (typeof args.routing === 'boolean') options.sim.bridge = args.routing;
  if (args.isolated) options.sim.isolated = true;
  if (typeof args.enabled === 'boolean') options.enabled = args.enabled;
  if (keyring) options.sim.keyring = keyring;
  if (args.advertise !== undefined) options.sim.advertise = args.advertise;
  if (args.maxApdu !== undefined) options.sim.maxApdu = args.maxApdu;
  if (args.logKnxip) options.sim.onIpLog = (entry, label) => out(formatLogLine(entry, label));

  let plant;
  try {
    try { plant = await createPlant(source, options); } catch (e) {
      const xmlTarget = options.xmlFile ?? (typeof source === 'string' && isXmlPath(source) ? path.resolve(source) : null);
      const c = !pending && !options.recovery && e instanceof ConfigError && xmlTarget && e.file && path.resolve(e.file) === xmlTarget ? classifyUnreadable(e) : null;
      if (!c) throw e;
      recover(xmlTarget, c);
      plant = await createPlant(source, options);
    }
  } catch (e) {
    if (e instanceof ConfigError) throw new Error(`The config is invalid:\n${e.errors.map((x) => `  ${enErrorLine(x)}`).join('\n')}`);
    const r = refuse(e, options.sim.host ?? '127.0.0.1', ports.central, caller);
    throw r === e && e?.text ? new Error(enMessage(e)) : r;
  }
  const sim = plant.sim;
  const lan = !/^127\./.test(sim.routers[0]?.host ?? sim.host);
  out(`OpenKNX virtual KNX bus${plant.stateFile ? (isXmlPath(plant.stateFile) ? `, plant file ${plant.stateFile} (XML: plant and state)` : `, state file ${plant.stateFile}`) : ', without plant file (memory only)'}`);
  if (args.port !== undefined || args.noCentral) out('Note: --port and --no-central no longer apply: there is no central interface, only what an IP router or coupler connects is reachable.');
  out(sim.endpoints().length ? 'Interfaces (KNXnet/IP tunnelling: IP routers, IP devices on 0.0 IP backbone, RF interfaces):' : 'No interface: without an IP router or an RF interface the plant cannot be reached from outside.');
  for (const r of sim.routers) out(`  IP router ${iaText(r.ia)}: ${r.advertise}:${r.port} (${transportText(r.sim)})  tunnel ${r.tunnelIas.map(iaText).join(', ')}${plant.enabled ? '  – choose this interface in ETS6 (search or manually IP:port)' : ''}`);
  for (const r of sim.ipDevices) out(`  IP device ${iaText(r.ia)}: ${r.advertise}:${r.port} (${transportText(r.sim)})  tunnel ${r.tunnelIas.map(iaText).join(', ') || '–'}`);
  for (const r of sim.rfInterfaces ?? []) out(rfInterfaceLine(r));
  for (const x of plant.externPorts()) if (x.listening) out(`  External access ${x.bus}: 127.0.0.1:${x.port} (TCP)`);
  out(`Devices and couplers (${plant.devices().length}):`);
  for (const l of deviceLines(plant)) out(l);
  if (created && plant.stateFile) out(`Note: There is no plant file yet – an empty plant was created and saved: ${plant.stateFile}.`);
  if (!plant.devices().length) out('Note: The plant is empty (no devices, couplers or routers) – add an IP router and devices in the management UI.');
  if (plant.enabled && !lan) out('Note: ETS6 does not find an interface on 127.x by search – on this computer connect to the displayed IP:port manually (a LAN card makes them searchable).');
  if (searchLine(sim.search)) out(searchLine(sim.search));
  if (plant.enabled && sim.endpoints().length && !sim.search?.joined) out(`Note: The interfaces use their own ports (${sim.routers.length ? `IP router ${sim.routers[0].port}` : `port ${sim.endpoints()[0].port}`}); ETS6 and the Editor find them by multicast search only on a LAN card – otherwise enter them manually as IP:port.`);
  if (enabledLine(plant)) out(enabledLine(plant));
  else if (sim.couplingInfo) out(couplingLine(sim.couplingInfo()));
  if (sim.couplingInfo && sendLimitLine(sim.couplingInfo())) out(sendLimitLine(sim.couplingInfo()));
  if (sim.couplingInfo && backboneKeyLine(sim.couplingInfo())) out(backboneKeyLine(sim.couplingInfo()));
  out('Commands: prog <serial|id>, list, restart, power, factory, coupling, help, quit. Quit with Ctrl+C.');

  let attached = null;
  if (attach) {
    try { attached = (await attach(plant)) ?? null; } catch (e) { await plant.stop(); throw e; }
  }
  let stopping = null;
  const stop = () => { stopping ??= (async () => { rl?.close(); await attached?.stop?.(); await plant.stop(); })(); return stopping; };
  const rl = input ? readline.createInterface({ input }) : null;
  const coupling = createCouplingConsole(plant);
  sim.onCoupling?.((info, reason) => {
    if (reason === 'sendLimit') out(sendLimitLine(info, { changed: true }));
    else if (reason === 'backboneKey') out(backboneKeyLine(info) ?? 'Backbone key removed: the coupling routes as before (plain routing frames).');
    else if (reason === 'enabled') { if (info.coupled || info.reason === 'error') out(couplingLine(info)); } else if (reason === 'keyring') { } else if (reason !== 'stopped') out(couplingLine(info));
  });
  plant.onEvent((ev) => { if (ev.type === 'enabled') out(enabledLine(plant, { changed: true })); });
  rl?.on('line', (line) => {
    if (/^\s*(quit|exit)\s*$/.test(line)) { void stop().then(() => { if (signals) process.exit(0); }); return; }
    runCommand(plant, line, { coupling }).then((t) => { if (t) out(t); }, (e) => out(`Error: ${enMessage(e)}`));
  });
  if (signals) {
    const bye = async () => { await stop(); process.exit(0); };
    process.once('SIGINT', bye);
    process.once('SIGTERM', bye);
    if (process.channel) { process.on('message', (m) => { if (m?.type === 'dev-watch:stop') void bye(); }); process.channel.unref?.(); }
  }
  return { plant, sim, stop, attached };
}

export async function main(argv, { resolveApp, defaultManifest = null, out = (t) => console.log(t), input = process.stdin.isTTY ? process.stdin : null, signals = true, simExtra = null } = {}) {
  const args = parseArgs(argv);
  if (args.help) { out(HELP); return null; }
  let plantFile = false;
  if (args.config) {
    if (isXmlPath(args.config)) plantFile = true;
    else { try { plantFile = JSON.parse(fs.readFileSync(args.config, 'utf8'))?.format === FORMAT; } catch { plantFile = false; } }
  }
  if (args.dataPlant || args.standard || plantFile) return mainPlant(args, { out, input, signals, defaultManifest, simExtra });
  if (args.reset || args.state || args.noState || args.manifest || args.routerPort !== undefined || args.noCentral) throw new Error('--reset, --state, --no-state, --manifest, --router-port and --no-central only apply to the plant config (--data-plant or --config with format "openknx-virtual")');

  const cfg = args.config ? loadConfig(fs.readFileSync(args.config, 'utf8')) : defaultConfig();
  if (args.host !== undefined) cfg.host = hostOf(args.host);
  if (args.host === 'lan') cfg.multicastSearch = true;
  if (args.port !== undefined) cfg.port = args.port;
  if (args.advertise !== undefined) cfg.advertise = args.advertise;
  if (args.maxApdu !== undefined) cfg.maxApdu = args.maxApdu;
  if (args.logKnxip) cfg.onIpLog = (entry, label) => out(formatLogLine(entry, label));

  const devices = cfg.devices.map((d) => buildDevice(d, { resolveApp }));
  let sim;
  try {
    sim = await startSim({ ...cfg, devices, resolveApp });
  } catch (e) {
    for (const d of devices) d.stop();
    throw refuse(e, cfg.host, cfg.port);
  }

  out(`OpenKNX virtual KNX bus: ${sim.advertise}:${sim.port} (UDP), interface ${sim.iaText}, tunnel ${sim.tunnelIas.map(iaText).join(', ')}, max APDU ${sim.maxApdu}`);
  const describe = (d) => {
    const s = d.snapshot();
    const app = s.app.empty ? 'no application' : `application ${hex4(s.app.manufacturer)}:${hex4(s.app.number)} v${s.app.version}`;
    return `  ${s.iaText.padEnd(9)} mask ${hex4(s.mask)}  ${app}${s.progMode ? '  programming mode on' : ''}`;
  };
  const lineNames = Object.keys(sim.lines);
  if (lineNames.length === 1) for (const d of sim.devices) out(describe(d));
  else {
    for (const n of lineNames) { out(`Line ${n}${n === sim.tunnelLine ? ' (tunnel of the interface)' : ''}`); for (const d of sim.lines[n].devices.filter((x) => !x.couplerCore)) out(describe(d)); }
    for (const c of sim.couplers) out(`Coupler ${c.kind}: ${describe(c.dev).trim()}  ${c.primary} ↔ ${c.secondary}`);
  }
  for (const r of sim.ipDevices ?? []) out(`IP device ${r.sim.iaText}: own interface ${r.advertise}:${r.port} (${transportText(r.sim)}), tunnel ${r.tunnelIas.map(iaText).join(', ') || '–'}`);
  for (const r of sim.rfInterfaces ?? []) out(rfInterfaceLine(r).trim());
  for (const r of sim.routers) out(`IP router ${r.sim.iaText}: own interface ${r.advertise}:${r.port} (${transportText(r.sim)}), tunnel ${r.tunnelIas.map(iaText).join(', ')}`);
  if (sim.port !== 3671) out('Note: The Editor searches by unicast on port 3671 only – start the simulator on 3671 for it.');
  if (/^127\./.test(sim.host)) out('Note: The Editor does not search loopback targets (127.x) – start with --host lan for it and enter the displayed address under "Addresses".');
  else out(`In the Editor: Diagnostics → Search → Addresses: ${sim.advertise}${sim.routers.length ? ' (IP router: port per endpoint.port; the Editor searches by unicast on 3671 only – put a router on 3671 for it, then use --port for the central interface)' : ''}`);
  if (searchLine(sim.search)) out(searchLine(sim.search));
  out('Quit with Ctrl+C.');

  const stop = async () => { await sim.stop(); };
  if (signals) {
    const bye = async () => { await stop(); process.exit(0); };
    process.once('SIGINT', bye);
    process.once('SIGTERM', bye);
  }
  return { sim, stop };
}
