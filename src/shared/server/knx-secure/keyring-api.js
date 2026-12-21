import { KeyringError } from './keyring-store.js';

export const IMPORT_MAX_BYTES = 1024 * 1024;
export const EXPORT_FILE_NAME = 'keyring.knxkeys';

const obj = (b) => (b && typeof b === 'object' && !Array.isArray(b) ? b : {});
const str = (v) => (typeof v === 'string' ? v : '');
const optional = (v) => (v == null || v === '' ? null : v);
const userOf = (v) => (typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : v);
const keyOf = (v) => (typeof v === 'string' ? v.replace(/[\s:-]/g, '') : v);

export function createKeyringApi(store) {
  if (!store) throw new Error('createKeyringApi: store fehlt');
  return {
    state: () => store.state(),
    unlock: (body) => store.unlock(str(obj(body).password)),
    lock: () => store.lock(),
    setPassword: (body) => { const b = obj(body); return store.setPassword({ current: b.current == null ? undefined : str(b.current), next: str(b.next) }); },
    addInterface: (body) => {
      const b = obj(body);
      return store.addInterface({ host: b.host, tunnelIa: optional(b.tunnelIa), user: userOf(b.user), password: b.password, authCode: optional(b.authCode) });
    },
    addManagement: (body) => { const b = obj(body); return store.addManagement({ host: b.host, password: b.password, authCode: optional(b.authCode) }); },
    setBackbone: (body) => store.setBackbone({ key: keyOf(obj(body).key) }),
    remove: (id) => store.remove(str(id)),
    importKnxkeys: (body) => {
      const b = obj(body);
      const text = str(b.data);
      if (text.length > Math.ceil(IMPORT_MAX_BYTES / 3) * 4 + 4) throw new KeyringError(413, 'Die Datei ist zu groß (höchstens 1 MiB).', 'tooLarge');
      const data = Buffer.from(text, 'base64');
      if (!data.length) throw new KeyringError(400, 'Die Datei ist kein Schlüsselbund (.knxkeys).', 'format');
      if (data.length > IMPORT_MAX_BYTES) throw new KeyringError(413, 'Die Datei ist zu groß (höchstens 1 MiB).', 'tooLarge');
      const r = store.importKnxkeys({ data, password: str(b.password) });
      return { interfaces: r.interfaces, backbone: r.backbone, state: store.state() };
    },
    exportKnxkeys: (body) => { const b = obj(body); return { filename: EXPORT_FILE_NAME, bytes: store.exportKnxkeys({ password: b.password === undefined ? undefined : str(b.password), current: b.current == null ? undefined : str(b.current) }) }; },
    reset: () => store.reset(),
  };
}
