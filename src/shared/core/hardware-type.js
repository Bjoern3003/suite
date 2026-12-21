import { computeMemory } from './memory.js';
import { withPropertySegments } from './memory-export.js';
import { initialValues } from './logic.js';

export function hardwareTypeOfImage(image) {
  const seg = (image?.segments ?? []).find((x) => x.kind === 'Property' && x.id === 'prop:i0/78' && x.bytes?.length >= 6);
  if (!seg) return null;
  const covers = (seg.entries ?? []).some((e) => e.written && e.active && e.bit === 0 && e.size >= 48);
  return covers ? [...seg.bytes.subarray(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase() : null;
}

export function hardwareTypeOfModel(model, values = null) {
  const view = withPropertySegments(model);
  if (view !== model) {
    const fromImage = hardwareTypeOfImage(computeMemory(view, values ?? initialValues(model), { download: true }));
    if (fromImage) return fromImage;
  }
  return /^[0-9A-F]{12}$/i.test(String(model?.hardwareType ?? '')) ? String(model.hardwareType).toUpperCase() : null;
}
