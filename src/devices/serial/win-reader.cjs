const fs = require('node:fs');

const [devicePath, hex] = process.argv.slice(-2);
const fail = (exit, e, fallback) => { try { fs.writeSync(2, String((e && e.code) || fallback)); } catch { } process.exit(exit); };

let fd;
try { fd = fs.openSync(devicePath, 'r+'); } catch (e) { fail(3, e, 'EOPEN'); }
try { fs.writeSync(fd, Buffer.from(hex, 'hex')); } catch (e) { fail(4, e, 'EWRITE'); }

const buf = Buffer.alloc(4096);
for (;;) {
  let n = 0;
  try { n = fs.readSync(fd, buf, 0, buf.length, null); } catch (e) { fail(5, e, 'EREAD'); }
  if (n > 0) { try { fs.writeSync(1, buf.subarray(0, n)); } catch { process.exit(6); } }
}
