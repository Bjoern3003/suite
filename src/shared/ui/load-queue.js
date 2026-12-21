export function createLimiter(max = 2) {
  let running = 0;
  const waiting = [];
  const next = () => {
    while (running < max && waiting.length) {
      const { fn, resolve, reject } = waiting.shift();
      running++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => { running--; next(); });
    }
  };
  return (fn) => new Promise((resolve, reject) => { waiting.push({ fn, resolve, reject }); next(); });
}
