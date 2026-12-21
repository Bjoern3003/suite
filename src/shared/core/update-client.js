export class UpdateActionError extends Error {
  constructor(code) {
    super(code);
    this.name = 'UpdateActionError';
    this.code = code;
  }
}

const isState = (d) => d !== null && typeof d === 'object' && typeof d.enabled === 'boolean';

export function createUpdateClient(request) {
  async function read(method, sub) {
    let res;
    try { res = await request(method, sub); } catch { return { status: 0, data: null }; }
    let data = null;
    try { data = await res.json(); } catch { }
    return { status: res.status, data };
  }
  const stateOf = async (method, sub) => {
    const { status, data } = await read(method, sub);
    return status === 200 && isState(data) ? data : null;
  };
  const act = (name) => async () => {
    const { status, data } = await read('POST', `/${name}`);
    if (status === 200 && isState(data)) return data;
    throw new UpdateActionError(typeof data?.error === 'string' ? data.error : 'failed');
  };
  return { state: () => stateOf('GET', ''), check: () => stateOf('POST', '/check'), download: act('download'), cancel: act('cancel'), install: act('install') };
}
