import { EXTENSIONS } from '../extensions/index.js';
import { createExtensionsHost as createSharedHost } from '../../shared/ui/extensions-host.js';
import { createGroupValues } from './extensions-group-values.js';

export { tabValue, disabledIds } from '../../shared/ui/extensions-host.js';
export const list = EXTENSIONS;

export function createExtensionsHost(ctx, opts = {}) {
  return createSharedHost(ctx, { list: EXTENSIONS, groupValues: createGroupValues, ...opts });
}
