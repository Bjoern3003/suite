import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PORTS } from '../../shared/core/ports.js';
import { createMdnsBrowser } from '../discovery/mdns-browser.mjs';
import { createDriveWatch } from '../drives/drive-watch.mjs';
import { createSerialList } from '../usb-list/serial-list.mjs';
import { installProcessGuards } from '../../shared/server/process-guard.js';
import { startServer } from '../server/http.mjs';
import { createAccess, serverModeFromEnv } from '../server/access.mjs';
import { GATEWAY_TRUST_PROXY } from '../../shared/server/access/gateway.js';
import { REPO_ROOT } from '../server/static.mjs';
import { resolvePassword, passwordLines, throttleOf } from '../../shared/server/access/password-source.js';
import { createManagedStore, renameRetrySync } from '../store/managed-store.mjs';
import { createMasterSource } from '../../shared/server/knx-master/master-source.js';
import { createCatalogSource } from '../../shared/server/openknx-catalog/catalog-source.mjs';
import { createKnxprodSigner } from '../../shared/server/openknx-catalog/knxprod-sign.mjs';
import { createEditorProjects } from '../projects/editor-projects.mjs';
import { suiteRoot, dataLayout, parseDataArg } from '../../shared/repo/data-layout.mjs';
import { ensureDataFormat } from '../../shared/server/data-version.js';
import { createDiscovery } from '../../shared/server/knxip/discovery.js';
import { createConnectionStore } from '../../shared/server/knxip/connections.js';
import { createMonitor } from '../../shared/server/knxip/monitor.js';
import { createKeyringStore } from '../../shared/server/knx-secure/keyring-store.js';
import { createNodeLanguageStore } from '../../shared/server/ui-language.js';
import { createViewStore, VIEW_PREFIX } from '../../shared/server/view-store.js';
import { createSecureAccess } from '../../shared/server/knxip/secure-access.js';
import { routingKeysWithoutKey, setFixedRoutingOwn } from '../filetransfer/routing-link.mjs';
import { createBackbone } from '../server/backbone.mjs';

export const UI_PORT = PORTS.devices;

export const HILFE = `OpenKNX Devices – find and manage OpenKNX devices (ESP32, RP2040)

Usage:
  openknx-devices [--port <n>] [--data <folder>] [--password <password> | --insecure]

  --port <n>       port of the user interface (default ${UI_PORT}; 0 = chosen freely)
  --data <folder>  root of the data folder shared by the Suite (default: <repo>/data in development, /data in Docker; layout: README.Data.en.md)
  --password <pw>  password for the user interface and /api, like OPENKNX_PASSWORD (only when started directly, e.g. npm run start:devices -- --password <pw>); without it a random password is chosen at every start and printed
  --insecure       run WITHOUT a password, like OPENKNX_INSECURE=1 (everybody who can reach the port has full access)
  --help, -h       this help
  --version, -v    print the version

Devices looks for OpenKNX devices on the network via mDNS (service _openknx._tcp, announced by the OFM-Network module). It only sends queries and never announces anything itself.
For the KNX connection selection (top right) it searches KNXnet/IP interfaces and routers (search requests only) and keeps the selected connection in shared/connections.json of the data folder.
The user interface listens on 127.0.0.1 only; its address is printed at start. Every /api request needs the password (the page asks for it): a random one at every start (printed), or your own with --password / OPENKNX_PASSWORD; --insecure / OPENKNX_INSECURE=1 switches it off. Ctrl+C quits.

Docker / network mode (environment, see docs/devices/betrieb.md):
  OPENKNX_DEVICES_HOST   address to listen on (default 127.0.0.1; the Docker image sets 0.0.0.0)
  OPENKNX_DEVICES_PORT   port of the user interface (--port wins; PORT is not read)
  OPENKNX_PASSWORD       password for /api (also on 127.0.0.1); default: random at every start, printed
  OPENKNX_INSECURE       1 = run without a password (and without the delay after wrong passwords)
  OPENKNX_ALLOWED_HOSTS  host names, comma separated: switches the DNS-rebinding check on and names the allowed ones (IP addresses and localhost are always allowed); without it any name works
  OPENKNX_TRUST_PROXY    number of trusted reverse proxies (or true): the client address for the sign-in delay comes from X-Forwarded-For
  OPENKNX_DEVICES_REMOTE 1 = the server does not run on the user's computer (the Docker image sets it): the browser can additionally use Web Serial; USB ports the server sees itself stay usable`;

