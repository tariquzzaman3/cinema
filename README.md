# Cinema Watcher

Cinema Watcher is a free, installable web app for watching films cleared for distribution in Bangladesh. The official streaming site is deployed on Cloudflare Workers at the address above and uses a browser-based WebTorrent player. The old GitHub Pages movie mirror has been retired. A separate contact-only page remains accessible internationally for feedback and copyright reports.

**Live website:** https://cinema.wacher.workers.dev/

## Current release status

- The PWA shell and player are implemented.
- The player passed the final live Sintel playback test and automated browser-behaviour regression tests. The temporary test route has been removed.
- The public catalogue is intentionally empty. A film is added only after a human has verified the exact media file, all video/audio/restoration rights, Bangladesh-only distribution permission, and source-access permission.
- Automated discovery runs every 8 hours. It searches Internet Archive for items with both a video file and a `.torrent` file, and uses Wikipedia open-source/public-domain lists plus Blender Studio’s official Open Movies catalogue as title leads. Letterboxd is manual-only because its terms restrict automated scraping. Discovery can add at most two candidates per day; candidates are never auto-approved. Fully rights-cleared films are scheduled at a maximum of two per day; additional passed films are assigned the next available publication date and kept in `output/waiting.json` until their release date.
- Häxan and Big Buck Bunny remain in the review queue. Do not publish them from the current records.

## Free hosting and deployment

The public streaming service is deployed on Cloudflare Workers at https://cinema.wacher.workers.dev/, with Cloudflare D1 for private contact messages and admin sessions. The legacy GitHub Pages address now serves only a retirement notice; it no longer hosts the player or movie catalogue. The app uses serverless services and does not require a separately managed server.

Changes to the website, Worker, importer catalogue input, or tests on `main` automatically run the Cloudflare deployment workflow. It validates the frontend and importer, builds the rights-cleared catalogue, applies D1 migrations, and deploys the Worker plus `site/` assets. It can also be run manually from **Actions → Deploy Cinema Watcher to Cloudflare**.


## Contact form and private admin inbox

The public **Contact us** form stores messages in the private Cloudflare D1 database. Visitors in Bangladesh can use the homepage button; visitors outside Bangladesh can use the worldwide contact-only page at https://cinema.wacher.workers.dev/contact. Both routes accept problems, feedback, suggestions, questions, and copyright reports. Copyright reports should include the film title, exact page/file URL, and supporting rights information. The footer also links to the project support page: https://www.supportkori.com/tariquzzaman. The private admin page is available at `/archive-07-console`; sign-in requires the configured admin email and password, followed by a one-time code sent by email. The admin inbox can mark messages as read/replied/archived or permanently delete them. The console also manages manually entered film candidates, waiting/review/published states, categories, tags, release limits and security events. Three failed password or OTP attempts within one hour trigger a site-wide one-hour 404 lockout and an email security alert. The hidden route is an extra layer; password and email OTP remain the actual authentication. Admin API responses are excluded from the service-worker cache.

Email notifications and one-time login codes use the Resend email API. To enable the full workflow, add these as **GitHub repository Actions secrets** (never commit them to source files):

- `ADMIN_EMAIL` — the private admin inbox address.
- `ADMIN_PASSWORD` — a strong, unique admin password.
- `RESEND_API_KEY` — a Resend sending-only API key.
- `RESEND_FROM_EMAIL` — a sender address authorized by Resend. For initial testing, Resend's `onboarding@resend.dev` sender can only deliver to the email address associated with the Resend account; a verified sender domain is needed for other recipients.
- `SESSION_SECRET` — optional additional random secret for session/OTP hashing; if omitted, the private admin password is used as the fallback pepper.

The Cloudflare deployment workflow transfers any configured secrets to Worker secrets, applies pending D1 migrations, validates the player and importer, and deploys the Worker plus the existing `site/` assets. The public email address and password are never embedded in frontend files. If the Resend/admin secrets are not yet configured, contact messages can still be stored in D1, but email notifications and admin sign-in remain unavailable until setup is complete.

## Rights review comes first

A torrent link or an old release year does **not** prove that a particular copy can be redistributed. The original film, soundtrack, restoration, subtitles, posters, and other additions may have different rights. Copyright rules also differ by country.

The importer does not make legal determinations. It checks that the required evidence fields are present and correctly formatted, and it now accepts only the exact distribution scope `Bangladesh only`. A successful GitHub Actions run is a data-validation result, **not** legal approval. Under Bangladesh Copyright Act 2023 section 23, the film term is generally measured from publication—not the director's death; section 24 separately addresses sound recordings. This remains a preliminary legal screen, not clearance of a particular copy. The Worker restricts public site and catalogue requests to Cloudflare geolocation country code BD and returns HTTP 451 elsewhere. The admin console remains available behind its existing password-and-OTP authentication. Country checks are IP-based, so VPNs, proxies, or previously cached/offline content can bypass or complicate the restriction; geoblocking is not proof of copyright permission or a guarantee of territorial exclusivity.

Read [RIGHTS_REVIEW.md](RIGHTS_REVIEW.md) before approving any film.

## Importer

The importer uses Python's standard library and a manually prepared CSV:

- `input/movies.csv` — human-reviewed candidate entries.
- `output/approved.json` — all rights-cleared entries with their assigned release dates.
- `output/waiting.json` — rights-cleared films scheduled for a future date; they leave this list when their release date arrives and they enter the public catalogue.
- `output/catalog.json` — only approved entries whose release date has arrived.
- `output/review.csv` — incomplete, unverified, or over-limit entries.
- `input/discovery-candidates.json` — daily old-film discovery leads; never public catalogue entries.

Discovery reads Wikipedia pages through the Wikimedia parse API and reads the official Blender Open Movies title catalogue. It does not scrape Letterboxd. It does not download or store movie video files; it only records public `.torrent` URLs for human review. The µTorrent Licensed Sample Torrents page is also used for its three named Blender samples. Archive 07 also provides manual title-search links for the Library of Congress, National Archives Catalog, U.S. Copyright Office Public Records System, and Bangladesh Copyright Office. A public torrent link is not permission to mirror, rehost, or redistribute a film.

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
