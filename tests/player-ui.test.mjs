import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, app, css, icon] = await Promise.all([
  readFile(new URL("../site/index.html", import.meta.url), "utf8"),
  readFile(new URL("../site/app.js", import.meta.url), "utf8"),
  readFile(new URL("../site/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../site/icon.svg", import.meta.url), "utf8")
]);

test("player groups playback speed, quality and subtitles in one settings gear", () => {
  for (const id of ["settingsButton", "settingsPanel", "speedMenuOptions", "qualityMenuOptions", "subtitleMenuOptions"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(app, /function setupPlayerMenus\(\)/);
  assert.match(app, /renderSelectOptions\("qualitySelect"/);
  assert.match(css, /\.settings-panel/);
  assert.doesNotMatch(app, /renderPlayerMenu\(/);
});

test("subtitle menu accepts device SRT and VTT files", () => {
  assert.match(html, /id="subtitleUploadInput"[^>]*accept="\.srt,\.vtt/);
  assert.match(html, /Upload subtitle from device/);
  assert.match(app, /subtitleUploadInput.*addEventListener\("change"/s);
  assert.match(app, /subtitleFiles\.push\(file\)/);
  assert.match(app, /file\.length \?\? file\.size/);
  assert.match(app, /5 \* 1024 \* 1024/);
});

test("subtitle appearance controls provide size, colour, background, opacity and font", () => {
  for (const id of ["subtitleSize", "subtitleColor", "subtitleBackground", "subtitleOpacity", "subtitleFont", "resetSubtitleStyle"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(app, /function applySubtitleStyle\(\)/);
  assert.match(css, /video::cue/);
});

test("ambient mode is removed from the player", () => {
  assert.doesNotMatch(html, /ambientToggle|Ambient mode/i);
  assert.doesNotMatch(app, /ambient/i);
  assert.doesNotMatch(css, /ambient/i);
});

test("native select values remain the source of truth for menu choices", () => {
  for (const id of ["subtitleSelect", "speedSelect", "qualitySelect"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(app, /select\.dispatchEvent\(new Event\("change"/);
});


test("Cinema Watcher branding and public SEO address are consistent", async () => {
  const manifest = JSON.parse(await readFile(new URL("../site/manifest.webmanifest", import.meta.url), "utf8"));
  const robots = await readFile(new URL("../site/robots.txt", import.meta.url), "utf8");
  const sitemap = await readFile(new URL("../site/sitemap.xml", import.meta.url), "utf8");
  const publicUrl = "https://cinema.wacher.workers.dev/";
  assert.equal(manifest.name, "Cinema Watcher");
  assert.equal(manifest.short_name, "Cinema");
  assert.ok(html.includes("<title>Cinema Watcher — Free Classic Films Online</title>"));
  assert.ok(html.includes('property="og:site_name" content="Cinema Watcher"'));
  assert.ok(html.includes('rel="canonical" href="' + publicUrl + '"'));
  assert.ok(html.includes('"name": "Cinema Watcher"'));
  assert.ok(robots.includes(publicUrl + "sitemap.xml"));
  assert.ok(sitemap.includes("<loc>" + publicUrl + "</loc>"));
  assert.doesNotMatch(html, /OpenCinema|opencinema-importer/);
});

 
test("the official CW emblem is used across browser, installed app, header, hero and empty posters", async () => {
  const manifest = JSON.parse(await readFile(new URL("../site/manifest.webmanifest", import.meta.url), "utf8"));
  assert.match(html, /rel="icon" href="\.\/icon\.svg"/);
  assert.match(html, /rel="apple-touch-icon" href="\.\/icon\.svg"/);
  assert.match(html, /class="brand-mark" src="\.\/icon\.svg"/);
  assert.match(html, /class="hero-reel" src="\.\/icon\.svg"/);
  assert.match(app, /poster-placeholder-logo/);
  assert.match(app, /mark\.src = "\.\/icon\.svg"/);
  assert.equal(manifest.icons[0].src, "./icon.svg");
  assert.equal(manifest.icons[0].type, "image/svg+xml");
  assert.match(icon, /Cinema Watcher CW emblem/);
  assert.match(icon, />CW<\/text>/);
  assert.match(css, /\.brand-mark\{display:block/);
  assert.match(css, /\.hero-reel\{display:block/);
});