function makeKnx(layout) {
  const shared = layout.shared;
  const connections = createConnectionStore({ file: shared.connections, bak: shared.connectionsBak, legacyFile: layout.editor.settings, legacyBak: layout.editor.settingsBak, rename: renameRetrySync() });
  return { connections, monitor: createMonitor({ discovery: createDiscovery(), connections }) };
}

const makeKeyring = (shared) => createKeyringStore({ file: shared.keyring, bak: shared.keyringBak, lock: shared.keyringLock, damaged: shared.keyringDamaged, rename: renameRetrySync() });
const KEYRING_NOTES = {
  noHostIa: 'Keyring: access not remembered – the individual address of the interface is unknown.',
  noTunnelIa: 'Keyring: access not remembered – the tunnel address is unknown.',
  notRemembered: (r) => `Keyring: access not remembered (${r}).`,
  notRefreshed: (r) => `Keyring: tunnel address not updated (${r}).`,
};
const keyringNote = (info) => { const n = KEYRING_NOTES[info?.code]; return typeof n === 'function' ? n(info.reason) : n ?? 'Keyring: access not remembered.'; };

const refuse = (e, port) => (e?.code === 'EADDRINUSE' ? new Error(`Port ${port} of the user interface is in use (is OpenKNX Devices already running?)`) : e);

