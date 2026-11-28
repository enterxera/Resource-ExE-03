export interface TmdbIdMap {
  tv?: number | number[];
  movie?: number | number[];
}

export interface AnimeRelation {
  mal_id?: number;
  relation_type?: string;
  relation_type_formatted?: string;
}

export interface AnimeEntry {
  mal_id: number;
  anilist_id?: number;
  kitsu_id?: number;
  anidb_id?: number;
  imdb_id?: string | string[];
  tvdb_id?: number;
  tvdb_season?: number;
  themoviedb_id?: TmdbIdMap | number;
  tmdb_season?: number;
  episode_offset?: number;
  title_english?: string;
  title_romaji?: string;
  title_native?: string;
  title_synonyms?: string[];
  format?: string;
  status?: string;
  episodes?: number;
  duration?: number;
  season?: string;
  season_year?: number;
  air_date?: string;
  popularity?: number;
  members?: number;
  score?: number;
  rating?: string;
  cover_image?: string;
  genres?: string[];
  studios?: string[];
  relations?: AnimeRelation[];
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

export interface CatalogStats {
  updated_at: string;
  total_anime: number;
  with_tmdb_id: number;
  without_tmdb_id: number;
  tmdb_coverage_percent: number;
  locked_immutable_before_run: number;
  newly_filled_this_run: Record<string, number>;
  stripped_fields: string[];
  by_format: Record<string, { total: number; with_tmdb: number }>;
}

export interface ParsedTmdbInput {
  mediaType: 'tv' | 'movie';
  tmdbId: number;
  season?: number;
}

export function parseTmdbInput(raw: string): ParsedTmdbInput | null {
  const s = raw.trim();
  if (!s) return null;

  // Match full TMDB URLs e.g. https://www.themoviedb.org/movie/1311035-3 or /tv/209867/season/1
  const urlMatch = s.match(/themoviedb\.org\/(tv|movie)\/(\d+)(?:[^/]*\/season\/(\d+))?/i);
  if (urlMatch) {
    const mediaType = urlMatch[1].toLowerCase() === 'movie' ? 'movie' : 'tv';
    const tmdbId = Number.parseInt(urlMatch[2], 10);
    const season = urlMatch[3] ? Number.parseInt(urlMatch[3], 10) : undefined;
    if (Number.isFinite(tmdbId) && tmdbId > 0) {
      return { mediaType, tmdbId, season };
    }
  }

  // Match shorthand like tv:209867 or movie:1311035
  const shortMatch = s.match(/^(tv|movie)\s*[:/]\s*(\d+)$/i);
  if (shortMatch) {
    const mediaType = shortMatch[1].toLowerCase() === 'movie' ? 'movie' : 'tv';
    const tmdbId = Number.parseInt(shortMatch[2], 10);
    if (Number.isFinite(tmdbId) && tmdbId > 0) {
      return { mediaType, tmdbId };
    }
  }

  return null;
}

export function formatTmdbSummary(val: TmdbIdMap | number | undefined): string {
  if (!val) return 'Missing';
  if (typeof val === 'number') return `TV ${val}`;
  const parts: string[] = [];
  if (val.tv !== undefined) {
    const tv = Array.isArray(val.tv) ? val.tv[0] : val.tv;
    if (tv) parts.push(`TV ${tv}`);
  }
  if (val.movie !== undefined) {
    const mv = Array.isArray(val.movie) ? val.movie[0] : val.movie;
    if (mv) parts.push(`Movie ${mv}`);
  }
  return parts.length > 0 ? parts.join(' / ') : 'Missing';
}

export function extractPrimaryTmdb(
  val: TmdbIdMap | number | undefined
): { mediaType: 'tv' | 'movie'; tmdbId: number } | null {
  if (!val) return null;
  if (typeof val === 'number') return { mediaType: 'tv', tmdbId: val };
  if (val.movie !== undefined) {
    const mv = Array.isArray(val.movie) ? val.movie[0] : val.movie;
    if (typeof mv === 'number' && mv > 0) return { mediaType: 'movie', tmdbId: mv };
  }
  if (val.tv !== undefined) {
    const tv = Array.isArray(val.tv) ? val.tv[0] : val.tv;
    if (typeof tv === 'number' && tv > 0) return { mediaType: 'tv', tmdbId: tv };
  }
  return null;
}

export async function fetchGzippedJson<T>(urls: string[]): Promise<T> {
  let lastErr: Error | null = null;
  for (const url of urls) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        lastErr = new Error(`HTTP ${resp.status} for ${url}`);
        continue;
      }
      if (!resp.body || typeof DecompressionStream === 'undefined') {
        throw new Error('Browser does not support DecompressionStream gzip decoding.');
      }
      const ds = new DecompressionStream('gzip');
      const decompressedStream = resp.body.pipeThrough(ds);
      const text = await new Response(decompressedStream).text();
      return JSON.parse(text) as T;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastErr ?? new Error('Failed to load gzipped dataset.');
}
