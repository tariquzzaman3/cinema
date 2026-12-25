#!/usr/bin/env python3
"""Discover one old-film candidate per scheduled run from Internet Archive.

This is discovery only. Internet Archive licence metadata is uploader-supplied
and is NOT legal proof. Nothing from this file is imported into the public
catalogue. A human must clear the exact edition, every track, territories,
source access, and exact file before adding it to movies.csv.
"""
import argparse
import json
import os
import re
import sys
import time
from datetime import date
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
STATE_DEFAULT = ROOT / "input" / "discovery-state.json"
QUEUE_DEFAULT = ROOT / "input" / "discovery-candidates.json"
SEARCH_URL = "https://archive.org/advancedsearch.php"
METADATA_URL = "https://archive.org/metadata/"
MAX_PER_DAY = 2
MAX_SEARCHES_PER_DAY = 2
MAX_SEARCH_ROWS = 50
MAX_METADATA_CHECKS = 30
VIDEO_EXTENSIONS = {".mp4", ".webm", ".m4v", ".ogv", ".mov", ".mpeg", ".mpg", ".avi"}
LICENSE_SEARCHES = (
    "licenseurl:http*publicdomain*",
    "licenseurl:http*zero/1.0*",
    "licenseurl:http*licenses/by/3.0*",
    "licenseurl:http*licenses/by/4.0*",
)
ALLOWED_LICENSES = (
    "creativecommons.org/publicdomain/mark/1.0",
    "creativecommons.org/publicdomain/zero/1.0",
    "creativecommons.org/licenses/by/3.0",
    "creativecommons.org/licenses/by/4.0",
)


def bangladesh_publication_cutoff(as_of):
    """Year boundary under Bangladesh Copyright Act 2023, s.23.

    Film term runs for 60 years from the beginning of the calendar year
    following publication. Thus, during 2026, 1965 and earlier have passed
    that Bangladesh term. This is a candidate filter, not global clearance.
    """
    return as_of.year - 61


def is_candidate_license(value):
    text = str(value or "").strip().lower().rstrip("/")
    return any(prefix in text for prefix in ALLOWED_LICENSES)


def video_files(files):
    found = []
    for item in files or []:
        name = str(item.get("name") or "")
        if Path(name).suffix.lower() in VIDEO_EXTENSIONS and str(item.get("private", "")).lower() not in {"true", "1"}:
            found.append(name)
    return found


def fetch_json(url, timeout=25):
    request = Request(url, headers={"User-Agent": "CinemaWatcherRightsDiscovery/1.0 (read-only metadata lookup)"})
    with urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def search_archive(cutoff, license_query, fetcher=fetch_json):
    query = f"mediatype:movies AND year:[1890 TO {cutoff}] AND {license_query}"
    params = [
        ("q", query), ("fl[]", "identifier"), ("fl[]", "title"),
        ("fl[]", "year"), ("fl[]", "creator"), ("fl[]", "licenseurl"),
        ("rows", str(MAX_SEARCH_ROWS)), ("page", "1"), ("output", "json"),
        ("sort[]", "downloads desc"),
    ]
    payload = fetcher(SEARCH_URL + "?" + urlencode(params))
    return payload.get("response", {}).get("docs", [])


