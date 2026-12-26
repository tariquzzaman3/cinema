import csv
import contextlib
import io
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import importer


def valid_row(title, release_date):
    return {
        "title": title,
        "year": "1930",
        "source_name": "Test archive",
        "source_url": "https://example.org/item",
        "torrent_url": "",
        "magnet_uri": "magnet:?xt=urn:btih:test",
        "video_rights_status": "verified_open_license",
        "video_rights_evidence_url": "https://example.org/video-rights",
        "audio_track_description": "No audio track in inspected file",
        "audio_rights_status": "no_audio",
        "audio_rights_evidence_url": "https://example.org/file-inspection",
        "restoration_rights_status": "not_applicable",
        "restoration_rights_evidence_url": "https://example.org/edition-evidence",
        "distribution_scope": "Bangladesh only",
        "distribution_rights_evidence_url": "https://example.org/distribution",
        "source_access_status": "manual_only",
        "source_access_evidence_url": "https://example.org/terms",
        "file_name": "film.mp4",
        "file_sha256": "a" * 64,
        "license": "CC BY 4.0",
        "notes": "Test fixture only",
        "release_date": release_date,
    }


class ImporterReleaseTests(unittest.TestCase):
    def run_import(self, rows):
        temporary = tempfile.TemporaryDirectory()
        root = Path(temporary.name)
        input_path = root / "movies.csv"
        output_path = root / "output"
        with input_path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=importer.FIELDS)
            writer.writeheader()
            writer.writerows(rows)
        with patch.object(importer, "INPUT", input_path), patch.object(importer, "OUTPUT", output_path):
            with contextlib.redirect_stdout(io.StringIO()):
                importer.main()
        approved = json.loads((output_path / "approved.json").read_text("utf-8"))
        catalogue = json.loads((output_path / "catalog.json").read_text("utf-8"))
        waiting = json.loads((output_path / "waiting.json").read_text("utf-8"))["movies"]
        with (output_path / "review.csv").open("r", encoding="utf-8") as handle:
            review = list(csv.DictReader(handle))
        temporary.cleanup()
        return approved, catalogue["movies"], waiting, review

    def test_release_date_is_required(self):
        row = valid_row("No date", "")
        approved, catalogue, waiting, review = self.run_import([row])
        self.assertEqual(approved, [])
        self.assertEqual(catalogue, [])
        self.assertIn("Missing release_date", review[0]["review_reasons"])

    def test_worldwide_distribution_scope_is_rejected(self):
        row = valid_row("Worldwide film", "2999-01-01")
        row["distribution_scope"] = "Worldwide"
        approved, catalogue, waiting, review = self.run_import([row])
        self.assertEqual(approved, [])
        self.assertEqual(catalogue, [])
        self.assertEqual(waiting, [])
        self.assertIn("exactly 'Bangladesh only'", review[0]["review_reasons"])

    def test_future_release_is_approved_but_not_public_yet(self):
        row = valid_row("Future film", "2999-01-01")
        approved, catalogue, waiting, review = self.run_import([row])
        self.assertEqual(len(approved), 1)
        self.assertEqual(catalogue, [])
        self.assertEqual(review, [])
        self.assertEqual(len(waiting), 1)

    def test_catalogue_keeps_poster_subtitle_category_and_tags(self):
        row = valid_row("Metadata film", date.today().isoformat())
        row.update({
            "category": "Animation",
            "tags": "Classic, Family",
            "description": "An openly licensed animated short.",
            "director": "Example Director",
            "poster_url": "https://example.org/poster.jpg",
            "subtitle_url": "https://example.org/subtitles.vtt",
        })
        approved, catalogue, waiting, review = self.run_import([row])
        self.assertEqual(len(catalogue), 1)
        movie = catalogue[0]
        self.assertEqual(movie["category"], "Animation")
        self.assertEqual(movie["tags"], ["Classic", "Family"])
        self.assertEqual(movie["poster_url"], "https://example.org/poster.jpg")
        self.assertEqual(movie["subtitle_url"], "https://example.org/subtitles.vtt")
        self.assertEqual(movie["director"], "Example Director")
        self.assertEqual(review, [])

    def test_third_passed_film_waits_for_next_day(self):
        today = date.today().isoformat()
        tomorrow = date.fromordinal(date.today().toordinal() + 1).isoformat()
        rows = [valid_row(f"Film {i}", today) for i in range(3)]
        approved, catalogue, waiting, review = self.run_import(rows)
        self.assertEqual(len(approved), 3)
        self.assertEqual(len(catalogue), 2)
        self.assertEqual(len(waiting), 1)
        self.assertEqual(waiting[0]["release_date"], tomorrow)
        self.assertEqual(review, [])


if __name__ == "__main__":
    unittest.main()
