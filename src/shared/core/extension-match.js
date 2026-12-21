
export function matchesApplication(ext, applicationId) {
  if (typeof applicationId !== 'string' || !applicationId) return false;
  const id = applicationId.toLowerCase();
  return (ext?.devices ?? []).some((d) => id.startsWith(d.application.toLowerCase()));
}
