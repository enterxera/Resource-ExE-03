import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Database, Download, FileCode2, FolderGit2, Search } from 'lucide-react';
import { ManualTmdbEditor } from './components/ManualTmdbEditor';
import { REPO_FILES, type RepoFileItem } from './data/repoFiles';
import {
  type AnimeEntry,
  type CatalogStats,
  type OverrideRecord,
  fetchGzippedJson,
} from './types/anime';
import { buildZipBlob } from './utils/zipBuilder';

interface EntryPreviewResult {
  mal_id: number;
  title: string;
  has_locked_tmdb: boolean;
  raw_field_count: number;
  kept_field_count: number;
  removed_fields: string[];
  cleaned_entry: Record<string, unknown>;
}

const PRESET_ANIME = [
  { malId: 62547, label: 'Infinity Castle III' },
  { malId: 52991, label: 'Frieren' },
  { malId: 1, label: 'Cowboy Bebop' },
  { malId: 16498, label: 'Attack on Titan' },
  { malId: 21, label: 'One Piece' },
];

const OVERRIDES_STORAGE_KEY = 'clix_tmdb_overrides_v1';
const REPO_SLUG_STORAGE_KEY = 'clix_tmdb_repo_slug_v1';
const DEFAULT_REPO_SLUG = 'enterxera/Resource-ExE-03';

function detectInitialRepoSlug(): string {
  if (typeof window === 'undefined') return DEFAULT_REPO_SLUG;
  const stored = window.localStorage.getItem(REPO_SLUG_STORAGE_KEY);
  if (stored && stored.includes('/')) return stored;

  // Auto-detect owner/repo when hosted on *.github.io/<repo>/
  const host = window.location.hostname;
  if (host.endsWith('.github.io')) {
    const owner = host.replace(/\.github\.io$/, '');
    const seg = window.location.pathname.split('/').filter(Boolean)[0];
    if (owner && seg) return `${owner}/${seg}`;
  }
  return DEFAULT_REPO_SLUG;
}

