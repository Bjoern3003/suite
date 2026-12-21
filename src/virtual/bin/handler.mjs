import { main } from './main.mjs';
import { gatewaySecretError } from '../bridge/server-access.mjs';

const quiet = (out) => (t) => { if (/^(Commands: |Quit with Ctrl\+C\.)/.test(String(t))) return; out(t); };

export function createVirtualHandler({ dataRoot, gatewaySecret, baseDir, passwordByGateway = true, insecure = false, password = '', throttle = true, publicPort = null, allowedHosts = [], isolated = false, routing = null, interfaceIp = null, state = null, uiDir = null, staticRoot, about = null, dev = false, knxprodWorker = null, env = process.env, out = (t) => console.log(t), err = (t) => console.error(t), extra = {} } = {}) {
  if (!dataRoot) throw new Error('createVirtualHandler: dataRoot fehlt');
  if (!baseDir) throw new Error('createVirtualHandler: baseDir fehlt');
  const bad = gatewaySecretError(gatewaySecret);
  if (bad) throw Object.assign(new Error(bad), { code: 'GATEWAY_CONFIG' });
  let running = null;
  let starting = null;
  let closing = null;

  const handler = (req, res) => {
    const inner = !closing && running?.http?.handler;
    if (!inner) { res.statusCode = 503; res.setHeader('Connection', 'close'); res.end(); return; }
    inner(req, res);
  };

  const start = () => {
    starting ??= (async () => {
      const argv = [...(state ? ['--state', state] : []), ...(dev ? ['--dev'] : [])];
      const r = await main(argv, {
        ...extra, args: { ...(extra.args ?? {}), data: dataRoot, ...(isolated ? { isolated: true } : {}), ...(typeof routing === 'boolean' ? { routing } : {}), ...(interfaceIp ? { interface: interfaceIp } : {}) }, out: quiet(out), err, env, baseDir, signals: false, input: null,
        ...(uiDir ? { uiDir } : {}), ...(staticRoot ? { staticRoot } : {}), ...(about ? { about } : {}), ...(knxprodWorker ? { knxprodWorker } : {}),
        gateway: { secret: gatewaySecret, publicPort, passwordByGateway, insecure, password, throttle, allowedHosts },
      });
      if (r.code) throw new Error(`OpenKNX Virtual could not start (code ${r.code})`);
      if (closing) { await r.stop(); return; }
      running = r;
    })();
    return starting;
  };

  const close = () => {
    closing ??= (async () => {
      await starting?.catch(() => {});
      await running?.stop();
    })();
    return closing;
  };

  return { handler, start, close, ready: () => Boolean(running) && !closing, plant: () => running?.plant ?? null };
}
