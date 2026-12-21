export async function prepareInstall({ confirmQuit, closeWindows, shutdown, setPhase, log = () => {} }) {
  if (!confirmQuit()) { log('Update: Neustart abgelehnt (Rückfrage)'); return false; }
  setPhase('prepare');
  let closed = false;
  try { closed = await closeWindows(); } catch (e) { log(`Update: Fenster schließen: ${e?.message ?? e}`); }
  if (!closed) { setPhase(null); log('Update: Neustart abgebrochen (ein Fenster blieb offen)'); return false; }
  try { await shutdown(); } catch (e) { setPhase(null); throw e; }
  setPhase('launch');
  return true;
}
