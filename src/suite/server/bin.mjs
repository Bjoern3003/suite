import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './cli.mjs';

run(path.dirname(fileURLToPath(import.meta.url)));
