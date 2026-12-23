import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, app, css] = await Promise.all([
  readFile(new URL("../site/index.html", import.meta.url), "utf8"),
  readFile(new URL("../site/app.js", import.meta.url), "utf8"),
  readFile(new URL("../site/styles.css", import.meta.url), "utf8")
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

test("ambient mode is optional and samples the current video frame", () => {
  assert.match(html, /id="ambientToggle"/);
  assert.match(app, /function sampleAmbientColors\(\)/);
  assert.match(app, /drawImage\(video/);
  assert.match(css, /\.video-surface\.ambient-mode::before/);
});

test("native select values remain the source of truth for menu choices", () => {
  for (const id of ["subtitleSelect", "speedSelect", "qualitySelect"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(app, /select\.dispatchEvent\(new Event\("change"/);
});
