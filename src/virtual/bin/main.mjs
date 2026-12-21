import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainPlant, stateName, virtualData } from './sim-cli.mjs';
import { createControl } from '../control/control.mjs';
import { startHttp, UI_PORT } from '../control/http.mjs';
import { passwordFromEnv, PASSWORD_ENV, resolvePassword, insecureFromEnv, throttleOf, passwordLines, RANDOM_ENV } from '../control/access.mjs';
import { createSettings, createLanguageFile } from '../control/settings.mjs';
import { createNetwork, listInterfaces, resolveCard, autoCard } from '../control/network.mjs';
import { blockedBy } from '../plant/start-sim.mjs';
import { enText, enMessage } from '../plant/console-text.mjs';
import { DEFAULT_STATE_NAME } from '../plant/xml-file.mjs';
import { parseDataArg } from '../bridge/data-layout.mjs';
import { createMasterSource } from '../bridge/server-master.mjs';
import { nimmPasswort, nimmRouting, nimmInterface, routingFromEnv, interfaceFromEnv, enabledFromEnv, isIpv4, ISOLATED_ENV, ROUTING_ENV, INTERFACE_ENV } from '../bridge/server-access.mjs';
import { createKeyringStore } from '../bridge/server-secure.mjs';
import { ensureDataFormat } from '../bridge/server-durable.mjs';

const isLoopbackHost = (h) => h === 'localhost' || h === '::1' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);

export const HILFE = `OpenKNX Virtual – virtual KNX bus (plant file, management UI)

Usage:
  openknx-virtual [--state <name>] [--data <folder>] [--config <file>] [--routing | --no-routing] [--interface <ip>] [--password <password> | --insecure]

  --state <name>   file name (without .xml) of the plant file to use: <data>/virtual/states/<name>.xml (XML: plant and state in ONE file; default: ${DEFAULT_STATE_NAME}.xml; a missing file is created at the first start as an EMPTY plant (no devices, couplers or routers), so several plant files can exist side by side)
  --data <folder>  data folder of the suite (default: data in the repo); plants in <folder>/virtual/states/, settings in <folder>/virtual/settings.json
  --config <file>  plant file at any place instead (XML: plant and state in ONE file; not together with --state)
  --routing        for this start only: connect Virtual to the real KNX bus (KNXnet/IP routing on the multicast group); like OPENKNX_VIRTUAL_ROUTING=1. The saved setting stays unchanged.
  --no-routing     for this start only: do not connect to the real KNX bus; like OPENKNX_VIRTUAL_ROUTING=0
  --interface <ip> for this start only: use the network card with this IPv4 address (e.g. 192.168.1.10; 127.0.0.1 = only this computer); like OPENKNX_VIRTUAL_INTERFACE. If no card has this address, Virtual runs on 127.0.0.1 and says so; it never takes another card.
  --password <pw>  password for the management UI, like OPENKNX_PASSWORD (only when started directly, e.g. npm run start:virtual -- --password <pw>); without it a random password is chosen at every start and printed
  --insecure       run WITHOUT a password, like OPENKNX_INSECURE=1 (everybody who can reach the port has full access)
  --help, -h       this help
  --version, -v    print the version

Virtual starts switched OFF: nothing of it is reachable on the network until you switch it on in the management UI (switch at the right end of the toolbar); the choice is saved and applies to the next start.
Without options Virtual runs on the LAN network card: the card chosen in the management UI (settings → network), otherwise automatically the first suitable LAN card (not loopback, no link-local address,
no virtual or tunnel adapter by its name). ETS6 and the Editor find the interfaces by multicast search. Only if you switch on "KNXnet/IP routing" in the settings of the management UI (or start with --routing) is it also coupled to the real KNX bus
(KNXnet/IP routing multicast group; default off): external traffic then enters and leaves the virtual IP backbone, and the virtual IP routers route it like real ones. Without a LAN card Virtual stays on 127.0.0.1 and is not connected to the real KNX bus. Under VITEST or CI it
never is.
Start parameters and variables apply to this start only and never change the saved settings; an option wins over its variable, both win over the saved setting. A choice in the management UI takes effect at once, is saved and replaces the start value for the rest of the session.
Variables: ${ROUTING_ENV}=1|0 (true/false, yes/no), ${INTERFACE_ENV}=<ip>.
The management UI (control API and user interface) listens on 127.0.0.1:${UI_PORT} (if the port is in use, the start ends with a message); its address is printed at start. Every /api request needs the password (the page asks for it): a random one
at every start (printed), or your own with --password / ${PASSWORD_ENV} (the console never prints your own); --insecure / OPENKNX_INSECURE=1 switches it off.
Commands while running: prog <serial|id>, list, restart <…>, power … on|off, factory, coupling, help, quit. Ctrl+C quits.`;

