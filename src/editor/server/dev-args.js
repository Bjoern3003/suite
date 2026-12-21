
import { PORTS } from '../../shared/core/ports.js';

export function parseArgs(argv = [], env = {}, defaultPort = PORTS.editor) {
  const dev = argv.includes('--dev');
  const positional = argv.find((a) => !String(a).startsWith('--'));
  return { dev, port: env.PORT || positional || defaultPort };
}
