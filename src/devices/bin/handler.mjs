import { main } from './main.mjs';
import { createNodeReaderSpawn } from '../serial/serial-node.mjs';
import { gatewaySecretError } from '../../shared/server/access/gateway.js';

export function createDevicesHandler({ dataRoot, gatewaySecret, uiDir = null, staticRoot, passwordByGateway = true, insecure = false, password = '', throttle = true, publicPort = null, allowedHosts = [], remote = false, serialSpawn = null, readerScript = null, kpsPath = null, about = null, dev = false, out = (t) => console.log(t), err = (t) => console.error(t), extra = {} } = {}) {
  if (!dataRoot) throw new Error('createDevicesHandler: dataRoot fehlt');
  const bad = gatewaySecretError(gatewaySecret);
  if (bad) throw Object.assign(new Error(bad), { code: 'GATEWAY_CONFIG' });
  if (!serialSpawn && readerScript) serialSpawn = createNodeReaderSpawn({ script: readerScript });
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
      const r = await main(dev ? ['--dev'] : [], {
        ...extra, out, err, dataRoot, uiDir, ...(staticRoot ? { staticRoot } : {}), about, remote, serialSpawn, kpsPath, signals: false,
        gateway: { secret: gatewaySecret, publicPort, passwordByGateway, insecure, password, throttle, allowedHosts },
      });
      if (r.code) throw new Error(`OpenKNX Devices could not start (code ${r.code})`);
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

  return {
    handler, start, close,
    ready: () => Boolean(running) && !closing,
    flashing: () => running?.http?.flashing() ?? 0,
    idle: (opts) => (running?.http ? running.http.idle(opts) : Promise.resolve(true)),
  };
}
