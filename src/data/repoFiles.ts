import readmeContent from '../../README.md?raw';
import gitignoreContent from '../../.gitignore?raw';
import workflowContent from '../../.github/workflows/fill-tmdb-ids.yml?raw';
import pagesWorkflowContent from '../../.github/workflows/deploy-pages.yml?raw';
import pythonScriptContent from '../../scripts/fill_tmdb_ids.py?raw';
import overridesContent from '../../data/overrides.json?raw';
import gitkeepContent from '../../data/.gitkeep?raw';

export interface RepoFileItem {
  path: string;
  label: string;
  language: string;
  summary: string;
  content: string;
}

export const REPO_FILES: RepoFileItem[] = [
  {
    path: '.github/workflows/fill-tmdb-ids.yml',
    label: 'fill-tmdb-ids.yml',
    language: 'YAML',
    summary: 'Daily 03:30 UTC cron workflow that cleans anime_merged.json & fills missing TMDB IDs',
    content: workflowContent,
  },
  {
    path: '.github/workflows/deploy-pages.yml',
    label: 'deploy-pages.yml',
    language: 'YAML',
    summary: 'Builds static Vite console + dataset artifacts and deploys directly to GitHub Pages',
    content: pagesWorkflowContent,
  },
  {
    path: 'scripts/fill_tmdb_ids.py',
    label: 'fill_tmdb_ids.py',
    language: 'Python',
    summary: 'Immutable TMDB locks + Overrides, Fribb, AniBridge, Wikidata (MAL+AniList), Relations & strict TMDB search',
    content: pythonScriptContent,
  },
  {
    path: 'data/overrides.json',
    label: 'overrides.json',
    language: 'JSON',
    summary: 'Curated manual TMDB ID overrides keyed by MAL ID (applied with highest precedence)',
    content: overridesContent,
  },
  {
    path: 'README.md',
    label: 'README.md',
    language: 'Markdown',
    summary: 'TMDB backfill pipeline docs, stripped bloat fields list, and GitHub Actions setup',
    content: readmeContent,
  },
  {
    path: '.gitignore',
    label: '.gitignore',
    language: 'Text',
    summary: 'Ignores cache directories, node_modules, dist, and temporary JSON files',
    content: gitignoreContent,
  },
  {
    path: 'data/.gitkeep',
    label: 'data/.gitkeep',
    language: 'Text',
    summary: 'Output directory for anime_merged.json, anime_merged.json.gz, and stats.json',
    content: gitkeepContent,
  },
];
