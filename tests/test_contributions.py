import csv
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import process_contributions as contributions


def valid_release_details():
    return {
        "contribution_type": "complete",
        "source_name": "Rights holder catalogue",
        "source_url": "https://rights.example.org/films/example",
        "magnet_uri": "magnet:?xt=urn:btih:" + "a" * 40,
        "video_rights_status": "verified_public_domain",
        "video_rights_evidence_url": "https://rights.example.org/video",
        "audio_track_description": "No audio track in the exact supplied edition.",
        "audio_rights_status": "no_audio",
        "audio_rights_evidence_url": "https://rights.example.org/audio",
        "restoration_rights_status": "not_applicable",
        "restoration_rights_evidence_url": "https://rights.example.org/restoration",
        "distribution_scope": "Bangladesh only",
        "distribution_rights_evidence_url": "https://rights.example.org/territory",
        "source_access_status": "manual_only",
        "source_access_evidence_url": "https://rights.example.org/terms",
        "file_name": "example-film.mp4",
        "file_sha256": "a" * 64,
        "license": "Public Domain",
        "release_date": "2026-12-27",
        "rights_attestation": True,
    }


class ContributionProcessingTests(unittest.TestCase):
    def test_public_catalogue_record_excludes_magnet_and_private_rights_evidence(self):
        row = {
            "title": "Private Evidence Film",
            "year": "1930",
            "language": "English",
            "director": "Example Director",
            "category": "Drama",
            "tags": ["Classic", "Silent"],
            "description": "Display description.",
            "poster_url": "https://example.org/poster.jpg",
            "subtitle_url": "https://example.org/subtitle.vtt",
            "license": "CC BY 4.0",
            "release_date": "2026-12-27",
            "magnet_uri": "magnet:?xt=urn:btih:" + "a" * 40,
            "torrent_url": "https://example.org/movie.torrent",
            "video_rights_evidence_url": "https://private.example.org/video",
            "audio_rights_evidence_url": "https://private.example.org/audio",
            "distribution_rights_evidence_url": "https://private.example.org/territory",
            "source_access_evidence_url": "https://private.example.org/access",
            "file_sha256": "f" * 64,
            "file_name": "private-edition.mp4",
            "notes": "Private notes must not be public.",
            "distribution_scope": "Bangladesh only",
            "source_access_status": "manual_only",
        }
        public = contributions.public_movie_record(row)
        self.assertEqual(public["title"], "Private Evidence Film")
        self.assertEqual(public["tags"], ["Classic", "Silent"])
        for private_key in (
            "magnet_uri", "torrent_url", "video_rights_evidence_url",
            "audio_rights_evidence_url", "distribution_rights_evidence_url",
            "source_access_evidence_url", "file_sha256", "file_name", "notes",
            "distribution_scope", "source_access_status",
        ):
            self.assertNotIn(private_key, public)

    def test_import_fingerprint_matches_expected_worker_format(self):
        row = {
            "title": "Fingerprint Film",
            "year": "1930",
            "magnet_uri": "magnet:?xt=urn:btih:" + "b" * 40,
            "source_url": "https://example.org/source",
        }
        expected = "import-" + __import__("hashlib").sha256(
            "|".join([row["title"], row["year"], row["magnet_uri"], row["source_url"]]).encode("utf-8")
        ).hexdigest()[:32]
        self.assertEqual(contributions.import_fingerprint(row), expected)

    def test_magnet_validation_requires_a_bit_torrent_info_hash(self):
        self.assertTrue(contributions.valid_magnet("magnet:?xt=urn:btih:" + "a" * 40))
        self.assertFalse(contributions.valid_magnet("magnet:?dn=Example"))
        self.assertFalse(contributions.valid_magnet("https://example.org/file.torrent"))

    def test_non_https_torrent_links_are_rejected_by_validation(self):
        self.assertTrue(contributions.valid_torrent_url("https://example.org/movie.torrent"))
        self.assertFalse(contributions.valid_torrent_url("http://example.org/movie.torrent"))
        self.assertFalse(contributions.valid_torrent_url("https://example.org/movie"))

    def test_title_only_search_finds_archive_candidate_but_does_not_clear_rights(self):
        def fake_fetch(url):
            if "advancedsearch.php" in url:
                return {"response": {"docs": [
                    {"identifier": "sample-film", "title": "Sample Film", "year": "1935"}
                ]}}
            return {
                "metadata": {
                    "title": "Sample Film",
                    "year": "1935",
                    "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/",
                },
                "files": [
                    {"name": "sample-film.mp4"},
                    {"name": "sample-film_archive.torrent"},
                ],
            }

        record = {"id": "c1", "title": "Sample Film", "year": "1935",
                  "updated_at": "2026-12-26T10:00:00Z", "details": {"contribution_type": "title"}}
        results = {"contributions": {}}
        queue = {"candidates": []}
        count, appended = contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26), fetcher=fake_fetch
        )
        result = results["contributions"]["c1"]
        self.assertEqual((count, appended), (1, 0))
        self.assertEqual(result["status"], "needs_more_information")
        self.assertFalse(queue["candidates"], "Contributor submissions must not enter the public discovery queue.")
        self.assertEqual(result["candidate"]["review_status"], "needs_human_rights_review")
        self.assertIn("not copyright clearance", result["message"])

    def test_title_search_without_exact_eligible_match_is_rejected_with_reason(self):
        record = {"id": "c2", "title": "Unknown Film", "year": "",
                  "updated_at": "2026-12-26T10:00:00Z", "details": {"contribution_type": "title"}}
        results = {"contributions": {}}
        queue = {"candidates": []}
        count, appended = contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26),
            fetcher=lambda _: {"response": {"docs": []}},
        )
        result = results["contributions"]["c2"]
        self.assertEqual((count, appended), (1, 0))
        self.assertEqual(result["status"], "rejected")
        self.assertIn("not a finding that the film is illegal", result["message"])
        self.assertTrue(result["timeline"])

    def test_magnet_contribution_is_stored_privately_not_in_public_queue(self):
        record = {
            "id": "c3", "title": "Magnet Film", "year": "1940",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {
                "contribution_type": "torrent",
                "magnet_uri": "magnet:?xt=urn:btih:" + "b" * 40,
            },
        }
        results = {"contributions": {}}
        queue = {"candidates": []}
        contributions.process_records([record], results, queue, as_of=date(2026, 12, 26))
        result = results["contributions"]["c3"]
        self.assertEqual(result["status"], "needs_more_information")
        self.assertEqual(result["candidate"]["magnet_uri"], record["details"]["magnet_uri"])
        self.assertIn("did not download the video", result["candidate"]["screening_note"])
        self.assertFalse(queue["candidates"], "A submitted magnet must remain private in D1 result storage.")

    def test_invalid_magnet_is_rejected_with_a_history_reason(self):
        record = {
            "id": "bad-magnet", "title": "Broken Magnet Film", "year": "1940",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {"contribution_type": "torrent", "magnet_uri": "magnet:?dn=missing-info-hash"},
        }
        results = {"contributions": {}}
        queue = {"candidates": []}
        contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26)
        )
        result = results["contributions"]["bad-magnet"]
        self.assertEqual(result["status"], "rejected")
        self.assertIn("valid BitTorrent info hash", result["message"])
        self.assertTrue(result["timeline"])
        self.assertFalse(queue["candidates"])

    def test_invalid_torrent_url_is_rejected_with_a_history_reason(self):
        record = {
            "id": "bad-torrent-url", "title": "Broken Torrent Film", "year": "1940",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {"contribution_type": "torrent", "torrent_url": "http://example.org/movie.torrent"},
        }
        results = {"contributions": {}}
        queue = {"candidates": []}
        contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26)
        )
        result = results["contributions"]["bad-torrent-url"]
        self.assertEqual(result["status"], "rejected")
        self.assertIn("must be HTTPS and point to a .torrent file", result["message"])
        self.assertTrue(result["timeline"])
        self.assertFalse(queue["candidates"])

    def test_source_page_contribution_is_recorded_as_research_lead(self):
        record = {
            "id": "source-c1", "title": "Source Film", "year": "1940",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {
                "contribution_type": "source",
                "source_name": "Official archive",
                "source_url": "https://archive.example.org/film/source-film",
            },
        }
        results = {"contributions": {}}
        queue = {"candidates": []}
        contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26),
            fetcher=lambda _: (_ for _ in ()).throw(AssertionError("Source leads must not be treated as title-only searches.")),
        )
        result = results["contributions"]["source-c1"]
        self.assertEqual(result["status"], "needs_more_information")
        self.assertEqual(result["candidate"]["source_url"], record["details"]["source_url"])
        self.assertIn("has not scraped it", result["candidate"]["screening_note"])
        self.assertFalse(queue["candidates"], "A submitted source URL must remain private in D1 result storage.")

    def test_invalid_source_page_is_rejected_with_a_reason(self):
        record = {
            "id": "bad-source-url", "title": "Broken Source Film", "year": "1940",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {"contribution_type": "source", "source_url": "http://example.org/film"},
        }
        results = {"contributions": {}}
        queue = {"candidates": []}
        contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26)
        )
        result = results["contributions"]["bad-source-url"]
        self.assertEqual(result["status"], "rejected")
        self.assertIn("valid HTTPS URL", result["message"])
        self.assertTrue(result["timeline"])
        self.assertFalse(queue["candidates"])

    def test_non_https_rights_evidence_stays_out_of_importer(self):
        with tempfile.TemporaryDirectory() as temporary:
            input_path = Path(temporary) / "movies.csv"
            details = valid_release_details()
            details["video_rights_evidence_url"] = "http://rights.example.org/video"
            record = {
                "id": "bad-rights-evidence", "title": "Bad Evidence Film", "year": "1930",
                "updated_at": "2026-12-26T10:00:00Z", "details": details,
            }
            results = {"contributions": {}}
            queue = {"candidates": []}
            with patch.object(contributions, "MOVIES_PATH", input_path):
                contributions.process_records(
                    [record], results, queue, as_of=date(2026, 12, 26)
                )
            result = results["contributions"]["bad-rights-evidence"]
            self.assertEqual(result["status"], "needs_more_information")
            self.assertTrue(any("Video evidence must be HTTPS" in value
                                for value in result["missing_fields"]))
            self.assertFalse(input_path.exists())

    def test_title_contribution_waits_when_daily_search_budget_is_used(self):
        record = {
            "id": "queued-c1", "title": "Queued Film", "year": "1930",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {"contribution_type": "title"},
        }
        results = {"contributions": {}}
        queue = {"candidates": []}
        processed, appended = contributions.process_records(
            [record], results, queue, as_of=date(2026, 12, 26),
            fetcher=lambda _: (_ for _ in ()).throw(AssertionError("No search should run after the daily query budget is used.")),
            max_title_searches=0,
        )
        result = results["contributions"]["queued-c1"]
        self.assertEqual((processed, appended), (1, 0))
        self.assertEqual(result["status"], "queued")
        self.assertIn("next automatic search slot", result["message"])
        self.assertEqual(results["last_manual_title_searches"], 0)

    def test_recent_public_domain_year_claim_requires_another_rights_basis(self):
        with tempfile.TemporaryDirectory() as temporary:
            input_path = Path(temporary) / "movies.csv"
            record = {
                "id": "c-pd-1966", "title": "Recent Public Domain Claim", "year": "1966",
                "updated_at": "2026-12-26T10:00:00Z", "details": valid_release_details(),
            }
            results = {"contributions": {}}
            queue = {"candidates": []}
            with patch.object(contributions, "MOVIES_PATH", input_path):
                contributions.process_records(
                    [record], results, queue, as_of=date(2026, 12, 26)
                )
            result = results["contributions"]["c-pd-1966"]
            self.assertEqual(result["status"], "needs_more_information")
            self.assertTrue(any("preliminary Bangladesh public-domain cutoff" in value
                                for value in result["missing_fields"]))
            self.assertFalse(input_path.exists())

    def test_complete_attested_package_is_sent_to_importer(self):
        with tempfile.TemporaryDirectory() as temporary:
            input_path = Path(temporary) / "movies.csv"
            with patch.object(contributions, "MOVIES_PATH", input_path):
                record = {
                    "id": "c4", "title": "Ready Film", "year": "1930",
                    "updated_at": "2026-12-26T10:00:00Z",
                    "details": valid_release_details(),
                }
                results = {"contributions": {}}
                queue = {"candidates": []}
                count, appended = contributions.process_records(
                    [record], results, queue, as_of=date(2026, 12, 26)
                )
                result = results["contributions"]["c4"]
                self.assertEqual((count, appended), (1, 1))
                self.assertEqual(result["status"], "submitted_to_importer")
                self.assertTrue(result["import_id"].startswith("import-"))
                with input_path.open("r", encoding="utf-8", newline="") as handle:
                    rows = list(csv.DictReader(handle))
                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0]["title"], "Ready Film")

    def test_complete_contribution_preserves_poster_and_metadata_in_import_csv(self):
        with tempfile.TemporaryDirectory() as temporary:
            input_path = Path(temporary) / "movies.csv"
            details = valid_release_details()
            details.update({
                "director": "Example Director",
                "category": "Animation",
                "tags": "Classic, Family",
                "description": "An openly licensed animated short.",
                "poster_url": "https://example.org/poster.jpg",
                "subtitle_url": "https://example.org/subtitles.vtt",
            })
            record = {
                "id": "metadata-c1", "title": "Metadata Film", "year": "1930",
                "updated_at": "2026-12-26T10:00:00Z", "details": details,
            }
            results = {"contributions": {}}
            with patch.object(contributions, "MOVIES_PATH", input_path):
                processed, appended = contributions.process_records(
                    [record], results, {"candidates": []}, as_of=date(2026, 12, 26)
                )
                with input_path.open("r", encoding="utf-8", newline="") as handle:
                    rows = list(csv.DictReader(handle))
            self.assertEqual((processed, appended), (1, 1))
            self.assertEqual(rows[0]["category"], "Animation")
            self.assertEqual(rows[0]["tags"], "Classic, Family")
            self.assertEqual(rows[0]["poster_url"], "https://example.org/poster.jpg")
            self.assertEqual(rows[0]["subtitle_url"], "https://example.org/subtitles.vtt")
            self.assertEqual(rows[0]["director"], "Example Director")

    def test_previously_approved_private_contribution_is_restored_to_each_importer_run(self):
        with tempfile.TemporaryDirectory() as temporary:
            input_path = Path(temporary) / "movies.csv"
            details = valid_release_details()
            record = {
                "id": "stable-c1", "title": "Previously Approved Film", "year": "1930",
                "updated_at": "2026-12-26T10:00:00Z", "details": details,
            }
            prior_result = {
                "title": "Previously Approved Film",
                "year": "1930",
                "source_updated_at": record["updated_at"],
                "status": "ready_to_publish",
                "step": "catalogue_generation",
                "message": "Previously approved and awaiting deployment.",
                "timeline": [{"step": "importer", "status": "success", "message": "Passed."}],
            }
            results = {"contributions": {"stable-c1": prior_result}}
            queue = {"candidates": []}
            with patch.object(contributions, "MOVIES_PATH", input_path):
                processed, appended = contributions.process_records(
                    [record], results, queue, as_of=date(2026, 12, 26)
                )
                self.assertEqual((processed, appended), (0, 1))
                with input_path.open("r", encoding="utf-8", newline="") as handle:
                    rows = list(csv.DictReader(handle))
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["title"], "Previously Approved Film")
            self.assertEqual(results["contributions"]["stable-c1"]["status"], "ready_to_publish")

    def test_complete_package_without_attestation_is_not_sent_to_importer(self):
        with tempfile.TemporaryDirectory() as temporary:
            input_path = Path(temporary) / "movies.csv"
            details = valid_release_details()
            details["rights_attestation"] = False
            record = {
                "id": "c5", "title": "Not Attested", "year": "1930",
                "updated_at": "2026-12-26T10:00:00Z", "details": details,
            }
            results = {"contributions": {}}
            queue = {"candidates": []}
            with patch.object(contributions, "MOVIES_PATH", input_path):
                contributions.process_records([record], results, queue, as_of=date(2026, 12, 26))
            self.assertEqual(results["contributions"]["c5"]["status"], "needs_more_information")
            self.assertFalse(input_path.exists())

    def test_explicitly_prohibited_source_access_is_rejected(self):
        record = {
            "id": "c6", "title": "Restricted Source", "year": "1940",
            "updated_at": "2026-12-26T10:00:00Z",
            "details": {"contribution_type": "source", "source_access_status": "prohibited",
                        "source_url": "https://example.org/item"},
        }
        results = {"contributions": {}}
        contributions.process_records(
            [record], results, {"candidates": []}, as_of=date(2026, 12, 26)
        )
        self.assertEqual(results["contributions"]["c6"]["status"], "rejected")
        self.assertIn("prohibit", results["contributions"]["c6"]["message"])


if __name__ == "__main__":
    unittest.main()
