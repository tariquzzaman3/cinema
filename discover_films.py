#!/usr/bin/env python3
"""Discover torrent-backed film candidates from Archive and trusted title indexes.

Discovery is not rights clearance. Third-party lists are title leads only;
Internet Archive licence fields are uploader-supplied. Every candidate must
have both a visible video file and an Archive .torrent file, but a human must
still clear the exact edition, tracks, territorial rights and source access.
"""
import argparse
import json
import os
import re
import sys
import time
import unicodedata
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
STATE_DEFAULT = ROOT / "input" / "discovery-state.json"
QUEUE_DEFAULT = ROOT / "input" / "discovery-candidates.json"
SEARCH_URL = "https://archive.org/advancedsearch.php"
METADATA_URL = "https://archive.org/metadata/"
WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"
MAX_PER_DAY = 2
MAX_SEARCHES_PER_DAY = 2
MAX_SEARCH_ROWS = 50
MAX_METADATA_CHECKS = 30
VIDEO_EXTENSIONS = {".mp4", ".webm", ".m4v", ".ogv", ".mov", ".mpeg", ".mpg", ".avi"}

# Only licences that permit redistribution are queried. Non-commercial and
# no-derivatives variants are intentionally excluded from automatic leads.
ALLOWED_LICENSES = (
    "creativecommons.org/publicdomain/mark/1.0",
    "creativecommons.org/publicdomain/zero/1.0",
    "creativecommons.org/licenses/by/2.5",
    "creativecommons.org/licenses/by/3.0",
    "creativecommons.org/licenses/by/4.0",
    "creativecommons.org/licenses/by-sa/2.5",
    "creativecommons.org/licenses/by-sa/3.0",
    "creativecommons.org/licenses/by-sa/4.0",
)
LICENSE_QUERY = "(" + " OR ".join(
    "licenseurl:http*" + item.split("creativecommons.org/", 1)[1] + "*"
    for item in ALLOWED_LICENSES
) + ")"

WIKIPEDIA_SOURCES = (
    (
        "Wikipedia – List of open-source films",
        "List_of_open-source_films",
        "https://en.wikipedia.org/wiki/List_of_open-source_films",
        "open_source",
    ),
    (
        "Wikipedia – U.S. public-domain films",
        "List_of_films_in_the_public_domain_in_the_United_States",
        "https://en.wikipedia.org/wiki/List_of_films_in_the_public_domain_in_the_United_States",
        "us_public_domain",
    ),
)

# Blender Studio's official Films catalogue. These are title leads only;
# the exact film's licence and the exact torrent still need separate checks.
BLENDER_FILMS_URL = "https://studio.blender.org/films/"
BLENDER_OPEN_MOVIES = (
    ("Elephants Dream", 2006),
    ("Big Buck Bunny", 2008),
    ("Sintel", 2010),
    ("Tears of Steel", 2012),
    ("Caminandes: Llama Drama", 2013),
    ("Caminandes: Gran Dillama", 2013),
    ("Cosmos Laundromat: First Cycle", 2015),
    ("Caminandes: Llamigos", 2016),
    ("Agent 327: Operation Barbershop", 2017),
    ("Hero", 2018),
    ("Spring", 2019),
    ("Coffee Run", 2020),
    ("Sprite Fright", 2021),
    ("Charge", 2022),
    ("Wing It!", 2023),
    ("Singularity", 2026),
)

# Letterboxd is deliberately not scraped: its current terms prohibit automated
# scraping/export without permission. Keep it as a manual research reference.

# Direct sample torrents on µTorrent's licensed-samples page. The page says
# these named films are used pursuant to CC BY 3.0 and links these exact .torrent
# files. Keep as source-listed candidates only; review exact media/territory.
UTORRENT_SAMPLES_URL = "https://www.utorrent.com/licensed-samples/"
UTORRENT_LICENSED_SAMPLES = (
    ("Sintel", 2010, "Sintel.torrent", "https://d2rkvwn9o31ezi.cloudfront.net/Sintel.torrent"),
    ("Tears of Steel", 2012, "Tears_of_Steel.torrent", "https://d2rkvwn9o31ezi.cloudfront.net/Tears%20of%20Steel.torrent"),
    ("Big Buck Bunny", 2008, "Big_Buck_Bunny.torrent", "https://d2rkvwn9o31ezi.cloudfront.net/Big%20Buck%20Bunny.torrent"),
)

