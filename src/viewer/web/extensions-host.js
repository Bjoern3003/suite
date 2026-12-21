import openknxLogik from '../../shared/extensions/openknx-logik/extension.js';
import { createExtensionsHost as createSharedHost } from '../../shared/ui/extensions-host.js';

export { tabValue } from '../../shared/ui/extensions-host.js';
export const list = [openknxLogik];

export function createExtensionsHost(ctx, opts = {}) {
  return createSharedHost(ctx, { list, honorDisabled: false, ...opts });
}
