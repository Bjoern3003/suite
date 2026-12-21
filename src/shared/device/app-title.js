import { appName } from '../core/app-name.js';

export function appTitle(st) {
  const app = st.meta?.apps?.find((a) => a.id === st.appId);
  return (app && appName(app, st.lang || app.defaultLanguage)) || st.model?.name || '';
}
