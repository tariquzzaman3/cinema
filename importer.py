#!/usr/bin/env python3
"""Build a rights-review queue and approved catalogue from a CSV.

This importer does not scrape websites, download torrents, or decide copyright.
A person must verify rights and provide a supporting evidence URL.
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "input" / "movies.csv"
OUTPUT = ROOT / "output"
APPROVED_STATUSES = {
    "verified_public_domain",
    "verified_open_license",
    "permission_granted",
}
ALL_STATUSES = APPROVED_STATUSES | {"unverified", "rejected"}
FIELDS = [
    "title", "year", "source_name", "source_url", "torrent_url",
    "magnet_uri", "rights_status", "rights_evidence_url", "license", "notes",
]


def clean(row):
    return {field: (row.get(field) or "").strip() for field in FIELDS}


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

            status = row["rights_status"].casefold()
            reasons = []
            if status not in ALL_STATUSES:
                reasons.append("Unknown or missing rights_status")
            elif status not in APPROVED_STATUSES:
                reasons.append("Rights status is not approved")
            if status in APPROVED_STATUSES and not row["rights_evidence_url"]:
                reasons.append("Missing rights evidence URL")
            if not row["source_url"]:
                reasons.append("Missing source page URL")
            if not row["torrent_url"] and not row["magnet_uri"]:
                reasons.append("No torrent URL or magnet URI supplied")

            row["import_line"] = str(line_number)
            if reasons:
                row["review_reasons"] = "; ".join(reasons)
                review.append(row)
            else:
                approved.append(row)

    (OUTPUT / "approved.json").write_text(
        json.dumps(approved, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    review_fields = FIELDS + ["import_line", "review_reasons"]
    with (OUTPUT / "review.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=review_fields)
        writer.writeheader()
        writer.writerows(review)

    print(
        f"Finished. Approved: {len(approved)} | "
        f"Needs review: {len(review)} | Duplicates skipped: {duplicates}"
    )


if __name__ == "__main__":
    main()
