import unittest
from datetime import date

import discover_films


class DiscoveryTests(unittest.TestCase):
    def test_bangladesh_cutoff_is_publication_based(self):
        self.assertEqual(discover_films.bangladesh_publication_cutoff(date(2026, 12, 24)), 1965)
        self.assertEqual(discover_films.bangladesh_publication_cutoff(date(2027, 1, 1)), 1966)

    def test_only_allowlisted_declared_licenses_are_candidates(self):
        self.assertTrue(discover_films.is_candidate_license("https://creativecommons.org/publicdomain/mark/1.0/"))
        self.assertTrue(discover_films.is_candidate_license("https://creativecommons.org/licenses/by/4.0/"))
        self.assertFalse(discover_films.is_candidate_license("https://creativecommons.org/licenses/by-nc/4.0/"))
        self.assertFalse(discover_films.is_candidate_license(""))

    def test_video_files_are_filtered(self):
        files = [{"name": "film.mp4"}, {"name": "poster.jpg"}, {"name": "private.mp4", "private": "true"}]
        self.assertEqual(discover_films.video_files(files), ["film.mp4"])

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
            return {"metadata": {"title": identifier, "year": "1930",
                    "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/"},
                    "files": [{"name": f"{identifier}.mp4"}]}
        state = {"seen_identifiers": []}
        queue = {"candidates": []}
        added = discover_films.discover(date(2026, 12, 24), state, queue, fetcher=fake_fetch, sleeper=lambda _: None)
        self.assertEqual(len(added), 2)
        self.assertEqual(len(queue["candidates"]), 2)
        self.assertTrue(all(item["review_status"] == "needs_human_rights_review" for item in added))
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
                    "files": [{"name": f"{identifier}.mp4"}]}
        state = {"seen_identifiers": []}
        queue = {"candidates": []}
        first = discover_films.discover(date(2026, 12, 25), state, queue, fetcher=fake_fetch, sleeper=lambda _: None, max_new=1)
        second = discover_films.discover(date(2026, 12, 25), state, queue, fetcher=fake_fetch, sleeper=lambda _: None, max_new=2)
        self.assertEqual(len(first), 1)
        self.assertEqual(len(second), 1)
        self.assertEqual(state["today_total_added"], 2)

    def test_daily_archive_search_query_limit_is_shared_across_runs(self):
        search_calls = []
        def fake_fetch(url):
            if "advancedsearch.php" in url:
                search_calls.append(url)
                return {"response": {"docs": []}}
            raise AssertionError("No metadata lookup is expected for an empty result set")
        state = {"seen_identifiers": []}
        queue = {"candidates": []}
        discover_films.discover(date(2026, 12, 25), state, queue, fetcher=fake_fetch, sleeper=lambda _: None, max_new=10, max_searches=1)
        discover_films.discover(date(2026, 12, 25), state, queue, fetcher=fake_fetch, sleeper=lambda _: None, max_new=10, max_searches=5)
        self.assertEqual(len(search_calls), 1)
        self.assertEqual(state["today_searches"], 1)
        self.assertEqual(state["daily_search_counts"]["2026-12-25"], 1)

    def test_existing_items_are_not_added_again(self):
        def fake_fetch(url):
            if "advancedsearch.php" in url:
                return {"response": {"docs": [{"identifier": "known", "title": "Known", "year": "1930"}]}}
            raise AssertionError("Seen items must not be fetched again")
        state = {"seen_identifiers": ["known"]}
        queue = {"candidates": []}
        self.assertEqual(discover_films.discover(date(2026, 12, 24), state, queue, fetcher=fake_fetch), [])


if __name__ == "__main__":
    unittest.main()
