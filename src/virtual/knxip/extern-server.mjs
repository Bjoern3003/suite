import net from 'node:net';
import { createExternReader } from '../bus/extern-protocol.mjs';

export const EXTERN_SEND_LIMIT = 64 * 1024;

export function startExternServer({ host = '127.0.0.1', port, open, closed = () => {}, log = () => {}, sendLimit = EXTERN_SEND_LIMIT } = {}) {
  const stats = { connections: 0, malformed: 0 };
  const sockets = new Set();
  const live = new Set();
  const finish = (participant) => { if (!live.delete(participant)) return; participant.end?.(); closed(participant); };

  const server = net.createServer((socket) => {
    stats.connections++;
    sockets.add(socket);
    socket.setNoDelay(true);
    const remote = socket.remoteAddress ? `${socket.remoteAddress.replace(/^::ffff:/, '')}:${socket.remotePort}` : null;
    const conn = {
      send(bytes, opts) {
        if (socket.destroyed) throw new Error('closed');
        if (opts?.droppable && socket.writableLength > sendLimit) return false;
        socket.write(bytes);
        return true;
      },
      close() { socket.destroy(); },
    };
    let participant = null;
    try { participant = open({ conn, remote }); } catch (e) { log(`extern: open failed (${e?.message ?? e})`); }
    if (!participant) { socket.destroy(); sockets.delete(socket); return; }
    live.add(participant);

    const reader = createExternReader({
      onMessage(type, payload) { participant.receive(type, payload); },
      onMalformed(reason) { stats.malformed++; log(`extern: malformed (${reason})`); socket.destroy(); },
    });
    socket.on('data', (chunk) => { if (!socket.destroyed) reader.push(chunk); });
    socket.on('error', () => { });
    socket.on('close', () => { sockets.delete(socket); finish(participant); });
  });

  return new Promise((resolveP, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      server.on('error', (err) => log(`extern: server error ${err.code || err.message}`));
      resolveP({
        port: server.address().port,
        stats,
        close() {
          return new Promise((done) => {
            for (const s of [...sockets]) s.destroy();
            for (const x of [...live]) finish(x);
            server.close(() => done());
          });
        },
      });
    });
  });
}
