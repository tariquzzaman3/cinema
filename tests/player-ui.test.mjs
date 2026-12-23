import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, app, css] = await Promise.all([
  readFile(new URL("../site/index.html", import.meta.url), "utf8"),
  readFile(new URL("../site/app.js", import.meta.url), "utf8"),
  readFile(new URL("../site/styles.css", import.meta.url), "utf8")
]);

test("player has button menus for subtitles, speed and quality", () => {
  for (const id of [
    "subtitleMenuButton", "subtitleMenuPanel", "subtitleMenuOptions",
    "speedMenuButton", "speedMenuPanel", "speedMenuOptions",
    "qualityMenuButton", "qualityMenuPanel", "qualityMenuOptions"
  ]) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(app, /function setupPlayerMenus\(\)/);
  assert.match(app, /renderPlayerMenu\("qualitySelect"/);
  assert.match(css, /\.player-menu-panel/);
});

test("subtitle menu accepts device SRT and VTT files", () => {
  assert.match(html, /id="subtitleUploadInput"[^>]*accept="\.srt,\.vtt/);
  assert.match(html, /Upload subtitle from device/);
  assert.match(app, /subtitleUploadInput.*addEventListener\("change"/s);
  assert.match(app, /subtitleFiles\.push\(file\)/);
  assert.match(app, /file\.length \?\? file\.size/);
  assert.match(app, /5 \* 1024 \* 1024/);
});

test("native select values remain the source of truth for menu choices", () => {
  for (const id of ["subtitleSelect", "speedSelect", "qualitySelect"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(app, /select\.dispatchEvent\(new Event\("change"/);
});
