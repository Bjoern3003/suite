export const MAX_TOKEN = 1024;

export class CloudTokenError extends Error {
  constructor(code) { super(code); this.name = 'CloudTokenError'; this.code = code; }
}

const norm = (serial) => String(serial ?? '').toUpperCase();

export function createCloudTokens() {
  const tokens = new Map();
  return {
    has: (serial) => tokens.has(norm(serial)),
    get: (serial) => tokens.get(norm(serial)) ?? null,
    set(serial, token) {
      if (typeof token !== 'string' || token.length < 1 || token.length > MAX_TOKEN || !/^[\x21-\x7e]+$/.test(token)) throw new CloudTokenError('invalid');
      tokens.set(norm(serial), token);
    },
    remove: (serial) => tokens.delete(norm(serial)),
    discard(serial, token) { if (tokens.get(norm(serial)) !== token) return false; return tokens.delete(norm(serial)); },
  };
}
