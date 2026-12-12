import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildFallbackGifPage,
  buildGiphyUpstreamUrl,
  clampGiphyPagination,
  normalizeGiphyApiResponse,
  sanitizeGiphyQuery,
} from './chatLogic.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

interface CacheEntry {
  expiresAt: number;
  payload: ReturnType<typeof normalizeGiphyApiResponse>;
}

const GIPHY_CACHE_TTL_MS = 60_000;
const GIPHY_CACHE_MAX_ENTRIES = 120;
const giphyCache = new Map<string, CacheEntry>();

function readCache(key: string): CacheEntry['payload'] | null {
  const hit = giphyCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    giphyCache.delete(key);
    return null;
  }
  return hit.payload;
}

function writeCache(key: string, payload: CacheEntry['payload']): void {
  if (giphyCache.size >= GIPHY_CACHE_MAX_ENTRIES) {
    const oldestKey = giphyCache.keys().next().value;
    if (oldestKey !== undefined) {
      giphyCache.delete(oldestKey);
    }
  }
  giphyCache.set(key, {
    expiresAt: Date.now() + GIPHY_CACHE_TTL_MS,
    payload,
  });
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      giphyConfigured: Boolean((process.env.GIPHY_API_KEY || '').trim()),
    });
  });

  app.get('/api/config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      appwriteEndpoint: (process.env.VITE_APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1').trim(),
      appwriteProjectId: (process.env.VITE_APPWRITE_PROJECT_ID || '6b1b7ed400381f742162').trim(),
      appwriteDatabaseId: (process.env.VITE_APPWRITE_DATABASE_ID || '6b1b7f3c00269055dff8').trim(),
      appwriteBucketId: (process.env.VITE_APPWRITE_BUCKET_ID || 'aqofy_media').trim(),
      appwriteGiphyFunctionId: (process.env.VITE_APPWRITE_GIPHY_FUNCTION_ID || 'giphy_proxy').trim(),
      giphyConfigured: Boolean((process.env.GIPHY_API_KEY || '').trim()),
    });
  });

  app.get('/api/giphy', async (req: Request, res: Response) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q : '';
    const query = sanitizeGiphyQuery(rawQ);
    const page = clampGiphyPagination({
      offset: req.query.offset,
      limit: req.query.limit,
    });

    const apiKey = (process.env.GIPHY_API_KEY || '').trim();
    if (!apiKey) {
      res.setHeader('Cache-Control', 'no-store');
      res.json(buildFallbackGifPage({ query, offset: page.offset, limit: page.limit }));
      return;
    }

    const cacheKey = `${query.toLowerCase()}|${page.offset}|${page.limit}`;
    const cached = readCache(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json(cached);
      return;
    }

    try {
      const upstreamUrl = buildGiphyUpstreamUrl({
        apiKey,
        query,
        offset: page.offset,
        limit: page.limit,
      });
      const upstreamRes = await fetch(upstreamUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstreamRes.ok) {
        res.status(502).json({
          error: 'Giphy upstream error',
          status: upstreamRes.status,
        });
        return;
      }
      const rawJson = await upstreamRes.json();
      const normalized = normalizeGiphyApiResponse(rawJson, page);
      writeCache(cacheKey, normalized);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json(normalized);
    } catch {
      res.status(502).json({
        error: 'Unable to load GIFs from Giphy right now.',
      });
    }
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'), (err) => {
        if (err) next(err);
      });
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aqofy server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
