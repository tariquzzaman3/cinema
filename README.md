# Cinema Watcher

Cinema Watcher is a free, installable web app for watching films that are cleared for public distribution. The primary public site is deployed on Cloudflare Workers at the address above and uses a browser-based WebTorrent player. The existing GitHub Pages workflow is retained as a separate fallback deployment.

**Live website:** https://cinema.wacher.workers.dev/

## Current release status

- The PWA shell and player are implemented.
- The player passed the final live Sintel playback test and automated browser-behaviour regression tests. The temporary test route has been removed.
- The public catalogue is intentionally empty. A film is added only after a human has verified the exact media file, all video/audio/restoration rights, distribution territory, and source-access permission.
- Automated discovery runs every 8 hours and finds at most one old-film candidate per run. Candidates are never auto-approved. Fully rights-cleared films are scheduled at a maximum of two per day; additional passed films are assigned the next available publication date and kept in `output/waiting.json` until their release date.
- Häxan and Big Buck Bunny remain in the review queue. Do not publish them from the current records.

## Free hosting and deployment

The primary public website is deployed on Cloudflare Workers at https://cinema.wacher.workers.dev/. The existing GitHub Actions workflow also publishes a GitHub Pages fallback copy. There is no paid hosting, application server, or database.

Changes to the website, importer catalogue input, or player tests on `main` automatically run the publish workflow. The workflow runs JavaScript syntax checks and player regression tests, builds the rights-cleared catalogue, then deploys the static `site/` directory. It can also be run manually from **Actions → Publish Cinema Watcher website**.

## Rights review comes first

A torrent link or an old release year does **not** prove that a particular copy can be redistributed. The original film, soundtrack, restoration, subtitles, posters, and other additions may have different rights. Copyright rules also differ by country.

The importer does not make legal determinations. It checks that the required evidence fields are present and correctly formatted. A successful GitHub Actions run is a data-validation result, **not** legal approval. Under Bangladesh Copyright Act 2023 section 23, the film term is generally measured from publication—not the director's death. This is only a Bangladesh-specific age screen; global distribution still requires territory-by-territory clearance.

Read [RIGHTS_REVIEW.md](RIGHTS_REVIEW.md) before approving any film.

## Importer

The importer uses Python's standard library and a manually prepared CSV:

- `input/movies.csv` — human-reviewed candidate entries.
- `output/approved.json` — all rights-cleared entries with their assigned release dates.
- `output/waiting.json` — rights-cleared films scheduled for a future date; they leave this list when their release date arrives and they enter the public catalogue.
- `output/catalog.json` — only approved entries whose release date has arrived.
- `output/review.csv` — incomplete, unverified, or over-limit entries.
- `input/discovery-candidates.json` — daily old-film discovery leads; never public catalogue entries.

It does not scrape websites or download torrents. A public torrent link is not permission to scrape, mirror, rehost, or redistribute a film.

## Website and player

The installable PWA and player are in [`site/`](site/). See [`site/README.md`](site/README.md) for features, controls, testing notes, and browser limitations.

## CSV fields and importer workflow

Keep the existing CSV header unchanged. Add an entry only after verifying the exact file and supporting rights evidence. If any item is uncertain, leave it unverified so it remains in the review queue.

For the detailed field definitions, approval requirements, and optional local importer command, see the sections below in this README and [RIGHTS_REVIEW.md](RIGHTS_REVIEW.md).

### Rights status values

For `video_rights_status` and `audio_rights_status`:

- `verified_public_domain`
- `verified_open_license`
- `permission_granted`
- `unverified`
- `rejected`

For `audio_rights_status`, `no_audio` is also allowed only when the exact file has been inspected and evidence is supplied.

For `restoration_rights_status`, the same approved statuses apply, plus `not_applicable` only when evidence supports that no separately protected restoration/addition is present.

### Source access values

- `manual_only` — manual use only; no automated scraping.
- `automation_allowed` — the source's terms clearly allow the planned automated access.
- `permission_granted` — written permission covers the planned access.
- `not_checked` — remains in review.
- `prohibited` — the planned access method must not be used.

These values concern access to the source website; they do not grant copyright to a film.

### Required before approval

- video rights status and evidence;
- audio-track description and rights evidence (or documented `no_audio`);
- restoration status and evidence (or documented `not_applicable`);
- distribution territory/scope and supporting evidence;
- exact media filename and a 64-character SHA-256 checksum;
- source page and torrent/magnet reference;
- source-access status and supporting evidence.

A SHA-256 checksum identifies the exact file reviewed; it does not prove copyright status. A human must verify that the evidence is genuine, relevant, and covers the exact edition and intended public distribution.
