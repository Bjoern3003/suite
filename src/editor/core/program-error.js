export class ProgramError extends Error {
  constructor(code, params = {}) { super(code); this.name = 'ProgramError'; this.code = code; this.params = params; }
}