def discover(as_of, state, queue, fetcher=fetch_json, sleeper=time.sleep, max_new=MAX_PER_DAY, max_searches=MAX_SEARCHES_PER_DAY):
    cutoff = bangladesh_publication_cutoff(as_of)
    daily_counts = state.setdefault("daily_counts", {})
    already_added = int(daily_counts.get(as_of.isoformat(), 0))
    max_new = max(0, int(max_new) - already_added)
    daily_search_counts = state.setdefault("daily_search_counts", {})
    searches_today = int(daily_search_counts.get(as_of.isoformat(), 0))
    max_searches = max(0, int(max_searches))
    seen = set(state.get("seen_identifiers", []))
    queued = list(queue.get("candidates", []))
    queued_ids = {item.get("identifier") for item in queued}
    found = []
    checked = 0

    for license_query in LICENSE_SEARCHES:
        if len(found) >= max_new or checked >= MAX_METADATA_CHECKS or searches_today >= max_searches:
            break
        searches_today += 1
        daily_search_counts[as_of.isoformat()] = searches_today
        try:
            docs = search_archive(cutoff, license_query, fetcher)
        except Exception as exc:
            print(f"Internet Archive search failed ({license_query}): {exc}", file=sys.stderr)
            continue
        for doc in docs:
            if len(found) >= max_new or checked >= MAX_METADATA_CHECKS:
                break
            identifier = str(doc.get("identifier") or "").strip()
            if not identifier or identifier in seen or identifier in queued_ids:
                continue
            checked += 1
            try:
                metadata_response = fetcher(METADATA_URL + identifier)
            except Exception as exc:
                print(f"Metadata lookup failed for {identifier}: {exc}", file=sys.stderr)
                continue
            metadata = metadata_response.get("metadata", {})
            license_url = metadata.get("licenseurl") or doc.get("licenseurl") or ""
            if isinstance(license_url, list):
                license_url = license_url[0] if license_url else ""
            if not is_candidate_license(license_url):
                continue
            files = video_files(metadata_response.get("files", []))
            if not files:
                continue
            year_value = metadata.get("year") or doc.get("year") or ""
            match = re.search(r"(18|19|20)\d{2}", str(year_value))
            if not match:
                continue
            year = int(match.group(0))
            if year > cutoff:
                continue
            title = metadata.get("title") or doc.get("title") or identifier
            creator = metadata.get("creator") or doc.get("creator") or ""
            if isinstance(creator, list):
                creator = "; ".join(str(value) for value in creator)
            candidate = {
                "identifier": identifier,
                "title": str(title),
                "year": year,
                "creator": str(creator),
                "source_name": "Internet Archive",
                "source_url": f"https://archive.org/details/{identifier}",
                "declared_license_url": str(license_url),
                "candidate_video_files": files,
                "discovered_on": as_of.isoformat(),
                "review_status": "needs_human_rights_review",
                "screening_note": (
                    "Age and uploader-supplied licence metadata are discovery signals only. "
                    "Exact file, uploader authority, soundtrack, restoration, territories, "
                    "and source-access terms remain unverified. Not approved for publication."
                ),
            }
            found.append(candidate)
            seen.add(identifier)
            queued_ids.add(identifier)
            sleeper(0.2)

    queue["candidates"] = (queued + found)[-500:]
    state["seen_identifiers"] = sorted(seen)
    daily_counts[as_of.isoformat()] = already_added + len(found)
    state["daily_counts"] = {key:value for key,value in daily_counts.items() if key >= as_of.replace(day=1).isoformat()}
    state["last_run_date"] = as_of.isoformat()
    state["last_run_added"] = len(found)
    state["today_total_added"] = daily_counts[as_of.isoformat()]
    state["today_searches"] = searches_today
    state["daily_search_counts"] = {key:value for key,value in daily_search_counts.items() if key >= as_of.replace(day=1).isoformat()}
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", type=Path, default=STATE_DEFAULT)
    parser.add_argument("--queue", type=Path, default=QUEUE_DEFAULT)
    parser.add_argument("--today", help="Override date (YYYY-MM-DD), used by tests")
    args = parser.parse_args()
    today = date.fromisoformat(args.today) if args.today else date.today()
    state = json.loads(args.state.read_text("utf-8")) if args.state.exists() else {"seen_identifiers": []}
    queue = json.loads(args.queue.read_text("utf-8")) if args.queue.exists() else {"candidates": []}
    # The daily discovery cap is independent from the publication release cap.
    daily_limit = max(1, min(10, int(os.environ.get("MAX_DAILY_SEARCHES", str(MAX_PER_DAY)))))
    query_limit = max(1, min(10, int(os.environ.get("MAX_DAILY_SEARCH_QUERIES", str(MAX_SEARCHES_PER_DAY)))))
    found = discover(today, state, queue, max_new=daily_limit, max_searches=query_limit)
    args.state.parent.mkdir(parents=True, exist_ok=True)
    args.queue.parent.mkdir(parents=True, exist_ok=True)
    args.state.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", "utf-8")
    args.queue.write_text(json.dumps(queue, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(f"Discovery complete: {len(found)} new candidates this run. Discovery does not approve or publish films.")


if __name__ == "__main__":
    main()
