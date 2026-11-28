import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient, type Client } from '@libsql/client';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const INITIAL_SUPPORTER_COUNT = 1275;

function cleanEnv(value: string | undefined): string {
  return value ? value.trim().replace(/^['"]|['"]$/g, '') : '';
}

let dbClient: Client | null = null;
let dbSource: 'turso' | 'local' = 'local';
let schemaReadyPromise: Promise<void> | null = null;

function getCounterClient(): { client: Client; source: 'turso' | 'local' } {
  if (dbClient) {
    return { client: dbClient, source: dbSource };
  }

  const tursoUrl = cleanEnv(process.env.TURSO_DATABASE_URL);
  const tursoToken = cleanEnv(process.env.TURSO_AUTH_TOKEN);

  if (tursoUrl) {
    dbClient = createClient({
      url: tursoUrl,
      authToken: tursoToken || undefined,
    });
    dbSource = 'turso';
  } else {
    const dataDir = path.resolve(process.cwd(), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const localDbPath = path.join(dataDir, 'supporters.db');
    dbClient = createClient({ url: `file:${localDbPath}` });
    dbSource = 'local';
  }

  return { client: dbClient, source: dbSource };
}

async function ensureCounterSchema(client: Client): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await client.execute(`
        CREATE TABLE IF NOT EXISTS supporter_counter (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          count INTEGER NOT NULL CHECK (count >= 1275),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await client.execute({
        sql: `INSERT OR IGNORE INTO supporter_counter (id, count, updated_at) VALUES (1, ?, datetime('now'))`,
        args: [INITIAL_SUPPORTER_COUNT],
      });
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

async function startServer(): Promise<void> {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/supporter', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const { client, source } = getCounterClient();
      await ensureCounterSchema(client);
      const result = await client.execute({
        sql: 'SELECT count FROM supporter_counter WHERE id = ?',
        args: [1],
      });
      const raw = result.rows[0]?.count;
      const count =
        typeof raw === 'number' && Number.isFinite(raw)
          ? Math.max(INITIAL_SUPPORTER_COUNT, Math.floor(raw))
          : INITIAL_SUPPORTER_COUNT;
      res.json({ count, source });
    } catch (err) {
      console.error('GET /api/supporter failed:', err);
      res.status(500).json({ error: 'Failed to load supporter counter.' });
    }
  });

  app.post('/api/supporter', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const { client, source } = getCounterClient();
      await ensureCounterSchema(client);
      const result = await client.execute({
        sql: `UPDATE supporter_counter
              SET count = count + 1, updated_at = datetime('now')
              WHERE id = ?
              RETURNING count`,
        args: [1],
      });
      const raw = result.rows[0]?.count;
      const count =
        typeof raw === 'number' && Number.isFinite(raw)
          ? Math.max(INITIAL_SUPPORTER_COUNT, Math.floor(raw))
          : INITIAL_SUPPORTER_COUNT;
      res.json({ count, source });
    } catch (err) {
      console.error('POST /api/supporter failed:', err);
      res.status(500).json({ error: 'Failed to increment supporter counter.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DMC JUI Punjab server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