MANUAL_ONLY_SOURCES = (
    {
        "source_name": "Letterboxd – Public Domain list",
        "source_url": "https://letterboxd.com/robbob01/list/public-domain/",
        "access_mode": "manual_only",
        "note": "Manual reference only. Do not scrape or export list contents without Letterboxd authorisation.",
    },
)


def bangladesh_publication_cutoff(as_of):
    """Preliminary Bangladesh film-term screen under Copyright Act 2023 s.23."""
    return as_of.year - 61


def normalize_title(value):
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def extract_year(value):
    match = re.search(r"(18|19|20)\d{2}", str(value or ""))
    return int(match.group(0)) if match else None


def is_candidate_license(value):
    text = str(value or "").strip().lower().split("?", 1)[0].split("#", 1)[0].rstrip("/")
    allowed = ("https://" + prefix for prefix in ALLOWED_LICENSES)
    allowed_http = ("http://" + prefix for prefix in ALLOWED_LICENSES)
    return text in set(allowed) | set(allowed_http)


def is_reusable_license_label(value):
    """Accept only CC0, public-domain, CC BY or CC BY-SA list labels."""
    text = re.sub(r"[^a-z0-9-]+", "", str(value or "").lower())
    if not text or "noncommercial" in text or "noderivatives" in text:
        return False
    # Reject the compact Creative Commons abbreviations for NC / ND variants.
    if "nc" in text or "nd" in text:
        return False
    return (
        text.startswith("cc0")
        or text.startswith("publicdomain")
        or text.startswith("by")
        or text.startswith("ccby")
    )


def video_files(files):
    found = []
    for item in files or []:
        name = str(item.get("name") or "")
        if Path(name).suffix.lower() in VIDEO_EXTENSIONS and str(item.get("private", "")).lower() not in {"true", "1"}:
            found.append(name)
    return found


def torrent_files(files, identifier):
    """Return only public .torrent files, with their direct Archive URLs."""
    found = []
    for item in files or []:
        name = str(item.get("name") or "")
        if Path(name).suffix.lower() != ".torrent" or str(item.get("private", "")).lower() in {"true", "1"}:
            continue
        found.append({
            "name": name,
            "url": "https://archive.org/download/" + quote(identifier, safe="") + "/" + quote(name, safe="/"),
        })
    return found


