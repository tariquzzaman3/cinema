#!/usr/bin/env python3
"""Process Archive 07 contributions through discovery and conservative release checks.

Only submissions carrying a complete evidence package and an explicit curator
attestation are handed to the existing importer. A title, magnet, torrent, or
uploader licence claim alone can never publish a film.
"""
import argparse
import csv
import json
import os
import hashlib
import re
import sys
import unicodedata
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

import discover_films

ROOT = Path(__file__).resolve().parent
INTAKE_URL = os.environ.get(
    "CONTRIBUTION_INTAKE_URL",
    "https://cinema.wacher.workers.dev/api/contribution-intake",
)
RESULTS_PATH = ROOT / "output" / "contribution-results.json"
RESULTS_URL = os.environ.get("CONTRIBUTION_RESULTS_URL", "https://cinema.wacher.workers.dev/api/contribution-results")
CATALOG_SYNC_URL = os.environ.get("CONTRIBUTION_CATALOG_SYNC_URL", "https://cinema.wacher.workers.dev/api/catalog-sync")
CANDIDATES_PATH = ROOT / "input" / "discovery-candidates.json"
DISCOVERY_STATE_PATH = ROOT / "input" / "discovery-state.json"
MOVIES_PATH = ROOT / "input" / "movies.csv"
OUTPUT_PATH = ROOT / "output"

APPROVED_RIGHTS = {"verified_public_domain", "verified_open_license", "permission_granted"}
VIDEO_STATUSES = APPROVED_RIGHTS | {"unverified", "rejected"}
AUDIO_STATUSES = APPROVED_RIGHTS | {"no_audio", "unverified", "rejected"}
RESTORATION_STATUSES = APPROVED_RIGHTS | {"not_applicable", "unverified", "rejected"}
SOURCE_ACCESS_STATUSES = {"manual_only", "automation_allowed", "permission_granted", "not_checked", "prohibited"}

IMPORT_FIELDS = [
    "title", "year", "language", "source_name", "source_url", "torrent_url",
    "magnet_uri", "video_rights_status", "video_rights_evidence_url",
    "audio_track_description", "audio_rights_status", "audio_rights_evidence_url",
    "restoration_rights_status", "restoration_rights_evidence_url",
    "distribution_scope", "distribution_rights_evidence_url", "source_access_status",
    "source_access_evidence_url", "file_name", "file_sha256", "license", "notes",
    "release_date", "director", "category", "tags", "description", "poster_url",
    "subtitle_url",
]


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def normalize_title(value):
    value = unicodedata.normalize("NFKC", str(value or "")).casefold()
    return re.sub(r"[^\w]+", " ", value, flags=re.UNICODE).strip()


def valid_https(value):
    try:
        parsed = urlparse(str(value or "").strip())
        return parsed.scheme == "https" and bool(parsed.netloc)
    except ValueError:
        return False


def valid_magnet(value):
    try:
        parsed = urlparse(str(value or "").strip())
        if parsed.scheme != "magnet":
            return False
        xt = parse_qs(parsed.query).get("xt", [""])[0]
        return bool(re.fullmatch(r"urn:btih:(?:[0-9a-f]{40}|[a-z2-7]{32})", xt, re.I))
    except ValueError:
        return False


def valid_torrent_url(value):
    if not valid_https(value):
        return False
    path = urlparse(value).path.lower()
    return path.endswith(".torrent")


def hard_rejection(details):
    for key, label in (
        ("video_rights_status", "Video rights were marked rejected."),
        ("audio_rights_status", "Audio rights were marked rejected."),
        ("restoration_rights_status", "Restoration rights were marked rejected."),
    ):
        if str(details.get(key, "")).casefold() == "rejected":
            return label
    if str(details.get("source_access_status", "")).casefold() == "prohibited":
        return "The source terms explicitly prohibit the proposed access method."
    source_url = str(details.get("source_url") or "").strip()
    if source_url and not valid_https(source_url):
        return "The submitted source page is not a valid HTTPS URL."
    scope = str(details.get("distribution_scope", "")).strip().casefold()
    if scope and scope != "bangladesh only":
        return "The submitted distribution scope is not Bangladesh only."
    licence = str(details.get("license", "")).strip().casefold()
    if any(token in licence for token in ("by-nc", "by nc", "noncommercial", "non-commercial", "by-nd", "by nd", "no derivatives")):
        return "The supplied licence description is non-commercial or no-derivatives, so it is not eligible for this project's release policy."
    return ""


