# OpenCinema Importer

A free, lightweight importer foundation for the OpenCinema catalogue of public-domain and openly licensed films.

## Current milestone

This first version accepts a manually prepared CSV, checks the records, skips duplicates, and creates two files:

- `output/approved.json` — records marked as rights-checked and containing a rights-evidence URL.
- `output/review.csv` — records that still need review or are missing required information.

It uses Python's standard library. No API key, database, paid service, or video server is required.

## Important rights rule

A movie appearing on a torrent website does **not** prove that it is public domain or that redistribution is authorized. Verify the exact film and edition, and keep a link to reliable rights evidence. The importer does not make legal determinations; approval is a human review step.

This version does not scrape websites, download torrents, or automatically publish unverified links. Automated source importing should be added only after the source's terms and permission for automated access have been checked.

## Use it in your browser

1. Open `input/movies.csv` in GitHub and choose the pencil icon to edit it.
2. Add movie rows. Keep the header row unchanged.
3. Commit your changes to the `main` branch.
4. GitHub Actions will run the importer automatically.
5. Open the repository's **Actions** tab, select **Validate movie catalogue**, and open the latest run.
6. Download the `opencinema-import-results` artifact to inspect the JSON and review CSV.

You can also run the workflow manually using **Actions → Validate movie catalogue → Run workflow**.

## Run locally (optional)

If Python 3 is installed:

```bash
python3 importer.py
```

## CSV columns

`title,year,source_name,source_url,torrent_url,magnet_uri,rights_status,rights_evidence_url,license,notes`

Allowed `rights_status` values:

- `verified_public_domain`
- `verified_open_license`
- `permission_granted`
- `unverified`
- `rejected`

Only the first three statuses can enter `approved.json`, and only when a rights-evidence URL is supplied. A torrent URL is a source link, not proof of rights. Human review is still required.

## Next milestone

After this basic workflow is tested, we can investigate whether a permitted catalogue feed or other authorized source can be imported automatically. We should not assume that a website allows scraping or that every listed film is legally redistributable.