const DEV_STOP_MESSAGE = 'dev-watch:stop';
export async function main(argv, { out = (t) => console.log(t), err = (t) => console.error(t), signals = true, defaultPort = UI_PORT, env = {}, staticRoot, about = null, dataRoot = null, managed = null, knx, keyring, language, view, catalog, projects, drives, serialList, serialSpawn = null, kpsPath = null, password: passwordOpt = '', standalone = false, remote: remoteOpt = false, uiDir = null, discovery = null, discoveryOptions = {}, gateway = null } = {}) {
  if (argv.includes('--help') || argv.includes('-h')) { out(HILFE); return { code: 0 }; }
  if (argv.includes('--version') || argv.includes('-v')) {
    out(typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return { code: 0 };
  }
  const inSuite = Boolean(gateway);
  if (inSuite) { env = {}; signals = false; }
  const mode = serverModeFromEnv(env);
  const remote = mode.remote || remoteOpt;
  if (mode.gatewayError) { err(`Error: ${mode.gatewayError}`); return { code: 2 }; }
  if (mode.error && !argv.includes('--port')) { err(`Error: ${mode.error}`); return { code: 2 }; }
  let port = mode.port ?? defaultPort;
  let override = dataRoot;
  let dev = false;
  let insecureArg = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') {
      const raw = argv[++i];
      const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
      if (!Number.isInteger(n) || n < 0 || n > 65535) { err(`Error: Invalid port ${argv[i] ?? ''} (0 to 65535 expected)`); return { code: 2 }; }
      port = n;
    } else if (a === '--data' || a.startsWith('--data=')) {
      const v = parseDataArg(argv.slice(i));
      if (!v) { err('Error: --data needs a folder'); return { code: 2 }; }
      override = v;
      if (a === '--data') i++;
    } else if (a === '--dev') dev = true;
    else if (a === '--insecure') insecureArg = true;
    else { err(`Error: Unknown option: ${a} (only --port <n>, --data <folder>, --password <password>, --insecure, --help and --version exist)`); return { code: 2 }; }
  }

  const layout = dataLayout(suiteRoot({ mode: 'dev', repoRoot: REPO_ROOT, override }));
  if (!discovery) {
    try { ensureDataFormat({ dataDir: layout.root, version: about?.version, log: (line) => err(line) }); } catch (e) {
      if (e?.code !== 'DATA_NEWER') throw e;
      err(`Error: ${e.message}`);
      return { code: 1, error: e };
    }
  }
  const dataDir = layout.devices.dir;
  const browser = discovery ?? createMdnsBrowser(discoveryOptions);
  const store = managed ?? createManagedStore({ dir: dataDir, log: (line) => out(`Note: ${line}`) });
  const driveWatch = drives === undefined ? (discovery ? null : createDriveWatch()) : drives;
  const serials = serialList === undefined ? (discovery ? null : createSerialList()) : serialList;
  const knxip = knx === undefined ? (discovery ? null : makeKnx(layout)) : knx;
  const editorProjects = projects === undefined ? (discovery ? null : createEditorProjects({ projectsDir: layout.editor.projects, settingsFile: layout.devices.settings, settingsBak: layout.devices.settingsBak, rename: renameRetrySync(), log: (line) => out(`Note: ${line}`) })) : projects;
  editorProjects?.restore();
  const keyringStore = keyring === undefined ? (discovery ? null : makeKeyring(layout.shared)) : keyring;
  const languageStore = language === undefined ? (discovery ? null : createNodeLanguageStore({ file: layout.shared.language, bak: layout.shared.languageBak })) : language;
  const viewStore = view === undefined ? (discovery ? null : createViewStore(layout.devices.view, { prefix: VIEW_PREFIX, rename: renameRetrySync(), log: (line) => out(`Note: ${line}`) })) : view;
  if (knxip?.connections?.routingOwn) setFixedRoutingOwn((key) => knxip.connections.routingOwn('devices', key));
  const secureAccess = knxip || keyringStore ? createSecureAccess({ keyring: keyringStore, projectSource: (tg) => (tg?.serial ? editorProjects?.interfaceAccess?.(tg.serial, { purpose: tg.purpose ?? null }) ?? null : null), log: (_text, info) => out(`Note: ${keyringNote(info)}`) }) : null;
  const backbone = createBackbone({ projects: editorProjects, keyring: keyringStore });
  knxip?.monitor?.setAvoid?.((result) => routingKeysWithoutKey(result, backbone.key, backbone.open));
  const catalogSource = catalog === undefined ? (discovery ? null : createCatalogSource({ dir: layout.devices.catalog, log: (line) => out(`Note: ${line}`) })) : catalog;
  const masterSource = discovery ? null : createMasterSource({ dir: layout.shared.master, fetch: globalThis.fetch });
  const masterOf = masterSource ? async (schema) => (await masterSource.official(schema)).master : null;
  let password = mode.password;
  let source = password ? 'given' : (mode.insecure || insecureArg) ? 'insecure' : '';
  let throttle = true;
  if (passwordOpt) { password = passwordOpt; source = 'desktop'; throttle = false; }
  else if (mode.behindGateway) { if (mode.random) { source = 'random'; throttle = false; } }
  else if (standalone) {
    const r = resolvePassword({ given: mode.password, insecure: mode.insecure || insecureArg, dev: dev && mode.password === '' });
    ({ password, source } = r);
    throttle = throttleOf(source);
  }
  const insecure = inSuite ? Boolean(gateway.insecure) : password === '' && (mode.insecure || insecureArg);
  if (inSuite) { password = gateway.passwordByGateway === false ? (gateway.password ?? '') : ''; throttle = gateway.throttle !== false; }
  let http;
  try {
    if (inSuite) {
      const access = createAccess({ password, throttle, allowedHosts: gateway.allowedHosts ?? [], trustProxy: GATEWAY_TRUST_PROXY, ...(gateway.publicPort ? { ownPort: gateway.publicPort } : {}), gatewaySecret: gateway.secret, passwordByGateway: gateway.passwordByGateway !== false });
      http = await startServer({ listen: false, network: !insecure, access, discovery: browser, knx: knxip, keyring: keyringStore, language: languageStore, view: viewStore, secureAccess, catalog: catalogSource, masterOf, knxprodSigner: createKnxprodSigner({ kpsPath }), projects: editorProjects, managed: store, drives: driveWatch, serialList: serials, serialSpawn, dataDir, ...(staticRoot ? { staticRoot } : {}), ...(uiDir ? { uiDir } : {}), dev, about: { ...(about ?? {}), localUsb: !remote, suite: true }, behindGateway: true, log: (e) => err(`Error: ${e?.message ?? e}`) });
    } else
    http = await startServer({ ...(mode.network ? { host: mode.host, network: !insecure, access: createAccess({ password, throttle, allowedHosts: mode.allowedHosts, trustProxy: mode.trustProxy, ...(mode.behindGateway ? { ownPort: mode.publicPort, gatewaySecret: mode.gatewaySecret } : {}) }) } : { password, throttle }), discovery: browser, knx: knxip, keyring: keyringStore, language: languageStore, view: viewStore, secureAccess, catalog: catalogSource, masterOf, knxprodSigner: createKnxprodSigner({ kpsPath }), projects: editorProjects, managed: store, drives: driveWatch, serialList: serials, serialSpawn, dataDir, port, ...(staticRoot ? { staticRoot } : {}), ...(uiDir ? { uiDir } : {}), dev, about: { ...(about ?? {}), localUsb: !remote, suite: Boolean(mode.behindGateway) }, behindGateway: Boolean(mode.behindGateway), log: (e) => err(`Error: ${e?.message ?? e}`) });
  } catch (e) {
    err(`Error: ${refuse(e, port).message}`);
    return { code: 1 };
  }
  out(inSuite ? 'User interface: in the Suite' : `User interface: ${http.url}`);
  if (mode.behindGateway) out(`Behind the gateway: listening on ${mode.host} only`);
  if (!mode.behindGateway && !inSuite) for (const line of passwordLines({ source, password, tool: 'OpenKNX Devices' })) out(line);
  if (mode.network && !password && !insecure) out('Note: network mode without password – every /api route is refused (403 noPassword, only /api/about and /api/auth answer); set OPENKNX_PASSWORD to use Devices');

  try {
    const st = await browser.start();
    out(st.interfaces.length ? `mDNS discovery on ${st.interfaces.map((i) => `${i.name} (${i.address})`).join(', ')}` : 'mDNS discovery started, but no network interface joined the multicast group');
    for (const e of st.errors) out(`Note: ${e.interface ? `${e.interface}: ` : ''}${e.message}`);
  } catch (e) {
    out(`Note: mDNS discovery could not start: ${e?.message ?? e}`);
  }

  if (knxip) {
    try { knxip.monitor.start(); out('KNXnet/IP search started'); } catch (e) { out(`Note: KNXnet/IP search could not start: ${e?.message ?? e}`); }
  }

  if (driveWatch) {
    try { await driveWatch.start(); out('USB drive detection started'); } catch (e) { out(`Note: USB drive detection could not start: ${e?.message ?? e}`); }
  }

  if (serials) {
    try { await serials.start(); out('USB port list started'); } catch (e) { out(`Note: USB port list could not start: ${e?.message ?? e}`); }
  }

  let stopped = null;
  const stop = () => {
    stopped ??= (async () => { browser.stop(); knxip?.monitor.stop(); driveWatch?.stop(); serials?.stop(); await http.close(); })();
    return stopped;
  };
  const ende = () => { out('Stopping …'); stop().catch((e) => err(`Error: ${e?.message ?? e}`)).finally(() => process.exit(0)); };
  if (signals) for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, ende);
  if (signals && process.channel) {
    process.on('message', (m) => { if (m?.type === DEV_STOP_MESSAGE) ende(); });
    process.channel.unref?.();
  }
  return { code: 0, stop, http, discovery: browser, view: viewStore, url: http.url };
}

const builtVersion = typeof OPENKNX_VERSION === 'string' ? { version: OPENKNX_VERSION, buildTime: typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null } : null;

export function plainEnv(processEnv = process.env) {
  const env = { ...processEnv };
  for (const k of Object.keys(env)) if (/^OPENKNX_(BEHIND_GATEWAY|PUBLIC_PORT|GATEWAY_SECRET|PASSWORD_RANDOM)$/i.test(k)) delete env[k];
  delete processEnv.OPENKNX_PASSWORD;
  return env;
}
export function runServerProcess(env, argv = process.argv.slice(2)) {
  let running = null;
  installProcessGuards({ log: (text, e) => console.error(`${text} ${e?.stack ?? e}`), shutdown: async () => { await running?.stop(); } });
  main(argv, { env, standalone: true, ...(builtVersion ? { uiDir: fileURLToPath(new URL('./public/', import.meta.url)), about: builtVersion } : {}) }).then((r) => { running = r; if (r.code) process.exit(r.code); }, (e) => { console.error(`Error: ${e?.message ?? e}`); process.exit(1); });
}
