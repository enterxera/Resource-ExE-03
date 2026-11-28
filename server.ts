import 'dotenv/config';
import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const OVERRIDES_PATH = path.join(DATA_DIR, 'overrides.json');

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

export interface OverrideRecord {
  themoviedb_id: {
    tv?: number;
    movie?: number;
  };
  tmdb_season?: number;
  episode_offset?: number;
  note?: string;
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

async function readOverridesFile(): Promise<Record<string, OverrideRecord>> {
  try {
    const text = await fs.readFile(OVERRIDES_PATH, 'utf-8');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, OverrideRecord>)
      : {};
  } catch {
    return {};
  }
}

async function writeOverridesFile(data: Record<string, OverrideRecord>): Promise<void> {
  const sortedEntries = Object.entries(data).sort(
    ([a], [b]) => Number.parseInt(a, 10) - Number.parseInt(b, 10)
  );
  const sortedObj = Object.fromEntries(sortedEntries);
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(OVERRIDES_PATH, `${JSON.stringify(sortedObj, null, 2)}\n`, 'utf-8');
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Serve dataset artifacts identically to static GitHub Pages builds
  app.use('/data', express.static(DATA_DIR));

  app.get('/api/overrides', async (_req, res) => {
    const overrides = await readOverridesFile();
    return res.json({ overrides, serverWritable: true });
  });

  app.post('/api/overrides', async (req, res) => {
    try {
      const malId = Number.parseInt(String(req.body?.malId ?? ''), 10);
      const mediaType = req.body?.mediaType === 'movie' ? 'movie' : req.body?.mediaType === 'tv' ? 'tv' : null;
      const tmdbId = Number.parseInt(String(req.body?.tmdbId ?? ''), 10);
      const rawSeason = req.body?.tmdbSeason;
      const rawOffset = req.body?.episodeOffset;
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 140) : '';

      if (!Number.isFinite(malId) || malId <= 0 || !mediaType || !Number.isFinite(tmdbId) || tmdbId <= 0) {
        return res.status(400).json({ error: 'Provide valid malId, mediaType (tv|movie), and tmdbId.' });
      }

      const record: OverrideRecord = {
        themoviedb_id: { [mediaType]: tmdbId },
      };

      if (rawSeason !== undefined && rawSeason !== null && String(rawSeason).trim() !== '') {
        const seasonNum = Number.parseInt(String(rawSeason), 10);
        if (!Number.isFinite(seasonNum) || seasonNum < 0) {
          return res.status(400).json({ error: 'tmdbSeason must be a non-negative integer.' });
        }
        record.tmdb_season = seasonNum;
      }

      if (rawOffset !== undefined && rawOffset !== null && String(rawOffset).trim() !== '') {
        const offsetNum = Number.parseInt(String(rawOffset), 10);
        if (!Number.isFinite(offsetNum)) {
          return res.status(400).json({ error: 'episodeOffset must be an integer.' });
        }
        record.episode_offset = offsetNum;
      }

      if (note) {
        record.note = note;
      }

      const current = await readOverridesFile();
      current[String(malId)] = record;
      await writeOverridesFile(current);
      const updated = await readOverridesFile();

      return res.json({ ok: true, overrides: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save override.';
      return res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/overrides/:malId', async (req, res) => {
    try {
      const malId = Number.parseInt(String(req.params.malId ?? ''), 10);
      if (!Number.isFinite(malId) || malId <= 0) {
        return res.status(400).json({ error: 'Provide a valid positive malId.' });
      }
      const current = await readOverridesFile();
      delete current[String(malId)];
      await writeOverridesFile(current);
      const updated = await readOverridesFile();
      return res.json({ ok: true, overrides: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete override.';
      return res.status(500).json({ error: msg });
    }
  });

  app.get('/api/tmdb-search', async (req, res) => {
    const apiKey = (process.env.TMDB_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(501).json({ enabled: false, results: [] });
    }
    const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
    const mediaType = req.query.type === 'movie' ? 'movie' : 'tv';
    if (!query) {
      return res.status(400).json({ error: 'Missing query parameter.' });
    }
    try {
      const url = new URL(`https://api.themoviedb.org/3/search/${mediaType}`);
      url.searchParams.set('api_key', apiKey);
      url.searchParams.set('query', query);
      url.searchParams.set('include_adult', 'true');
      const resp = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
      if (!resp.ok) {
        return res.status(resp.status).json({ error: `TMDB HTTP ${resp.status}`, results: [] });
      }
      const payload = (await resp.json()) as { results?: Array<Record<string, unknown>> };
      const items = (payload.results || []).slice(0, 6).map((item) => ({
        id: item.id,
        mediaType,
        title: item.name || item.title || '',
        originalTitle: item.original_name || item.original_title || '',
        date: item.first_air_date || item.release_date || '',
        posterPath: item.poster_path || null,
      }));
      return res.json({ enabled: true, results: items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TMDB search failed.';
      return res.status(500).json({ error: msg, results: [] });
    }
  });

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