def package_row(item):
    details = item.get("details") or {}
    return {
        "title": str(item.get("title") or "").strip(),
        "year": str(item.get("year") or "").strip(),
        "language": str(details.get("language") or "").strip(),
        "director": str(details.get("director") or "").strip(),
        "category": str(details.get("category") or "Classic").strip(),
        "tags": str(details.get("tags") or "").strip(),
        "description": str(details.get("description") or "").strip(),
        "poster_url": str(details.get("poster_url") or "").strip(),
        "subtitle_url": str(details.get("subtitle_url") or "").strip(),
        "source_name": str(details.get("source_name") or "Archive 07 contribution").strip(),
        "source_url": str(details.get("source_url") or "").strip(),
        "torrent_url": str(details.get("torrent_url") or "").strip(),
        "magnet_uri": str(details.get("magnet_uri") or "").strip(),
        "video_rights_status": str(details.get("video_rights_status") or "").strip(),
        "video_rights_evidence_url": str(details.get("video_rights_evidence_url") or "").strip(),
        "audio_track_description": str(details.get("audio_track_description") or "").strip(),
        "audio_rights_status": str(details.get("audio_rights_status") or "").strip(),
        "audio_rights_evidence_url": str(details.get("audio_rights_evidence_url") or "").strip(),
        "restoration_rights_status": str(details.get("restoration_rights_status") or "").strip(),
        "restoration_rights_evidence_url": str(details.get("restoration_rights_evidence_url") or "").strip(),
        "distribution_scope": str(details.get("distribution_scope") or "").strip(),
        "distribution_rights_evidence_url": str(details.get("distribution_rights_evidence_url") or "").strip(),
        "source_access_status": str(details.get("source_access_status") or "").strip(),
        "source_access_evidence_url": str(details.get("source_access_evidence_url") or "").strip(),
        "file_name": str(details.get("file_name") or "").strip(),
        "file_sha256": str(details.get("file_sha256") or "").strip(),
        "license": str(details.get("license") or "").strip(),
        "notes": str(details.get("notes") or "Submitted through Archive 07. Contributor attested to exact-edition rights review.").strip(),
        "release_date": str(details.get("release_date") or "").strip(),
    }


def package_missing(row, details, as_of=None):
    missing = []
    if details.get("rights_attestation") is not True:
        missing.append("Confirm the exact video, soundtrack, restoration and Bangladesh distribution rights.")
    for key, label in (
        ("source_name", "Source name"),
        ("source_url", "HTTPS source page"),
        ("video_rights_status", "Video rights status"),
        ("video_rights_evidence_url", "Video rights evidence URL"),
        ("audio_track_description", "Audio-track description"),
        ("audio_rights_status", "Audio rights status"),
        ("audio_rights_evidence_url", "Audio rights evidence URL"),
        ("restoration_rights_status", "Restoration rights status"),
        ("restoration_rights_evidence_url", "Restoration rights evidence URL"),
        ("distribution_scope", "Distribution scope"),
        ("distribution_rights_evidence_url", "Distribution rights evidence URL"),
        ("source_access_status", "Source access status"),
        ("source_access_evidence_url", "Source access evidence URL"),
        ("file_name", "Exact media filename"),
        ("file_sha256", "SHA-256 of the exact media file"),
        ("license", "Licence or public-domain basis"),
        ("release_date", "Planned release date"),
    ):
        if not row.get(key):
            missing.append(label)
    if not row.get("magnet_uri") and not row.get("torrent_url"):
        missing.append("Magnet link or HTTPS .torrent URL")
    if row.get("video_rights_status") == "verified_public_domain":
        year_text = str(row.get("year") or "").strip()
        cutoff = discover_films.bangladesh_publication_cutoff(as_of or date.today())
        if not re.fullmatch(r"\d{4}", year_text):
            missing.append("A four-digit publication year is required for the Bangladesh public-domain term screen")
        elif int(year_text) > cutoff:
            missing.append(
                f"The film year is later than the preliminary Bangladesh public-domain cutoff ({cutoff}); "
                "provide a verified open licence or explicit distribution permission instead of relying on age alone"
            )
    if row.get("video_rights_status") not in APPROVED_RIGHTS:
        missing.append("Video rights must be verified, not unverified")
    if row.get("audio_rights_status") not in (APPROVED_RIGHTS | {"no_audio"}):
        missing.append("Audio rights must be verified or marked no_audio")
    if row.get("restoration_rights_status") not in (APPROVED_RIGHTS | {"not_applicable"}):
        missing.append("Restoration rights must be verified or marked not_applicable")
    if row.get("source_access_status") not in {"manual_only", "automation_allowed", "permission_granted"}:
        missing.append("Source access terms must be checked")
    if row.get("distribution_scope", "").strip().casefold() != "bangladesh only":
        missing.append("Distribution scope must be exactly Bangladesh only")
    for key, label in (
        ("poster_url", "Poster image"),
        ("subtitle_url", "Subtitle file"),
        ("source_url", "Source page"),
        ("video_rights_evidence_url", "Video evidence"),
        ("audio_rights_evidence_url", "Audio evidence"),
        ("restoration_rights_evidence_url", "Restoration evidence"),
        ("distribution_rights_evidence_url", "Distribution evidence"),
        ("source_access_evidence_url", "Source-access evidence"),
    ):
        if row.get(key) and not valid_https(row[key]):
            missing.append(label + " must be HTTPS")
    if row.get("torrent_url") and not valid_torrent_url(row["torrent_url"]):
        missing.append("Torrent link must be an HTTPS .torrent file URL")
    if row.get("magnet_uri") and not valid_magnet(row["magnet_uri"]):
        missing.append("Magnet link must contain a valid BitTorrent info hash")
    if row.get("file_sha256") and not re.fullmatch(r"[0-9a-fA-F]{64}", row["file_sha256"]):
        missing.append("SHA-256 must be exactly 64 hexadecimal characters")
    if row.get("release_date"):
        try:
            date.fromisoformat(row["release_date"])
        except ValueError:
            missing.append("Release date must use YYYY-MM-DD")
    return list(dict.fromkeys(missing))


