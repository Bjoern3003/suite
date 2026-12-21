
import fs from 'node:fs';
import { linkedComIds } from '../../../shared/core/group-addresses.js';
import { KDF } from '../../../shared/server/vault.js';
import { createMasterSource } from '../../../shared/server/knx-master/master-source.js';
import { masterSourceOptions } from './read-safe.js';
import { heavyBusy } from './memory-budget.js';
import { adoptKnxprodMaster, adoptMasterBytes } from './knxprod-master-adopt.js';
import { createSnapshots } from './snapshots.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { StoreError } from './projects/base.js';
import { tamperedError, clearBuf } from './projects/io.js';
import { createEditLock } from './projects/edit-lock.js';
import { createKeepTemplate } from './projects/keep-template.js';
import { createTemplateAhead } from './projects/template-ahead.js';
import { createIdleLock } from './projects/idle-lock.js';
import { createHistory } from './projects/history.js';
import { createAccess } from './projects/access.js';
import { createProjectView } from './projects/project-view.js';
import { createSummary } from './projects/summary.js';
import { createPassword } from './projects/password.js';
import { createCheckpoints } from './projects/checkpoints.js';
import { createCover } from './projects/cover.js';
import { createReadWrite } from './projects/read-write.js';
import { createLifecycle } from './projects/lifecycle.js';
import { createImportCopy } from './projects/import-copy.js';
import { createSchemaRaise } from './projects/schema-raise.js';
import { createLiftRunner } from './knxprod-lift-runner.js';
import { createProductStore, createStampMemo } from './projects/product-store.js';
import { createProjectCatalog } from './projects/project-catalog.js';
import { createDevices } from './projects/devices.js';
import { createAppChange } from './projects/app-change.js';
import { createTopology } from './projects/topology-buildings.js';
import { createGroupAddresses } from './projects/group-addresses.js';
import { createLinks } from './projects/links.js';
import { createProgramming } from './projects/programming.js';
import { createRawData } from './projects/raw-data.js';
import { createEtsApps } from './projects/ets-apps.js';
import { createAddinData } from './projects/addin-data.js';
import { createSecurity } from './projects/security.js';
import { createXmlRead } from './projects/xml-read.js';
import { createXmlWrite } from './projects/xml-write.js';
import { createProductRepair } from './projects/product-repair.js';
import { createProductChange } from './projects/product-change.js';
import { createProductRaise } from './projects/product-raise.js';
import { createProductConvert } from './projects/product-convert.js';
import { createPrepare } from './projects/prepare.js';
import { createPrepareHost } from './projects/prepare-host.js';
import { XmlDocs } from './projects/xml-doc.js';
import { journalIdleMs } from './projects/journal.js';
import { createComFacts } from './projects/com-facts.js';
import { createComFactsRenew } from './projects/com-facts-renew.js';
import { createMemoryValve } from './projects/memory-valve.js';
import { ModelCache, modelCacheLimits } from './projects/model-cache.js';
import { createModelDiskCache, modelDiskLimits, parserSum } from './projects/model-disk-cache.js';
import { createParInfluence, createParInfluenceCache } from './projects/par-influence-cache.js';
import { DERIVE_CODE_VERSION, getDeriveMode, READER_VERSION } from './projects/derive.js';
import { runInUnit, unitOf } from './projects/unit-scope.js';

export { ID_RE, StoreError, newId, isId } from './projects/base.js';
export { rawPath, coverType } from './projects/io.js';
export { PROJECT_SCHEMA } from './projects/checks.js';

