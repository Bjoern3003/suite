
import fs from 'node:fs';
import path from 'node:path';
import { StoreError } from './base.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { strictViews, viewsWithoutMarks } from '../../../../shared/core/project-views-format.js';
import { late } from './ctx.js';
import { readJson, readJsonOrThrow, writeJson } from './io.js';

const MAX_VIEW = 256 * 1024;

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export function createProjectView(ctx) {
  const { boxOf, dirOf } = late(ctx, 'boxOf', 'dirOf');
  const viewFile = (prj) => path.join(dirOf(prj), 'view', '@project.json');

  function getProjectView(prj) {
    const v = readJsonOrThrow(viewFile(prj), boxOf(prj), () => new StoreError(503, N_('Die Projektansicht ist gerade nicht lesbar.')));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  }
  function cleanBody(view, stored) {
    const bad = () => new StoreError(400, N_('Ungültige Projektansicht.'));
    if (!plain(view) || Object.keys(view).some((k) => k !== 'views')) throw bad();
    if (!('views' in view)) {
      if (plain(stored?.views)) throw bad();
      return {};
    }
    const views = strictViews(viewsWithoutMarks(view.views));
    if (!views) throw bad();
    return { views };
  }
  function putProjectView(prj, view) {
    if (!plain(view)) throw new StoreError(400, N_('Ungültige Projektansicht.'));
    if (JSON.stringify(view).length > MAX_VIEW) throw new StoreError(413, N_('Die Projektansicht ist zu groß.'));
    const box = boxOf(prj);
    const file = viewFile(prj);
    const stored = fs.existsSync(file) ? readJson(file, box) : null;
    const clean = cleanBody(view, stored);
    const text = JSON.stringify(clean);
    if (stored !== null && JSON.stringify(stored) === text) return { ok: true };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, clean, { backup: false, pretty: false, box });
    return { ok: true };
  }

  return { getProjectView, putProjectView };
}
