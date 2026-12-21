import { createCatalogAddProgress } from './bridge/editor-ui.mjs';

export async function withProgress({ title, text }, work, host = document.body) {
  const progress = createCatalogAddProgress(host, { title, text });
  let result;
  try {
    result = await work();
  } catch (err) {
    progress.destroy();
    throw err;
  }
  await progress.finish();
  return result;
}