export function createProjects({ dataDir, catalog, linkedComs = (p, d) => linkedComIds(d), backup = () => ({}), masterFetch = null, kdf = KDF, now = Date.now, closeNow = () => performance.now(), historyLimits = null, xmlWriteMode = process.env.OPENKNX_XML_WRITE_MODE || 'held', journalMs = journalIdleMs(), spliceStats = null, koStats = null, parStats = null, facts = {}, calcSpawn, modelDiskOpts = {}, liftWorker, heavyGate, liftRunner, linkHints = true, prepareRunner = null, workerFits = null, guest = null, memoryValve = null } = {}) {
  if (!dataDir) throw new Error('createProjects: dataDir fehlt');
  const masterSource = createMasterSource({ fetch: masterFetch, ...masterSourceOptions(dataDir) });
  const ROOT = dataLayout(dataDir).editor.projects;
  fs.mkdirSync(ROOT, { recursive: true });

  const cache = new ModelCache({ ...modelCacheLimits(), heavy: () => heavyBusy(heavyGate) });
  const diskLog = (e) => console.warn('Modell-Zwischenspeicher:', e?.message ?? e);
  const { parser: parserOpt, ...diskOpts } = modelDiskOpts;
  const diskMax = diskOpts.maxBytes ?? modelDiskLimits().maxBytes;
  const parser = 'parser' in modelDiskOpts ? parserOpt : diskMax > 0 ? parserSum({ log: diskLog }) : null;
  const modelDisk = createModelDiskCache({ dir: dataLayout(dataDir).editor.modelCache, versions: { reader: READER_VERSION, parser }, maxBytes: diskMax, log: diskLog, verify: () => getDeriveMode() === 'verify', ...diskOpts });
  if (modelDisk.reason === 'noParserSum') diskLog('aus – die Fassung des Parsers ist unbekannt (weder beim Bauen eingesetzt noch aus den Quellen ermittelbar)');
  const parCache = createParInfluenceCache({ dir: dataLayout(dataDir).editor.parCache, reader: READER_VERSION, code: DERIVE_CODE_VERSION, log: (e) => console.warn('Parameter-Zwischenspeicher:', e?.message ?? e) });
  const dptCache = createStampMemo();
  const dptBits = new Map();
  const couplerCaps = new Map();
  const masterCache = new Map();
  const rawCache = new Map();
  const infoCache = new Map();
  const openProjects = new Set();
  const writeCount = new Map();
  class WrittenSet extends Set { add(prj) { writeCount.set(prj, (writeCount.get(prj) ?? 0) + 1); return super.add(prj); } }
  const writtenProjects = new WrittenSet();
  const replacesCache = createStampMemo();
  const schemaCache = createStampMemo();
  const tunnelAppCache = createStampMemo();
  const xmlFiles = new XmlDocs();
  const closedAt = new Map();
  class KeyMap extends Map {
    set(prj, v) { closedAt.delete(prj); return super.set(prj, v); }
    delete(prj) { closedAt.delete(prj); return super.delete(prj); }
  }
  const keys = new KeyMap();
  const xmlEnds = new Map();
  const factsChecked = new Set();
  const rekeying = new Set();
  const restoring = new Set();
  const upgradeRun = { prj: null };
  const appChangeRun = { prj: null };
  const appChanging = new Set();
  const upgrading = new Set();
  const exporting = new Map();
  const copying = new Set();
  const editLocks = new Map();
  const koTable = { deps: new WeakMap(), model: new WeakMap(), warned: false };
  const histories = new Map();
  const reservedNames = new Set();
  const prepareChecked = new Set();
  const appTickets = new Map();
  const primePending = new Map();
  const unitScope = { current: null };
  const preparing = new Set();
  const aheadEpochs = new Map();
  const aheadTurns = new Map();
  const prepareFailed = new Set();

  const ctx = {
    dataDir, catalog, linkedComs, backup, masterFetch, kdf, masterSource, ROOT,
    cache, modelDisk, parCache, dptCache, dptBits, couplerCaps, masterCache, rawCache, infoCache, openProjects, writtenProjects, writeCount,
    replacesCache, schemaCache, tunnelAppCache,
    xmlFiles, xmlEnds, keys, closedAt, closeNow, factsChecked, rekeying, restoring, upgrading, exporting, copying,
    reservedNames, primePending, unitScope, aheadEpochs, aheadTurns, prepareChecked, prepareFailed, preparing, appTickets, appChanging, appChangeRun, upgradeRun, editLocks, editNow: now, histories, koTable, historyLimits,
    journalMs,
    koStats,
    parStats,
    spliceStats,
    liftRunner: liftRunner ?? createLiftRunner({ ...(liftWorker && { workerFile: liftWorker }), ...(heavyGate && { gate: heavyGate }) }),
    prepareRunner, parserSum: parser,
    workerFits,
    heavyGate,
    ...(guest && { guest: true, ownerToken: guest.token, hostToken: guest.hostToken, hostRaise: guest.hostRaise, guestStopped: guest.stopped, heapTight: guest.heapTight ?? (() => false), holdHost: guest.holdHost, releaseHost: guest.releaseHost }),
    calcSpawn,
    factsOpts: facts,
    linkHints,
    xmlWriteMode,
  };
  ctx.snapshots = createSnapshots({ dirOf: (prj) => ctx.dirOf(prj), StoreError, tampered: tamperedError, backup, clearBuf, exportBackup: (prj) => ctx.exportBackup(prj) });
  for (const create of [
    createEditLock,
    createKeepTemplate,
    createTemplateAhead,
    createIdleLock,
    createHistory,
    createAccess,
    createProductStore,
    createProjectView,
    createSummary,
    createPassword,
    createCheckpoints,
    createCover,
    createReadWrite,
    createLifecycle,
    createImportCopy,
    createSchemaRaise,
    createProjectCatalog,
    createParInfluence,
    createDevices,
    createAppChange,
    createTopology,
    createGroupAddresses,
    createComFacts,
    createComFactsRenew,
    createLinks,
    createProgramming,
    createRawData,
    createEtsApps,
    createAddinData,
    createSecurity,
    createXmlRead,
    createXmlWrite,
    createMemoryValve,
    createProductRepair,
    createProductChange,
    createProductRaise,
    createProductConvert,
    createPrepare,
    createPrepareHost,
  ]) Object.assign(ctx, create(ctx));

  const {
    removeStaleStages, getGroupAddresses, addGroupAddress, updateGroupAddress, copyGroupAddress, moveGroupAddress, guardedBatch, removeGroupAddress,
    guarded, setGroupAddressStyle, groupAddressAssociations, groupAddressLengths, groupAddressReferences, importGroupAddresses, planGroupAddressImport, linkDevice, unlinkDevice, moveLink, batchLinks,
    listDpts, getBuildings, addSpace, updateSpace, removeSpace, fx, deviceChannelList, groupObjectNumbers, getTopology, addArea,
    updateArea, removeArea, addLine, updateLine, removeLine, addSegment, updateSegment, removeSegment, exists, listProjects, createProject, ensureMaster, getProject, readProjectShared, updateProject, addTodo,
    updateTodo, removeTodo, removeProject, duplicateProject, stageImport, findByEtsId, importPlan, assertOverwriteAllowed, uniqueCopyName,
    newEtsProjectId, exportPaths, lockState, lockedError, unlockProject, lockProject, setPassword, zipPassword, getCover, setCover, coverTag, listCatalog,
    getCatalogEntry, catalogHardware, addToCatalog, removeFromCatalog, cleanupCatalog, catalogToGlobal, getProduct, localizedTemplate, listDevices, getDevice, addDevice,
    updateDevice, certificateList, importKeyring, addDeviceCertificate, addProjectCertificate, removeDeviceCertificate, secureImpact, secureAccess, blockingProxies, secureCouplerAccess, proxyFacts, interfaceAccessOfAsync, warmInterfaceAccess, cloudDevices, deviceSerials, cloudToolKey, cloudTunnelAccess, monitorKeys, groupSendTargets, getDevicePasswords, backboneKeyOf, backboneSecureOf, backboneModeOf, duplicateDevice, getDeviceState, getDeviceKoTree, putDeviceState, updateDeviceCom, updateDeviceTunnel, updateTunnelGroups, getTunnelPassword, tunnelUserOfSlot, listEtsApps, listAttachments, attachmentFile, addAttachment, removeAttachment, setAttachmentComment, etsAppIcon, listAddinData, getAddinData, setAddinData, deleteAddinData, batchAddinData,
    memoryTarget, infoTarget, programInputs, getImage, setLoaded, routerApduOf, hasDeviceAt, segmentCouplers, rememberRouterApdu, hasLine, backboneAddresses, backboneConnection, backboneMulticast,
    rememberDeviceApdu, rememberDeviceApdus, reconstructDevice, reconstructDeviceCalc, removeDevice, changeApplication, checkApplication, changeWithTicket, changeWithTicketPaced, raiseSchema, raiseCheck, upgradeEts6, beginExport, repairProducts,
    listSnapshots, createBackup, backupFile, removeBackup, removeCheckpoint, restoreSnapshot, runScheduled, settlePrune, checkpoint, noteClosed, closedFor, closedError, acquireEdit, heartbeatEdit, releaseEdit, guardEdit, isHolderOrFree, editHolder, touchActivity, idleSweep, activityNow,
    historyScope, historyExit, historyList, historyUndo, historyRedo, historyGoto, historyClear, historyIdle, historyStats, historyState, historyRecordXml, getProjectView, putProjectView,
    preparePlan, runPrepare, upgradeLockError, workLockError, appChangeLockError, foreignWork, acquireWork, finishRekey, ensureProducts, stopPrepare, prepareHeld, closePrepare,
  } = ctx;

  if (!guest) removeStaleStages();

  const api = {
    getGroupAddresses, addGroupAddress, updateGroupAddress, copyGroupAddress, moveGroupAddress, removeGroupAddress: guardedBatch('removeGroupAddress', removeGroupAddress),
    setGroupAddressStyle: guarded('groupStyle', setGroupAddressStyle), groupAddressAssociations, groupAddressLengths, groupAddressReferences,
    importGroupAddresses: guarded('importGroupAddresses', importGroupAddresses), planGroupAddressImport, linkDevice, unlinkDevice, moveLink, batchLinks, listDpts,
    getBuildings, addSpace, updateSpace, removeSpace: guarded('removeSpace', removeSpace), ...fx, deviceChannelList, groupObjectNumbers,
    removeFunction: guarded('removeFunction', fx.removeFunction), removeTrade: guarded('removeTrade', fx.removeTrade),
    getTopology, addArea, updateArea, removeArea: guarded('removeArea', removeArea), addLine, updateLine, removeLine: guarded('removeLine', removeLine),
    addSegment, updateSegment, removeSegment: guarded('removeSegment', removeSegment),
    masterSource, adoptKnxprodMaster: (buffer, opts) => adoptKnxprodMaster(masterSource, buffer, opts), adoptMaster: (data, opts) => adoptMasterBytes(masterSource, data, opts), exists, listProjects, createProject, ensureMaster, getProject, readProjectShared, updateProject, addTodo, updateTodo, removeTodo, removeProject, duplicateProject, stageImport, removeStaleStages, findByEtsId, importPlan, assertOverwriteAllowed, uniqueCopyName, newEtsProjectId, exportPaths,
    lockState, lockedError, unlockProject, lockProject, setPassword, zipPassword, getCover, setCover, coverTag,
    listCatalog, getCatalogEntry, catalogHardware, addToCatalog: guarded('importCatalog', addToCatalog), removeFromCatalog: guardedBatch('removeCatalogEntry', removeFromCatalog),
    cleanupCatalog: guarded('removeCatalogEntry', cleanupCatalog), catalogToGlobal, getProduct, localizedTemplate,
    listDevices, getDevice, addDevice, updateDevice, certificateList, importKeyring, addDeviceCertificate, addProjectCertificate, removeDeviceCertificate, secureImpact, secureAccess, blockingProxies, secureCouplerAccess, proxyFacts, interfaceAccessOfAsync, warmInterfaceAccess, cloudDevices, deviceSerials, cloudToolKey, cloudTunnelAccess, monitorKeys, groupSendTargets, getDevicePasswords, backboneKeyOf, backboneSecureOf, backboneModeOf, duplicateDevice, getDeviceState, getDeviceKoTree, putDeviceState,
    updateDeviceCom, updateDeviceTunnel, updateTunnelGroups, getTunnelPassword, tunnelUserOfSlot, listEtsApps, listAttachments, attachmentFile, addAttachment, setAttachmentComment,
    listAddinData, getAddinData, setAddinData, deleteAddinData, batchAddinData,
    removeAttachment: guarded('removeAttachment', removeAttachment), etsAppIcon, memoryTarget, infoTarget, programInputs, getImage, setLoaded, routerApduOf, hasDeviceAt, segmentCouplers, rememberRouterApdu, hasLine, backboneAddresses, backboneConnection, backboneMulticast, rememberDeviceApdu, rememberDeviceApdus, reconstructDevice, reconstructDeviceCalc,
    removeDevice: guardedBatch('removeDevice', removeDevice), changeApplication: guarded('changeApplication', changeApplication),
    checkApplication, changeWithTicket, changeWithTicketPaced,
    upgradeSchema: raiseSchema, upgradeCheck: raiseCheck, upgradeEts6, beginExport, repairProducts, listSnapshots, createBackup, backupFile, removeBackup, removeCheckpoint, restoreSnapshot,
    runScheduled, settlePrune, checkpoint, noteClosed, closedFor, closedError, acquireEdit, heartbeatEdit, releaseEdit, guardEdit, isHolderOrFree, editHolder, touchActivity, idleSweep, activityNow,
    historyScope, historyExit, historyList, historyUndo, historyRedo, historyGoto, historyClear, historyIdle, historyStats, historyState, historyRecordXml, getProjectView, putProjectView,
    preparePlan, runPrepare, upgradeLockError, workLockError, appChangeLockError, foreignWork, acquireWork, finishRekey, ensureProducts, stopPrepare, prepareHeld, closePrepare,
    runLiftJob: (job) => ctx.liftRunner.run(job),
  };
  for (const name of ['getProject', 'readProjectShared', 'listDevices', 'getDevice', 'listCatalog', 'getCatalogEntry', 'listDpts', 'deviceChannelList', 'getDeviceKoTree', 'getBuildings', 'getGroupAddresses', 'getTopology']) {
    const read = api[name];
    api[name] = (prj, ...args) => (unitOf(ctx, prj) ? read(prj, ...args) : runInUnit(ctx, prj, () => read(prj, ...args)));
  }
  api.keepTemplate = ctx.keepTemplate;
  Object.assign(api, { devicesAhead: ctx.devicesAhead, appAhead: ctx.appAhead, templatesAhead: ctx.templatesAhead, aheadSlot: ctx.aheadSlot, aheadTurn: ctx.aheadTurn, aheadTail: ctx.aheadTail, aheadEpoch: (prj) => aheadEpochs.get(prj) ?? 0, getDeviceStateResident: ctx.getDeviceStateResident });
  api.modelDisk = modelDisk;
  api.parCache = parCache;
  Object.assign(api, { settleFacts: async () => { await ctx.settleFacts(); await ctx.settlePrime(); }, factsPending: ctx.factsPending, comFactsStats: ctx.comFactsStats, factsPendingOf: ctx.factsPendingOf, comFactsOf: ctx.comFactsOf, testCtx: ctx });
  ctx.api = api;
  Object.assign(api, { releaseMemory: ctx.releaseMemory, relieveMemory: ctx.relieve, registerMemoryReleaser: ctx.registerReleaser, memoryValve: ctx.memoryValve });
  if (memoryValve && !guest) ctx.memoryValve.start(memoryValve);
  guest?.ready(ctx);
  return api;
}
