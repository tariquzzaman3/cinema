#!/usr/bin/env python3
"""Build a conservative approved catalogue and a human review queue.

This importer does not scrape websites, download torrents, inspect media files,
or decide copyright. Approval requires a human to verify the exact file and
provide evidence for the video, audio, restoration, and distribution scope.
"""
import csv
import json
import os
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "input" / "movies.csv"
OUTPUT = ROOT / "output"

APPROVED_RIGHTS = {
    "verified_public_domain",
    "verified_open_license",
    "permission_granted",
}
VIDEO_STATUSES = APPROVED_RIGHTS | {"unverified", "rejected"}
AUDIO_STATUSES = APPROVED_RIGHTS | {"no_audio", "unverified", "rejected"}
RESTORATION_STATUSES = APPROVED_RIGHTS | {
    "not_applicable", "unverified", "rejected"
}
SOURCE_ACCESS_STATUSES = {
    "manual_only",
    "automation_allowed",
    "permission_granted",
    "not_checked",
    "prohibited",
}
FIELDS = [
    "title",
    "year",
    "language",
    "director",
    "category",
    "tags",
    "description",
    "poster_url",
    "subtitle_url",
    "source_name",
    "source_url",
    "torrent_url",
    "magnet_uri",
    "video_rights_status",
    "video_rights_evidence_url",
    "audio_track_description",
    "audio_rights_status",
    "audio_rights_evidence_url",
    "restoration_rights_status",
    "restoration_rights_evidence_url",
    "distribution_scope",
    "distribution_rights_evidence_url",
    "source_access_status",
    "source_access_evidence_url",
    "file_name",
    "file_sha256",
    "license",
    "notes",
    "release_date",
]


def clean(row):
    cleaned = {field: (row.get(field) or "").strip() for field in FIELDS}
    cleaned["tags"] = [tag.strip() for tag in cleaned.get("tags", "").split(",") if tag.strip()]
    return cleaned


def check_rights(row, field, allowed_statuses, label, reasons):
    status = row[field].casefold()
    if status not in allowed_statuses:
        reasons.append(f"Unknown or missing {field}")
    elif status not in APPROVED_RIGHTS and status not in {"no_audio", "not_applicable"}:
        reasons.append(f"{label} rights are not cleared")
    if status in APPROVED_RIGHTS | {"no_audio", "not_applicable"}:
        evidence_field = field.replace("_status", "_evidence_url")
        if not row[evidence_field]:
            reasons.append(f"Missing {label.lower()} rights evidence URL")


def main():
    if not INPUT.exists():
        raise SystemExit(f"Input file not found: {INPUT}")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    approved = []
    review = []
    seen = set()
    duplicates = 0

    with INPUT.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        missing = [field for field in FIELDS if field not in (reader.fieldnames or [])]
        if missing:
            raise SystemExit("CSV is missing columns: " + ", ".join(missing))

        for line_number, raw in enumerate(reader, start=2):
            row = clean(raw)
            if not row["title"]:
                continue

            key = (row["title"].casefold(), row["year"], row["source_url"].casefold())
            if key in seen:
                duplicates += 1
                continue
            seen.add(key)

            reasons = []
            check_rights(row, "video_rights_status", VIDEO_STATUSES, "Video", reasons)
            check_rights(row, "audio_rights_status", AUDIO_STATUSES, "Audio", reasons)
            check_rights(
                row, "restoration_rights_status", RESTORATION_STATUSES,
                "Restoration", reasons
            )

            if not row["audio_track_description"]:
                reasons.append("Missing audio track description")
            if row["distribution_scope"].strip().casefold() != "bangladesh only":
                reasons.append("Distribution scope must be exactly 'Bangladesh only' for this project")
            if not row["distribution_rights_evidence_url"]:
                reasons.append("Missing evidence for the distribution scope")
            if not row["source_url"]:
                reasons.append("Missing source page URL")
            if not row["torrent_url"] and not row["magnet_uri"]:
                reasons.append("No torrent URL or magnet URI supplied")

            access_status = row["source_access_status"].casefold()
            if access_status not in SOURCE_ACCESS_STATUSES:
                reasons.append("Unknown or missing source_access_status")
            elif access_status == "not_checked":
                reasons.append("Source access terms have not been checked")
            elif access_status == "prohibited":
                reasons.append("Source prohibits the planned access method")
            elif not row["source_access_evidence_url"]:
                reasons.append("Missing evidence for source access permission")

            if not row["file_name"]:
                reasons.append("Exact media file has not been identified")
            if not re.fullmatch(r"[0-9a-fA-F]{64}", row["file_sha256"]):
                reasons.append("Missing or invalid SHA-256 for the exact media file")

            if not row["release_date"]:
                reasons.append("Missing release_date; schedule the film only after rights review")
            else:
                try:
                    date.fromisoformat(row["release_date"])
                except ValueError:
                    reasons.append("release_date must use YYYY-MM-DD format")

            row["import_line"] = str(line_number)
            if reasons:
                row["review_reasons"] = "; ".join(reasons)
                review.append(row)
            else:
                approved.append(row)

    # Keep every rights-cleared film approved. If a date already has two
    # releases, roll the extra film forward to the next date with a free slot.
    # This creates a durable waiting list instead of sending passed films back
    # to rights review or dropping them.
    release_counts = {}
    daily_limit = max(1, min(10, int(os.environ.get("MAX_DAILY_RELEASES", "2"))))
    for row in approved:
        release_day = date.fromisoformat(row["release_date"])
        while release_counts.get(release_day.isoformat(), 0) >= daily_limit:
            release_day = date.fromordinal(release_day.toordinal() + 1)
        row["release_date"] = release_day.isoformat()
        release_counts[row["release_date"]] = release_counts.get(row["release_date"], 0) + 1

    today = date.today()
    catalogue = [row for row in approved if date.fromisoformat(row["release_date"]) <= today]
    waiting = [row for row in approved if date.fromisoformat(row["release_date"]) > today]

    (OUTPUT / "catalog.json").write_text(
        json.dumps({"movies": catalogue}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    (OUTPUT / "approved.json").write_text(
        json.dumps(approved, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    # Future, rights-cleared films only. Published films disappear on the next
    # importer run because their release date is no longer in the future.
    (OUTPUT / "waiting.json").write_text(
        json.dumps({"movies": waiting}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    review_fields = FIELDS + ["import_line", "review_reasons"]
    with (OUTPUT / "review.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=review_fields)
        writer.writeheader()
        writer.writerows(review)

    print(
        f"Finished. Approved: {len(approved)} | "
        f"Waiting for publication: {len(waiting)} | Needs review: {len(review)} | Duplicates skipped: {duplicates}"
    )


if __name__ == "__main__":
    main()