export const repoManifest = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'products', 'manifest.json');

const refuse = (e, port) => (e?.code === 'EADDRINUSE' ? new Error(`Port ${port} of the management UI is in use (is OpenKNX Virtual already running?)`) : e);

export async function main(argv, { out = (t) => console.log(t), err = (t) => console.error(t), input = process.stdin.isTTY ? process.stdin : null, signals = true, defaultManifest, networkInterfaces, env = process.env, password, desktop = false, standalone = false, now, defaultUiPort = UI_PORT, simExtra = null, args: extra = {}, settingsFile: settingsOpt, languageFile: languageOpt, staticRoot, uiDir = null, host: hostOpt = '127.0.0.1', suite = false, about = null, knxprodWorker = null, masterDir: masterDirOpt, masterFetch: masterFetchOpt, keyring: keyringOpt, gateway = null, baseDir = process.cwd(), onStartReleased = null } = {}) {
  const inSuite = Boolean(gateway);
  if (inSuite) { input = null; signals = false; }
  if (argv.includes('--help') || argv.includes('-h')) { out(HILFE); return { code: 0 }; }
  if (argv.includes('--version') || argv.includes('-v')) {
    out(typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return { code: 0 };
  }
  let uiPort = defaultUiPort;
  let uiHost = hostOpt;
  let insecure = false;
  try {
    const args = {};
    const rOpt = nimmRouting(argv);
    if (rOpt.fehler) throw new Error(rOpt.fehler);
    const iOpt = nimmInterface(rOpt.rest);
    if (iOpt.fehler) throw new Error(iOpt.fehler);
    argv = iOpt.rest;
    let dev = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--config') { args.config = argv[++i]; if (args.config === undefined) throw new Error('Missing value for --config'); } else if (a === '--state') { const v = argv[++i]; if (v === undefined) throw new Error('Missing value for --state'); args.name = stateName(v); } else if (a === '--data' || a.startsWith('--data=')) {
        const v = parseDataArg(argv.slice(i));
        if (!v) throw new Error('Missing value for --data');
        args.data = v;
        if (a === '--data') i++;
      } else if (suite && a === '--ui-host') { uiHost = argv[++i]; if (!uiHost) throw new Error('Missing value for --ui-host'); } else if (suite && a === '--ui-port') {
        const n = Number(argv[++i]);
        if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`Invalid port ${argv[i] ?? ''} (0 to 65535 expected)`);
        uiPort = n;
      } else if (a === '--insecure') insecure = true;
      else if (a === '--dev') dev = true;
      else throw new Error(`Unknown option: ${a} (only --state <name>, --data <folder>, --config <file>, --routing, --no-routing, --interface <ip>, --password <password>, --insecure, --help and --version exist)`);
    }
    if (args.name && args.config) throw new Error('--state and --config are mutually exclusive');
    Object.assign(args, extra);
    let routingStart = rOpt.wert;
    if (routingStart === undefined && typeof args.routing === 'boolean') routingStart = args.routing;
    delete args.routing;
    if (routingStart === undefined) {
      const r = routingFromEnv(env);
      if (r.error) throw new Error(r.error);
      routingStart = r.value;
    }
    let interfaceStart = iOpt.wert;
    let interfaceSource = '--interface';
    if (interfaceStart === undefined && args.interface !== undefined) {
      if (!isIpv4(args.interface)) throw new Error(`Invalid IP address ${args.interface} for the network card (an IPv4 address expected, e.g. 192.168.1.10)`);
      interfaceStart = args.interface;
      interfaceSource = 'the start options';
    }
    delete args.interface;
    if (interfaceStart === undefined) {
      const r = interfaceFromEnv(env);
      if (r.error) throw new Error(r.error);
      interfaceStart = r.value;
      interfaceSource = INTERFACE_ENV;
    }
    if (args.isolated === undefined && /^(1|true|yes)$/i.test(String(env[ISOLATED_ENV] ?? '').trim())) args.isolated = true;
    if (typeof args.enabled !== 'boolean') {
      const r = enabledFromEnv(env);
      if (r.error) throw new Error(r.error);
      args.enabled = r.value;
    }
    if (!args.config) args.dataPlant = true;
    const data = virtualData(args.data);
    args.data = data.root;
    if (settingsOpt === undefined) ensureDataFormat({ dataDir: data.root, version: about?.version ?? (typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : undefined), log: (line) => err(line) });
    const settingsFile = settingsOpt === null ? null : path.resolve(settingsOpt ?? data.virtual.settings);
    const languageFile = languageOpt !== undefined ? languageOpt : settingsOpt === undefined ? data.shared.language : null;
    const note = (text, params) => out(`Note: ${enText(text, params)}`);
    const language = languageFile ? createLanguageFile(path.resolve(languageFile), path.resolve(languageFile).replace(/.json$/i, '.bak.json'), { log: note }) : null;
    const settings = createSettings(settingsFile, { log: note, language });
    args.enabled ??= inSuite ? false : settings.enabled;
    const masterFetch = masterFetchOpt !== undefined ? masterFetchOpt : env.OPENKNX_MASTER_FETCH === 'off' || blockedBy(env) ? null : globalThis.fetch;
    const masterSource = createMasterSource({ dir: masterDirOpt !== undefined ? masterDirOpt : settingsOpt === undefined ? data.shared.master : null, fetch: masterFetch });
    const keyring = keyringOpt !== undefined ? keyringOpt : settingsOpt === undefined && !args.isolated && !blockedBy(env)
      ? createKeyringStore({ file: data.shared.keyring, bak: data.shared.keyringBak, lock: data.shared.keyringLock, damaged: data.shared.keyringDamaged }) : null;
    const hostGiven = args.host !== undefined;
    const chosen = settings.get().network;
    const cards = listInterfaces({ networkInterfaces });
    const blocked = blockedBy(env);
    let start = null;
    if (!hostGiven && args.isolated) args.host = '127.0.0.1';
    else if (!hostGiven && interfaceStart !== undefined) {
      const found = cards.find((c) => c.address === interfaceStart) ?? (interfaceStart === '127.0.0.1' ? { name: 'Loopback', address: '127.0.0.1', internal: true } : null);
      start = { interface: interfaceStart, found: !!found };
      args.host = found ? found.address : '127.0.0.1';
      args.multicast = !!found && !found.internal;
      if (found) out(`Note: Network card chosen by ${interfaceSource}: ${found.name} (${found.address}); choose another one in the management UI (settings → network).`);
      else out(`Warning: No network card has the address ${interfaceStart} (${interfaceSource}) – Virtual stays on 127.0.0.1 (only this computer) and does not take another card; check the address or choose a card in the management UI (settings → network).`);
    } else if (!hostGiven) {
      const saved = chosen ? resolveCard(chosen, cards) : null;
      if (chosen && !saved) out(`Note: The chosen network card ${chosen.name || '–'} (${chosen.address}) does not exist – the card is chosen automatically; the choice stays saved.`);
      const auto = saved || blocked ? null : autoCard(cards);
      const card = saved ?? auto;
      if (card) {
        args.host = card.address;
        args.multicast = !card.internal;
        if (auto) out(`Note: Network card chosen automatically: ${auto.name} (${auto.address}); choose another one in the management UI (settings → network).`);
      } else if (blocked) out(`Note: ${blocked} is set (tests): Virtual stays on 127.0.0.1 and is not connected to the real KNX bus (purely virtual).`);
      else out('Note: No LAN network card found – Virtual stays on 127.0.0.1 and is not connected to the real KNX bus (purely virtual). ETS6 and the Editor can reach it by unicast on 127.0.0.1:<port> only.');
    }
    out(settingsFile ? `Settings: ${settingsFile}` : 'Settings: in memory only');
    const manifest = defaultManifest !== undefined ? defaultManifest : fs.existsSync(repoManifest()) ? repoManifest() : null;
    const h = await mainPlant(args, {
      out, input, signals, baseDir, defaultManifest: manifest, simExtra: { bridge: routingStart ?? settings.get().routing === true, ...(simExtra ?? {}) }, caller: 'virtual', knxprodWorker, keyring, env,
      attach: async (plant) => {
        const override = hostGiven ? { host: args.host, source: 'host' } : args.isolated ? { host: args.host, source: 'isolated' } : null;
        const network = createNetwork({ plant, settings, networkInterfaces, override, start });
        const control = createControl(plant, { settings, network, masterSource, onStartReleased, saveEnabled: !inSuite });
        let http;
        const given = desktop ? '' : password ?? passwordFromEnv(env);
        const wantInsecure = insecure || insecureFromEnv(env);
        let secret = given;
        let source = given ? 'given' : wantInsecure ? 'insecure' : '';
        let throttle = true;
        if (desktop) { secret = password ?? ''; source = secret ? 'desktop' : ''; throttle = false; }
        else if (standalone) { ({ password: secret, source } = resolvePassword({ given, insecure: wantInsecure, dev: dev && given === '' })); throttle = throttleOf(source); }
        if (standalone) { delete env[PASSWORD_ENV]; delete env[RANDOM_ENV]; }
        const devOption = dev ? { dev: true } : {};
        if (inSuite) {
          const byGateway = gateway.passwordByGateway !== false;
          try {
            http = await startHttp(control, { listen: false, behindGateway: true, gatewaySecret: gateway.secret, publicPort: gateway.publicPort || '', passwordByGateway: byGateway, password: byGateway ? '' : gateway.password ?? '', throttle: gateway.throttle !== false, insecure: Boolean(gateway.insecure), allowedHosts: gateway.allowedHosts ?? [], ...(now ? { now } : {}), ...(staticRoot ? { staticRoot } : {}), ...(uiDir ? { uiDir } : {}), ...(about ? { about } : {}), ...(dev ? { dev: true } : {}) });
          } catch (e) { control.stop(); throw e; }
          out('Management UI (user interface and control API): in the Suite');
          return { control, http, stop: async () => { await http.close(); control.stop(); } };
        }
        try { http = await startHttp(control, { port: uiPort, host: uiHost, password: secret, throttle, insecure: secret === '' && wantInsecure, ...(now ? { now } : {}), ...(staticRoot ? { staticRoot } : {}), ...(uiDir ? { uiDir } : {}), ...(about ? { about } : {}), ...devOption }); } catch (e) { control.stop(); throw refuse(e, uiPort); }
        out(`Management UI (user interface and control API): ${http.url}`);
        if (!desktop) for (const line of passwordLines({ source, password: secret, tool: 'OpenKNX Virtual' })) out(line);
        if (!isLoopbackHost(uiHost) && !secret && !wantInsecure) out(`Note: network mode without password – every /api route is refused (403 noPassword, only /api/about and /api/auth answer); set ${PASSWORD_ENV} to use Virtual`);
        return { control, http, stop: async () => { await http.close(); control.stop(); } };
      },
    });
    return { code: 0, ...h, control: h.attached.control, http: h.attached.http, url: h.attached.http.url };
  } catch (e) {
    const message = enMessage(e);
    err(`Error: ${message}`);
    return { code: /^(Unknown option|Missing value|Invalid (port|plant file name|IP address|OPENKNX_)|--)/.test(message) ? 2 : 1, ...(e?.code === 'DATA_NEWER' ? { error: e } : {}) };
  }
}

export function direktArgumente(argv) {
  const p = nimmPasswort(argv);
  if (p.fehler) return { argv: p.rest, fehler: p.fehler };
  return { argv: p.rest, ...(p.wert !== undefined ? { password: p.wert } : {}) };
}
