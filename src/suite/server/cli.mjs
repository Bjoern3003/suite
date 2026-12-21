import { existsSync } from 'node:fs';
import { suiteConfig, DEFAULT_DATA } from '../../shared/server/suite/config.js';
import { HEALTH_PATH } from '../../shared/server/suite/gateway.js';
import { installProcessGuards } from '../../shared/server/process-guard.js';
import { passwordLines } from '../../shared/server/access/password-source.js';
import { createDevHash } from '../../shared/server/dev-version.js';
import { nimmRouting, nimmInterface, ROUTING_ENV, INTERFACE_ENV } from '../../shared/server/access/virtual-start.js';
import { startSuite, CLOSE_GRACE_MS } from './suite.mjs';

export const HELP = `OpenKNX Suite – Editor, Devices and Virtual behind one port (Docker image)

Usage:
  node start.mjs [--data <folder>]   start the tools (default data folder ${DEFAULT_DATA}: editor/, devices/, virtual/, shared/)
  node start.mjs --local             local use (only npm start): listens on 127.0.0.1 only; ignored when OPENKNX_HOST is set (then everything works as in the image)
  node start.mjs --local --dev       development mode from the sources, without a password (only npm run dev)
  node start.mjs --insecure          run without a password (with a warning); same as OPENKNX_INSECURE=1
  node start.mjs --routing           Virtual for this start only: connect to the real KNX bus (KNXnet/IP routing); same as OPENKNX_VIRTUAL_ROUTING=1; --no-routing = 0; the saved setting stays unchanged
  node start.mjs --interface <ip>    Virtual for this start only: use the network card with this IPv4 address (e.g. 192.168.1.10; 127.0.0.1 = only this computer); same as OPENKNX_VIRTUAL_INTERFACE
  node start.mjs --health            health check: the port and every tool answer (exit code 0 = healthy)

Environment (details: docs/shared/aufbau/docker-suite.md):
  OPENKNX_PORT               the one port of all tools (/editor/, /devices/, /virtual/); default 6569
  OPENKNX_PASSWORD           the one password of all tools (one login for all); without it (and without OPENKNX_INSECURE) a random password is used and printed at every start
  OPENKNX_INSECURE           1 = all tools run without a password (with a warning)
  OPENKNX_HOST               address to listen on (default 0.0.0.0)
  OPENKNX_ALLOWED_HOSTS      host names for all tools: switches the DNS-rebinding check on (without it any name works)
  OPENKNX_ALLOWED_PEERS      networks (CIDR, e.g. 192.168.1.0/24,fd00::/8) that may connect; all others get 403 (default: everyone)
  OPENKNX_ALLOWED_PROXIES    addresses of the trusted reverse proxies in front of the port (e.g. 127.0.0.1,192.168.1.2)
  OPENKNX_VIRTUAL_ROUTING    1 or 0 (true/false, yes/no): Virtual with or without the bridge to the real KNX bus for this start; empty = the saved setting applies
  OPENKNX_VIRTUAL_INTERFACE  IPv4 address of the network card Virtual uses for this start (192.168.1.10; 127.0.0.1 = only this computer); no such card: Virtual runs on 127.0.0.1 only`;

export const STOP_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGBREAK', 'SIGHUP'];
export const DEV_STOP_MESSAGE = 'dev-watch:stop';