def add_timeline(result, step, status, message, links=None):
    event = {
        "step": step,
        "status": status,
        "message": message,
        "created_at": now_iso(),
    }
    if links:
        event["links"] = links
    event["run_id"] = os.environ.get("GITHUB_RUN_ID", "")
    server = os.environ.get("GITHUB_SERVER_URL", "https://github.com")
    repository = os.environ.get("GITHUB_REPOSITORY", "tariquzzaman3/cinema")
    run_id = os.environ.get("GITHUB_RUN_ID", "")
    if run_id:
        event["run_url"] = f"{server}/{repository}/actions/runs/{run_id}"
        result["run_id"] = run_id
        result["run_url"] = event["run_url"]
    timeline = result.setdefault("timeline", [])
    timeline.append(event)
    result["timeline"] = timeline[-50:]
    result["updated_at"] = event["created_at"]
    return result


def append_candidate(queue, candidate):
    items = queue.setdefault("candidates", [])
    identifier = str(candidate.get("identifier") or "")
    existed = any(str(x.get("identifier") or "") == identifier for x in items)
    items[:] = [x for x in items if str(x.get("identifier") or "") != identifier]
    items.append(candidate)
    queue["candidates"] = items[-500:]
    return not existed


def archive_title_candidate(item, as_of, fetcher):
    title = str(item.get("title") or "").strip()
    year = str(item.get("year") or "").strip()
    cutoff = discover_films.bangladesh_publication_cutoff(as_of)
    docs = discover_films.search_archive(cutoff, title=title, fetcher=fetcher)
    exact = []
    for doc in docs:
        doc_title = doc.get("title") or ""
        if normalize_title(doc_title) != normalize_title(title):
            continue
        doc_year = discover_films.extract_year(doc.get("year") or "")
        if year and doc_year and int(year) != doc_year:
            continue
        exact.append(doc)
    for doc in exact:
        try:
            candidate = discover_films._create_candidate(doc, as_of, cutoff, fetcher, [])
        except Exception as exc:
            print(f"Archive metadata lookup failed for {doc.get('identifier')}: {exc}", file=sys.stderr)
            continue
        if candidate:
            return candidate
    return None


def append_release_row(row):
    MOVIES_PATH.parent.mkdir(parents=True, exist_ok=True)
    file_exists = MOVIES_PATH.exists()
    if file_exists:
        with MOVIES_PATH.open("r", encoding="utf-8-sig", newline="") as handle:
            existing = list(csv.DictReader(handle))
    else:
        existing = []
    def same(item):
        return (
            normalize_title(item.get("title")) == normalize_title(row.get("title"))
            and str(item.get("year") or "") == str(row.get("year") or "")
            and str(item.get("magnet_uri") or item.get("torrent_url") or "") ==
                str(row.get("magnet_uri") or row.get("torrent_url") or "")
            and str(item.get("source_url") or "") == str(row.get("source_url") or "")
        )
    if any(same(item) for item in existing):
        return False
    with MOVIES_PATH.open("a", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=IMPORT_FIELDS)
        if not file_exists:
            writer.writeheader()
        writer.writerow(row)
    return True


