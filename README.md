# Clean Anime Merged & Accurate TMDB ID Fill

Automated daily repository that downloads [`clix-owner/Resources-Clix/anime_merged.json`](https://github.com/clix-owner/Resources-Clix), removes bloated/duplicate fields, **never overwrites existing or previously saved TMDB IDs**, and accurately fills missing TMDB IDs (including **TV, Movies, OVA, Specials, and ONA**).

## Accuracy & Immutability Guarantees

- **Zero Rewrites:** Existing `themoviedb_id` values from `Resources-Clix` and any TMDB IDs already written into `data/anime_merged.json` are locked and never overwritten on future daily runs.
- **Multi-Layer Resolution:**
  0. **Curated Overrides (`data/overrides.json`)** — manually verified MAL → TMDB overrides with highest precedence.
  1. **Fribb (`anime-lists`)** — direct MAL & AniList → TMDB/IMDb/TVDB mappings.
  2. **AniBridge (`anibridge-mappings`)** — curated TV/Movie/OVA/Specials + season mappings (MAL & AniList).
  3. **Wikidata SPARQL** — human-verified MAL (`P4086`) & AniList (`P8729`) → TMDB links.
  4. **IMDb / TVDB + Kometa → TMDB `/find`** *(with `TMDB_API_KEY`)* — deterministic external ID conversion.
  5. **Relations Propagation** — maps Sequels/Prequels, `Parent Story` (including aired mini-TV spin-offs), and single-parent `Other` relations → `tmdb_season: 0` for OVAs & Specials.
  6. **Strict TMDB Search** *(with `TMDB_API_KEY`)* — matches normalized titles (including Roman numerals `II`/`III`, `Part X`, `第X章`, and `title_synonyms`), year (`±1`) with no-year fallback, TMDB `/alternative_titles`, part-number guards, and Animation genre (`16`).

## Stripped Bloat & Duplicate Fields

Deduplicates to unique `mal_id` entries, drops `null`/empty keys, and removes:
`synopsis`, `start_date`, `end_date`, `type`, `category`, `anime-planet_id`, `anisearch_id`, `animecountdown_id`, `simkl_id`, `livechart_id`, `animenewsnetwork_id`, `franchise_mal_ids`, `parent_mal_ids`, `related_movies`, `related_specials`, `related_ovas`, `related_onas`.

## Setup on GitHub

1. Push this repository to a **new** GitHub repo (e.g., `Resource-ExE-03`).
2. *(Recommended)* Under **Settings → Secrets and variables → Actions**, add a free **`TMDB_API_KEY`** from [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api) to enable deterministic `/find` + strict search verification.
3. Under **Settings → Actions → General → Workflow permissions**, select **Read and write permissions**.
4. Run **Actions → Sync Clean Anime Merged & Fill TMDB IDs** (runs automatically every day at `03:30 UTC`).
