import { createClient, type Client } from '@libsql/client/web';

const INITIAL_SUPPORTER_COUNT = 1275;

interface NetlifyEvent {
  httpMethod: string;
}

interface NetlifyResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

function cleanEnv(value: string | undefined): string {
  return value ? value.trim().replace(/^['"]|['"]$/g, '') : '';
}

let cachedClient: Client | null = null;
let cachedKey = '';
let schemaPromise: Promise<void> | null = null;

function getTursoClient(): Client | null {
  const url = cleanEnv(process.env.TURSO_DATABASE_URL);
  const authToken = cleanEnv(process.env.TURSO_AUTH_TOKEN);
  if (!url) return null;

  const key = `${url}|${authToken}`;
  if (!cachedClient || cachedKey !== key) {
    cachedClient = createClient({
      url,
      authToken: authToken || undefined,
    });
    cachedKey = key;
    schemaPromise = null;
  }
  return cachedClient;
}

async function ensureInitialized(client: Client): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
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
      schemaPromise = null;
      throw err;
    });
  }
  await schemaPromise;
}

export const handler = async (event: NetlifyEvent): Promise<NetlifyResponse> => {
  const method = (event.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: JSON_HEADERS,
      body: '',
    };
  }

  if (method !== 'GET' && method !== 'POST') {
    return {
      statusCode: 405,
      headers: JSON_HEADERS,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  }

  const client = getTursoClient();
  if (!client) {
    return {
      statusCode: 503,
      headers: JSON_HEADERS,
      body: JSON.stringify({
        error: 'Turso is not configured. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Netlify environment variables.',
      }),
    };
  }

  try {
    await ensureInitialized(client);

    if (method === 'GET') {
      const res = await client.execute({
        sql: 'SELECT count FROM supporter_counter WHERE id = ?',
        args: [1],
      });
      const raw = res.rows[0]?.count;
      const count =
        typeof raw === 'number' && Number.isFinite(raw)
          ? Math.max(INITIAL_SUPPORTER_COUNT, Math.floor(raw))
          : INITIAL_SUPPORTER_COUNT;
      return {
        statusCode: 200,
        headers: JSON_HEADERS,
        body: JSON.stringify({ count, source: 'turso' }),
      };
    }

    const updateRes = await client.execute({
      sql: `UPDATE supporter_counter
            SET count = count + 1, updated_at = datetime('now')
            WHERE id = ?
            RETURNING count`,
      args: [1],
    });
    const raw = updateRes.rows[0]?.count;
    const count =
      typeof raw === 'number' && Number.isFinite(raw)
        ? Math.max(INITIAL_SUPPORTER_COUNT, Math.floor(raw))
        : INITIAL_SUPPORTER_COUNT;

    return {
      statusCode: 200,
      headers: JSON_HEADERS,
      body: JSON.stringify({ count, source: 'turso' }),
    };
  } catch (err) {
    console.error('Turso supporter counter error:', err);
    return {
      statusCode: 500,
      headers: JSON_HEADERS,
      body: JSON.stringify({ error: 'Unable to sync supporter counter with Turso.' }),
    };
  }
};
