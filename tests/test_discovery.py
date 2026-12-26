import unittest
from datetime import date
from urllib.parse import unquote

import discover_films


WIKI_OPEN_HTML = """
<table class="wikitable">
<tr><th>Title</th><th>Released</th><th>CC license</th></tr>
<tr><td><a href="/wiki/Elephants_Dream">Elephants Dream</a></td><td>March 2006</td><td>BY 2.5</td></tr>
<tr><td><a href="/wiki/No_Commercial">No Commercial</a></td><td>2007</td><td>BY-NC-SA 2.5</td></tr>
<tr><td><a href="/wiki/No_Derivatives">No Derivatives</a></td><td>2008</td><td>BY-ND 3.0</td></tr>
<tr><td><a href="/wiki/Sintel">Sintel</a></td><td>2010</td><td>BY 3.0</td></tr>
</table>
"""

WIKI_PD_HTML = """
<table class="wikitable">
<tr><th>Film title</th><th>Release year</th><th>Director</th></tr>
<tr><td><a href="/wiki/Old_Film">Old Film</a></td><td>1940</td><td>Director</td></tr>
<tr><td><a href="/wiki/Recent_PD">Recent PD</a></td><td>1970</td><td>Director</td></tr>
</table>
"""


class DiscoveryTests(unittest.TestCase):
    def test_bangladesh_cutoff_is_publication_based(self):
        self.assertEqual(discover_films.bangladesh_publication_cutoff(date(2026, 12, 24)), 1965)
        self.assertEqual(discover_films.bangladesh_publication_cutoff(date(2027, 1, 1)), 1966)

    def test_only_allowlisted_declared_licenses_are_candidates(self):
        self.assertTrue(discover_films.is_candidate_license("https://creativecommons.org/publicdomain/mark/1.0/"))
        self.assertTrue(discover_films.is_candidate_license("https://creativecommons.org/licenses/by/4.0/"))
        self.assertTrue(discover_films.is_candidate_license("https://creativecommons.org/licenses/by-sa/3.0/"))
        self.assertFalse(discover_films.is_candidate_license("https://creativecommons.org/licenses/by-nc/4.0/"))
        self.assertFalse(discover_films.is_candidate_license("https://creativecommons.org/licenses/by-nd/4.0/"))
        self.assertFalse(discover_films.is_candidate_license(""))

    def test_list_license_labels_exclude_noncommercial_and_no_derivatives(self):
        self.assertTrue(discover_films.is_reusable_license_label("BY 2.5"))
        self.assertTrue(discover_films.is_reusable_license_label("BY-SA 3.0"))
        self.assertTrue(discover_films.is_reusable_license_label("CC0 1.0"))
        self.assertFalse(discover_films.is_reusable_license_label("BY-NC-SA 2.5"))
        self.assertFalse(discover_films.is_reusable_license_label("BY-ND 3.0"))

    def test_wikipedia_open_source_list_parser(self):
        leads = discover_films.parse_wikipedia_leads(
            WIKI_OPEN_HTML, "Open-source films", "https://en.wikipedia.org/wiki/List_of_open-source_films",
            "open_source", 1965,
        )
        self.assertEqual([x["title"] for x in leads], ["Elephants Dream", "Sintel"])
        self.assertEqual(leads[0]["year"], 2006)
        self.assertEqual(leads[0]["source_url"], "https://en.wikipedia.org/wiki/Elephants_Dream")

    def test_us_public_domain_list_is_only_used_when_year_passes_bangladesh_screen(self):
        leads = discover_films.parse_wikipedia_leads(
            WIKI_PD_HTML, "U.S. public-domain films", "https://en.wikipedia.org/wiki/List",
            "us_public_domain", 1965,
        )
        self.assertEqual([x["title"] for x in leads], ["Old Film"])

    def test_torrent_files_are_detected_and_private_torrents_ignored(self):
        files = [
            {"name": "film.mp4"},
            {"name": "poster.jpg"},
            {"name": "film_archive.torrent"},
            {"name": "private.torrent", "private": "true"},
        ]
        found = discover_films.torrent_files(files, "sample-item")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["name"], "film_archive.torrent")
        self.assertEqual(found[0]["url"], "https://archive.org/download/sample-item/film_archive.torrent")
        self.assertEqual(discover_films.video_files(files), ["film.mp4"])

    def test_rights_research_links_include_official_title_searches(self):
        links = discover_films.rights_research_links("Sita Sings the Blues")
        urls = {item["label"]: item["url"] for item in links}
        loc = next(url for label, url in urls.items() if "Library of Congress" in label)
        self.assertIn("Sita+Sings+the+Blues", loc)
        self.assertTrue(any("archives.gov" in url for url in urls.values()))
        self.assertTrue(any("publicrecords.copyright.gov" in url for url in urls.values()))
        self.assertTrue(any("copyrightoffice.gov.bd" in url for url in urls.values()))

    def test_candidate_requires_both_video_and_torrent(self):
        base = {
            "metadata": {
                "title": "Classic Film", "year": "1930",
                "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/",
            },
        }
        no_torrent = {
            **base,
            "files": [{"name": "classic.mp4"}],
        }
        self.assertIsNone(discover_films._create_candidate(
            {"identifier": "classic", "title": "Classic Film", "year": "1930"},
            date(2026, 12, 24), 1965, lambda _: no_torrent, [],
        ))

    def test_discovery_is_capped_and_never_approves(self):
        calls = []

        def fake_fetch(url):
            calls.append(url)
            if "advancedsearch.php" in url:
                return {"response": {"docs": [
                    {"identifier": f"film{i}", "title": f"Film {i}", "year": "1930",
                     "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/"}
                    for i in range(5)
                ]}}
            identifier = url.rsplit("/", 1)[-1]
            return {
                "metadata": {"title": identifier.replace("film", "Film"), "year": "1930",
                    "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/"},
                "files": [{"name": f"{identifier}.mp4"}, {"name": f"{identifier}_archive.torrent"}],
            }

        state = {"seen_identifiers": ["utorrent-licensed-sample-sintel", "utorrent-licensed-sample-tearsofsteel", "utorrent-licensed-sample-bigbuckbunny"]}
        queue = {"candidates": []}
        added = discover_films.discover(
            date(2026, 12, 24), state, queue, fetcher=fake_fetch,
            source_fetcher=lambda _: {"parse": {"text": ""}},
            sleeper=lambda _: None, max_new=2, max_searches=1,
        )
        self.assertEqual(len(added), 2)
        self.assertEqual(len(queue["candidates"]), 2)
        self.assertTrue(all(item["review_status"] == "needs_human_rights_review" for item in added))
        self.assertTrue(all(item["candidate_torrent_urls"] for item in added))
        self.assertEqual(state["last_run_added"], 2)
        self.assertEqual(state["last_run_archive_queries"], 1)

    def test_source_leads_are_searched_and_candidate_links_to_both_sources(self):
        urls = []

        def archive_fetch(url):
            urls.append(url)
            if "advancedsearch.php" in url:
                return {"response": {"docs": [
                    {"identifier": "elephants-dream", "title": "Elephants Dream", "year": "2006",
                     "licenseurl": "https://creativecommons.org/licenses/by/2.5/"}
                ]}}
            return {
                "metadata": {"title": "Elephants Dream", "year": "2006",
                    "licenseurl": "https://creativecommons.org/licenses/by/2.5/"},
                "files": [{"name": "elephants-dream.mp4"}, {"name": "elephants-dream_archive.torrent"}],
            }

        def source_fetch(url):
            if "List_of_open-source_films" in unquote(url):
                return {"parse": {"text": WIKI_OPEN_HTML}}
            if "List_of_films_in_the_public_domain" in unquote(url):
                return {"parse": {"text": WIKI_PD_HTML}}
            return {"parse": {"text": ""}}

        state = {"seen_identifiers": ["utorrent-licensed-sample-sintel", "utorrent-licensed-sample-tearsofsteel", "utorrent-licensed-sample-bigbuckbunny"]}
        queue = {"candidates": []}
        added = discover_films.discover(
            date(2026, 12, 26), state, queue, fetcher=archive_fetch,
            source_fetcher=source_fetch, sleeper=lambda _: None, max_new=2, max_searches=2,
        )
        decoded_urls = [unquote(url) for url in urls]
        self.assertTrue(any('title:(' in url and "title:" in url for url in decoded_urls))
        self.assertIn("Elephants Dream", [x["title"] for x in added])
        candidate = added[0]
        self.assertTrue(any("open-source" in x["source_name"].lower() for x in candidate["discovery_sources"]))
        self.assertTrue(candidate["candidate_torrent_urls"])
        self.assertEqual(candidate["review_status"], "needs_human_rights_review")


    def test_licensed_sample_torrents_are_added_as_direct_review_candidates(self):
        state = {"seen_identifiers": [], "source_leads_refreshed_on": "2026-12-26"}
        queue = {"candidates": []}
        added = discover_films.discover(
            date(2026, 12, 26), state, queue,
            fetcher=lambda _: {"response": {"docs": []}},
            source_fetcher=lambda _: {"parse": {"text": ""}},
            sleeper=lambda _: None, max_new=2, max_searches=1,
        )
        self.assertEqual([x["title"] for x in added], ["Sintel", "Tears of Steel"])
        self.assertTrue(all(x["candidate_torrent_urls"] for x in added))
        self.assertTrue(all(x["license_claim_type"] == "source_listed" for x in added))
        self.assertTrue(all(x["review_status"] == "needs_human_rights_review" for x in added))
        self.assertTrue(all(x["declared_license_url"].endswith("/by/3.0/") for x in added))
        self.assertEqual(state["last_run_added"], 2)

    def test_daily_limit_is_shared_across_multiple_runs(self):
        def fake_fetch(url):
            if "advancedsearch.php" in url:
                return {"response": {"docs": [
                    {"identifier": f"daily{i}", "title": f"Daily {i}", "year": "1930",
                     "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/"}
                    for i in range(5)
                ]}}
            identifier = url.rsplit("/", 1)[-1]
            return {"metadata": {"title": identifier, "year": "1930",
                    "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/"},
                    "files": [{"name": f"{identifier}.mp4"}, {"name": f"{identifier}.torrent"}]}
        state = {"seen_identifiers": ["utorrent-licensed-sample-sintel", "utorrent-licensed-sample-tearsofsteel", "utorrent-licensed-sample-bigbuckbunny"]}
        queue = {"candidates": []}
        no_sources = lambda _: {"parse": {"text": ""}}
        first = discover_films.discover(date(2026, 12, 25), state, queue, fetcher=fake_fetch, source_fetcher=no_sources, sleeper=lambda _: None, max_new=1, max_searches=1)
        second = discover_films.discover(date(2026, 12, 25), state, queue, fetcher=fake_fetch, source_fetcher=no_sources, sleeper=lambda _: None, max_new=2, max_searches=1)
        self.assertEqual(len(first), 1)
        self.assertEqual(len(second), 0)
        self.assertEqual(state["today_total_added"], 1)

    def test_existing_items_are_not_added_again(self):
        def fake_fetch(url):
            if "advancedsearch.php" in url:
                return {"response": {"docs": [{"identifier": "known", "title": "Known", "year": "1930"}]}}
            raise AssertionError("Seen items must not be fetched again")
        state = {"seen_identifiers": ["known", "utorrent-licensed-sample-sintel", "utorrent-licensed-sample-tearsofsteel", "utorrent-licensed-sample-bigbuckbunny"], "source_leads_refreshed_on": "2026-12-24"}
        queue = {"candidates": []}
        self.assertEqual(discover_films.discover(date(2026, 12, 24), state, queue, fetcher=fake_fetch), [])


if __name__ == "__main__":
    unittest.main()
