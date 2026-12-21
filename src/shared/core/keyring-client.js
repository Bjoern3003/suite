const enc = encodeURIComponent;

export function createKeyringClient({ call, download }) {
  return {
    state: () => call('GET', 'keyring', undefined, { background: true }),
    unlock: (password) => call('POST', 'keyring/unlock', { password }),
    lock: () => call('POST', 'keyring/lock', {}),
    setPassword: (current, next) => call('PUT', 'keyring/password', { ...(typeof current === 'string' && { current }), next }),
    addInterface: (data) => call('POST', 'keyring/interfaces', data),
    addManagement: (data) => call('POST', 'keyring/management', data),
    setBackbone: (key) => call('PUT', 'keyring/backbone', { key }),
    remove: (id) => call('DELETE', `keyring/entries/${enc(id)}`),
    importFile: async (file, password) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return call('POST', 'keyring/import', { data: btoa(bin), password });
    },
    exportFile: (password, { protectedKeyring = false } = {}) => download('keyring/export', protectedKeyring ? { current: password } : { password }),
    reset: () => call('POST', 'keyring/reset', {}),
  };
}
