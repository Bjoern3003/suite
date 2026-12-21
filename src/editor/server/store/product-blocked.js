import crypto from 'node:crypto';
import { N_ } from '../../../shared/core/i18n.js';
import { sperrlisteEintrag } from './knxprod-sperrliste.js';

export function checkProductBlocked(buffer, makeError, liste) {
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const e = sperrlisteEintrag(sha, liste);
  if (!e) return;
  throw makeError(N_('Diese knxprod steht auf der Sperrliste ({reason}) und wird nicht importiert. Umweg: die Datei in einer ETS (auch die Demoversion) importieren, dort auf das aktuelle Schema heben und danach hier importieren.'), { reason: e.grund });
}
