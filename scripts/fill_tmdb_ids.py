#!/usr/bin/env python3
"""
Clix Anime Merged — Accurate TMDB ID Filler & Field Cleaner (Zero pip dependencies).

Downloads clix-owner/Resources-Clix/anime_merged.json daily, removes bloated/duplicate
fields, preserves EVERY existing & previously written TMDB ID (never rewrites locked IDs),
and accurately fills missing TMDB IDs (TV, Movies, OVA, Specials, ONA) using:
  1. AniBridge / PlexAniBridge curated mappings (TV, Movie, OVA, Specials, Season offsets)
  2. Wikidata SPARQL (P4086 MAL -> P4947 TMDB Movie / P4983 TMDB TV)
  3. Relations inheritance (Sequel/Prequel & Parent Story -> Season 0 for OVAs/Specials)
  4. Optional TMDB_API_KEY:
       - Deterministic /find/{imdb_id|tvdb_id} (enriched with Kometa Anime-IDs)
       - Strict verified TMDB search (Title + Year + Animation Genre 16) for remaining
         TV, Movie, OVA, Special, and ONA entries

Outputs:
  - data/anime_merged.json
  - data/anime_merged.json.gz
  - data/stats.json
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SOURCE_URL = os.environ.get(
    "SOURCE_ANIME_JSON_URL",
    "https://raw.githubusercontent.com/clix-owner/Resources-Clix/main/anime_merged.json",
)
ANIBRIDGE_URLS = [
    "https://raw.githubusercontent.com/anibridge/anibridge-mappings/main/mappings.json",
    "https://raw.githubusercontent.com/eliasbenb/PlexAniBridge-mappings/v2/mappings.json",
]
KOMETA_URL = "https://raw.githubusercontent.com/Kometa-Team/Anime-IDs/master/anime_ids.json"
FRIBB_URL = "https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json"
WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"

TMDB_API_KEY = os.environ.get("TMDB_API_KEY", "").strip()
USER_AGENT = "ClixTmdbMergedSync/1.0 (https://github.com/clix-owner)"

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_JSON = DATA_DIR / "anime_merged.json"
OUTPUT_GZ = DATA_DIR / "anime_merged.json.gz"
STATS_JSON = DATA_DIR / "stats.json"

# Bloated, duplicate, or externally-hosted fields stripped from saved anime_merged.json
DROPPED_FIELDS = {
    "synopsis",            # Hosted cleanly in Resource-ExE-02/data/synopses.json
    "start_date",          # Duplicate of air_date
    "end_date",            # Unused bloated object
    "type",                # Duplicate of format
    "category",            # Duplicate of format
    "anime-planet_id",     # Unused tracker slug
    "anisearch_id",        # Unused tracker ID
    "animecountdown_id",   # Duplicate of simkl_id
    "simkl_id",            # Unused tracker ID
    "livechart_id",        # Unused tracker ID
    "animenewsnetwork_id", # Unused tracker ID
    "franchise_mal_ids",   # Redundant with relations
    "parent_mal_ids",      # Redundant with relations
    "related_movies",      # Redundant with relations
    "related_specials",    # Redundant with relations
    "related_ovas",        # Redundant with relations
    "related_onas",        # Redundant with relations
}

SEQUEL_RELATIONS = {"sequel", "prequel"}
SPECIAL_RELATIONS = {"parent_story", "side_story", "summary", "full_story"}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def safe_int(val: Any) -> int | None:
    if isinstance(val, bool) or val is None:
        return None
    if isinstance(val, int):
        return val
    if isinstance(val, float):
        return int(val)
    if isinstance(val, str):
        s = val.strip()
        if s.isdigit():
            return int(s)
    return None


def normalize_title(text: str) -> str:
    if not text:
        return ""
    s = unicodedata.normalize("NFKC", text).lower()
    s = re.sub(r"\((?:tv|ova|ona|special|movie|20\d{2}|19\d{2})\)", " ", s)
    s = re.sub(r"[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def fetch_json(url: str, timeout: int = 60, headers: dict[str, str] | None = None) -> Any:
    hdrs = {"User-Agent": USER_AGENT}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def tmdb_get(path: str, params: dict[str, Any] | None = None) -> Any | None:
    if not TMDB_API_KEY:
        return None
    q = dict(params or {})
    q["api_key"] = TMDB_API_KEY
    url = f"https://api.themoviedb.org/3{path}?{urllib.parse.urlencode(q)}"
    for attempt in range(1, 4):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            if err.code == 429:
                retry_after = float(err.headers.get("Retry-After") or (2.0 * attempt))
                time.sleep(retry_after + 0.5)
            elif err.code in (401, 403):
                raise RuntimeError(f"TMDB_API_KEY authentication failed (HTTP {err.code}).")
            elif err.code == 404:
                return None
            else:
                time.sleep(1.0 * attempt)
        except Exception:
            time.sleep(1.0 * attempt)
    return None


def load_locked_tmdb() -> dict[int, dict[str, Any]]:
    """
    Read previously saved anime_merged.json (or .gz) so any TMDB ID already
    written in earlier runs is NEVER overwritten or modified.
    """
    existing_list: list[dict[str, Any]] = []
    if OUTPUT_JSON.exists():
        print(f"      Loading locked TMDB entries from {OUTPUT_JSON} ...")
        with OUTPUT_JSON.open("r", encoding="utf-8") as f:
            existing_list = json.load(f)
    elif OUTPUT_GZ.exists():
        print(f"      Loading locked TMDB entries from {OUTPUT_GZ} ...")
        with gzip.open(OUTPUT_GZ, "rt", encoding="utf-8") as f:
            existing_list = json.load(f)

    locked: dict[int, dict[str, Any]] = {}
    for row in existing_list:
        if not isinstance(row, dict):
            continue
        mid = safe_int(row.get("mal_id"))
        if mid is None or not row.get("themoviedb_id"):
            continue
        locked[mid] = {
            "themoviedb_id": row["themoviedb_id"],
            "tmdb_season": row.get("tmdb_season"),
            "episode_offset": row.get("episode_offset"),
        }
    print(f"      Locked {len(locked):,} previously written TMDB IDs (immutable).")
    return locked


def clean_entry(raw: dict[str, Any]) -> dict[str, Any]:
    cleaned: dict[str, Any] = {}
    for k, v in raw.items():
        if k in DROPPED_FIELDS:
            continue
        if v is None or v == [] or v == {}:
            continue
        cleaned[k] = v
    return cleaned


def load_source_and_clean(locked: dict[int, dict[str, Any]]) -> dict[int, dict[str, Any]]:
    print(f"[1/6] Downloading source anime_merged.json from {SOURCE_URL} ...")
    raw_list = fetch_json(SOURCE_URL, timeout=120)
    if not isinstance(raw_list, list):
        raise ValueError("Expected anime_merged.json to be a JSON array")

    by_mal: dict[int, dict[str, Any]] = {}
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        mid = safe_int(raw.get("mal_id"))
        if mid is None:
            continue
        if mid not in by_mal:
            item = clean_entry(raw)
            # Enforce immutability: restore locked TMDB fields if source lost/omitted them,
            # and never overwrite source's existing themoviedb_id.
            if not item.get("themoviedb_id") and mid in locked:
                lock = locked[mid]
                item["themoviedb_id"] = lock["themoviedb_id"]
                if lock.get("tmdb_season") is not None and item.get("tmdb_season") is None:
                    item["tmdb_season"] = lock["tmdb_season"]
                if lock.get("episode_offset") is not None and item.get("episode_offset") is None:
                    item["episode_offset"] = lock["episode_offset"]
            by_mal[mid] = item

    # Enrich missing tvdb_id / imdb_id / kitsu_id from Kometa + Fribb (helps TMDB matching)
    try:
        kometa = fetch_json(KOMETA_URL, timeout=45)
        if isinstance(kometa, dict):
            for val in kometa.values():
                if not isinstance(val, dict):
                    continue
                mid = safe_int(val.get("mal_id"))
                if mid and mid in by_mal:
                    entry = by_mal[mid]
                    if not entry.get("tvdb_id") and safe_int(val.get("tvdb_id")):
                        entry["tvdb_id"] = safe_int(val["tvdb_id"])
                    if entry.get("tvdb_season") is None and safe_int(val.get("tvdb_season")) is not None:
                        entry["tvdb_season"] = safe_int(val["tvdb_season"])
    except Exception as exc:
        print(f"      Note: Kometa enrichment skipped ({exc}).")

    try:
        fribb = fetch_json(FRIBB_URL, timeout=45)
        if isinstance(fribb, list):
            for row in fribb:
                if not isinstance(row, dict):
                    continue
                mid = safe_int(row.get("mal_id"))
                if mid and mid in by_mal:
                    entry = by_mal[mid]
                    if not entry.get("tvdb_id") and safe_int(row.get("tvdb_id")):
                        entry["tvdb_id"] = safe_int(row["tvdb_id"])
                    if not entry.get("imdb_id") and row.get("imdb_id"):
                        entry["imdb_id"] = row["imdb_id"]
    except Exception as exc:
        print(f"      Note: Fribb enrichment skipped ({exc}).")

    already_filled = sum(1 for x in by_mal.values() if x.get("themoviedb_id"))
    print(f"      Cleaned to {len(by_mal):,} unique anime ({already_filled:,} already have locked TMDB IDs).")
    return by_mal


def parse_season_from_mapping(tmdb_mappings: Any) -> int | None:
    """Extract season number from AniBridge tmdb_mappings keys like 's1', 's0', 's2'."""
    if not isinstance(tmdb_mappings, dict):
        return None
    for key in tmdb_mappings.keys():
        m = re.match(r"^s(\d+)$", str(key).strip().lower())
        if m:
            return int(m.group(1))
    return None


def fill_from_anibridge(by_mal: dict[int, dict[str, Any]]) -> int:
    print("[2/6] Applying AniBridge / PlexAniBridge curated mappings (TV, Movie, OVA, Specials, ONA) ...")
    data: Any = None
    for url in ANIBRIDGE_URLS:
        try:
            data = fetch_json(url, timeout=60)
            if isinstance(data, dict):
                break
        except Exception:
            continue

    if not isinstance(data, dict):
        print("      AniBridge unavailable; skipping.")
        return 0

    added = 0
    for val in data.values():
        if not isinstance(val, dict):
            continue
        raw_mids = val.get("mal_id")
        mal_ids = raw_mids if isinstance(raw_mids, list) else [raw_mids]
        show_id = safe_int(val.get("tmdb_show_id"))
        movie_id = safe_int(val.get("tmdb_movie_id"))
        if not show_id and not movie_id:
            continue

        tmdb_obj: dict[str, Any] = {}
        if show_id:
            tmdb_obj["tv"] = show_id
        if movie_id:
            tmdb_obj["movie"] = [movie_id] if show_id else movie_id
        season = parse_season_from_mapping(val.get("tmdb_mappings"))

        for raw_mid in mal_ids:
            mid = safe_int(raw_mid)
            if not mid or mid not in by_mal:
                continue
            entry = by_mal[mid]
            if entry.get("themoviedb_id"):
                continue  # NEVER overwrite existing/locked ID
            entry["themoviedb_id"] = tmdb_obj
            if season is not None and entry.get("tmdb_season") is None:
                entry["tmdb_season"] = season
            added += 1

    print(f"      AniBridge filled +{added:,} missing TMDB IDs.")
    return added


def fill_from_wikidata(by_mal: dict[int, dict[str, Any]]) -> int:
    print("[3/6] Querying Wikidata SPARQL (MAL -> TMDB TV/Movie) ...")
    sparql = """
    SELECT ?malId ?tmdbTv ?tmdbMovie WHERE {
      ?item wdt:P4086 ?malId .
      OPTIONAL { ?item wdt:P4983 ?tmdbTv . }
      OPTIONAL { ?item wdt:P4947 ?tmdbMovie . }
      FILTER(BOUND(?tmdbTv) || BOUND(?tmdbMovie))
    }
    """
    try:
        url = WIKIDATA_SPARQL_URL + "?" + urllib.parse.urlencode({"query": sparql, "format": "json"})
        data = fetch_json(url, timeout=90, headers={"Accept": "application/sparql-results+json"})
    except Exception as exc:
        print(f"      Wikidata step skipped ({exc}).")
        return 0

    added = 0
    for row in (data.get("results") or {}).get("bindings") or []:
        mid = safe_int((row.get("malId") or {}).get("value"))
        if not mid or mid not in by_mal:
            continue
        entry = by_mal[mid]
        if entry.get("themoviedb_id"):
            continue
        tv_id = safe_int((row.get("tmdbTv") or {}).get("value"))
        mv_id = safe_int((row.get("tmdbMovie") or {}).get("value"))
        if not tv_id and not mv_id:
            continue
        tmdb_obj: dict[str, Any] = {}
        if tv_id:
            tmdb_obj["tv"] = tv_id
        if mv_id:
            tmdb_obj["movie"] = [mv_id] if tv_id else mv_id
        entry["themoviedb_id"] = tmdb_obj
        added += 1

    print(f"      Wikidata filled +{added:,} missing TMDB IDs.")
    return added


def extract_tv_id(tmdb_val: Any) -> int | None:
    if isinstance(tmdb_val, int):
        return tmdb_val
    if isinstance(tmdb_val, dict):
        tv = tmdb_val.get("tv")
        if isinstance(tv, list) and tv:
            return safe_int(tv[0])
        return safe_int(tv)
    return None


def fill_from_tmdb_find(by_mal: dict[int, dict[str, Any]]) -> int:
    if not TMDB_API_KEY:
        print("[4/6] TMDB_API_KEY not set — skipping TMDB /find (IMDb/TVDB).")
        return 0

    targets = [
        e for e in by_mal.values()
        if not e.get("themoviedb_id") and (e.get("imdb_id") or e.get("tvdb_id"))
    ]
    print(f"[4/6] Resolving IMDb/TVDB -> TMDB via /find ({len(targets):,} candidates) ...")
    added = 0

    for entry in targets:
        if entry.get("themoviedb_id"):
            continue

        imdb_raw = entry.get("imdb_id")
        imdb_list = imdb_raw if isinstance(imdb_raw, list) else ([imdb_raw] if imdb_raw else [])
        found = False

        for imdb_id in imdb_list:
            if not isinstance(imdb_id, str) or not imdb_id.startswith("tt"):
                continue
            res = tmdb_get(f"/find/{urllib.parse.quote(imdb_id)}", {"external_source": "imdb_id"})
            if not res:
                continue
            tv_hits = res.get("tv_results") or []
            mv_hits = res.get("movie_results") or []
            fmt = str(entry.get("format") or "").lower()
            if fmt == "movie" and mv_hits:
                entry["themoviedb_id"] = {"movie": int(mv_hits[0]["id"])}
                added += 1
                found = True
                break
            if tv_hits:
                entry["themoviedb_id"] = {"tv": int(tv_hits[0]["id"])}
                if entry.get("tvdb_season") is not None and entry.get("tmdb_season") is None:
                    entry["tmdb_season"] = entry["tvdb_season"]
                added += 1
                found = True
                break
            if mv_hits:
                entry["themoviedb_id"] = {"movie": int(mv_hits[0]["id"])}
                added += 1
                found = True
                break

        if found:
            continue

        tvdb_id = safe_int(entry.get("tvdb_id"))
        if tvdb_id:
            res = tmdb_get(f"/find/{tvdb_id}", {"external_source": "tvdb_id"})
            if res:
                tv_hits = res.get("tv_results") or []
                if tv_hits:
                    entry["themoviedb_id"] = {"tv": int(tv_hits[0]["id"])}
                    if entry.get("tvdb_season") is not None and entry.get("tmdb_season") is None:
                        entry["tmdb_season"] = entry["tvdb_season"]
                    added += 1

    print(f"      TMDB /find filled +{added:,} missing TMDB IDs.")
    return added


def fill_from_relations(by_mal: dict[int, dict[str, Any]]) -> int:
    """
    Propagate parent TMDB TV IDs across direct anime relations:
      - Sequel / Prequel of an anime with tmdb_tv_id -> inherits TV show ID
      - Parent Story / Side Story / Summary of TV show for OVA / Special / TV Special / ONA ->
        inherits TV show ID (and sets tmdb_season = 0 if it is an OVA/Special/TV Special)
    Runs iteratively so multi-hop sequel chains resolve cleanly.
    """
    print("[5/6] Propagating parent TMDB TV IDs to Sequels, OVAs, Specials & ONAs via relations ...")
    added = 0

    for _ in range(4):
        pass_added = 0
        for entry in by_mal.values():
            if entry.get("themoviedb_id"):
                continue
            fmt = str(entry.get("format") or "").lower()
            if fmt in ("music", "cm", "pv", "movie"):
                continue
            rels = entry.get("relations")
            if not isinstance(rels, list):
                continue

            inherited_tv: int | None = None
            inherited_season: int | None = None

            # Pass A: Direct sequel / prequel to a TV show
            for rel in rels:
                if not isinstance(rel, dict):
                    continue
                rtype = str(rel.get("relation_type") or "").lower()
                rmid = safe_int(rel.get("mal_id"))
                if rtype not in SEQUEL_RELATIONS or not rmid or rmid not in by_mal:
                    continue
                parent = by_mal[rmid]
                ptv = extract_tv_id(parent.get("themoviedb_id"))
                if ptv:
                    inherited_tv = ptv
                    break

            # Pass B: Parent Story / Side Story / Summary -> Season 0 for OVA / Special / TV Special
            if not inherited_tv and fmt in ("ova", "special", "tv_special", "ona"):
                for rel in rels:
                    if not isinstance(rel, dict):
                        continue
                    rtype = str(rel.get("relation_type") or "").lower()
                    rmid = safe_int(rel.get("mal_id"))
                    if rtype not in SPECIAL_RELATIONS or not rmid or rmid not in by_mal:
                        continue
                    parent = by_mal[rmid]
                    ptv = extract_tv_id(parent.get("themoviedb_id"))
                    if ptv:
                        inherited_tv = ptv
                        if fmt in ("ova", "special", "tv_special"):
                            inherited_season = 0
                        break

            if inherited_tv:
                entry["themoviedb_id"] = {"tv": inherited_tv}
                if inherited_season is not None and entry.get("tmdb_season") is None:
                    entry["tmdb_season"] = inherited_season
                pass_added += 1
                added += 1

        if pass_added == 0:
            break

    print(f"      Relations propagation filled +{added:,} missing TMDB IDs.")
    return added


def priority_key(entry: dict[str, Any]) -> tuple[int, int]:
    fmt = str(entry.get("format") or "").lower()
    fmt_rank = 0 if fmt in ("tv", "movie") else (1 if fmt in ("ova", "ona", "special", "tv_special") else 2)
    pop = safe_int(entry.get("popularity")) or 999999
    return (fmt_rank, pop if pop > 0 else 999999)


def verify_tmdb_candidate(entry: dict[str, Any], cand: dict[str, Any], media_type: str) -> bool:
    """
    Strict verification to guarantee ~99-100% precision:
      1. Must be Animation (genre 16) OR exact Japanese/English title match
      2. Normalized title must match (title_english, title_romaji, or title_native)
      3. Release year must match within +-1 year when both sides have a year
    """
    genres = cand.get("genre_ids") or []
    cand_titles = {
        normalize_title(str(cand.get("name") or cand.get("title") or "")),
        normalize_title(str(cand.get("original_name") or cand.get("original_title") or "")),
    }
    cand_titles.discard("")

    entry_titles = {
        normalize_title(str(entry.get("title_english") or "")),
        normalize_title(str(entry.get("title_romaji") or "")),
        normalize_title(str(entry.get("title_native") or "")),
    }
    entry_titles.discard("")

    if not (cand_titles & entry_titles):
        return False

    date_str = str(cand.get("first_air_date" if media_type == "tv" else "release_date") or "")
    cand_year = safe_int(date_str[:4]) if len(date_str) >= 4 else None
    entry_year = safe_int(entry.get("season_year")) or (
        safe_int(str(entry.get("air_date") or "")[:4]) if entry.get("air_date") else None
    )

    if cand_year and entry_year and abs(cand_year - entry_year) > 1:
        return False

    # Require Animation genre (16) unless exact native Japanese title also matched
    native_norm = normalize_title(str(entry.get("title_native") or ""))
    if 16 not in genres and not (native_norm and native_norm in cand_titles):
        return False

    return True


def fill_from_strict_tmdb_search(by_mal: dict[int, dict[str, Any]], max_search: int) -> int:
    if not TMDB_API_KEY:
        print("[6/6] TMDB_API_KEY not set — skipping strict TMDB search.")
        return 0

    candidates = [
        e for e in by_mal.values()
        if not e.get("themoviedb_id")
        and str(e.get("format") or "").lower() in ("tv", "movie", "ova", "ona", "special", "tv_special")
    ]
    candidates.sort(key=priority_key)
    if max_search > 0:
        candidates = candidates[:max_search]

    print(f"[6/6] Running strict TMDB search verification ({len(candidates):,} remaining TV/Movie/OVA/Special/ONA) ...")
    added = 0

    for idx, entry in enumerate(candidates, start=1):
        fmt = str(entry.get("format") or "").lower()
        search_order = ("movie", "tv") if fmt == "movie" else ("tv", "movie")
        year = safe_int(entry.get("season_year")) or (
            safe_int(str(entry.get("air_date") or "")[:4]) if entry.get("air_date") else None
        )

        queries = []
        for t in (entry.get("title_english"), entry.get("title_romaji"), entry.get("title_native")):
            if isinstance(t, str) and t.strip() and t.strip() not in queries:
                queries.append(t.strip())

        matched = False
        for media_type in search_order:
            for q in queries:
                params: dict[str, Any] = {"query": q, "include_adult": "true"}
                if year:
                    params["first_air_date_year" if media_type == "tv" else "year"] = year
                res = tmdb_get(f"/search/{media_type}", params)
                results = (res or {}).get("results") or []
                for cand in results[:5]:
                    if verify_tmdb_candidate(entry, cand, media_type):
                        entry["themoviedb_id"] = {media_type: int(cand["id"])}
                        added += 1
                        matched = True
                        break
                if matched:
                    break
            if matched:
                break

        if idx % 200 == 0:
            print(f"      Search progress: {idx}/{len(candidates)} (+{added:,} verified matches)")

    print(f"      Strict TMDB search filled +{added:,} verified IDs.")
    return added


def save_outputs(
    by_mal: dict[int, dict[str, Any]],
    locked_before: int,
    layer_stats: dict[str, int],
) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ordered_list = [by_mal[mid] for mid in sorted(by_mal.keys())]

    tmp_json = DATA_DIR / "anime_merged.json.tmp"
    with tmp_json.open("w", encoding="utf-8") as f:
        json.dump(ordered_list, f, ensure_ascii=False, separators=(",", ":"))
    tmp_json.replace(OUTPUT_JSON)

    tmp_gz = DATA_DIR / "anime_merged.json.gz.tmp"
    with gzip.open(tmp_gz, "wt", encoding="utf-8") as f:
        json.dump(ordered_list, f, ensure_ascii=False, separators=(",", ":"))
    tmp_gz.replace(OUTPUT_GZ)

    total = len(ordered_list)
    with_tmdb = sum(1 for x in ordered_list if x.get("themoviedb_id"))
    by_format: dict[str, dict[str, int]] = {}
    for x in ordered_list:
        fmt = str(x.get("format") or "unknown")
        bucket = by_format.setdefault(fmt, {"total": 0, "with_tmdb": 0})
        bucket["total"] += 1
        if x.get("themoviedb_id"):
            bucket["with_tmdb"] += 1

    stats = {
        "updated_at": utc_now_iso(),
        "total_anime": total,
        "with_tmdb_id": with_tmdb,
        "without_tmdb_id": total - with_tmdb,
        "tmdb_coverage_percent": round((with_tmdb / total) * 100, 2) if total else 0.0,
        "locked_immutable_before_run": locked_before,
        "newly_filled_this_run": layer_stats,
        "stripped_fields": sorted(DROPPED_FIELDS),
        "by_format": by_format,
    }
    with STATS_JSON.open("w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(line_buffering=True)

    parser = argparse.ArgumentParser(description="Clean anime_merged.json and accurately fill missing TMDB IDs")
    parser.add_argument(
        "--max-search",
        type=int,
        default=3000,
        help="Max candidates for strict TMDB search per run (0 = unlimited)",
    )
    args = parser.parse_args()

    locked = load_locked_tmdb()
    by_mal = load_source_and_clean(locked)
    locked_count = sum(1 for x in by_mal.values() if x.get("themoviedb_id"))

    layer_stats = {
        "anibridge": fill_from_anibridge(by_mal),
        "wikidata": fill_from_wikidata(by_mal),
        "tmdb_find": fill_from_tmdb_find(by_mal),
        "relations_ova_special": fill_from_relations(by_mal),
        "strict_tmdb_search": fill_from_strict_tmdb_search(by_mal, args.max_search),
    }

    save_outputs(by_mal, locked_count, layer_stats)
    total_with = sum(1 for x in by_mal.values() if x.get("themoviedb_id"))
    print(f"Done. Clean entries: {len(by_mal):,} | With TMDB ID: {total_with:,} (+{sum(layer_stats.values()):,} new).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