def process_records(records, results, queue, as_of=None, fetcher=None, max_title_searches=None):
    as_of = as_of or date.today()
    fetcher = fetcher or discover_films.fetch_json
    output = results.setdefault("contributions", {})
    processed = 0
    appended = 0
    processed_ids = []
    configured_limit = os.environ.get("MAX_MANUAL_TITLE_SEARCHES", "2")
    title_search_limit = max(0, int(configured_limit if max_title_searches is None else max_title_searches))
    title_searches = 0

    for item in records:
        contribution_id = str(item.get("id") or "")
        title = str(item.get("title") or "").strip()
        if not contribution_id or not title:
            continue
        source_updated = str(item.get("updated_at") or "")
        prior = output.get(contribution_id, {})
        if prior.get("source_updated_at") == source_updated and prior.get("status") not in {"queued", "retry"}:
            # Keep previously submitted release packages in the runner-local
            # importer input on every scheduled run, without re-adding user data
            # to the public Git repository.
            if prior.get("status") in {"submitted_to_importer", "scheduled", "ready_to_publish", "published"}:
                stable_row = package_row(item)
                stable_missing = package_missing(stable_row, details=item.get("details") or {}, as_of=as_of)
                if not stable_missing and not hard_rejection(item.get("details") or {}):
                    if not stable_row.get("magnet_uri") and stable_row.get("torrent_url"):
                        stable_row["magnet_uri"] = stable_row["torrent_url"]
                    appended += int(append_release_row(stable_row))
            continue

        result = {
            "title": title,
            "year": str(item.get("year") or ""),
            "source_updated_at": source_updated,
            "timeline": list(prior.get("timeline") or []),
        }
        details = item.get("details") or {}
        kind = str(details.get("contribution_type") or "title")
        add_timeline(result, "intake", "success", f"Received {kind} contribution for {title}.")
        rejection = hard_rejection(details)
        if rejection:
            result.update(status="rejected", step="rights_review", message=rejection)
            add_timeline(result, "eligibility", "rejected", rejection)
            output[contribution_id] = result
            processed += 1
            processed_ids.append(contribution_id)
            continue

        row = package_row(item)
        missing = package_missing(row, details, as_of)
        attested = details.get("rights_attestation") is True
        is_release_package = kind in {"rights", "complete"} or attested

        if is_release_package:
            if missing:
                message = "The release package is not complete. Add the missing information before it can enter the publication importer."
                result.update(status="needs_more_information", step="rights_review", message=message, missing_fields=missing)
                add_timeline(result, "eligibility", "needs_more_information", message, links=[])
            else:
                # The browser player accepts a torrent identifier; WebTorrent can
                # fetch a public .torrent URL in the same field when no magnet exists.
                if not row.get("magnet_uri") and row.get("torrent_url"):
                    row["magnet_uri"] = row["torrent_url"]
                try:
                    added = append_release_row(row)
                    fingerprint = hashlib.sha256("|".join([
                        row.get("title", ""), row.get("year", ""),
                        row.get("magnet_uri") or row.get("torrent_url") or "",
                        row.get("source_url", "")
                    ]).encode("utf-8")).hexdigest()[:32]
                    result.update(status="submitted_to_importer", step="import_queue",
                                  import_id="import-" + fingerprint,
                                  message=("Complete evidence package added to the scheduled publication importer." if added
                                           else "This exact title, edition and source already exist in the publication input; checking its current importer result."),
                                  missing_fields=[])
                    add_timeline(result, "import_queue", "success", result["message"])
                    appended += int(added)
                except Exception as exc:
                    result.update(status="rejected", step="import_queue", message="Could not add this release package to the importer: " + str(exc))
                    add_timeline(result, "import_queue", "rejected", result["message"])
            output[contribution_id] = result
            processed += 1
            continue

        magnet = str(details.get("magnet_uri") or "").strip()
        torrent_url = str(details.get("torrent_url") or "").strip()
        if magnet and not valid_magnet(magnet):
            message = "The supplied magnet link does not contain a valid BitTorrent info hash."
            result.update(status="rejected", step="source_verification", message=message)
            add_timeline(result, "source_verification", "rejected", message)
        elif torrent_url and not valid_torrent_url(torrent_url):
            message = "The supplied torrent URL must be HTTPS and point to a .torrent file."
            result.update(status="rejected", step="source_verification", message=message)
            add_timeline(result, "source_verification", "rejected", message)
        elif magnet or torrent_url:
            identifier = "manual-contribution-" + contribution_id
            candidate = {
                "identifier": identifier,
                "title": title,
                "year": item.get("year") or None,
                "creator": str(details.get("director") or ""),
                "source_name": str(details.get("source_name") or "User-supplied source"),
                "source_url": str(details.get("source_url") or ""),
                "declared_license_url": str(details.get("license") or ""),
                "license_claim_type": "contributor_supplied",
                "candidate_video_files": [str(details.get("file_name"))] if details.get("file_name") else [],
                "candidate_torrent_files": [Path(urlparse(torrent_url).path).name] if torrent_url else [],
                "candidate_torrent_urls": [torrent_url] if torrent_url else [],
                "magnet_uri": magnet,
                "discovery_sources": ([{"source_name": str(details.get("source_name") or "Contributor source"),
                                        "source_url": str(details.get("source_url") or "")}]
                                      if details.get("source_url") else []),
                "rights_research_links": discover_films.rights_research_links(title),
                "discovered_on": as_of.isoformat(),
                "review_status": "needs_human_rights_review",
                "screening_note": "A contributor supplied this magnet/torrent link. The automation checked its URL format only; it did not download the video, inspect the torrent contents, verify uploader authority, or establish copyright permission. Exact edition, soundtrack, restoration, source terms and Bangladesh distribution evidence remain required.",
            }
            message = "The supplied magnet/torrent link passed basic format checks. It was recorded privately as a candidate source; the video was not downloaded or rights-cleared. Complete the rights package to enter the publication importer."
            result.update(status="needs_more_information", step="source_verification", message=message,
                          candidate_url=str(details.get("source_url") or ""), candidate_identifier=identifier,
                          candidate=candidate, missing_fields=missing)
            add_timeline(result, "source_verification", "candidate_found", message,
                         links=[{"label":"Contributor source", "url":details.get("source_url")}]
                         if details.get("source_url") else [])
        elif details.get("source_url"):
            identifier = "manual-source-contribution-" + contribution_id
            candidate = {
                "identifier": identifier,
                "title": title,
                "year": item.get("year") or None,
                "creator": str(details.get("director") or ""),
                "source_name": str(details.get("source_name") or "Contributor-supplied source"),
                "source_url": str(details.get("source_url") or ""),
                "declared_license_url": str(details.get("license") or ""),
                "license_claim_type": "contributor_supplied",
                "candidate_video_files": [],
                "candidate_torrent_files": [],
                "candidate_torrent_urls": [],
                "discovery_sources": [{"source_name": str(details.get("source_name") or "Contributor-supplied source"),
                                       "source_url": str(details.get("source_url") or "")}],
                "rights_research_links": discover_films.rights_research_links(title),
                "discovered_on": as_of.isoformat(),
                "review_status": "needs_human_rights_review",
                "screening_note": "A source page was submitted manually. It is recorded as a research lead, but the automation has not scraped it or verified its access terms, contents, copyright statement or uploader authority. Supply a magnet/torrent link and a complete exact-edition rights package for publication processing.",
            }
            message = "The source page was saved privately as a research lead. It has not been scraped or rights-cleared. Supply a magnet/torrent link and exact-edition rights evidence to continue."
            result.update(status="needs_more_information", step="source_verification", message=message,
                          candidate_url=details.get("source_url"), candidate_identifier=identifier,
                          candidate=candidate, missing_fields=["Magnet or HTTPS .torrent URL", "Exact-edition video rights evidence",
                                          "Soundtrack rights evidence", "Restoration rights evidence",
                                          "Bangladesh distribution permission", "Source-access permission",
                                          "Exact media filename and SHA-256"])
            add_timeline(result, "source_verification", "source_lead_added", message,
                         links=[{"label":"Submitted source page", "url":details.get("source_url")}])
        else:
            if title_searches >= title_search_limit:
                message = "This title is queued for the next automatic search slot. No search result has been recorded yet."
                result.update(status="queued", step="metadata", message=message)
                add_timeline(result, "metadata", "queued", message)
            else:
                title_searches += 1
                try:
                    candidate = archive_title_candidate(item, as_of, fetcher)
                except Exception as exc:
                    message = "The title search could not be completed because the source request failed: " + str(exc)
                    result.update(status="retry", step="metadata", message=message)
                    add_timeline(result, "metadata", "retry", message)
                else:
                    if candidate:
                        message = "An exact-title Internet Archive item with a public video, .torrent file and allowlisted uploader licence claim was found. The match is saved privately for this contribution; it is a discovery match, not copyright clearance."
                        result.update(status="needs_more_information", step="rights_review", message=message,
                                      candidate_identifier=candidate["identifier"], candidate=candidate,
                                      source_url=candidate["source_url"],
                                      missing_fields=["Exact-edition rights evidence", "Soundtrack rights evidence",
                                                      "Restoration rights evidence", "Bangladesh distribution permission",
                                                      "Source-access permission", "Exact media filename and SHA-256"])
                        add_timeline(result, "metadata", "candidate_found", message,
                                     links=[{"label":"Open matched Internet Archive item", "url":candidate["source_url"]}])
                    else:
                        message = ("No exact-title Archive item passed all automatic filters (Bangladesh year screen, "
                                   "allowlisted licence claim, public video file and .torrent file). This is a search "
                                   "failure, not a finding that the film is illegal. Add a source or magnet/torrent link "
                                   "to continue.")
                        result.update(status="rejected", step="metadata", message=message,
                                      missing_fields=["A usable source page or valid magnet/torrent link"])
                        add_timeline(result, "metadata", "rejected", message)
        output[contribution_id] = result
        processed += 1
        processed_ids.append(contribution_id)

    results["contributions"] = output
    results["updated_at"] = now_iso()
    results["last_processed_count"] = processed
    results["last_added_to_importer"] = appended
    results["last_manual_title_searches"] = title_searches
    results["last_processed_ids"] = processed_ids
    queue["candidates"] = (queue.get("candidates") or [])[-500:]
    return processed, appended


