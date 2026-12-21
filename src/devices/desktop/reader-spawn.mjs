export function createUtilityReaderSpawn({ utilityProcess, scriptPath, serviceName = 'OpenKNX Serial Reader' }) {
  return (devicePath, hex) => {
    const child = utilityProcess.fork(scriptPath, [devicePath, hex], { serviceName, stdio: 'pipe' });
    return child;
  };
}
