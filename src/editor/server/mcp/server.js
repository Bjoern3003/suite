import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createProjectMcpServer } from './tools.js';

export const MCP_PATH = '/mcp';
const MAX_SESSIONS = 100;

export function createMcpEndpoint({ app, about, deviceBusy }) {
  const sessions = new Map();
  const requestContext = new AsyncLocalStorage();
  let closing = false;

  async function closeSession(session) {
    sessions.delete(session.transport.sessionId);
    try { await session.server.close(); } catch { }
  }

  async function handle(req, res) {
    if (closing) return res.status(503).json({ error: 'MCP server is shutting down' });
    const id = req.headers['mcp-session-id'];
    let session = typeof id === 'string' ? sessions.get(id) : null;
    if (id && !session) return res.status(404).json({ error: 'MCP session not found' });

    if (!session) {
      if (req.method !== 'POST' || !isInitializeRequest(req.body)) return res.status(400).json({ error: 'Initialize an MCP session first' });
      while (sessions.size >= MAX_SESSIONS) await closeSession(sessions.values().next().value);
      const entry = { transport: null, server: null };
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        enableJsonResponse: true,
        onsessioninitialized: (sessionId) => { sessions.set(sessionId, entry); },
        onsessionclosed: (sessionId) => { sessions.delete(sessionId); },
      });
      entry.transport = transport;
      entry.server = createProjectMcpServer({
        app, about, deviceBusy, requestContext,
        window: `mcp-${crypto.randomUUID()}`,
      });
      transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); };
      session = entry;
      try { await entry.server.connect(transport); } catch (e) {
        if (transport.sessionId) sessions.delete(transport.sessionId);
        throw e;
      }
    }

    await requestContext.run({ req, res }, () => session.transport.handleRequest(req, res, req.body));
  }

  return {
    handle: (req, res) => handle(req, res).catch((e) => {
      if (res.headersSent) { res.destroy(); return; }
      res.status(500).json({ error: e?.message ?? String(e) });
    }),
    close: async () => {
      closing = true;
      await Promise.all([...sessions].map(([, session]) => closeSession(session)));
    },
  };
}
