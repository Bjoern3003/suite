import glastasterSymbole from './mdt-glastaster-symbole/extension.js';
import bedienzentraleSymbole from './mdt-bedienzentrale-symbole/extension.js';
import openknxLogik from '../../shared/extensions/openknx-logik/extension.js';

export { descriptorErrors, matchesApplication } from '../../shared/extensions/shared/descriptor.js';

export const EXTENSIONS = [glastasterSymbole, bedienzentraleSymbole, openknxLogik];
