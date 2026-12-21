export function drained(stream) {
  if (stream.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    const fertig = () => { stream.off('drain', fertig); stream.off('close', fertig); resolve(); };
    stream.on('drain', fertig);
    stream.on('close', fertig);
  });
}
