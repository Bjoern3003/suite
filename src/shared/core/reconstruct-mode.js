
export function reconstructModeOf(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === 'true' || v === '1') return 'yes';
  if (v === 'false' || v === '0') return 'no';
  return 'unset';
}
export const reconstructMode = (model) => reconstructModeOf(model?.options?.Reconstructable);
export const applyParams = (model, params) => (typeof params === 'boolean' ? params : reconstructMode(model) !== 'no');
