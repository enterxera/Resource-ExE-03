import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Film,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import {
  type AnimeEntry,
  type CatalogStats,
  type OverrideRecord,
  extractPrimaryTmdb,
  formatTmdbSummary,
  parseTmdbInput,
} from '../types/anime';

interface ManualTmdbEditorProps {
  entries: AnimeEntry[];
  loading: boolean;
  loadError: string | null;
  stats: CatalogStats | null;
  overrides: Record<string, OverrideRecord>;
  repoSlug: string;
  onRepoSlugChange: (slug: string) => void;
  onSaveOverride: (malId: number, record: OverrideRecord) => Promise<{ savedToServer: boolean }>;
  onDeleteOverride: (malId: number) => Promise<void>;
  onResetDrafts: () => void;
  onReloadDataset: () => void;
  onInspectEntry: (malId: number) => void;
}

interface TmdbSearchCandidate {
  id: number;
  mediaType: 'tv' | 'movie';
  title: string;
  originalTitle: string;
  date: string;
  posterPath: string | null;
}

type StatusFilter = 'missing' | 'all' | 'overrides' | 'covered';
type FormatFilter = 'watchable' | 'all' | 'tv' | 'movie' | 'ova' | 'ona' | 'special' | 'tv_special' | 'other';
type SortMode = 'popularity' | 'members' | 'year' | 'mal_id';

