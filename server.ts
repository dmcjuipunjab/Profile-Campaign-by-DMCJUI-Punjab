import express from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const ADMIN_EMAIL = (process.env.VITE_ADMIN_EMAIL || 'juipunjabofficial@gmail.com').toLowerCase();
const MAX_FRAME_BYTES = 15 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function getFirebaseApiKey(): string {
  if (process.env.VITE_FIREBASE_API_KEY) {
    return process.env.VITE_FIREBASE_API_KEY;
  }
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { apiKey?: string };
      return parsed.apiKey || '';
    } catch {
      return '';
    }
  }
  return '';
}

async function verifyAdminIdToken(idToken: string): Promise<{ uid: string; email: string } | null> {
  const apiKey = getFirebaseApiKey();
  if (!apiKey || !idToken) return null;

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!response.ok) return null;
  const payload = (await response.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const user = payload.users?.[0];
  if (!user || !user.email || !user.emailVerified) return null;
  if (user.email.toLowerCase() !== ADMIN_EMAIL) return null;

  return { uid: user.localId || '', email: user.email };
}

function parsePngHeader(buffer: Buffer): { width: number; height: number; colorType: number } | null {
  if (buffer.length < 29) return null;
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  const ihdrType = buffer.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR') return null;

  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const colorType = buffer[25];
  return { width, height, colorType };
}

async function startServer(): Promise<void> {
  const app = express();
  const framesDir = path.resolve(process.cwd(), 'public', 'assets', 'frames');

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post(
    '/api/admin/frame',
    express.json({ limit: '25mb' }),
    async (req, res) => {
      try {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        if (!token) {
          res.status(401).json({ error: 'Missing Authorization Bearer token.' });
          return;
        }

        const verified = await verifyAdminIdToken(token);
        if (!verified) {
          res.status(403).json({ error: 'Forbidden: verified administrator account required.' });
          return;
        }

        const { fileName, dataBase64 } = (req.body || {}) as {
          fileName?: unknown;
          dataBase64?: unknown;
        };

        if (typeof fileName !== 'string' || typeof dataBase64 !== 'string') {
          res.status(400).json({ error: 'Invalid upload payload.' });
          return;
        }

        const cleanedBase64 = dataBase64.replace(/^data:image\/png;base64,/, '');
        const buffer = Buffer.from(cleanedBase64, 'base64');

        if (buffer.length === 0 || buffer.length > MAX_FRAME_BYTES) {
          res.status(400).json({ error: 'PNG file size must be between 1 byte and 15 MB.' });
          return;
        }

        const header = parsePngHeader(buffer);
        if (!header) {
          res.status(400).json({ error: 'File must be a valid PNG image.' });
          return;
        }

        if (header.width < 200 || header.width > 8000 || header.height < 200 || header.height > 8000) {
          res.status(400).json({ error: 'Frame dimensions must be between 200px and 8000px.' });
          return;
        }

        if (header.colorType !== 4 && header.colorType !== 6) {
          res.status(400).json({ error: 'Campaign frame PNG must include an alpha transparency channel.' });
          return;
        }

        fs.mkdirSync(framesDir, { recursive: true });
        const baseName = path.basename(fileName, path.extname(fileName))
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '-')
          .replace(/-+/g, '-')
          .slice(0, 60) || 'campaign-frame';
        const finalName = `${baseName}-${Date.now()}.png`;
        const resolvedPath = path.resolve(framesDir, finalName);

        if (!resolvedPath.startsWith(framesDir + path.sep)) {
          res.status(400).json({ error: 'Invalid destination path.' });
          return;
        }

        fs.writeFileSync(resolvedPath, buffer);

        res.status(201).json({
          url: `/assets/frames/${finalName}`,
          width: header.width,
          height: header.height,
          sizeBytes: buffer.length,
        });
      } catch (err) {
        console.error('Frame upload error:', err);
        res.status(500).json({ error: 'Failed to store frame asset on local server.' });
      }
    }
  );

  // Serve dynamically uploaded local frames in dev/prod
  app.use('/assets/frames', express.static(framesDir, { maxAge: '1d' }));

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
