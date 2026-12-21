
import { late } from './ctx.js';

export function createReadWrite(ctx) {
  const { readXmlProject, saveXmlProject, saveXmlSteps } = late(ctx, 'readXmlProject', 'saveXmlProject', 'saveXmlSteps');

  const readProject = (prj) => readXmlProject(prj);
  const readProjectShared = (prj) => readXmlProject(prj, { shared: true });
  const saveProject = (p, { touch = true, t } = {}) => saveXmlProject(p, { touch, t });
  const saveProjectSteps = (p, { touch = true, t } = {}) => saveXmlSteps(p, { touch, t });

  return { readProject, readProjectShared, saveProject, saveProjectSteps };
}