def _read_csv(path):
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def _row_key(row):
    return (
        normalize_title(row.get("title")),
        str(row.get("year") or ""),
        str(row.get("magnet_uri") or row.get("torrent_url") or ""),
        str(row.get("source_url") or ""),
    )


def finalize_import_results(results):
    review_rows = _read_csv(OUTPUT_PATH / "review.csv")
    approved = json.loads((OUTPUT_PATH / "approved.json").read_text("utf-8")) if (OUTPUT_PATH / "approved.json").exists() else []
    catalog = json.loads((OUTPUT_PATH / "catalog.json").read_text("utf-8")).get("movies", []) if (OUTPUT_PATH / "catalog.json").exists() else []
    waiting = json.loads((OUTPUT_PATH / "waiting.json").read_text("utf-8")).get("movies", []) if (OUTPUT_PATH / "waiting.json").exists() else []

    def import_id(row):
        raw = "|".join([
            row.get("title", ""), row.get("year", ""),
            row.get("magnet_uri") or row.get("torrent_url") or "",
            row.get("source_url", "")
        ])
        return "import-" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]

    review_map = {import_id(row): row for row in review_rows}
    approved_ids = {import_id(row) for row in approved}
    catalog_ids = {import_id(row) for row in catalog}
    waiting_ids = {import_id(row) for row in waiting}
    finalized_ids = []

    for contribution_id, result in results.get("contributions", {}).items():
        if result.get("status") not in {"submitted_to_importer", "scheduled", "ready_to_publish"}:
            continue
        movie_id = result.get("import_id", "")
        if not movie_id:
            new_status, step = "rejected", "import_queue"
            message = "The contribution could not be linked to its importer record."
        elif movie_id in review_map:
            reasons = review_map[movie_id].get("review_reasons") or "The importer rejected this row."
            new_status, step = "rejected", "rights_review"
            message = "The publication importer rejected this package: " + reasons
            result["importer_reasons"] = reasons
        elif movie_id in waiting_ids:
            new_status, step = "scheduled", "import_queue"
            message = "The rights and evidence checks passed. The film is in the scheduled release queue."
        elif movie_id in catalog_ids or movie_id in approved_ids:
            new_status, step = "ready_to_publish", "catalogue_generation"
            message = "The required importer checks passed. The film is included in the catalogue build; live publication will be verified after deployment."
        else:
            new_status, step = "rejected", "import_queue"
            message = "The publication importer did not produce an approved, waiting or catalogue record."
        changed = result.get("status") != new_status or result.get("message") != message
        result.update(status=new_status, step=step, message=message)
        if changed:
            event_status = "rejected" if new_status == "rejected" else new_status
            add_timeline(result, "importer", event_status, message)
        finalized_ids.append(contribution_id)

    results["last_finalized_ids"] = finalized_ids
    results["updated_at"] = now_iso()


