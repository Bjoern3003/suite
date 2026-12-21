export class ConvertError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConvertError';
    this.code = code;
    this.details = details;
  }
}

export function withApplication(e, file, application) {
  return new ConvertError(e.code, `Datei ${file}, Applikation ${application ?? '?'}: ${e.message}`, { ...e.details, file, application: application ?? null, reason: e.message });
}
