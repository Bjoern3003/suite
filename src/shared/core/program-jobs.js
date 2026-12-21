import { COUPLER_MASKS } from './coupler-ready.js';

export const PROGRAM_JOBS = {
  'prog-ia-full': [{ kind: 'ia' }, { kind: 'full' }],
  'prog-partial': [{ kind: 'partial' }],
  'prog-ia': [{ kind: 'ia' }],
  'prog-overwrite': [{ kind: 'ia', mode: 'overwrite' }],
  'prog-app': [{ kind: 'full' }],
  'unload-app': [{ kind: 'unloadApp' }],
  'unload-all': [{ kind: 'unloadAll' }],
  factory: [{ kind: 'factoryReset' }],
  restart: [{ kind: 'restart' }],
};
export const isProgramAction = (action) => Object.hasOwn(PROGRAM_JOBS, action);

export const QUEUE_TASKS = { 'symbols-write': [{ kind: 'symbols' }] };
export const isQueueTask = (action) => Object.hasOwn(QUEUE_TASKS, action);

export const isCouplerDevice = (d) => d?.coupler === true || d?.segmentCoupler === true || COUPLER_MASKS.has(d?.mask) || /^\d+\.\d+\.0$/.test(String(d?.address ?? ''));

export const ACCESS_QUESTION_CODES = ['secureNoAccess', 'secureLogin', 'routingKeyMissing', 'cloudToken', 'cloudTokenRejected'];