def load_json(path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", "utf-8")


def fetch_contributions(token):
    records = []
    cursor = ""
    pages = 0
    while True:
        url = INTAKE_URL + ("?cursor=" + cursor if cursor else "")
        payload = None
        last_error = None
        for attempt in range(1, 7):
            request = Request(url, headers={
                "Authorization": "Bearer " + token,
                "User-Agent": "CinemaWatcherContributionReadiness/1.0",
                "Accept": "application/json",
                "Cache-Control": "no-cache",
            })
            try:
                with urlopen(request, timeout=30) as response:
                    payload = json.loads(response.read().decode("utf-8"))
                break
            except Exception as exc:
                last_error = exc
                status = getattr(exc, "code", None)
                if status not in {401, 429, 500, 502, 503, 504} or attempt == 6:
                    raise
                print(f"Private intake request not ready (attempt {attempt}/6, HTTP {status}); retrying.")
                import time
                time.sleep(min(attempt * 2, 8))
        if not isinstance(payload, dict) or not payload.get("ok"):
            raise RuntimeError(f"Worker refused the private contribution intake request: {last_error}")
        records.extend(payload.get("contributions", []))
        cursor = str(payload.get("next_cursor") or "")
        pages += 1
        if not cursor:
            break
        if pages >= 100:
            raise RuntimeError("Contribution intake exceeded 10,000 records; refusing an incomplete catalogue rebuild.")
    return records


def push_contribution_results(results, contribution_ids, token):
    if not token:
        raise SystemExit("CONTRIBUTION_INTAKE_TOKEN is missing; refusing to store contribution results without authentication.")
    ids = list(dict.fromkeys(str(value) for value in contribution_ids if value))
    updated = 0
    for offset in range(0, len(ids), 5):
        entries = [
            {"id": contribution_id, "result": results.get("contributions", {}).get(contribution_id, {})}
            for contribution_id in ids[offset:offset + 5]
        ]
        if not entries:
            continue
        payload = json.dumps({"contributions": entries}).encode("utf-8")
        request = Request(
            RESULTS_URL,
            data=payload,
            headers={
                "Authorization": "Bearer " + token,
                "Content-Type": "application/json",
                "User-Agent": "CinemaWatcherContributionProcessor/1.0",
            },
            method="POST",
        )
        with urlopen(request, timeout=25) as response:
            result = json.loads(response.read().decode("utf-8"))
        if not result.get("ok"):
            raise RuntimeError("Worker refused to store contribution results.")
        updated += int(result.get("updated", 0))
    return updated


def import_fingerprint(row):
    raw = "|".join([
        row.get("title", ""), row.get("year", ""),
        row.get("magnet_uri") or row.get("torrent_url") or "",
        row.get("source_url", "")
    ])
    return "import-" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def public_movie_record(row):
    """Return display metadata only; never include torrent links or rights evidence."""
    tags = row.get("tags") or []
    if isinstance(tags, str):
        tags = [tag.strip() for tag in tags.split(",") if tag.strip()]
    movie = {
        "title": str(row.get("title") or "")[:200],
        "year": str(row.get("year") or "")[:4],
        "language": str(row.get("language") or "")[:80],
        "director": str(row.get("director") or "")[:200],
        "category": str(row.get("category") or "Classic")[:80],
        "tags": [str(tag)[:80] for tag in tags[:30]],
        "description": str(row.get("description") or "")[:3000],
        "poster_url": str(row.get("poster_url") or "")[:2000],
        "subtitle_url": str(row.get("subtitle_url") or "")[:2000],
        "license": str(row.get("license") or "")[:200],
        "release_date": str(row.get("release_date") or "")[:10],
    }
    for key in ("poster_url", "subtitle_url"):
        if movie[key] and not valid_https(movie[key]):
            raise ValueError(f"{key} must be an HTTPS URL before catalogue publication.")
    if not movie["title"]:
        raise ValueError("A catalogue record has no title.")
    return movie


def post_catalogue_batch(token, generation_id, movies, finalize=False):
    payload = json.dumps({
        "generation_id": generation_id,
        "movies": movies,
        "finalize": finalize,
    }).encode("utf-8")
    request = Request(
        CATALOG_SYNC_URL,
        data=payload,
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
            "User-Agent": "CinemaWatcherCatalogueSync/1.0",
        },
        method="POST",
    )
    with urlopen(request, timeout=40) as response:
        result = json.loads(response.read().decode("utf-8"))
    if not result.get("ok"):
        raise RuntimeError("Worker refused the private catalogue sync request.")
    return result


