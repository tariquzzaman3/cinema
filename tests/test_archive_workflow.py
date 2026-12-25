import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class ArchiveWorkflowRegressionTests(unittest.TestCase):
    def read(self, path):
        return (ROOT / path).read_text(encoding="utf-8")

    def test_root_static_asset_handling_resolves_index(self):
        self.assertIn('"html_handling": "none"', self.read("wrangler.jsonc"))
        self.assertIn('url.pathname==="/")return env.ASSETS.fetch(new Request(new URL("/index.html",url),req))', self.read("worker/index.js"))

    def test_movie_processing_history_replaces_deployment_panels(self):
        html = self.read("site/archive-07-console.html")
        for element_id in ("movieProcessingSearch", "movieProcessingFilter", "movieProcessingStatus", "movieProcessingList", "candidateList"):
            self.assertIn(f'id="{element_id}"', html)
        self.assertIn("Movie Processing History", html)
        self.assertNotIn("Last 10 publishing steps", html)
        self.assertNotIn("<h3>Processing pipeline</h3>", html)
        script = self.read("site/record-room.js")
        self.assertIn('api("/movie-processing")', script)
        self.assertIn('api("/movie-processing/"+encodeURIComponent(id))', script)
        migration = self.read("migrations/0007_movie_processing.sql")
        self.assertIn("CREATE TABLE IF NOT EXISTS movie_processing", migration)
        self.assertIn("CREATE TABLE IF NOT EXISTS movie_processing_events", migration)

    def test_bangladesh_only_geo_gate_and_support_contact(self):
        worker = self.read("worker/index.js")
        self.assertIn('const BANGLADESH_COUNTRY = "BD";', worker)
        self.assertIn("req.cf?.country", worker)
        self.assertIn("territoryBlocked(req,url)", worker)
        self.assertIn("function isContactResource(path)", worker)
        self.assertIn('path==="/contact"', worker)
        self.assertIn('path==="/api/contact"', worker)
        self.assertIn('url.pathname==="/contact"', worker)
        contact_page = self.read("site/contact.html")
        self.assertIn("available worldwide", contact_page)
        self.assertIn("copyright concern", contact_page)
        self.assertIn('fetch("/api/contact"', contact_page)
        self.assertIn('path==="/api/movie-processing-event"', worker)
        self.assertIn('path==="/api/pipeline-status"', worker)
        self.assertIn("status:451", worker)
        self.assertIn('url.pathname==="/api/territory"', worker)
        self.assertIn('distribution scope must be Bangladesh only', worker)
        self.assertIn('toLowerCase()==="bangladesh only"', worker)
        config = self.read("wrangler.jsonc")
        self.assertIn('"run_worker_first": true', config)
        html = self.read("site/index.html")
        self.assertIn('https://www.supportkori.com/tariquzzaman', html)
        self.assertIn("copyright concern", html)
        self.assertIn("Bangladesh only", html)
        pages_workflow = self.read(".github/workflows/deploy-site.yml")
        self.assertIn("pages-blocked", pages_workflow)
        self.assertIn("Retire public GitHub Pages mirror", pages_workflow)

    def test_candidate_review_is_separate_from_public_importer(self):
        worker = self.read("worker/index.js")
        self.assertIn('p==="/candidates"', worker)
        self.assertIn("readCandidates(env)", worker)
        discover = self.read(".github/workflows/discover-films.yml")
        self.assertIn("site/data/discovery-candidates.json", discover)
        self.assertIn("git pull --rebase origin main", discover)
        self.assertIn("git push origin HEAD:main", discover)
        importer = self.read("importer.py")
        self.assertIn('INPUT = ROOT / "input" / "movies.csv"', importer)
        self.assertNotIn("discovery-candidates.json", importer)

    def test_pipeline_history_reads_latest_real_github_steps(self):
        worker = self.read("worker/index.js")
        self.assertIn('p==="/pipeline-history"', worker)
        self.assertIn("readPipelineHistory()", worker)
        self.assertIn("actions/workflows/467244487/runs?per_page=1", worker)
        self.assertIn("jobs?per_page=10", worker)
        self.assertIn("entries.slice(0,10)", worker)
        workflow = self.read(".github/workflows/deploy-cloudflare.yml")
        self.assertIn("Smoke test the live homepage, Archive 07 and public settings", workflow)
        self.assertIn("Homepage HTTP status", workflow)
        self.assertNotIn("Record the last 10 publishing workflow steps", workflow)
        self.assertIn('p==="/movie-log"', worker)
        self.assertIn("LIMIT 100", worker)
        self.assertIn("dailySearchLimit", worker)
        admin_script = self.read("site/record-room.js")
        self.assertIn('if(m.status!=="published"&&m.status!=="removed"&&m.status!=="rejected"){', admin_script)
        self.assertIn("Reviewed & publish", admin_script)
        self.assertIn("Prepare for review", admin_script)
        self.assertIn("dailySearchLimit", self.read("site/archive-07-console.html"))
        self.assertIn("movieSearchButton", self.read("site/index.html"))
        self.assertIn("categoryFilter", self.read("site/index.html"))
        self.assertIn("languageFilter", self.read("site/index.html"))
        self.assertIn("if(!wrap)return", self.read("site/record-room.js"))
        self.assertIn("daily_search_limit", self.read(".github/workflows/discover-films.yml"))
        self.assertIn("language", self.read("importer.py"))
        self.assertIn("language", self.read("migrations/0008_movie_language.sql"))


if __name__ == "__main__":
    unittest.main()
