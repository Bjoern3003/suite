import { format } from '../bridge/editor-core.mjs';

export class ControlError extends Error {
  constructor(code, text, params = null, status = 400, extra = null) {
    super(format(text, params));
    this.name = 'ControlError';
    this.code = code;
    this.text = text;
    this.params = params;
    this.status = status;
    this.extra = extra;
  }
}