def sync_published_catalogue(token):
    """Atomically replace the D1 catalogue; public JSON files contain no torrents."""
    catalog_path = OUTPUT_PATH / "catalog.json"
    waiting_path = OUTPUT_PATH / "waiting.json"
    if not catalog_path.exists() or not waiting_path.exists():
        raise SystemExit("Importer output is missing; run importer.py before syncing the catalogue.")
    catalog = load_json(catalog_path, {"movies": []}).get("movies", [])
    waiting = load_json(waiting_path, {"movies": []}).get("movies", [])
    generation_id = "gh-" + str(os.environ.get("GITHUB_RUN_ID") or now_iso().replace(":", "").replace("-", ""))
    public_movies = []
    safe_waiting = []
    for row in catalog:
        movie = public_movie_record(row)
        magnet = str(row.get("magnet_uri") or row.get("torrent_url") or "").strip()
        if not (valid_magnet(magnet) or valid_torrent_url(magnet)):
            raise ValueError("Published record has no valid magnet or HTTPS .torrent URL: " + movie["title"])
        public_movies.append({
            "id": import_fingerprint(row),
            "movie": movie,
            "magnet_uri": magnet,
        })
    for row in waiting:
        movie = public_movie_record(row)
        safe_waiting.append({"id": import_fingerprint(row), **movie})
    stored = 0
    for offset in range(0, len(public_movies), 25):
        batch = public_movies[offset:offset + 25]
        result = post_catalogue_batch(token, generation_id, batch, finalize=False)
        stored += int(result.get("stored", 0))
    # This single finalization switches the active catalogue only after all
    # records were safely written. A failed upload leaves the prior generation live.
    post_catalogue_batch(token, generation_id, [], finalize=True)
    safe_catalog = {
        "movies": [{"id": item["id"], **item["movie"]} for item in public_movies]
    }
    save_json(ROOT / "site" / "data" / "catalog.json", safe_catalog)
    save_json(ROOT / "site" / "data" / "waiting.json", {"movies": safe_waiting})
    print(
        f"Private catalogue generation {generation_id} activated in D1: "
        f"{stored} published movie(s); {len(safe_waiting)} waiting record(s). "
        "Public JSON contains display metadata only; torrent links remain in D1."
    )
    return generation_id, stored, len(safe_waiting)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=("process", "finalize", "sync-catalog"), default="process")
    parser.add_argument("--today", help="Override Bangladesh-local date for tests")
    args = parser.parse_args()
    token = os.environ.get("CONTRIBUTION_INTAKE_TOKEN", "")
    if not token:
        raise SystemExit("CONTRIBUTION_INTAKE_TOKEN is missing; refusing to read or write private contributions.")
    results = load_json(RESULTS_PATH, {"contributions": {}})
    if args.phase == "process":
        records = fetch_contributions(token)
        # D1 is authoritative for user-submitted content and its audit timeline.
        for item in records:
            contribution_id = str(item.get("id") or "")
            if contribution_id and isinstance(item.get("result"), dict):
                results.setdefault("contributions", {})[contribution_id] = item["result"]
        queue = load_json(CANDIDATES_PATH, {"candidates": []})
        state = load_json(DISCOVERY_STATE_PATH, {"seen_identifiers": []})
        process_day = date.fromisoformat(args.today) if args.today else date.today()
        daily_search_counts = state.setdefault("daily_search_counts", {})
        used_today = int(daily_search_counts.get(process_day.isoformat(), 0))
        configured_daily_limit = max(0, int(os.environ.get("MAX_MANUAL_TITLE_SEARCHES", "2")))
        remaining_queries = max(0, configured_daily_limit - used_today)
        processed, appended = process_records(
            records, results, queue, as_of=process_day,
            max_title_searches=remaining_queries
        )
        daily_search_counts[process_day.isoformat()] = used_today + int(results.get("last_manual_title_searches", 0))
        state["daily_search_counts"] = daily_search_counts
        save_json(DISCOVERY_STATE_PATH, state)
        save_json(CANDIDATES_PATH, queue)
        save_json(RESULTS_PATH, results)
        pushed = push_contribution_results(
            results, results.get("last_processed_ids", []), token
        )
        print(
            f"Contribution intake processed: {processed}; release packages added to the local importer: {appended}; "
            f"private contribution results saved to D1: {pushed}; "
            f"manual title searches used: {results.get('last_manual_title_searches', 0)}; "
            f"daily Archive query budget used: {daily_search_counts[process_day.isoformat()]}/{configured_daily_limit}."
        )
    elif args.phase == "finalize":
        finalize_import_results(results)
        save_json(RESULTS_PATH, results)
        pushed = push_contribution_results(
            results, results.get("last_finalized_ids", []), token
        )
        rejected = sum(1 for row in results.get("contributions", {}).values() if row.get("status") == "rejected")
        print(f"Contribution importer results finalized. Rejected contributions: {rejected}; private results saved to D1: {pushed}.")
    else:
        sync_published_catalogue(token)


if __name__ == "__main__":
    main()
