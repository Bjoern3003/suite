import express from 'express';
import { projectGuards } from './projects-guard.js';
import { createExportLock } from './export-lock.js';
import { sessionRoutes } from './projects-session.js';
import { accessRoutes } from './projects-access.js';
import { backupRoutes } from './projects-backups.js';
import { lifecycleRoutes } from './projects-lifecycle.js';
import { coreRoutes } from './projects-core.js';
import { deviceRoutes } from './projects-devices.js';
import { structureRoutes } from './projects-structure.js';
import { groupRoutes } from './projects-groups.js';
import { secureRoutes } from './projects-secure.js';
import { deviceDataRoutes } from './projects-device-data.js';
import { fileRoutes } from './projects-files.js';
import { addinDataRoutes } from './projects-addin-data.js';

export function projectRoutes(app, { historyBusy, deviceBusy, projectBusy, lastValues, projects, catalog, upload, diskUpload, exportFiles, serverId, importJobs, passwordJobs, restoreJobs, upgradeJobs, exportJobs, prepareJobs, appCheckJobs, appChangeJobs, imports, dataDir, authNow }) {
  const json = express.json({ limit: '20mb', type: 'application/json' });
  const P = '/api/projects';
  const exportLock = createExportLock();
  app.locals.exportLock = exportLock;
  const startOut = (jobs, fn, opts) => projects.historyExit(() => jobs.start(fn, opts));
  const { busyGuard, guardDevice, guardGroup, writesRunning, aheadRun } = projectGuards({ app, projects, deviceBusy, exportLock });
  const c = { app, json, P, projects, catalog, upload, diskUpload, exportFiles, serverId, lastValues, startOut, importJobs, passwordJobs, restoreJobs, upgradeJobs, exportJobs, prepareJobs, appCheckJobs, appChangeJobs, imports, historyBusy, projectBusy, writesRunning, exportLock, dataDir, authNow, busyGuard, guardDevice, guardGroup, aheadRun };
  for (const routes of [sessionRoutes, accessRoutes, backupRoutes, lifecycleRoutes, coreRoutes, deviceRoutes, structureRoutes, groupRoutes, secureRoutes, deviceDataRoutes, fileRoutes, addinDataRoutes]) routes(c);
}
