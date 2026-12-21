import { N_ } from '../core/i18n.js';
import { t, tn } from './i18n.js';

const KNOWN = {
  deviceBusy: N_('Das Gerät wird gerade programmiert; bitte später erneut versuchen.'),
  busy: N_('Das Gerät ist belegt.'),
  restartTooSoon: N_('Das Gerät wurde gerade erst neu gestartet; bitte kurz warten und erneut versuchen.'),
  propRefused: N_('Das Gerät hat den Zugriff auf die Eigenschaft abgelehnt.'),
  propVerify: N_('Das Gerät hat einen anderen Wert zurückgemeldet als geschrieben.'),
  systemObject: N_('Das Objekt ist ein Systemobjekt des Geräts und gesperrt.'),
  noReply: N_('Das Gerät antwortet nicht.'),
  noSession: N_('Die Verbindung ist abgelaufen; bitte den Dialog neu öffnen.'),
  scopeDenied: N_('Dieser Zugriff ist nicht erlaubt.'),
  permissionDenied: N_('Dafür fehlt das Recht.'),
  tooLarge: N_('Die Anfrage ist zu groß.'),
  invalid: N_('Ungültige Angabe.'),
  inactive: N_('Der Parameter ist gerade nicht aktiv.'),
  timeout: N_('Keine Antwort innerhalb der Frist.'),
  closed: N_('Die Verbindung wurde beendet.'),
  crcState: N_('Das Gerät hat die Prüfsummen nicht berechnet.'),
  rateLimited: N_('Zu viele Anfragen, bitte kurz warten.'),
  'zip-format': N_('Das ist keine lesbare Zip-Datei.'),
  'zip-unsupported': N_('Diese Zip-Datei wird nicht unterstützt (Zip64, verschlüsselt oder andere Kompression).'),
  'zip-crc': N_('Die Prüfsumme eines Eintrags der Zip-Datei stimmt nicht.'),
  'zip-size': N_('Die Größe eines Eintrags der Zip-Datei stimmt nicht.'),
  'zip-too-large': N_('Die Zip-Datei ist zu groß oder hat zu viele Einträge.'),
};
const PHASES = {
  control1: N_('Steuerung 1'), write: N_('Symbol schreiben'), read: N_('Symbol lesen'), control2: N_('Steuerung 2'), state: N_('Prüfsummen-Zustand'), control0: N_('Steuerung 0'), crc: N_('Prüfsumme lesen'), restart: N_('Neustart'),
};
const withPhase = (text, phase) => (Object.hasOwn(PHASES, phase ?? '') ? t('{text} (Schritt: {phase})', { text, phase: t(PHASES[phase]) }) : text);

export function symbolsErrorText(e) {
  const code = e?.code ?? e?.data?.code;
  const known = KNOWN[code];
  const fromServer = !known && typeof e?.status === 'number' && e?.message;
  return withPhase(known ? t(known) : fromServer ? e.message : t('Unbekannter Fehler: {message}', { message: e?.message ?? String(e) }), e?.phase);
}

export function symbolsTaskErrorText(error, other = () => null) {
  if (error?.code === 'symbolsCrc') {
    const list = (error.params?.slots ?? []).map((n) => n + 1);
    return tn(list.length, 'Prüfsumme abweichend: Symbol {list}', 'Prüfsumme abweichend: Symbole {list}', { list: list.join(', ') });
  }
  const known = KNOWN[error?.code];
  return withPhase(known ? t(known) : other(error) ?? t('Unbekannter Fehler: {message}', { message: error?.detail || error?.code || '' }), error?.params?.phase);
}

export const symbolsProgressText = (done, total) => tn(total, '{done} / {n} Symbol', '{done} / {n} Symbole', { done });
