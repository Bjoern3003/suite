import { format } from '../bridge/editor-core.mjs';

export function makeError(path, text, params = null, code = undefined) {
  return { path, text, params, msg: format(text, params), ...(code ? { code } : {}) };
}

export function errorLine(error, t = null) {
  const msg = t ? t(error.text, error.params ?? undefined) : error.msg;
  return error.path ? `${error.path}: ${msg}` : msg;
}

export class ConfigError extends Error {
  constructor(errors, { file = null } = {}) {
    super(`${file ? `${file}: ` : ''}${errors.map((e) => errorLine(e)).join('\n')}`);
    this.name = 'ConfigError';
    this.errors = errors;
    this.file = file;
  }
}

export class PlantError extends Error {
  constructor(text, params = null) {
    super(format(text, params));
    this.name = 'PlantError';
    this.text = text;
    this.params = params;
  }
}
