export function createUtilityCalcSpawn({ utilityProcess, scriptPath, serviceName = 'OpenKNX Calculations' }) {
  return () => {
    const child = utilityProcess.fork(scriptPath, [], { serviceName, stdio: 'ignore', env: {} });
    return {
      send: (msg) => { if (msg && typeof msg === 'object' && 'src' in msg) return; child.postMessage(msg); },
      on: (event, fn) => { child.on(event, fn); },
      kill: () => child.kill(),
      unref: () => {},
    };
  };
}
