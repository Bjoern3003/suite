
export const DUMMY_TIMING = {
  connectionTimeoutMs: 6000,
  ackTimeoutMs: 3000,
  repeats: 3,
  restartMs: 1000,
  runErrorDelayMs: 1000,
  programWaitMs: 0,
  loadCompleteMs: 0,
  unloadMs: 0,
  progModeTimeoutMs: 0,
  bidirProgMs: 60000,
  bidirRestartMs: 10000,
  ipSbcTimeoutMs: 20000,
  tempDaMs: 60000,
  rfSbcTimeoutMs: 600000,
  syncHoldMs: 1000,
};
export const DUMMY_FAST_FACTOR = 0.1;
export const DUMMY_FAST = { timeFactor: DUMMY_FAST_FACTOR };

export const RF_PROG_MODE_TIMEOUT_MS = 240000;
export const hasAutonomousInactivation = (profile) => !!profile && (!!profile.rfMedium || profile.mask === 0x2920);

export function resolveTiming(opts = {}, profile = null) {
  const f = opts.timeFactor ?? 1;
  const t = {};
  for (const [k, v] of Object.entries(DUMMY_TIMING)) t[k] = k === 'repeats' ? v : Math.round(v * f);
  if (hasAutonomousInactivation(profile)) t.progModeTimeoutMs = Math.round(RF_PROG_MODE_TIMEOUT_MS * f);
  return { ...t, ...opts.timing };
}

export function resolveSwitches(profile, opts = {}) {
  const f = profile.features;
  const lsm = profile.lsm;
  return {
    m112CtrlLen: opts.m112CtrlLen ?? 'both',
    m112RunControlAddr: opts.m112RunControlAddr ?? 0x0101,
    lsmVia: !lsm ? 'none' : profile.family === 'bim' && f.properties ? (opts.lsmVia ?? lsm.via) : lsm.via,
    progMode: opts.progMode ?? profile.progMode,
    bcu2Pid7: opts.bcu2Pid7 ?? 'fixed',
    restartErrorOctet: opts.restartErrorOctet ?? 8,
    unknownEvent: opts.unknownEvent ?? 'ignore',
    unknownLsm: opts.unknownLsm ?? 'ignore',
    completedInUnloaded: opts.completedInUnloaded ?? 'stay',
    completedInLoaded: opts.completedInLoaded ?? 'stay',
    segInUnloaded: opts.segInUnloaded ?? 'stay',
    restartInLoading: opts.restartInLoading ?? 'loading',
    verifyMode: opts.verifyMode ?? f.verifyMode,
    transientStates: opts.transientStates ?? false,
    unloadStaleMs: opts.unloadStaleMs ?? 0,
    eventStaleMs: opts.eventStaleMs ?? 0,
    masterReset: opts.masterReset ?? f.masterReset,
    processTime: opts.processTime ?? null,
    authorize: opts.authorize ?? profile.authorize.default,
    snServices: opts.snServices ?? f.snServices,
    memoryExtended: opts.memoryExtended ?? f.memoryExtended,
    userMemory: opts.userMemory ?? f.userMemory,
    propertyExt: opts.propertyExt ?? f.propertyExt ?? false,
    securityMode: opts.securityMode ?? null,
    progParity: opts.progParity ?? 'enforce',
    memExtWriteCrc: opts.memExtWriteCrc ?? false,
    iaMirror: opts.iaMirror ?? profile.memory.iaMirror,
    restartDisconnect: opts.restartDisconnect ?? true,
    crcInit: opts.crcInit ?? 0x1d0f,
    mcb: opts.mcb ?? true,
    mcbWrite: opts.mcbWrite ?? false,
    assocFormat: opts.assocFormat ?? 0,
    absentObjects: opts.absentObjects ?? [],
    heapBase: opts.heapBase ?? null,
    mcbCtlValid: opts.mcbCtlValid ?? 0x00,
    mcbCrcInvalid: opts.mcbCrcInvalid ?? 0x0000,
    mcbExtra: opts.mcbExtra ?? {},
    mcbRegion: opts.mcbRegion ?? {},
    mcbAccess: opts.mcbAccess ?? {},
    allocBase: opts.allocBase ?? {},
    runPid6: opts.runPid6 ?? 'control',
    memExLimit: opts.memExLimit ?? 5,
    style: opts.style ?? profile.coupler?.style ?? null,
    primary: opts.primary ?? 'ip',
    secondary: opts.secondary ?? 'tp-abstract',
    defaultIa: opts.defaultIa ?? (profile.coupler ? 0xff00 : 0xffff),
    filterHigh: opts.filterHigh ?? 'include',
    legacyClear: opts.legacyClear ?? 'none',
    testModeClear: opts.testModeClear ?? profile.coupler?.testModeClear ?? false,
    filterAccess: opts.filterAccess ?? ['filterTable', 'memoryExtended'],
    strictCoupler2: opts.strictCoupler2 ?? false,
    routerLsmInitial: opts.routerLsmInitial ?? 'loaded',
    afterReset07: opts.afterReset07 ?? 'unloaded',
    couplerTypeDefault: opts.couplerTypeDefault ?? profile.coupler?.couplerType ?? null,
    syncDelayMs: opts.syncDelayMs ?? 0,
    filterType: opts.filterType ?? profile.coupler?.filter?.type ?? null,
    maxRoutingApdu: opts.maxRoutingApdu ?? (profile.coupler?.routesExtended ? 254 : 15),
    filterOpenLoads: opts.filterOpenLoads ?? true,
    couplerRouting: opts.couplerRouting ?? true,
    filterOpenRequired: opts.filterOpenRequired ?? true,
    runtimeLevel: (profile.authorize.levels || 4) - 1,
    levels: { masterResetConfirmed: (profile.authorize.levels || 4) - 1, memRead: (profile.authorize.levels || 4) - 1, memWrite: 2, propWrite: 2, lsmWrite: 2, runWrite: 2, masterReset: 2, ...opts.levels },
  };
}
