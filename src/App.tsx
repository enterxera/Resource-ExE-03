import { useState } from 'react';
import { Check, Copy, Database, Download, FileCode2, FolderGit2, Search } from 'lucide-react';
import { REPO_FILES, type RepoFileItem } from './data/repoFiles';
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
  { malId: 52991, label: 'Frieren' },
  { malId: 1, label: 'Cowboy Bebop' },
  { malId: 16498, label: 'Attack on Titan' },
  { malId: 56885, label: 'Frieren Specials (OVA)' },
  { malId: 21, label: 'One Piece' },
];

export default function App() {
  const [selectedFile, setSelectedFile] = useState<RepoFileItem>(REPO_FILES[0]);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [malInput, setMalInput] = useState<string>('52991');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<EntryPreviewResult | null>(null);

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
    const blob = buildZipBlob(
      REPO_FILES.map((file) => ({
        path: file.path,
        content: file.content,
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
      setError('Enter a valid positive MyAnimeList ID (e.g. 52991).');
      return;
    }

    setMalInput(String(parsed));
    setLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/preview-entry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ malId: parsed }),
      });
      const payload = (await resp.json()) as EntryPreviewResult & { error?: string };
      if (!resp.ok) {
        setResult(null);
        setError(payload.error || `Request failed (HTTP ${resp.status})`);
        return;
      }
      setResult(payload);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Failed to inspect entry.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-sm sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-lg font-semibold tracking-tight text-zinc-50 whitespace-nowrap shrink-0"
          >
            Clix TMDB Merger
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <a href="#files" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Repository Files
            </a>
            <a href="#tester" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Clean JSON Inspector
            </a>
            <a href="#setup" className="hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0">
              Setup Guide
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

      <main id="top" className="max-w-6xl mx-auto px-6 py-12 space-y-16">
        {/* Hero & Pipeline Summary */}
        <section className="space-y-8">
          <div className="max-w-3xl space-y-4">
            <p className="text-xs font-medium text-emerald-400 tracking-wide">
              Immutable TMDB IDs · Field Cleanup · TV / Movie / OVA / Special / ONA
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-zinc-50 [text-wrap:balance]">
              Clean Anime Merged &amp; TMDB ID Fill Repository
            </h1>
            <p className="text-base text-zinc-400 leading-relaxed">
              Pulls <span className="font-mono text-zinc-200">anime_merged.json</span> daily, strips 17 redundant or
              bloated fields (including <span className="font-mono text-zinc-200">synopsis</span> and duplicate tracker IDs),
              locks all existing &amp; previously written TMDB IDs so they are never overwritten, and fills missing IDs
              across AniBridge, Wikidata, IMDb/TVDB, Relations (Season 0 OVAs/Specials), and strict TMDB search.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 border border-zinc-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-zinc-800 bg-zinc-900/40">
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Clean Unique Catalog</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">31,223</div>
              <div className="text-xs text-zinc-500">Removes 1,658 orphan &amp; duplicate rows</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Immutable Lock</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">Zero Rewrites</div>
              <div className="text-xs text-zinc-500">Old &amp; written TMDB IDs never overwrite</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Fields Removed</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">17 Fields</div>
              <div className="text-xs text-zinc-500">Plus null/empty keys stripped</div>
            </div>
            <div className="p-5 space-y-1">
              <div className="text-xs text-zinc-400">Daily Auto-Sync</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-zinc-50">03:30 UTC</div>
              <div className="text-xs text-zinc-500">Commits .json &amp; .json.gz</div>
            </div>
          </div>
        </section>

        {/* Repository File Explorer */}
        <section id="files" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-zinc-50">01. Repository Files</h2>
              <p className="text-sm text-zinc-400">
                Zero external Python dependencies. Ready to push directly to your new GitHub repository.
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
                    <FileCode2 className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`} />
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

        {/* Live Clean JSON Inspector */}
        <section id="tester" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">02. Clean Entry &amp; Field Strip Inspector</h2>
            <p className="text-sm text-zinc-400">
              Inspect which bloated fields are removed and what clean JSON structure gets saved for any MAL ID.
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
                    placeholder="Enter MAL ID (e.g. 52991)"
                    aria-label="MyAnimeList ID"
                    className="w-full pl-9 pr-3 py-2 text-sm font-mono bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 text-sm font-medium bg-zinc-100 text-zinc-950 rounded-lg hover:bg-zinc-200 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {loading ? 'Loading...' : 'Inspect Entry'}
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

            {error && (
              <div className="p-4 border border-red-900/60 bg-red-950/30 rounded-lg text-sm text-red-300">
                {error}
              </div>
            )}

            {loading && <div className="h-44 bg-zinc-900 rounded-lg border border-zinc-800 animate-pulse" />}

            {!loading && !error && !result && (
              <div className="p-8 border border-dashed border-zinc-800 rounded-lg text-center space-y-2">
                <Database className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-sm text-zinc-300 font-medium">Pick an anime preset or enter any MAL ID</p>
                <p className="text-xs text-zinc-500">
                  Shows removed duplicate/bloated keys, TMDB lock state, and the exact cleaned JSON output.
                </p>
              </div>
            )}

            {!loading && result && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="text-xs text-zinc-400 font-mono tabular-nums">
                      MAL #{result.mal_id} · Kept {result.kept_field_count}/{result.raw_field_count} fields ·{' '}
                      {result.has_locked_tmdb ? 'TMDB Locked (Preserved)' : 'Eligible for TMDB Fill'}
                    </div>
                    <h3 className="text-lg font-semibold text-zinc-50">{result.title}</h3>
                  </div>
                </div>

                {result.removed_fields.length > 0 && (
                  <div className="p-3 border border-zinc-800 rounded-lg bg-zinc-950/60 text-xs font-mono text-zinc-400">
                    Removed: {result.removed_fields.join(', ')}
                  </div>
                )}

                <div className="overflow-auto max-h-80 p-4 border border-emerald-900/50 rounded-lg bg-zinc-950">
                  <pre className="text-xs font-mono leading-relaxed text-zinc-200 whitespace-pre">
                    {JSON.stringify(result.cleaned_entry, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* GitHub Setup Guide */}
        <section id="setup" className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-zinc-50">03. GitHub Repository Setup</h2>
            <p className="text-sm text-zinc-400">
              Push to a brand-new repository so your previous repos stay untouched.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">1. Push to a New GitHub Repo</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Push directly from here or click <span className="text-zinc-200 font-medium">Download Repo ZIP</span>{' '}
                and push to a new repo (e.g., <span className="font-mono text-zinc-200">Resource-ExE-03</span>).
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">2. Add Free TMDB_API_KEY Secret</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                In GitHub <span className="text-zinc-200">Settings · Secrets and variables · Actions</span>, add{' '}
                <span className="font-mono text-zinc-200">TMDB_API_KEY</span> from{' '}
                <span className="text-zinc-200">themoviedb.org/settings/api</span> to enable `/find` + strict search.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">3. Enable Workflow Write Permissions</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Under <span className="text-zinc-200">Settings · Actions · General</span>, select{' '}
                <span className="text-zinc-200">Read and write permissions</span> so the action commits{' '}
                <span className="font-mono text-zinc-300">data/anime_merged.json</span>.
              </p>
            </div>

            <div className="p-5 border border-zinc-800 rounded-xl bg-zinc-900/30 space-y-2">
              <div className="text-sm font-semibold text-zinc-100">4. Immutable Daily Auto-Updates</div>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Runs daily at <span className="font-mono text-zinc-300">03:30 UTC</span>. Previously saved TMDB IDs
                are permanently locked and never overwritten while new daily anime get filled automatically.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
