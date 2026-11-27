import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SOURCE_URL =
  'https://raw.githubusercontent.com/clix-owner/Resources-Clix/main/anime_merged.json';

const DROPPED_FIELDS = new Set([
  'synopsis',
  'start_date',
  'end_date',
  'type',
  'category',
  'anime-planet_id',
  'anisearch_id',
  'animecountdown_id',
  'simkl_id',
  'livechart_id',
  'animenewsnetwork_id',
  'franchise_mal_ids',
  'parent_mal_ids',
  'related_movies',
  'related_specials',
  'related_ovas',
  'related_onas',
]);

interface RawAnimeEntry {
  mal_id?: number;
  anilist_id?: number | null;
  themoviedb_id?: unknown;
  tmdb_season?: number | null;
  title_english?: string | null;
  title_romaji?: string | null;
  format?: string | null;
  relations?: Array<{ mal_id?: number; relation_type?: string }>;
  [key: string]: unknown;
}

let cachedByMal: Map<number, RawAnimeEntry> | null = null;
let cacheLoadingPromise: Promise<Map<number, RawAnimeEntry>> | null = null;

async function getByMalMap(): Promise<Map<number, RawAnimeEntry>> {
  if (cachedByMal) return cachedByMal;
  if (cacheLoadingPromise) return cacheLoadingPromise;

  cacheLoadingPromise = (async () => {
    const resp = await fetch(SOURCE_URL, {
      headers: { 'User-Agent': 'ClixTmdbMergedPreview/1.0' },
    });
    if (!resp.ok) {
      throw new Error(`Failed to fetch Resources-Clix anime_merged.json (HTTP ${resp.status})`);
    }
    const list = (await resp.json()) as RawAnimeEntry[];
    const map = new Map<number, RawAnimeEntry>();
    for (const item of list) {
      if (item && typeof item.mal_id === 'number' && !map.has(item.mal_id)) {
        map.set(item.mal_id, item);
      }
    }
    cachedByMal = map;
    return map;
  })();

  try {
    return await cacheLoadingPromise;
  } finally {
    cacheLoadingPromise = null;
  }
}

function cleanRecord(raw: RawAnimeEntry): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (DROPPED_FIELDS.has(k)) continue;
    if (v === null || v === undefined) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
    cleaned[k] = v;
  }
  return cleaned;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.post('/api/preview-entry', async (req, res) => {
    try {
      const rawMalId = req.body?.malId;
      const malId = Number.parseInt(String(rawMalId ?? ''), 10);
      if (!Number.isFinite(malId) || malId <= 0) {
        return res.status(400).json({ error: 'Provide a valid positive MyAnimeList ID.' });
      }

      const byMal = await getByMalMap();
      const rawEntry = byMal.get(malId);
      if (!rawEntry) {
        return res.status(404).json({ error: `MAL ID ${malId} was not found in anime_merged.json.` });
      }

      const cleaned = cleanRecord(rawEntry);
      const rawKeys = Object.keys(rawEntry);
      const keptKeys = Object.keys(cleaned);
      const removedKeys = rawKeys.filter((k) => !keptKeys.includes(k));

      return res.json({
        mal_id: malId,
        title: rawEntry.title_english || rawEntry.title_romaji || `Anime #${malId}`,
        has_locked_tmdb: Boolean(rawEntry.themoviedb_id),
        raw_field_count: rawKeys.length,
        kept_field_count: keptKeys.length,
        removed_fields: removedKeys,
        cleaned_entry: cleaned,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to inspect entry.';
      return res.status(500).json({ error: msg });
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
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(3000, '0.0.0.0', () => {
    console.log('Server running on http://0.0.0.0:3000');
  });
}

startServer();