export async function health(cfg, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  try {
    const r = await fetchImpl(`http://${cfg.probeHost ?? '127.0.0.1'}:${cfg.port}${HEALTH_PATH}`, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: r.status === 200, detail: `HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, detail: e?.message ?? String(e) };
  }
}

export function parseArgs(argv) {
  const o = { data: DEFAULT_DATA, health: false, local: null, insecure: false };
  let dev = false;
  const r = nimmRouting(argv);
  if (r.fehler) return { error: r.fehler };
  const i = nimmInterface(r.rest);
  if (i.fehler) return { error: i.fehler };
  if (r.wert !== undefined) o.routing = r.wert;
  if (i.wert !== undefined) o.interface = i.wert;
  argv = i.rest;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--health') o.health = true;
    else if (a === '--local') o.local = 'local';
    else if (a === '--insecure') o.insecure = true;
    else if (a === '--dev') dev = true;
    else if (a === '--data') { o.data = argv[++i]; if (!o.data) return { error: '--data needs a folder' }; } else if (a.startsWith('--data=')) o.data = a.slice(7);
    else return { error: `Unknown option: ${a} (only --data <folder>, --local, --dev, --insecure, --routing, --no-routing, --interface <ip>, --health and --help exist)` };
  }
  if (dev && !o.local) return { error: '--dev needs --local' };
  if (dev) o.local = 'dev';
  return o;
}

export async function main(argv, {
  env = process.env, dir = null, sources = null, out = (t) => console.log(t), err = (t) => console.error(t), signals = true, proc = process,
  processGuards = installProcessGuards, inDocker = existsSync('/.dockerenv'), version, buildTime, channel = '', updateDemo = null, usb = null, fetchImpl, started, suite = startSuite, graceMs = CLOSE_GRACE_MS,
} = {}) {
  if (argv.includes('--help') || argv.includes('-h')) { out(HELP); return 0; }
  const args = parseArgs(argv);
  if (args.error) { err(`Error: ${args.error}`); return 2; }
  if (env === process.env) { env = { ...env }; delete process.env.OPENKNX_PASSWORD; }
  if (args.insecure) env = { ...env, OPENKNX_INSECURE: '1' };
  if (args.routing !== undefined) env = { ...env, [ROUTING_ENV]: args.routing ? '1' : '0' };
  if (args.interface !== undefined) env = { ...env, [INTERFACE_ENV]: args.interface };
  const check = suiteConfig(env, { data: args.data, local: args.local, generate: () => '' });
  if (check.errors.length) { for (const e of check.errors) err(`Error: ${e}`); return 2; }
  if (sources && check.localMode !== 'dev') { err('Error: the development mode from the sources only works locally (--local --dev, without OPENKNX_HOST)'); return 2; }
  if (args.health) {
    const h = await health(check, fetchImpl ? { fetchImpl } : {});
    if (!h.ok) err(`not healthy (${h.detail})`);
    return h.ok ? 0 : 1;
  }
  for (const n of check.notes) out(`Note: ${n}`);
  for (const w of check.warnings) err(`Warning: ${w}`);
  if (check.peersCustom) out(`Only these networks may connect (OPENKNX_ALLOWED_PEERS): ${check.peers.map((n) => n.text).join(', ')} (direct connections from this machine are always allowed)`);
  const names = check.apps.map((a) => a.name);
  const paths = check.apps.map((a) => `${a.prefix}/`).join(', ');
  out(`OpenKNX Suite${version ? ` ${version}` : ''}: starting ${names.join(', ')} on port ${check.port} (${paths}) – data folder ${args.data}`);
  if (inDocker) out('Note: without the host network (--network host) the automatic discovery of devices (mDNS) and KNX interfaces sees only the Docker network; everything else works.');

  const devHash = version ? () => null : createDevHash({ cwd: sources?.root ?? dir ?? process.cwd(), live: check.localMode === 'dev' });
  let running = null;
  let starting = null;
  let stopReason = null;
  let wake;
  const stopped = new Promise((resolve) => { wake = resolve; });
  const stop = (reason) => { if (stopReason) return; stopReason = reason; wake(); };
  const onSignal = (sig) => { if (stopReason) { proc.exit(1); return; } stop(`signal ${sig}`); };
  const onMessage = (m) => { if (m?.type === DEV_STOP_MESSAGE) stop('stop request'); };
  const startAbort = new AbortController();
  const handlers = STOP_SIGNALS.map((sig) => [sig, () => onSignal(sig)]);
  if (signals) {
    for (const [sig, h] of handlers) proc.on(sig, h);
    if (proc.channel) { proc.on('message', onMessage); proc.channel.unref?.(); }
  }
  const guard = processGuards?.({ log: (text, e) => err(`Error: ${text} ${e?.stack ?? e?.message ?? e}`), shutdown: async () => { if (running) await running.close(); else { startAbort.abort(); await starting?.catch(() => {}); } }, graceMs: graceMs + 2000, proc });
  const release = () => {
    if (signals) { for (const [sig, h] of handlers) proc.off(sig, h); proc.off('message', onMessage); }
    guard?.dispose?.();
  };

  try {
    const shownVersion = (!inDocker && updateDemo?.current) || undefined;
    starting = suite({ env, data: args.data, local: args.local, dir, sources, version, buildTime, shownVersion, versionInfo: () => (shownVersion ? { version: shownVersion, hash: null } : { version: version || null, hash: version ? null : devHash() }), update: inDocker ? { distribution: 'docker', channel } : updateDemo, out, err, graceMs, signal: startAbort.signal, ...(usb && { options: { editor: { usb } } }),
      ...(typeof proc.send === 'function' ? { extra: { virtual: { onStartReleased: (what) => { try { proc.send({ type: 'virtual:start-released', ...what }); } catch { } } } } } : {}) });
    running = await starting;
  } catch (e) {
    if (e?.code === 'SUITE_CONFIG') for (const x of e.errors ?? [e.message]) err(`Error: ${x}`);
    else if (e?.code === 'EADDRINUSE') err(`Error: Port ${check.port} is in use`);
    else err(`Error: ${e?.message ?? e}`);
    err('Stopping all tools (start failed) …');
    release();
    return e?.code === 'SUITE_CONFIG' ? 2 : 1;
  }
  started?.(running);
  const cfg = running.cfg;
  const shown = cfg.host.includes(':') ? `[${cfg.host}]` : cfg.host;
  out(`OpenKNX Suite: listening on http://${shown}:${running.port}/ – ${paths}`);
  if (cfg.localMode === 'dev') out(`OpenKNX Suite: development mode, no password, only on this machine: http://${cfg.host}:${running.port}/`);
  else if (cfg.passwordSource === 'random') for (const l of passwordLines({ source: 'random', password: cfg.password, tool: 'OpenKNX Suite' })) out(l);
  else if (cfg.passwordSource === 'given') for (const l of passwordLines({ source: 'given', tool: 'OpenKNX Suite' })) out(l);
  if (stopReason === null) await stopped;
  out(`Stopping all tools (${stopReason}) …`);
  const code = await running.close();
  if (code) err('Error: not every tool stopped in time');
  else out('OpenKNX Suite stopped.');
  release();
  return code;
}

export async function run(dir) {
  const version = typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : undefined;
  const buildTime = typeof OPENKNX_BUILD_TIME === 'string' && OPENKNX_BUILD_TIME ? OPENKNX_BUILD_TIME : undefined;
  const channel = typeof OPENKNX_CHANNEL === 'string' ? OPENKNX_CHANNEL : '';
  const code = await main(process.argv.slice(2), { dir, version, buildTime, channel, usb: 'system' });
  process.exit(code);
}
