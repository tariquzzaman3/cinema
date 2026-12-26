# Cinema Watcher: film rights and file verification checklist

Use this checklist for every edition before it can enter `output/approved.json`. This is a cautious project workflow, not legal advice. If evidence is unclear, leave the title in review.

## 1. Identify the exact file

- Use a source only when you are allowed to access and use it. Do not download a torrent merely because a listing exists.
- Record the exact filename and the torrent or source reference.
- Inspect the actual media file, not just the catalogue page. In VLC, open **Tools → Codec Information** and record the duration, video stream, audio stream(s), and subtitle tracks.
- Calculate a SHA-256 checksum locally with a trusted offline file-hash utility. Put the exact filename and 64-character SHA-256 value in the CSV.
- The SHA-256 value identifies the exact bytes reviewed. It does **not** prove that the file is public domain or licensed.

If the file cannot be lawfully accessed and inspected, leave its filename and checksum blank and keep it in review.

## 2. Apply the correct term of protection

Do not use the director's date of death as the automatic expiry test for the film itself. Bangladesh's Copyright Act 2023, section 23, gives films a term measured from the year of publication: 60 years from the beginning of the calendar year following publication. Under that calculation, during 2026 a film first published in 1965 or earlier may have completed the Bangladesh film term. See the [official section 23 text](https://bdlaws.minlaw.gov.bd/act-print-1452/section-print-52649.html).

This date calculation is only a preliminary Bangladesh screen. It does not prove that a particular edition or file is clear, and it does not clear separately protected music, performances, restoration, subtitles, posters, or the particular copy. Cinema Watcher now accepts only distribution evidence that explicitly covers Bangladesh. The website uses Cloudflare's request geolocation to block non-Bangladesh visitor requests; this IP-based control can be bypassed or obscured by VPNs/proxies and does not create copyright permission. Do not publish a title unless the evidence covers the intended public distribution in Bangladesh and the exact media edition.

## 3. Clear the picture / original film rights

Find evidence for the underlying film itself. Prefer primary evidence such as:
- an official copyright-office record or applicable legal record;
- an official archive or film institute record with rights information;
- a rights-holder's written permission or a clear open licence.

Record the relevant country, publication date, creator/producer information, and exact edition. A release year alone is not enough. Copyright rules differ between countries. Do not assume that a film public-domain in one country is public-domain worldwide.

## 4. Clear every audio track separately

Inspect the actual file and identify what it contains:
- original music or a later musical score;
- a separately recorded soundtrack;
- narration, commentary, dubbing, or voice-over;
- added sound effects.

For every included audio component, obtain rights evidence covering public streaming / making available to the public. A silent film can still have a newly added, protected soundtrack. Use `no_audio` only when the inspected file genuinely has no audio track, and record evidence of that inspection.

## 5. Check restoration and other additions

Identify whether the copy uses a modern scan, restoration, tinting/colourisation, replacement intertitles, subtitles, translation, or other additions. Clear any protected additions or use an edition for which the rights are documented. Use `not_applicable` only when the edition is genuinely an unmodified/original presentation and you have evidence for that conclusion.

Posters, cover art, stills, subtitles, and promotional text can have separate rights. Do not assume that approval of the video also approves those assets.

## 6. Record where distribution is allowed

For Cinema Watcher, set `distribution_scope` to exactly `Bangladesh only` and link evidence that supports that scope. The importer rejects other territory labels. Do not publish films whose evidence covers only another country, or whose territorial permission is unclear; keep them out of the public catalogue.

Examples of why local checks matter:
- Bangladesh's Copyright Act 2023 has separate terms for films (section 23) and sound recordings (section 24): [official law text](https://bdlaws.minlaw.gov.bd/act-print-1452/section-print-52649.html).
- The U.S. Library of Congress says copyright terms depend on the facts and points users to Copyright Office records; its public-domain date guidance is U.S.-specific: [Library of Congress guidance](https://ask.loc.gov/film-tv-video/faq/302791).

These sources are starting points, not a legal clearance for a particular file.

## 7. Discovery sources and automated access

Cinema Watcher uses these sources as discovery leads, not as legal clearance:

- Internet Archive: searches metadata for allowlisted uploader-declared licences and records an item only when a public video file and an Archive `.torrent` file are both listed.
- Wikipedia's [List of open-source films](https://en.wikipedia.org/wiki/List_of_open-source_films): title and licence-label leads. CC BY / CC BY-SA / CC0 labels are only clues; verify the original rights-holder's exact licence.
- Wikipedia's [List of films in the public domain in the United States](https://en.wikipedia.org/wiki/List_of_films_in_the_public_domain_in_the_United_States): title leads only. The automated screen only queues titles whose release year also passes the preliminary Bangladesh publication-term filter. A U.S. public-domain claim is not Bangladesh clearance.
- Blender Studio's [official Open Movies catalogue](https://studio.blender.org/films/): official title leads. Check the exact film's own licence and the exact torrent edition before use.
- µTorrent's [Licensed Sample Torrents](https://www.utorrent.com/licensed-samples/): direct `.torrent` links for Sintel, Tears of Steel and Big Buck Bunny. The page states CC BY 3.0 for these samples; verify the exact content and rights scope independently.
- Letterboxd's [Public Domain list](https://letterboxd.com/robbob01/list/public-domain/): manual research reference only. Do not scrape or export the list automatically unless Letterboxd authorises it.
- For title-by-title human checks, Archive 07 also provides links to the [Library of Congress film/video catalogue](https://www.loc.gov/film-and-videos/), the [National Archives Catalog](https://catalog.archives.gov/), the [U.S. Copyright Office Public Records System](https://publicrecords.copyright.gov/), and the [Bangladesh Copyright Office](https://copyrightoffice.gov.bd/). These are research entry points, not automatic determinations. The National Archives API requires an API key and its terms say not to cache/store returned content; Cinema Watcher therefore provides the manual catalogue link instead of querying or storing NARA records.

The automated Archive search requires a listed video file and a listed `.torrent` file before placing an Archive item in the candidate queue. The three direct µTorrent sample links are a separate source path and enter review with their direct torrent URL. The torrent link is a source pointer, not a statement that the uploader owns the rights. Discovery may return no candidates even when a source list contains many titles.

## 7. Check source access separately from copyright

Copyright permission and permission to automate a website are different questions.

- `manual_only`: terms/evidence support manual use only; do not build a scraper for this source.
- `automation_allowed`: the source's terms or written permission clearly allow the planned automated access.
- `permission_granted`: written permission covers the planned access.
- `not_checked`: keep in review.
- `prohibited`: do not automate or use the source in the planned way.

Check the site's terms and robots.txt, and ask the site owner when unclear. A public page or torrent link is not permission to scrape, mirror, rehost, or redistribute the file.

## 8. Approval rule

The importer only places a row in `approved.json` when all of these are present:
- approved video rights status and evidence;
- approved audio rights status and evidence, or documented `no_audio`;
- approved restoration status and evidence, or documented `not_applicable`;
- distribution scope and evidence;
- exact media filename and valid SHA-256;
- source page and torrent/magnet reference;
- source-access status and supporting evidence;
- a scheduled `release_date` in YYYY-MM-DD format. The importer enforces a maximum of two approved films per date.

The scheduled discovery job can add up to two torrent-backed candidates per day. It uses Internet Archive searches plus title leads from the two Wikipedia lists and Blender Studio. It does not scrape Letterboxd. An item needs a listed video and .torrent file, but the uploader-declared licence and list entries are not legal clearance. The candidate queue is not used by the public catalogue. Only manually reviewed rows in `input/movies.csv` can pass the importer.

The importer checks that fields exist and have valid formats. A human must still verify that the evidence is authentic, relevant, and covers the exact file and intended distribution. Never treat a successful GitHub Actions run as legal approval.

## Cinema Watcher's current example: Häxan (1922)

The entry currently remains `unverified`. The Criterion Collection documents a later 2K restoration and music arrangements/performances for later editions: [Criterion's edition notes](https://www.criterion.com/films/352-h-xan). Therefore the original film's date cannot clear the soundtrack or restoration in a particular torrent copy. The Public Domain Torrents homepage itself says its listings are “believed” to be public domain and notes that previously listed films were misidentified: [source homepage](https://www.publicdomaintorrents.info/).

Do not approve this entry until the exact file, audio, restoration, distribution territories, and source-access permissions have been checked.
