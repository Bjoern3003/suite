import { openKnxproj, projectXmlTexts } from './container.js';
import { readKnxprojXml, KnxprojError } from '../../../shared/core/knxproj-read.js';
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';

export function readKnxproj(buffer, { password } = {}) {
  const container = openContainer(buffer, { password });
  return { container, ...readModel(container) };
}

export function openContainer(buffer, { password, verify = true } = {}) {
  return openKnxproj(buffer, { password, verify });
}

export function readModel(container) {
  const project = container.projects[0];
  let model;
  try {
    model = readKnxprojXml(projectXmlTexts(project));
  } catch (e) {
    if (e instanceof KnxprojError) throw new StoreError(400, e.text, { code: 'format' }, e.params);
    throw e;
  }
  if (container.projects.length > 1) {
    model.report.push({ code: 'projects', text: N_('Die Datei enthält {count} Projekte – gelesen wird nur das erste.'), params: { count: container.projects.length } });
  }
  return { project, model };
}