export default function App() {
  const [repoSlug, setRepoSlug] = useState<string>(detectInitialRepoSlug);
  const [entries, setEntries] = useState<AnimeEntry[]>([]);
  const [stats, setStats] = useState<CatalogStats | null>(null);
  const [repoOverrides, setRepoOverrides] = useState<Record<string, OverrideRecord>>({});
  const [overrides, setOverrides] = useState<Record<string, OverrideRecord>>({});
  const [datasetLoading, setDatasetLoading] = useState<boolean>(true);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<RepoFileItem>(REPO_FILES[0]);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const [malInput, setMalInput] = useState<string>('62547');
  const [inspectorLoading, setInspectorLoading] = useState<boolean>(false);
  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [inspectorResult, setInspectorResult] = useState<EntryPreviewResult | null>(null);

  const loadCatalogData = useCallback(async () => {
    setDatasetLoading(true);
    setDatasetError(null);

    const slug = (repoSlug || DEFAULT_REPO_SLUG).trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    const rawBase = `https://raw.githubusercontent.com/${slug}/main/data`;

    try {
      const [loadedEntries, loadedStats, loadedOverrides] = await Promise.all([
        fetchGzippedJson<AnimeEntry[]>([
          './data/anime_merged.json.gz',
          `${rawBase}/anime_merged.json.gz`,
        ]),
        (async () => {
          for (const url of ['./data/stats.json', `${rawBase}/stats.json`]) {
            try {
              const r = await fetch(url);
              if (r.ok) return (await r.json()) as CatalogStats;
            } catch {
              // try fallback
            }
          }
          return null;
        })(),
        (async () => {
          for (const url of ['./data/overrides.json', `${rawBase}/overrides.json`]) {
            try {
              const r = await fetch(url);
              if (r.ok) return (await r.json()) as Record<string, OverrideRecord>;
            } catch {
              // try fallback
            }
          }
          return {} as Record<string, OverrideRecord>;
        })(),
      ]);

      setEntries(Array.isArray(loadedEntries) ? loadedEntries : []);
      setStats(loadedStats);
      setRepoOverrides(loadedOverrides || {});

      // Merge any browser draft overrides saved locally on static GitHub Pages
      let mergedOverrides: Record<string, OverrideRecord> = { ...(loadedOverrides || {}) };
      try {
        const rawDraft = window.localStorage.getItem(OVERRIDES_STORAGE_KEY);
        if (rawDraft) {
          const parsedDraft = JSON.parse(rawDraft) as Record<string, OverrideRecord>;
          if (parsedDraft && typeof parsedDraft === 'object') {
            mergedOverrides = { ...mergedOverrides, ...parsedDraft };
          }
        }
      } catch {
        // Ignore malformed localStorage draft
      }
      setOverrides(mergedOverrides);
    } catch (err) {
      setDatasetError(err instanceof Error ? err.message : 'Unable to load catalog dataset.');
    } finally {
      setDatasetLoading(false);
    }
  }, [repoSlug]);

  useEffect(() => {
    loadCatalogData();
  }, [loadCatalogData]);

  const handleRepoSlugChange = (next: string) => {
    setRepoSlug(next);
    try {
      window.localStorage.setItem(REPO_SLUG_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleSaveOverride = async (
    malId: number,
    record: OverrideRecord
  ): Promise<{ savedToServer: boolean }> => {
    const nextOverrides = { ...overrides, [String(malId)]: record };
    setOverrides(nextOverrides);
    try {
      window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextOverrides));
    } catch {
      // Ignore storage quota errors
    }

    // Persist to disk when running on the local Express backend
    try {
      const mediaType = record.themoviedb_id.movie ? 'movie' : 'tv';
      const tmdbId = record.themoviedb_id.movie ?? record.themoviedb_id.tv;
      const resp = await fetch('/api/overrides', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          malId,
          mediaType,
          tmdbId,
          tmdbSeason: record.tmdb_season ?? null,
          episodeOffset: record.episode_offset ?? null,
          note: record.note ?? '',
        }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as { ok?: boolean; overrides?: Record<string, OverrideRecord> };
        if (payload.ok && payload.overrides) {
          setRepoOverrides(payload.overrides);
          setOverrides(payload.overrides);
          window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(payload.overrides));
          return { savedToServer: true };
        }
      }
    } catch {
      // Expected on static GitHub Pages host where /api/* does not exist
    }
    return { savedToServer: false };
  };

  const handleDeleteOverride = async (malId: number): Promise<void> => {
    const nextOverrides = { ...overrides };
    delete nextOverrides[String(malId)];
    setOverrides(nextOverrides);
    try {
      window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(nextOverrides));
    } catch {
      // Ignore storage quota errors
    }

    try {
      const resp = await fetch(`/api/overrides/${malId}`, { method: 'DELETE' });
      if (resp.ok) {
        const payload = (await resp.json()) as { ok?: boolean; overrides?: Record<string, OverrideRecord> };
        if (payload.ok && payload.overrides) {
          setRepoOverrides(payload.overrides);
          setOverrides(payload.overrides);
          window.localStorage.setItem(OVERRIDES_STORAGE_KEY, JSON.stringify(payload.overrides));
        }
      }
    } catch {
      // Expected on static GitHub Pages
    }
  };

  const handleResetDrafts = () => {
    try {
      window.localStorage.removeItem(OVERRIDES_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setOverrides({ ...repoOverrides });
  };

  const handleCopyFile = async (file: RepoFileItem) => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedPath(file.path);
      window.setTimeout(() => {
        setCopiedPath((prev) => (prev === file.path ? null : prev));
      }, 1800);
    } catch {
      setCopiedPath(null);
    }
  };

  const handleDownloadZip = () => {
    const sortedOverrides = Object.fromEntries(
      Object.entries(overrides).sort(
        ([a], [b]) => Number.parseInt(a, 10) - Number.parseInt(b, 10)
      )
    );
    const overridesJsonText = `${JSON.stringify(sortedOverrides, null, 2)}\n`;

    const blob = buildZipBlob(
      REPO_FILES.map((file) => ({
        path: file.path,
        content: file.path === 'data/overrides.json' ? overridesJsonText : file.content,
      }))
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'clix-tmdb-merged-repo.zip';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const runLiveLookup = async (rawId: string) => {
    const parsed = Number.parseInt(rawId.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setInspectorError('Enter a valid positive MyAnimeList ID (e.g. 62547).');
      return;
    }

    setMalInput(String(parsed));
    setInspectorLoading(true);
    setInspectorError(null);

    // First try local/Express raw diff endpoint if running with backend
    try {
      const resp = await fetch('/api/preview-entry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ malId: parsed }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        const payload = (await resp.json()) as EntryPreviewResult;
        const ov = overrides[String(parsed)];
        if (ov) {
          payload.cleaned_entry = {
            ...payload.cleaned_entry,
            themoviedb_id: ov.themoviedb_id,
            ...(ov.tmdb_season !== undefined ? { tmdb_season: ov.tmdb_season } : {}),
            ...(ov.episode_offset !== undefined ? { episode_offset: ov.episode_offset } : {}),
          };
          payload.has_locked_tmdb = true;
        }
        setInspectorResult(payload);
        setInspectorLoading(false);
        return;
      }
    } catch {
      // Static GitHub Pages fallback below
    }

    // Static GitHub Pages fallback: read directly from loaded gzipped dataset
    const localEntry = entries.find((item) => item.mal_id === parsed);
    if (!localEntry) {
      setInspectorResult(null);
      setInspectorError(`MAL ID ${parsed} was not found in anime_merged.json.gz.`);
      setInspectorLoading(false);
      return;
    }

    const ov = overrides[String(parsed)];
    const mergedEntry: Record<string, unknown> = ov
      ? {
          ...localEntry,
          themoviedb_id: ov.themoviedb_id,
          ...(ov.tmdb_season !== undefined ? { tmdb_season: ov.tmdb_season } : {}),
          ...(ov.episode_offset !== undefined ? { episode_offset: ov.episode_offset } : {}),
        }
      : { ...localEntry };

    const keptKeys = Object.keys(mergedEntry);
    setInspectorResult({
      mal_id: parsed,
      title:
        localEntry.title_english || localEntry.title_romaji || `Anime #${parsed}`,
      has_locked_tmdb: Boolean(mergedEntry.themoviedb_id),
      raw_field_count: keptKeys.length + (stats?.stripped_fields?.length || 17),
      kept_field_count: keptKeys.length,
      removed_fields: stats?.stripped_fields || [],
      cleaned_entry: mergedEntry,
    });
    setInspectorLoading(false);
  };

  const handleInspectFromEditor = (malId: number) => {
    runLiveLookup(String(malId));
    document.getElementById('tester')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-sm sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-semibold tracking-tight text-zinc-50 whitespace-nowrap shrink-0"
          >
            Clix TMDB Merger
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <a href="#editor" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              TMDB Editor
            </a>
            <a href="#tester" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              JSON Inspector
            </a>
            <a href="#files" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Repo Files
            </a>
            <a href="#setup" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              GitHub Setup
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-500 text-zinc-950 rounded-lg hover:bg-emerald-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Repo ZIP
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="max-w-7xl mx-auto px-6 py-12 space-y-16">
        {/* Hero */}
        <section className="max-w-3xl space-y-4">
          <p className="text-xs font-medium text-emerald-400 tracking-wide">
            GitHub Pages Static Console · Immutable TMDB IDs · Curated Manual Overrides
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50 [text-wrap:balance]">
            Anime Merged Catalog &amp; Manual TMDB Override Console
          </h1>
          <p className="text-base text-zinc-400 leading-relaxed">
            Browse all 31,000+ entries directly in the browser, manually assign missing TMDB IDs via URL or ID
            lookup, export <span className="font-mono text-zinc-200">data/overrides.json</span> straight to GitHub,
            and keep daily automated TMDB syncs permanently locked.
          </p>
        </section>

        {/* 01. Live Browser Dataset Explorer & Manual TMDB Override Editor */}
        <ManualTmdbEditor
          entries={entries}
          loading={datasetLoading}
          loadError={datasetError}
          stats={stats}
          overrides={overrides}
          repoSlug={repoSlug}
          onRepoSlugChange={handleRepoSlugChange}
          onSaveOverride={handleSaveOverride}
          onDeleteOverride={handleDeleteOverride}
          onResetDrafts={handleResetDrafts}
          onReloadDataset={loadCatalogData}
          onInspectEntry={handleInspectFromEditor}
        />

        {/* 02. Clean JSON Inspector */}
        <section id="tester" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">02. Clean Entry &amp; Field Strip Inspector</h2>
            <p className="text-sm text-zinc-400">
              Inspect the exact cleaned JSON output and stripped fields for any MyAnimeList ID.
            </p>
          </div>

          <div className="border border-zinc-800 rounded-xl bg-zinc-900/30 p-6 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center gap-4 justify-between">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runLiveLookup(malInput);
                }}
                className="flex items-center gap-3 w-full md:max-w-md"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="number"
                    min={1}
                    value={malInput}
                    onChange={(e) => setMalInput(e.target.value)}
                    placeholder="Enter MAL ID (e.g. 62547)"
                    aria-label="MyAnimeList ID"
                    className="w-full pl-9 pr-3 py-2 text-sm font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={inspectorLoading}
                  className="px-4 py-2 text-sm font-medium bg-zinc-100 text-zinc-950 rounded-lg hover:bg-zinc-200 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {inspectorLoading ? 'Loading...' : 'Inspect Entry'}
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                {PRESET_ANIME.map((preset) => (
                  <button
                    key={preset.malId}
                    type="button"
                    onClick={() => runLiveLookup(String(preset.malId))}
                    className="px-2.5 py-1.5 text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {preset.malId} · {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {inspectorError && (
              <div className="p-4 border border-red-900/60 bg-red-950/30 rounded-lg text-sm text-red-300">
                {inspectorError}
              </div>
            )}

            {inspectorLoading && (
              <div className="h-44 bg-zinc-900 rounded-lg border border-zinc-800 animate-pulse" />
            )}

            {!inspectorLoading && !inspectorError && !inspectorResult && (
              <div className="p-8 border border-dashed border-zinc-800 rounded-lg text-center space-y-2">
                <Database className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-sm text-zinc-300 font-medium">Pick an anime preset or enter any MAL ID</p>
                <p className="text-xs text-zinc-500">
                  Shows removed duplicate/bloated keys, TMDB lock state, and the exact cleaned JSON output.
                </p>
              </div>
            )}

            {!inspectorLoading && inspectorResult && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="text-xs text-zinc-400 font-mono tabular-nums">
                      MAL #{inspectorResult.mal_id} · Kept {inspectorResult.kept_field_count}/
                      {inspectorResult.raw_field_count} fields ·{' '}
                      {inspectorResult.has_locked_tmdb ? 'TMDB Covered' : 'Eligible for TMDB Fill'}
                    </div>
                    <h3 className="text-lg font-semibold text-zinc-50">{inspectorResult.title}</h3>
                  </div>
                </div>

                {inspectorResult.removed_fields.length > 0 && (
                  <div className="p-3 border border-zinc-800 rounded-lg bg-zinc-950/60 text-xs font-mono text-zinc-400">
                    Stripped fields: {inspectorResult.removed_fields.join(', ')}
                  </div>
                )}

                <div className="overflow-auto max-h-80 p-4 border border-emerald-900/50 rounded-lg bg-zinc-950">
                  <pre className="text-xs font-mono leading-relaxed text-zinc-200 whitespace-pre">
                    {JSON.stringify(inspectorResult.cleaned_entry, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 03. Repository File Explorer */}
        <section id="files" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-zinc-50">03. Repository Files</h2>
              <p className="text-sm text-zinc-400">
                Includes both the daily TMDB sync Python pipeline and the GitHub Pages static deployment workflow.
              </p>
            </div>
            <div className="text-xs font-mono text-zinc-400 tabular-nums">
              {REPO_FILES.length} repository files · root/
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 border border-zinc-800 rounded-xl overflow-hidden bg-zinc-900/30">
            <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-zinc-800 divide-y divide-zinc-800/70">
              {REPO_FILES.map((file) => {
                const active = selectedFile.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFile(file)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer flex items-start gap-3 ${
                      active ? 'bg-zinc-800/70 text-zinc-50' : 'hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <FileCode2
                      className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-mono font-medium truncate">{file.path}</div>
                      <div className="text-xs text-zinc-500 line-clamp-2">{file.summary}</div>
                    </div>
                  </button>
                );
              })}
            </aside>

            <div className="lg:col-span-8 flex flex-col min-w-0">
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-4 bg-zinc-900/60">
                <div className="flex items-center gap-2 text-xs text-zinc-300 font-mono truncate">
                  <FolderGit2 className="w-4 h-4 text-zinc-500 shrink-0" />
                  <span className="truncate">{selectedFile.path}</span>
                  <span className="text-zinc-600" aria-hidden="true">·</span>
                  <span className="text-zinc-500 font-sans">{selectedFile.language}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyFile(selectedFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-200 bg-zinc-800 hover:bg-zinc-700 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedPath === selectedFile.path ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy File
                    </>
                  )}
                </button>
              </div>

              <div className="overflow-auto max-h-[520px] p-4 bg-zinc-950/80">
                <pre className="text-xs font-mono leading-relaxed text-zinc-300 whitespace-pre">
                  {selectedFile.content || '# Empty placeholder file (.gitkeep)'}
                </pre>
              </div>
            </div>
          </div>
        </section>

        {/* 04. GitHub & Pages Setup Guide */}
        <section id="setup" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">04. GitHub &amp; Pages Deployment Setup</h2>
            <p className="text-sm text-zinc-400">
              Deploy this editor UI to GitHub Pages while running daily automated TMDB ID fills via GitHub Actions.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">1. Enable GitHub Pages (GitHub Actions)</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                In GitHub <span className="text-zinc-200">Settings · Pages · Build and deployment</span>, set Source to{' '}
                <span className="text-zinc-200 font-medium">GitHub Actions</span>. Pushing to{' '}
                <span className="font-mono text-zinc-300">main</span> automatically builds and deploys this UI via{' '}
                <span className="font-mono text-zinc-300">deploy-pages.yml</span>.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">2. Add Free TMDB_API_KEY Secret</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                In GitHub <span className="text-zinc-200">Settings · Secrets and variables · Actions</span>, add{' '}
                <span className="font-mono text-zinc-200">TMDB_API_KEY</span> from{' '}
                <span className="text-zinc-200">themoviedb.org/settings/api</span> to enable deterministic `/find` + strict search.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">3. Enable Workflow Write Permissions</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Under <span className="text-zinc-200">Settings · Actions · General</span>, select{' '}
                <span className="text-zinc-200">Read and write permissions</span> so the daily action commits{' '}
                <span className="font-mono text-zinc-300">data/anime_merged.json.gz</span> and{' '}
                <span className="font-mono text-zinc-300">data/stats.json</span>.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">4. Manual Overrides + Daily Sync</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Assign any missing TMDB ID in the editor above, click{' '}
                <span className="text-zinc-200 font-medium">Copy overrides.json</span> +{' '}
                <span className="text-zinc-200 font-medium">Commit on GitHub</span>, and every future{' '}
                <span className="font-mono text-zinc-300">03:30 UTC</span> sync preserves your curated IDs.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