class WikiTableParser(HTMLParser):
    """Small standard-library parser for Wikipedia's rendered film tables."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []
        self.table = None
        self.row = None
        self.cell = None
        self.anchor = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "table" and "wikitable" in str(attrs.get("class", "")).split():
            if self.table is None:
                self.table = []
                self.tables.append(self.table)
            return
        if self.table is None:
            return
        if tag == "tr":
            self.row = []
            self.table.append(self.row)
        elif tag in {"td", "th"} and self.row is not None:
            self.cell = {"text": "", "links": []}
            self.row.append(self.cell)
        elif tag == "a" and self.cell is not None:
            self.anchor = {"href": attrs.get("href", ""), "text": ""}

    def handle_data(self, data):
        if self.cell is not None:
            self.cell["text"] += data
        if self.anchor is not None:
            self.anchor["text"] += data

    def handle_endtag(self, tag):
        if tag == "a" and self.anchor is not None:
            if self.cell is not None:
                self.cell["links"].append(self.anchor)
            self.anchor = None
        elif tag in {"td", "th"}:
            self.cell = None
        elif tag == "tr":
            self.row = None
        elif tag == "table":
            self.table = None


def _cell_text(cell):
    return re.sub(r"\s+", " ", str(cell.get("text", ""))).strip()


def parse_wikipedia_leads(html, source_name, source_url, source_kind, cutoff):
    parser = WikiTableParser()
    parser.feed(str(html or ""))
    leads = []
    for table in parser.tables:
        if not table:
            continue
        header_index = None
        headers = []
        for index, row in enumerate(table[:5]):
            values = [_cell_text(cell).lower() for cell in row]
            if any("title" in value for value in values) and any(("year" in value or "released" in value) for value in values):
                header_index, headers = index, values
                break
        if header_index is None:
            continue
        title_index = next((i for i, value in enumerate(headers) if "title" in value), 0)
        year_index = next((i for i, value in enumerate(headers) if "year" in value or "released" in value), None)
        license_index = next((i for i, value in enumerate(headers) if "license" in value), None)

        for row in table[header_index + 1:]:
            if len(row) <= title_index:
                continue
            title_cell = row[title_index]
            title = next((str(link.get("text", "")).strip() for link in title_cell.get("links", [])
                          if str(link.get("text", "")).strip() and str(link.get("href", "")).startswith("/wiki/")), "")
            title = title or _cell_text(title_cell)
            title = re.sub(r"\[[^\]]+\]", "", title).strip()
            if not title or title.lower() in {"film title", "title"}:
                continue
            year = extract_year(_cell_text(row[year_index])) if year_index is not None and len(row) > year_index else None
            if source_kind == "us_public_domain" and (year is None or year > cutoff):
                # U.S.-specific copyright-lapse claims cannot override the
                # separate Bangladesh publication-term screen.
                continue
            license_label = _cell_text(row[license_index]) if license_index is not None and len(row) > license_index else ""
            if source_kind == "open_source" and not is_reusable_license_label(license_label):
                continue
            href = next((str(link.get("href", "")) for link in title_cell.get("links", [])
                         if str(link.get("text", "")).strip() == title), "")
            article_url = ("https://en.wikipedia.org" + href) if href.startswith("/wiki/") else source_url
            leads.append({
                "title": title,
                "year": year,
                "source_name": source_name,
                "source_url": article_url,
                "source_list_url": source_url,
                "source_claim": license_label or ("Listed as U.S. public-domain film" if source_kind == "us_public_domain" else "Listed as open-source film"),
                "source_kind": source_kind,
            })
        if leads:
            break
    return leads


def wikipedia_parse_url(page):
    params = {
        "action": "parse",
        "page": page,
        "prop": "text",
        "format": "json",
        "formatversion": "2",
    }
    return WIKIPEDIA_API_URL + "?" + urlencode(params)


def merge_source_leads(leads):
    merged = {}
    for lead in leads:
        key = normalize_title(lead.get("title"))
        if not key:
            continue
        if key not in merged:
            merged[key] = {
                "title": lead["title"],
                "year": lead.get("year"),
                "sources": [],
                "last_searched_on": "",
            }
        current = merged[key]
        if not current.get("year") and lead.get("year"):
            current["year"] = lead["year"]
        source = {
            "source_name": lead["source_name"],
            "source_url": lead["source_url"],
            "source_list_url": lead["source_list_url"],
            "source_claim": lead.get("source_claim", ""),
            "source_kind": lead.get("source_kind", ""),
        }
        if source not in current["sources"]:
            current["sources"].append(source)
    return list(merged.values())


def collect_source_leads(as_of, fetcher= None):
    fetcher = fetcher or fetch_json
    cutoff = bangladesh_publication_cutoff(as_of)
    leads = []
    for source_name, page, source_url, source_kind in WIKIPEDIA_SOURCES:
        try:
            payload = fetcher(wikipedia_parse_url(page))
            html = payload.get("parse", {}).get("text", "")
            leads.extend(parse_wikipedia_leads(html, source_name, source_url, source_kind, cutoff))
        except Exception as exc:
            print(f"{source_name} lookup failed: {exc}", file=sys.stderr)
    for title, year in BLENDER_OPEN_MOVIES:
        leads.append({
            "title": title,
            "year": year,
            "source_name": "Blender Studio – official Open Movies catalogue",
            "source_url": BLENDER_FILMS_URL,
            "source_list_url": BLENDER_FILMS_URL,
            "source_claim": "Official open-movie catalogue entry; verify this film's specific licence and torrent.",
            "source_kind": "blender_open_movie",
        })
    return merge_source_leads(leads)


def fetch_json(url, timeout=25):
    request = Request(url, headers={"User-Agent": "CinemaWatcherRightsDiscovery/1.0 (read-only metadata lookup)"})
    with urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def search_archive(cutoff, title=None, fetcher=None):
    fetcher = fetcher or fetch_json
    query = "mediatype:movies AND " + LICENSE_QUERY
    if title:
        safe_title = str(title).replace("\\", " ").replace('"', " ")
        query += ' AND title:("' + safe_title + '")'
    else:
        query += f" AND year:[1890 TO {cutoff}]"
    params = [
        ("q", query), ("fl[]", "identifier"), ("fl[]", "title"),
        ("fl[]", "year"), ("fl[]", "creator"), ("fl[]", "licenseurl"),
        ("rows", str(MAX_SEARCH_ROWS)), ("page", "1"), ("output", "json"),
        ("sort[]", "downloads desc"),
    ]
    payload = fetcher(SEARCH_URL + "?" + urlencode(params))
    return payload.get("response", {}).get("docs", [])


def rights_research_links(title):
    """Provide official catalogue and rights-register lookup pages for human review."""
    return [
        {
            "label": "Library of Congress film and video search",
            "url": "https://www.loc.gov/film-and-videos/?" + urlencode({"q": title}),
        },
        {
            "label": "U.S. National Archives Catalog (search title manually)",
            "url": "https://catalog.archives.gov/",
        },
        {
            "label": "U.S. Copyright Office Public Records (search title manually)",
            "url": "https://publicrecords.copyright.gov/",
        },
        {
            "label": "Bangladesh Copyright Office (register and rights enquiries)",
            "url": "https://copyrightoffice.gov.bd/",
        },
    ]


def _matching_leads(title, leads):
    key = normalize_title(title)
    return [lead for lead in leads if normalize_title(lead.get("title")) == key]


def _create_candidate(doc, as_of, cutoff, fetcher, leads):
    identifier = str(doc.get("identifier") or "").strip()
    if not identifier:
        return None
    metadata_response = fetcher(METADATA_URL + identifier)
    metadata = metadata_response.get("metadata", {})
    license_url = metadata.get("licenseurl") or doc.get("licenseurl") or ""
    if isinstance(license_url, list):
        license_url = license_url[0] if license_url else ""
    if not is_candidate_license(license_url):
        return None

    files = metadata_response.get("files", [])
    videos = video_files(files)
    torrents = torrent_files(files, identifier)
    # Do not show a candidate as torrent-backed unless the matching Archive
    # item actually exposes a .torrent file as well as a playable media file.
    if not videos or not torrents:
        return None

    title = str(metadata.get("title") or doc.get("title") or identifier)
    year = extract_year(metadata.get("year") or doc.get("year") or "")
    matching = _matching_leads(title, leads)
    if not matching and (year is None or year > cutoff):
        # Broad Archive-only discovery is limited to the Bangladesh age screen.
        return None
    if year is None:
        year = next((lead.get("year") for lead in matching if lead.get("year")), None)

    creator = metadata.get("creator") or doc.get("creator") or ""
    if isinstance(creator, list):
        creator = "; ".join(str(value) for value in creator)
    source_refs = []
    for lead in matching:
        source_refs.extend(lead.get("sources", []))
    unique_sources = []
    seen_sources = set()
    for source in source_refs:
        key = (source.get("source_name"), source.get("source_url"))
        if key not in seen_sources:
            seen_sources.add(key)
            unique_sources.append(source)

    source_names = ["Internet Archive"] + [x["source_name"] for x in unique_sources]
    return {
        "identifier": identifier,
        "title": title,
        "year": year,
        "creator": str(creator),
        "source_name": " + ".join(dict.fromkeys(source_names)),
        "source_url": f"https://archive.org/details/{identifier}",
        "declared_license_url": str(license_url),
        "candidate_video_files": videos,
        "candidate_torrent_files": [x["name"] for x in torrents],
        "candidate_torrent_urls": [x["url"] for x in torrents],
        "discovery_sources": unique_sources,
        "rights_research_links": rights_research_links(title),
        "discovered_on": as_of.isoformat(),
        "review_status": "needs_human_rights_review",
        "screening_note": (
            "An Archive video file and .torrent file were found, and the uploader declares an allowlisted licence. "
            "This is not legal approval: verify uploader authority, the exact edition, soundtrack, restoration, "
            "subtitles, Bangladesh distribution permission, and source-access terms."
        ),
    }


def licensed_sample_candidate(title, year, filename, torrent_url, as_of):
    source = {
        "source_name": "µTorrent – Licensed Sample Torrents",
        "source_url": UTORRENT_SAMPLES_URL,
        "source_list_url": UTORRENT_SAMPLES_URL,
        "source_claim": "The µTorrent page states that this sample is used pursuant to CC BY 3.0; confirm exact rights and territory.",
        "source_kind": "licensed_sample_torrent",
    }
    return {
        "identifier": "utorrent-licensed-sample-" + normalize_title(title),
        "title": title,
        "year": year,
        "creator": "Blender Foundation",
        "source_name": "µTorrent – Licensed Sample Torrents",
        "source_url": UTORRENT_SAMPLES_URL,
        "declared_license_url": "https://creativecommons.org/licenses/by/3.0/",
        "license_claim_type": "source_listed",
        "license_claim_source": UTORRENT_SAMPLES_URL,
        "license_claim_label": "CC BY 3.0 (stated by µTorrent)",
        "candidate_video_files": [],
        "candidate_torrent_files": [filename],
        "candidate_torrent_urls": [torrent_url],
        "discovery_sources": [source],
        "rights_research_links": rights_research_links(title),
        "discovered_on": as_of.isoformat(),
        "review_status": "needs_human_rights_review",
        "screening_note": (
            "µTorrent lists this direct sample torrent and states that the sample is used under CC BY 3.0. "
            "This source statement is a discovery lead, not final legal clearance. Confirm the exact torrent "
            "contents, soundtrack, restoration, rights-holder authority, Bangladesh distribution permission, "
            "and source-access terms before publication."
        ),
    }


def discover(as_of, state, queue, fetcher=fetch_json, sleeper=time.sleep,
             max_new=MAX_PER_DAY, max_searches=MAX_SEARCHES_PER_DAY,
             source_fetcher=None):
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
    queries_this_run = 0

    # Refresh title indexes once per 30 days. A failed source remains optional;
    # Internet Archive discovery continues regardless.
    refreshed = state.get("source_leads_refreshed_on")
    refresh_due = True
    if refreshed:
        try:
            refresh_due = (as_of - date.fromisoformat(refreshed)).days >= 30
        except ValueError:
            refresh_due = True
    if refresh_due:
        leads = collect_source_leads(as_of, source_fetcher or fetcher)
        existing = state.get("source_leads", [])
        merged = merge_source_leads([
            {
                "title": item.get("title"),
                "year": item.get("year"),
                "source_name": source.get("source_name"),
                "source_url": source.get("source_url"),
                "source_list_url": source.get("source_list_url") or source.get("source_url"),
                "source_claim": source.get("source_claim", ""),
                "source_kind": source.get("source_kind", ""),
            }
            for item in existing for source in item.get("sources", [])
        ] + [
            {
                "title": item.get("title"),
                "year": item.get("year"),
                "source_name": source.get("source_name"),
                "source_url": source.get("source_url"),
                "source_list_url": source.get("source_list_url") or source.get("source_url"),
                "source_claim": source.get("source_claim", ""),
                "source_kind": source.get("source_kind", ""),
            }
            for item in leads for source in item.get("sources", [])
        ])
        previous = {normalize_title(item.get("title")): item for item in existing}
        for item in merged:
            old = previous.get(normalize_title(item["title"]), {})
            item["last_searched_on"] = old.get("last_searched_on", "")
        state["source_leads"] = merged[:800]
        state["source_leads_refreshed_on"] = as_of.isoformat()

    leads = state.get("source_leads", [])

    # Direct source-listed torrents are useful without waiting for a matching
    # Internet Archive mirror. They share the same daily candidate cap.
    for title, year, filename, torrent_url in UTORRENT_LICENSED_SAMPLES:
        if len(found) >= max_new:
            break
        sample = licensed_sample_candidate(title, year, filename, torrent_url, as_of)
        identifier = sample["identifier"]
        if identifier in seen or identifier in queued_ids:
            continue
        found.append(sample)
        seen.add(identifier)
        queued_ids.add(identifier)

    def record_docs(docs, lead_filter=None):
        nonlocal checked
        for doc in docs:
            if len(found) >= max_new or checked >= MAX_METADATA_CHECKS:
                break
            identifier = str(doc.get("identifier") or "").strip()
            if not identifier or identifier in seen or identifier in queued_ids:
                continue
            checked += 1
            try:
                candidate = _create_candidate(doc, as_of, cutoff, fetcher, leads)
            except Exception as exc:
                print(f"Metadata lookup failed for {identifier}: {exc}", file=sys.stderr)
                continue
            if not candidate:
                continue
            if lead_filter:
                expected = normalize_title(lead_filter.get("title"))
                if normalize_title(candidate.get("title")) != expected:
                    continue
            found.append(candidate)
            seen.add(identifier)
            queued_ids.add(identifier)
            sleeper(0.2)

    # One broad query preserves discovery beyond the named source lists.
    if max_new and searches_today < max_searches:
        searches_today += 1
        queries_this_run += 1
        daily_search_counts[as_of.isoformat()] = searches_today
        try:
            record_docs(search_archive(cutoff, fetcher=fetcher))
        except Exception as exc:
            print(f"Internet Archive broad search failed: {exc}", file=sys.stderr)

    # Use the remaining daily query allowance to search one title lead at a
    # time. Letterboxd is intentionally absent from this automated queue.
    for lead in leads:
        if len(found) >= max_new or checked >= MAX_METADATA_CHECKS or searches_today >= max_searches:
            break
        last = lead.get("last_searched_on", "")
        if last:
            try:
                if (as_of - date.fromisoformat(last)).days < 30:
                    continue
            except ValueError:
                pass
        searches_today += 1
        queries_this_run += 1
        daily_search_counts[as_of.isoformat()] = searches_today
        lead["last_searched_on"] = as_of.isoformat()
        try:
            record_docs(search_archive(cutoff, title=lead["title"], fetcher=fetcher), lead_filter=lead)
        except Exception as exc:
            print(f"Internet Archive title search failed for {lead.get('title')}: {exc}", file=sys.stderr)
        break

    queue["candidates"] = (queued + found)[-500:]
    queue["manual_only_sources"] = list(MANUAL_ONLY_SOURCES)
    state["seen_identifiers"] = sorted(seen)
    daily_counts[as_of.isoformat()] = already_added + len(found)
    state["daily_counts"] = {
        key: value for key, value in daily_counts.items()
        if key >= as_of.replace(day=1).isoformat()
    }
    state["last_run_date"] = as_of.isoformat()
    state["last_run_added"] = len(found)
    state["last_run_archive_queries"] = queries_this_run
    state["today_total_added"] = daily_counts[as_of.isoformat()]
    state["today_searches"] = searches_today
    state["daily_search_counts"] = {
        key: value for key, value in daily_search_counts.items()
        if key >= as_of.replace(day=1).isoformat()
    }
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
    # The daily candidate limit is independent from the publication release cap.
    daily_limit = max(1, min(10, int(os.environ.get("MAX_DAILY_SEARCHES", str(MAX_PER_DAY)))))
    query_limit = max(1, min(10, int(os.environ.get("MAX_DAILY_SEARCH_QUERIES", str(MAX_SEARCHES_PER_DAY)))))
    found = discover(today, state, queue, max_new=daily_limit, max_searches=query_limit)
    args.state.parent.mkdir(parents=True, exist_ok=True)
    args.queue.parent.mkdir(parents=True, exist_ok=True)
    args.state.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", "utf-8")
    args.queue.write_text(json.dumps(queue, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(
        f"Discovery complete: {len(found)} new torrent-backed candidates; "
        f"{state.get('last_run_archive_queries', 0)} Archive searches this run. "
        "Discovery does not approve or publish films."
    )


if __name__ == "__main__":
    main()