const WATCHABLE_FORMATS = new Set(['tv', 'movie', 'ova', 'ona', 'special', 'tv_special']);
const PAGE_SIZE = 25;

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ManualTmdbEditor({
  entries,
  loading,
  loadError,
  stats,
  overrides,
  repoSlug,
  onRepoSlugChange,
  onSaveOverride,
  onDeleteOverride,
  onResetDrafts,
  onReloadDataset,
  onInspectEntry,
}: ManualTmdbEditorProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('missing');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('watchable');
  const [sortMode, setSortMode] = useState<SortMode>('popularity');
  const [page, setPage] = useState(1);

  const [selectedMalId, setSelectedMalId] = useState<number | null>(null);
  const [pasteInput, setPasteInput] = useState('');
  const [mediaType, setMediaType] = useState<'tv' | 'movie'>('tv');
  const [tmdbIdInput, setTmdbIdInput] = useState('');
  const [seasonInput, setSeasonInput] = useState('');
  const [offsetInput, setOffsetInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [copiedOverrides, setCopiedOverrides] = useState(false);
  const [showOverridesJson, setShowOverridesJson] = useState(false);
  const [brokenCoverIds, setBrokenCoverIds] = useState<Record<number, boolean>>({});

  // Optional server-side TMDB proxy search (gracefully hidden when static / no TMDB_API_KEY)
  const [proxySupported, setProxySupported] = useState<boolean | null>(null);
  const [proxyLoading, setProxyLoading] = useState(false);
  const [proxyResults, setProxyResults] = useState<TmdbSearchCandidate[]>([]);

  const entryMap = useMemo(() => {
    const map = new Map<number, AnimeEntry>();
    for (const item of entries) {
      map.set(item.mal_id, item);
    }
    return map;
  }, [entries]);

  // Apply live overrides in memory so filtering/counts update immediately
  const resolvedEntries = useMemo(() => {
    return entries.map((entry) => {
      const ov = overrides[String(entry.mal_id)];
      if (!ov) return entry;
      return {
        ...entry,
        themoviedb_id: ov.themoviedb_id,
        tmdb_season: ov.tmdb_season ?? entry.tmdb_season,
        episode_offset: ov.episode_offset ?? entry.episode_offset,
      };
    });
  }, [entries, overrides]);

  const liveCounts = useMemo(() => {
    const total = resolvedEntries.length || stats?.total_anime || 0;
    let covered = 0;
    let watchableTotal = 0;
    let watchableMissing = 0;

    if (resolvedEntries.length > 0) {
      for (const item of resolvedEntries) {
        const hasTmdb = Boolean(item.themoviedb_id);
        if (hasTmdb) covered += 1;
        const fmt = String(item.format || '').toLowerCase();
        if (WATCHABLE_FORMATS.has(fmt)) {
          watchableTotal += 1;
          if (!hasTmdb) watchableMissing += 1;
        }
      }
    } else if (stats) {
      covered = stats.with_tmdb_id;
      for (const fmt of WATCHABLE_FORMATS) {
        const b = stats.by_format[fmt];
        if (b) {
          watchableTotal += b.total;
          watchableMissing += Math.max(0, b.total - b.with_tmdb);
        }
      }
    }

    return {
      total,
      covered,
      coveragePct: total > 0 ? ((covered / total) * 100).toFixed(2) : '0.00',
      watchableTotal,
      watchableMissing,
      overrideCount: Object.keys(overrides).length,
    };
  }, [resolvedEntries, stats, overrides]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const numericQuery = /^\d+$/.test(q) ? Number.parseInt(q, 10) : null;

    const list = resolvedEntries.filter((entry) => {
      const hasTmdb = Boolean(entry.themoviedb_id);
      const isOverride = Boolean(overrides[String(entry.mal_id)]);

      if (statusFilter === 'missing' && hasTmdb) return false;
      if (statusFilter === 'covered' && !hasTmdb) return false;
      if (statusFilter === 'overrides' && !isOverride) return false;

      const fmt = String(entry.format || 'unknown').toLowerCase();
      if (formatFilter === 'watchable' && !WATCHABLE_FORMATS.has(fmt)) return false;
      if (formatFilter === 'other' && WATCHABLE_FORMATS.has(fmt)) return false;
      if (
        formatFilter !== 'watchable' &&
        formatFilter !== 'all' &&
        formatFilter !== 'other' &&
        fmt !== formatFilter
      ) {
        return false;
      }

      if (q) {
        if (numericQuery !== null && entry.mal_id === numericQuery) return true;
        const te = (entry.title_english || '').toLowerCase();
        const tr = (entry.title_romaji || '').toLowerCase();
        const tn = (entry.title_native || '').toLowerCase();
        if (!te.includes(q) && !tr.includes(q) && !tn.includes(q) && !String(entry.mal_id).includes(q)) {
          return false;
        }
      }

      return true;
    });

    list.sort((a, b) => {
      if (sortMode === 'mal_id') return a.mal_id - b.mal_id;
      if (sortMode === 'members') return (b.members || 0) - (a.members || 0);
      if (sortMode === 'year') {
        const ya = a.season_year || Number.parseInt(String(a.air_date || '').slice(0, 4), 10) || 0;
        const yb = b.season_year || Number.parseInt(String(b.air_date || '').slice(0, 4), 10) || 0;
        return yb - ya || (a.popularity || 999999) - (b.popularity || 999999);
      }
      // Popularity: lower rank number = more popular; unranked entries last
      const pa = a.popularity && a.popularity > 0 ? a.popularity : 999999;
      const pb = b.popularity && b.popularity > 0 ? b.popularity : 999999;
      if (pa !== pb) return pa - pb;
      return (b.members || 0) - (a.members || 0);
    });

    return list;
  }, [resolvedEntries, overrides, statusFilter, formatFilter, searchQuery, sortMode]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, safePage]);

  // Select first visible row automatically when dataset loads or selection disappears
  useEffect(() => {
    if (filteredEntries.length === 0) return;
    if (selectedMalId === null || !entryMap.has(selectedMalId)) {
      setSelectedMalId(filteredEntries[0].mal_id);
    }
  }, [filteredEntries, selectedMalId, entryMap]);

  const selectedEntry = useMemo(() => {
    if (selectedMalId === null) return null;
    return resolvedEntries.find((e) => e.mal_id === selectedMalId) || null;
  }, [resolvedEntries, selectedMalId]);

  // Sync editor inputs when user selects a different anime
  useEffect(() => {
    if (!selectedEntry) return;
    const ov = overrides[String(selectedEntry.mal_id)];
    const primary = extractPrimaryTmdb(ov?.themoviedb_id ?? selectedEntry.themoviedb_id);
    const fmt = String(selectedEntry.format || '').toLowerCase();

    setPasteInput('');
    setFormError(null);
    setSaveFeedback(null);
    setProxyResults([]);

    if (primary) {
      setMediaType(primary.mediaType);
      setTmdbIdInput(String(primary.tmdbId));
    } else {
      setMediaType(fmt === 'movie' ? 'movie' : 'tv');
      setTmdbIdInput('');
    }

    const seasonVal = ov?.tmdb_season ?? selectedEntry.tmdb_season;
    setSeasonInput(seasonVal !== undefined && seasonVal !== null ? String(seasonVal) : '');

    const offsetVal = ov?.episode_offset ?? selectedEntry.episode_offset;
    setOffsetInput(offsetVal !== undefined && offsetVal !== null ? String(offsetVal) : '');

    setNoteInput(
      ov?.note ||
        selectedEntry.title_english ||
        selectedEntry.title_romaji ||
        ''
    );
  }, [selectedEntry?.mal_id]);

  const handlePasteOrUrlChange = (val: string) => {
    setPasteInput(val);
    setFormError(null);
    const parsed = parseTmdbInput(val);
    if (parsed) {
      setMediaType(parsed.mediaType);
      setTmdbIdInput(String(parsed.tmdbId));
      if (parsed.season !== undefined) {
        setSeasonInput(String(parsed.season));
      }
    }
  };

  const handleRunProxySearch = async () => {
    if (!selectedEntry) return;
    const title = selectedEntry.title_english || selectedEntry.title_romaji || selectedEntry.title_native || '';
    if (!title) return;
    setProxyLoading(true);
    try {
      const resp = await fetch(
        `/api/tmdb-search?query=${encodeURIComponent(title)}&type=${mediaType}`
      );
      if (resp.status === 501 || resp.status === 404) {
        setProxySupported(false);
        setProxyResults([]);
        return;
      }
      const data = (await resp.json()) as { enabled?: boolean; results?: TmdbSearchCandidate[] };
      setProxySupported(Boolean(data.enabled));
      setProxyResults(data.results || []);
    } catch {
      setProxySupported(false);
      setProxyResults([]);
    } finally {
      setProxyLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntry) return;

    const parsedTmdb = Number.parseInt(tmdbIdInput.trim(), 10);
    if (!Number.isFinite(parsedTmdb) || parsedTmdb <= 0) {
      setFormError('Enter a valid positive TMDB ID or paste a TMDB URL.');
      return;
    }

    const record: OverrideRecord = {
      themoviedb_id: { [mediaType]: parsedTmdb },
    };

    if (seasonInput.trim() !== '') {
      const s = Number.parseInt(seasonInput.trim(), 10);
      if (!Number.isFinite(s) || s < 0) {
        setFormError('Season must be 0 or a positive integer.');
        return;
      }
      record.tmdb_season = s;
    }

    if (offsetInput.trim() !== '') {
      const off = Number.parseInt(offsetInput.trim(), 10);
      if (!Number.isFinite(off)) {
        setFormError('Episode offset must be a whole number.');
        return;
      }
      record.episode_offset = off;
    }

    if (noteInput.trim()) {
      record.note = noteInput.trim();
    }

    setSaving(true);
    setFormError(null);
    try {
      const res = await onSaveOverride(selectedEntry.mal_id, record);
      setSaveFeedback(
        res.savedToServer
          ? `Saved MAL #${selectedEntry.mal_id} to data/overrides.json and browser draft.`
          : `Saved MAL #${selectedEntry.mal_id} to browser draft. Use Copy or Download below to commit to GitHub.`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save override.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedEntry) return;
    setSaving(true);
    setFormError(null);
    try {
      await onDeleteOverride(selectedEntry.mal_id);
      setSaveFeedback(`Removed override for MAL #${selectedEntry.mal_id}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to remove override.');
    } finally {
      setSaving(false);
    }
  };

  const sortedOverridesJson = useMemo(() => {
    const sorted = Object.fromEntries(
      Object.entries(overrides).sort(
        ([a], [b]) => Number.parseInt(a, 10) - Number.parseInt(b, 10)
      )
    );
    return `${JSON.stringify(sorted, null, 2)}\n`;
  }, [overrides]);

  const handleCopyOverrides = async () => {
    try {
      await navigator.clipboard.writeText(sortedOverridesJson);
      setCopiedOverrides(true);
      window.setTimeout(() => setCopiedOverrides(false), 1800);
    } catch {
      setCopiedOverrides(false);
    }
  };

  const handleDownloadOverrides = () => {
    triggerFileDownload(sortedOverridesJson, 'overrides.json', 'application/json');
  };

  const handleExportFilteredCsv = () => {
    if (filteredEntries.length === 0) return;
    const headers = [
      'mal_id',
      'anilist_id',
      'format',
      'year',
      'status',
      'members',
      'popularity',
      'title_english',
      'title_romaji',
      'title_native',
      'themoviedb_id',
      'mal_url',
      'tmdb_search_url',
    ];
    const rows = filteredEntries.map((entry) => {
      const year =
        entry.season_year ??
        (entry.air_date ? String(entry.air_date).slice(0, 4) : '');
      const titleForSearch =
        entry.title_english || entry.title_romaji || entry.title_native || '';
      const tmdbType =
        String(entry.format || '').toLowerCase() === 'movie' ? 'movie' : 'tv';
      const tmdbSummary = entry.themoviedb_id
        ? formatTmdbSummary(entry.themoviedb_id)
        : '';

      return [
        entry.mal_id,
        entry.anilist_id ?? '',
        entry.format ?? '',
        year,
        entry.status ?? '',
        entry.members ?? '',
        entry.popularity ?? '',
        entry.title_english ?? '',
        entry.title_romaji ?? '',
        entry.title_native ?? '',
        tmdbSummary,
        `https://myanimelist.net/anime/${entry.mal_id}`,
        titleForSearch
          ? `https://www.themoviedb.org/search/${tmdbType}?query=${encodeURIComponent(titleForSearch)}`
          : '',
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const csv = `\uFEFF${[headers.join(','), ...rows].join('\r\n')}\r\n`;
    triggerFileDownload(
      csv,
      `clix-${statusFilter}-${formatFilter}-list.csv`,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportFilteredJson = () => {
    if (filteredEntries.length === 0) return;
    const payload = filteredEntries.map((entry) => ({
      mal_id: entry.mal_id,
      anilist_id: entry.anilist_id ?? null,
      format: entry.format ?? null,
      season_year: entry.season_year ?? null,
      air_date: entry.air_date ?? null,
      status: entry.status ?? null,
      members: entry.members ?? null,
      popularity: entry.popularity ?? null,
      title_english: entry.title_english ?? null,
      title_romaji: entry.title_romaji ?? null,
      title_native: entry.title_native ?? null,
      themoviedb_id: entry.themoviedb_id ?? null,
      tmdb_season: entry.tmdb_season ?? null,
    }));

    triggerFileDownload(
      `${JSON.stringify(payload, null, 2)}\n`,
      `clix-${statusFilter}-${formatFilter}-list.json`,
      'application/json'
    );
  };

  const cleanSlug = repoSlug.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
  const githubEditUrl = `https://github.com/${cleanSlug || 'enterxera/Resource-ExE-03'}/edit/main/data/overrides.json`;
  const githubActionsUrl = `https://github.com/${cleanSlug || 'enterxera/Resource-ExE-03'}/actions`;

  const selectedTitle =
    selectedEntry?.title_english ||
    selectedEntry?.title_romaji ||
    (selectedEntry ? `Anime #${selectedEntry.mal_id}` : '');
  const selectedYear =
    selectedEntry?.season_year ||
    (selectedEntry?.air_date ? String(selectedEntry.air_date).slice(0, 4) : null);
  const selectedTmdbSearchUrl = selectedEntry
    ? `https://www.themoviedb.org/search/${mediaType}?query=${encodeURIComponent(selectedTitle)}`
    : '#';

  return (
    <div className="space-y-8">
      {/* Live 4-Column Catalog Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-zinc-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-zinc-800 bg-zinc-900/40">
        <div className="p-5 space-y-1">
          <div className="text-xs text-zinc-400">Unique Anime Catalog</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">
            {liveCounts.total.toLocaleString()}
          </div>
          <div className="text-xs text-zinc-500">
            {loading ? 'Decompressing dataset...' : 'Loaded in browser memory'}
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-zinc-400">TMDB Covered</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-400">
            {liveCounts.covered.toLocaleString()}{' '}
            <span className="text-sm font-normal text-zinc-400">({liveCounts.coveragePct}%)</span>
          </div>
          <div className="text-xs text-zinc-500">Locked + curated overrides</div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-zinc-400">Missing Watchable Formats</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">
            {liveCounts.watchableMissing.toLocaleString()}
          </div>
          <div className="text-xs text-zinc-500">
            Out of {liveCounts.watchableTotal.toLocaleString()} TV/Movie/OVA/ONA/Special
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-zinc-400">Manual Overrides</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-amber-400">
            {liveCounts.overrideCount.toLocaleString()}
          </div>
          <div className="text-xs text-zinc-500">Saved in data/overrides.json</div>
        </div>
      </div>

      {/* Main Editor Workspace */}
      <section id="editor" className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">
              01. Manual TMDB ID Explorer &amp; Override Editor
            </h2>
            <p className="text-sm text-zinc-400">
              Filter missing anime, paste any TMDB URL or ID, and export or commit directly to{' '}
              <span className="font-mono text-zinc-200">data/overrides.json</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-xs font-mono text-zinc-400 tabular-nums whitespace-nowrap shrink-0 mr-1">
              {filteredEntries.length.toLocaleString()} matching entries
            </span>
            <button
              type="button"
              disabled={loading || filteredEntries.length === 0}
              onClick={handleExportFilteredCsv}
              title="Download filtered anime list as UTF-8 CSV"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed border border-zinc-800 text-zinc-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              disabled={loading || filteredEntries.length === 0}
              onClick={handleExportFilteredJson}
              title="Download filtered anime list as JSON"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed border border-zinc-800 text-zinc-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>
        </div>

        {loadError && (
          <div className="p-4 border border-red-900/60 bg-red-950/30 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm text-red-300">
              Failed to load catalog dataset: {loadError}
            </div>
            <button
              type="button"
              onClick={onReloadDataset}
              className="px-3 py-1.5 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Retry Load
            </button>
          </div>
        )}

        <div className="border border-zinc-800 rounded-xl overflow-hidden bg-zinc-900/30">
          {/* Toolbar */}
          <div className="p-4 border-b border-zinc-800 bg-zinc-900/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search title or MAL ID (e.g. 62547, Frieren)"
                  aria-label="Search anime catalog"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="inline-flex items-center p-1 bg-zinc-950 border border-zinc-800 rounded-lg shrink-0">
                {(
                  [
                    { id: 'missing', label: 'Missing TMDB' },
                    { id: 'overrides', label: 'Overrides' },
                    { id: 'covered', label: 'Covered' },
                    { id: 'all', label: 'All' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.id);
                      setPage(1);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      statusFilter === tab.id
                        ? 'bg-zinc-800 text-zinc-50'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <select
                value={formatFilter}
                onChange={(e) => {
                  setFormatFilter(e.target.value as FormatFilter);
                  setPage(1);
                }}
                aria-label="Filter by format"
                className="px-3 py-2 text-xs font-medium bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="watchable">Watchable (TV/Movie/OVA/ONA/Special)</option>
                <option value="all">All Formats</option>
                <option value="tv">TV</option>
                <option value="movie">Movie</option>
                <option value="ova">OVA</option>
                <option value="ona">ONA</option>
                <option value="special">Special</option>
                <option value="tv_special">TV Special</option>
                <option value="other">Music / CM / PV / Unknown</option>
              </select>

              <select
                value={sortMode}
                onChange={(e) => {
                  setSortMode(e.target.value as SortMode);
                  setPage(1);
                }}
                aria-label="Sort catalog"
                className="px-3 py-2 text-xs font-medium bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="popularity">Sort: Popularity</option>
                <option value="members">Sort: MAL Members</option>
                <option value="year">Sort: Newest Year</option>
                <option value="mal_id">Sort: MAL ID</option>
              </select>
            </div>
          </div>

          {/* Split Table + Editor Pane */}
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-800">
            {/* Left 7 Columns: High-Density Catalog Table */}
            <div className="lg:col-span-7 flex flex-col min-w-0">
              {loading ? (
                <div className="p-4 space-y-2">
                  {Array.from({ length: 10 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-10 bg-zinc-900/80 border border-zinc-800/70 rounded animate-pulse"
                    />
                  ))}
                </div>
              ) : pageRows.length === 0 ? (
                <div className="p-12 text-center space-y-3">
                  <Film className="w-6 h-6 text-zinc-500 mx-auto" />
                  <div className="text-sm font-medium text-zinc-200">
                    No anime entries match these filters
                  </div>
                  <p className="text-xs text-zinc-500">
                    Try clearing your search query or switching format filters.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setStatusFilter('missing');
                      setFormatFilter('watchable');
                      setPage(1);
                    }}
                    className="px-3.5 py-2 text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100 rounded-lg transition-colors cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-800 bg-zinc-950/60 text-xs font-medium text-zinc-400">
                        <th className="py-2.5 px-4 w-20">MAL ID</th>
                        <th className="py-2.5 px-3">Title &amp; Metadata</th>
                        <th className="py-2.5 px-4 text-right w-36">TMDB</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {pageRows.map((entry) => {
                        const isSelected = selectedEntry?.mal_id === entry.mal_id;
                        const isOverridden = Boolean(overrides[String(entry.mal_id)]);
                        const title =
                          entry.title_english || entry.title_romaji || `Anime #${entry.mal_id}`;
                        const yr =
                          entry.season_year ||
                          (entry.air_date ? String(entry.air_date).slice(0, 4) : null);
                        const tmdbLabel = formatTmdbSummary(entry.themoviedb_id);

                        return (
                          <tr
                            key={entry.mal_id}
                            onClick={() => setSelectedMalId(entry.mal_id)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-zinc-800/70'
                                : 'hover:bg-zinc-900/70'
                            }`}
                          >
                            <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-zinc-400 align-top">
                              {entry.mal_id}
                            </td>
                            <td className="py-2.5 px-3 min-w-0">
                              <div className="text-sm font-medium text-zinc-100 truncate max-w-[340px] sm:max-w-[420px]">
                                {title}
                              </div>
                              <div className="text-xs text-zinc-500 flex items-center gap-1.5 flex-wrap">
                                <span>{String(entry.format || 'unknown').toUpperCase()}</span>
                                {yr && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">{yr}</span>
                                  </>
                                )}
                                {entry.members !== undefined && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums">
                                      {entry.members.toLocaleString()} members
                                    </span>
                                  </>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums align-top whitespace-nowrap">
                              {isOverridden ? (
                                <span className="text-amber-400">{tmdbLabel} · Override</span>
                              ) : entry.themoviedb_id ? (
                                <span className="text-emerald-400">{tmdbLabel}</span>
                              ) : (
                                <span className="text-zinc-500">Missing</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination Footer */}
              <div className="mt-auto px-4 py-3 border-t border-zinc-800 bg-zinc-950/50 flex items-center justify-between gap-4 text-xs text-zinc-400">
                <span className="font-mono tabular-nums">
                  Page {safePage} / {totalPages.toLocaleString()}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 rounded-md text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 rounded-md text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Right 5 Columns: Manual TMDB Override Editor + GitHub Sync */}
            <div className="lg:col-span-5 flex flex-col divide-y divide-zinc-800 bg-zinc-950/40">
              {selectedEntry ? (
                <div className="p-5 space-y-5">
                  {/* Selected Anime Header */}
                  <div className="flex items-start gap-4">
                    {selectedEntry.cover_image && !brokenCoverIds[selectedEntry.mal_id] ? (
                      <img
                        src={selectedEntry.cover_image}
                        alt={selectedTitle}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenCoverIds((prev) => ({
                            ...prev,
                            [selectedEntry.mal_id]: true,
                          }))
                        }
                        className="w-16 h-24 object-cover rounded-lg border border-zinc-800 shrink-0 bg-zinc-900"
                      />
                    ) : (
                      <div className="w-16 h-24 rounded-lg border border-zinc-800 bg-zinc-900 flex items-center justify-center shrink-0">
                        <Film className="w-5 h-5 text-zinc-600" />
                      </div>
                    )}

                    <div className="min-w-0 space-y-1.5 flex-1">
                      <div className="text-xs font-mono text-zinc-400 tabular-nums">
                        MAL #{selectedEntry.mal_id}
                        {selectedEntry.anilist_id ? ` · AniList #${selectedEntry.anilist_id}` : ''}
                        {selectedYear ? ` · ${selectedYear}` : ''}
                      </div>
                      <h3 className="text-base font-semibold text-zinc-50 leading-snug">
                        {selectedTitle}
                      </h3>
                      {selectedEntry.title_native && (
                        <div className="text-xs text-zinc-400 truncate">
                          {selectedEntry.title_native}
                        </div>
                      )}
                      <div className="text-xs text-zinc-500">
                        {String(selectedEntry.format || 'unknown').toUpperCase()}
                        {selectedEntry.status ? ` · ${selectedEntry.status}` : ''}
                        {selectedEntry.episodes ? ` · ${selectedEntry.episodes} ep` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Quick External Research Links */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <a
                      href={selectedTmdbSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg text-zinc-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      Search TMDB
                      <ExternalLink className="w-3 h-3 text-zinc-400" />
                    </a>
                    <a
                      href={`https://myanimelist.net/anime/${selectedEntry.mal_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg text-zinc-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      MAL Page
                      <ExternalLink className="w-3 h-3 text-zinc-400" />
                    </a>
                    {selectedEntry.anilist_id && (
                      <a
                        href={`https://anilist.co/anime/${selectedEntry.anilist_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg text-zinc-200 transition-colors whitespace-nowrap shrink-0"
                      >
                        AniList
                        <ExternalLink className="w-3 h-3 text-zinc-400" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectEntry(selectedEntry.mal_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg text-zinc-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      View JSON
                    </button>
                    {proxySupported !== false && (
                      <button
                        type="button"
                        onClick={handleRunProxySearch}
                        disabled={proxyLoading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-lg text-emerald-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {proxyLoading ? 'Searching...' : 'Quick TMDB Lookup'}
                      </button>
                    )}
                  </div>

                  {/* Optional Server-Side TMDB Search Candidates (when backend TMDB_API_KEY exists) */}
                  {proxyResults.length > 0 && (
                    <div className="border border-zinc-800 rounded-lg divide-y divide-zinc-800/80 bg-zinc-900/60 max-h-44 overflow-y-auto">
                      {proxyResults.map((cand) => (
                        <button
                          key={`${cand.mediaType}-${cand.id}`}
                          type="button"
                          onClick={() => {
                            setMediaType(cand.mediaType);
                            setTmdbIdInput(String(cand.id));
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-zinc-800/70 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-zinc-100 truncate">
                              {cand.title}
                            </div>
                            <div className="text-xs text-zinc-500 truncate">
                              {cand.mediaType.toUpperCase()} · {cand.date || 'No date'}
                            </div>
                          </div>
                          <span className="font-mono text-xs text-emerald-400 shrink-0">
                            #{cand.id}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Override Form */}
                  <form onSubmit={handleSave} className="space-y-4">
                    <div className="space-y-1.5">
                      <label htmlFor="tmdb-paste" className="block text-xs font-medium text-zinc-300">
                        Paste TMDB URL or shorthand
                      </label>
                      <input
                        id="tmdb-paste"
                        type="text"
                        value={pasteInput}
                        onChange={(e) => handlePasteOrUrlChange(e.target.value)}
                        placeholder="https://www.themoviedb.org/movie/1311035-3 or tv:209867"
                        className="w-full px-3 py-2 text-xs font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <span className="block text-xs font-medium text-zinc-300">Media Type</span>
                        <div className="grid grid-cols-2 p-1 bg-zinc-950 border border-zinc-800 rounded-lg">
                          {(['tv', 'movie'] as const).map((type) => (
                            <button
                              key={type}
                              type="button"
                              onClick={() => setMediaType(type)}
                              className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                mediaType === type
                                  ? 'bg-zinc-800 text-zinc-50'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {type === 'tv' ? 'TV' : 'Movie'}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="tmdb-id-input" className="block text-xs font-medium text-zinc-300">
                          TMDB ID
                        </label>
                        <input
                          id="tmdb-id-input"
                          type="number"
                          min={1}
                          value={tmdbIdInput}
                          onChange={(e) => setTmdbIdInput(e.target.value)}
                          placeholder="e.g. 1311035"
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="tmdb-season-input" className="block text-xs font-medium text-zinc-300">
                          TMDB Season (optional)
                        </label>
                        <input
                          id="tmdb-season-input"
                          type="number"
                          min={0}
                          value={seasonInput}
                          onChange={(e) => setSeasonInput(e.target.value)}
                          placeholder="0 = Specials, 1, 2..."
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="tmdb-offset-input" className="block text-xs font-medium text-zinc-300">
                          Episode Offset (optional)
                        </label>
                        <input
                          id="tmdb-offset-input"
                          type="number"
                          value={offsetInput}
                          onChange={(e) => setOffsetInput(e.target.value)}
                          placeholder="e.g. 12"
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="tmdb-note-input" className="block text-xs font-medium text-zinc-300">
                        Note
                      </label>
                      <input
                        id="tmdb-note-input"
                        type="text"
                        maxLength={140}
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="Title or verification note"
                        className="w-full px-3 py-2 text-xs bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    {formError && (
                      <div className="p-3 border border-red-900/60 bg-red-950/30 rounded-lg text-xs text-red-300">
                        {formError}
                      </div>
                    )}

                    {saveFeedback && (
                      <div className="p-3 border border-emerald-900/60 bg-emerald-950/30 rounded-lg text-xs text-emerald-300">
                        {saveFeedback}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-zinc-950 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 flex-1"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {saving ? 'Saving...' : 'Save Override'}
                      </button>

                      {overrides[String(selectedEntry.mal_id)] && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={handleDelete}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-red-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              ) : (
                <div className="p-8 text-center text-sm text-zinc-500">
                  Select an anime from the table to inspect or assign its TMDB ID.
                </div>
              )}

              {/* Export & GitHub Commit Section */}
              <div className="p-5 space-y-4 bg-zinc-900/20">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-zinc-200">
                      Sync Overrides to GitHub
                    </div>
                    <div className="text-xs text-zinc-500 font-mono tabular-nums">
                      {Object.keys(overrides).length} curated entries in data/overrides.json
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOverridesJson((v) => !v)}
                    className="text-xs text-zinc-400 hover:text-zinc-200 underline underline-offset-4 cursor-pointer whitespace-nowrap"
                  >
                    {showOverridesJson ? 'Hide JSON' : 'Preview JSON'}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="github-repo-slug" className="block text-xs text-zinc-400">
                    GitHub Repository (owner/repo)
                  </label>
                  <input
                    id="github-repo-slug"
                    type="text"
                    value={repoSlug}
                    onChange={(e) => onRepoSlugChange(e.target.value)}
                    placeholder="enterxera/Resource-ExE-03"
                    className="w-full px-3 py-1.5 text-xs font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyOverrides}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedOverrides ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copied JSON
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy overrides.json
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadOverrides}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </button>

                  <a
                    href={githubEditUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-zinc-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Commit on GitHub
                    <ExternalLink className="w-3 h-3" />
                  </a>

                  <a
                    href={githubActionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Run Sync Action
                    <ExternalLink className="w-3 h-3 text-zinc-400" />
                  </a>

                  <button
                    type="button"
                    onClick={onResetDrafts}
                    title="Reset local browser edits back to repo overrides.json"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Draft
                  </button>
                </div>

                {showOverridesJson && (
                  <div className="overflow-auto max-h-56 p-3 border border-zinc-800 rounded-lg bg-zinc-950">
                    <pre className="text-xs font-mono leading-relaxed text-zinc-300 whitespace-pre">
                      {sortedOverridesJson}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
