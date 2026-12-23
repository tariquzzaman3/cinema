# OpenCinema Importer

A free, lightweight importer foundation for the OpenCinema catalogue of public-domain and openly licensed films.

## Current milestone

This project uses a manually prepared CSV and a free GitHub Actions workflow to create:

- `output/approved.json` — only records that pass the project's required rights-evidence and exact-file checks.
- `output/review.csv` — everything incomplete, uncertain, or not cleared.

It uses Python's standard library. No paid API, database, server, or hosting service is required for this importer.

## Important: a movie title is not a rights clearance

A torrent listing or an old release year does **not** prove that a particular copy can be redistributed. The original film, soundtrack, restoration, subtitles, and other additions may have different rights. Copyright rules also differ by country.

The importer does not make legal determinations. It only checks that a human reviewer has filled in the required fields. A successful GitHub Actions run is a data-validation result, **not** legal approval.

Read **[RIGHTS_REVIEW.md](RIGHTS_REVIEW.md)** before approving any film.

## Use it in your browser

1. Open `input/movies.csv` in GitHub and choose the pencil icon to edit it.
2. Add a row using the existing header. Do not remove or rename columns.
3. Keep uncertain or incomplete fields blank and use `unverified` / `not_checked`; those records will remain in the review queue.
4. Commit your changes to the `main` branch.
5. GitHub Actions runs the importer automatically after a CSV change.
6. Open **Actions → Validate movie catalogue**, select the latest run, and download the `opencinema-import-results` artifact.

You can also run the workflow manually from **Actions → Validate movie catalogue → Run workflow**.

## CSV fields

The header contains these fields:

```csv
title,year,source_name,source_url,torrent_url,magnet_uri,video_rights_status,video_rights_evidence_url,audio_track_description,audio_rights_status,audio_rights_evidence_url,restoration_rights_status,restoration_rights_evidence_url,distribution_scope,distribution_rights_evidence_url,source_access_status,source_access_evidence_url,file_name,file_sha256,license,notes
```

### Rights status values

For `video_rights_status` and `audio_rights_status`:

- `verified_public_domain`
- `verified_open_license`
- `permission_granted`
- `unverified`
- `rejected`

For `audio_rights_status`, `no_audio` is also allowed only when the exact file has been inspected and evidence is supplied.

For `restoration_rights_status`, the same approved statuses apply, plus `not_applicable` when evidence supports that no separately protected restoration/addition is present. Otherwise use `unverified` or `rejected`.

### Source access values

- `manual_only` — manual use only; no automated scraping.
- `automation_allowed` — the source's terms clearly allow the planned automated access.
- `permission_granted` — written permission covers the planned access.
- `not_checked` — remains in review.
- `prohibited` — the planned access method must not be used.

These values concern access to the source website; they do not grant copyright to a film.

### What must be present before approval

- rights status and evidence for the original video;
- audio-track description and rights evidence (or documented `no_audio`);
- restoration status and evidence (or documented `not_applicable`);
- distribution territory/scope and supporting evidence;
- exact media filename and a 64-character SHA-256 checksum;
- source page and torrent/magnet reference;
- source access status and evidence.

A SHA-256 checksum identifies the exact file reviewed; it does not prove copyright status. A human must verify that all evidence is genuine and covers the exact edition and intended public distribution.

## Current test entry

`Häxan (1922)` is deliberately marked unverified. Its exact torrent file, audio, restoration, and distribution rights have not been established. Do not stream or publish it from this entry.

## Automated importing

This version does not scrape websites or download torrents. We will add an automatic source picker only after the source's terms, robots.txt, and permission for the planned automated access have been checked. A public torrent link is not permission to scrape, mirror, or redistribute the file.

## Run locally (optional)

If Python 3 is installed:

```bash
python3 importer.py
```

## First frontend implementation

The initial installable PWA and WebTorrent player are in **[site/](site/)**. Start with [site/README.md](site/README.md) for the catalogue format, current player features, limitations, and preview/publishing notes.

The catalogue is intentionally empty until a film passes the full rights and exact-file review. The frontend does not treat a torrent listing as distribution permission.
