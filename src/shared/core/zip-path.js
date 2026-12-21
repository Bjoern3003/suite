export const normPath = (name) => String(name ?? '').replace(/\\/g, '/');
export const entryPath = (e) => normPath(e?.entryName);
