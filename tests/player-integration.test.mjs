// Exercise actual app.js event wiring with a controlled media/torrent boundary.
// These tests do not claim to download or decode a live torrent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as helpers from "../site/player-utils.js";

const html = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../site/app.js", import.meta.url), "utf8")
  .replace(/^import .*;\r?\n/gm, "")
  .replace('import("https://esm.sh/webtorrent@3.0.21/dist/webtorrent.min.js")', "Promise.resolve({ default: WebTorrent })");
const tick = () => new Promise(resolve => setImmediate(resolve));
const event = type => new Event(type);
class Element extends EventTarget {
  constructor(tag = "div") {
    super();
    this.tagName = tag;
    this.children = [];
    this.attributes = new Map();
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.style = { setProperty() {} };
    const classes = new Set();
    this.classList = { add: v => classes.add(v), remove: v => classes.delete(v), contains: v => classes.has(v) };
    if (tag === "track") this.track = { mode: "disabled" };
  }
  get parentElement() { return this.parent || null; }
  append(...children) { this.children.push(...children); for (const child of children) child.parent = this; }
  prepend(child) { this.children.unshift(child); }
  replaceChildren(...children) { this.children = []; this.append(...children); if (this.tagName === "select") this.value = children[0]?.value || ""; }
  get options() { return this.children; }
  setAttribute(key, val) { this.attributes.set(key, String(val)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  removeAttribute(key) { this.attributes.delete(key); }
  get src() { return this.getAttribute("src"); }
  set src(val) { this.setAttribute("src", val); }
  querySelector() { return this.strong ||= new Element("strong"); }
  scrollIntoView() {}
  matches() { return false; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); }
  click() { this.dispatchEvent(event("click")); }
}
class Video extends Element {
  constructor() {
    super("video");
    this.paused = true; this.ended = false; this.currentTime = 0; this.duration = NaN;
    this.readyState = 0; this.volume = 1; this.muted = false; this.playbackRate = 1;
    this.buffered = { length: 0 }; this.playCount = 0;
  }
  pause() { this.paused = true; this.dispatchEvent(event("pause")); }
  load() { this.readyState = 0; this.duration = NaN; this.currentTime = 0; this.paused = true; }
  play() {
    this.playCount++;
    if (this.blockNext) { this.blockNext = false; return Promise.reject(new DOMException("blocked", "NotAllowedError")); }
    if (this.deferPlay) return this.deferPlay;
    this.paused = false; this.dispatchEvent(event("play")); this.dispatchEvent(event("playing"));
    return Promise.resolve();
  }
  metadata() {
    this.duration = 900; this.readyState = 1; this.videoHeight = 720;
    this.dispatchEvent(event("loadedmetadata"));
    this.readyState = 3; this.dispatchEvent(event("canplay"));
  }
}
class Option extends Element {
  constructor(label, value) { super("option"); this.textContent = label; this.value = value; }
}
function createHarness({ variants = false, subtitlePromise, delayedService, movie = { title: "Mock catalogue film", magnet_uri: "magnet:?xt=urn:btih:mock" } } = {}) {
  const ids = {};
  const document = new EventTarget();
  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    ids[match[2]] = match[1] === "video" ? new Video() : new Element(match[1]);
    ids[match[2]].hidden = /\bhidden\b/.test(match[0]);
    ids[match[2]].disabled = /\bdisabled\b/.test(match[0]);
  }
  ids.settingsMenu.append(ids.settingsButton, ids.settingsPanel);
  document.body = new Element("body");
  document.body.append(ids.settingsMenu);
  ids.speedSelect.value = "1"; ids.volume.value = "1";
  ids.seekBar.value = "0";
  document.getElementById = id => ids[id] || null;
  document.createElement = tag => new Element(tag);
  document.fullscreenElement = null;
  ids.videoStage.requestFullscreen = async () => { document.fullscreenElement = ids.videoStage; document.dispatchEvent(event("fullscreenchange")); };
  document.exitFullscreen = async () => { document.fullscreenElement = null; document.dispatchEvent(event("fullscreenchange")); };
  const clients = [];
  const torrents = [];
  let fetches = [];
  const text = "1\n00:00:00,000 --> 00:00:05,000\nHello";
  const files = [
    ...(variants ? ["Sintel.720p.mp4", "Sintel.1080p.mp4"] : ["Sintel.mp4"]).map(name => ({
      name, streamTo(video) { video.src = "mock://" + name; }
    })),
    { name: "Sintel.en.srt", length: 100, arrayBuffer: () => subtitlePromise || Promise.resolve(new TextEncoder().encode(text).buffer) },
    { name: "Sintel.de.srt", length: 100, arrayBuffer: () => Promise.resolve(new TextEncoder().encode(text).buffer) }
  ];
  class WebTorrent {
    static WEBRTC_SUPPORT = true;
    constructor() { clients.push(this); this.events = {}; }
    on(name, callback) { this.events[name] = callback; }
    createServer({ controller }) { assert.ok(controller); }
    add(magnet, options, callback) {
      const torrent = { files, progress: .276, length: 100000, downloaded: 27600, downloadSpeed: 1000, numPeers: 2, on() {}, ready: () => callback(torrent) };
      torrents.push(torrent);
      return torrent;
    }
    destroy() { this.destroyed = true; }
  }
  const serviceWorker = new EventTarget();
  serviceWorker.register = () => delayedService || Promise.resolve({ active: {} });
  serviceWorker.ready = Promise.resolve({});
  serviceWorker.controller = {};
  const window = new EventTarget();
  const screen = { orientation: { lock: async () => { throw new Error("blocked"); }, unlock() {} } };
  const mockURL = { createObjectURL: blob => { fetches.push(blob); return "blob:mock" + fetches.length; }, revokeObjectURL() {} };
  runInNewContext(js, {
    ...helpers, duration: helpers.formatDuration, WebTorrent, document, window, screen,
    navigator: { serviceWorker }, location: { search: "?test=sintel", protocol: "https:" },
    URL: mockURL, Option, HTMLMediaElement: { HAVE_METADATA: 1 },
    AbortController, TextDecoder, Blob, console, fetch: async () => ({ ok: true, json: async () => ({ allowed: true, country: "BD", movies: [movie] }) }),
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    innerWidth: 360, innerHeight: 800, matchMedia: () => ({ matches: true }), alert() {}
  });
  const watch = async () => { await tick(); const card = ids.movieGrid.children.find(c => c.className === "movie-card"); card.children[1].children[2].click(); await tick(); };
  return { ids, clients, torrents, watch, fetches, document };
}
test("streams before download completes, starts with audio, reports stats, seeks and changes speed", async () => {
  const { ids, torrents, watch } = createHarness();
  await watch();
  assert.equal(ids.movieGrid.children[0].children[1].children[0].textContent, "Mock catalogue film");
  torrents[0].ready();
  ids.video.metadata();
  await tick();
  assert.equal(ids.video.src, "mock://Sintel.mp4");
  assert.equal(ids.video.muted, false);
  assert.equal(ids.video.paused, false);
  assert.equal(ids.playerMessage.hidden, true);
  assert.equal(ids.downloadPercent.textContent, "27.6%");
  assert.equal(ids.qualitySelect.disabled, true);
  assert.equal(ids.qualitySelect.options[0].textContent, "720p · Original");
  ids.seekBar.value = "500"; ids.seekBar.dispatchEvent(event("input")); ids.seekBar.dispatchEvent(event("change"));
  assert.equal(ids.video.currentTime, 450);
  ids.speedSelect.value = "1.5"; ids.speedSelect.dispatchEvent(event("change"));
  assert.equal(ids.video.playbackRate, 1.5);
  ids.muteButton.click(); assert.equal(ids.video.muted, true);
  ids.muteButton.click(); assert.equal(ids.video.muted, false);
  ids.playPause.click(); assert.equal(ids.video.paused, true);
  ids.video.dispatchEvent(event("canplay")); assert.equal(ids.video.paused, true);
});
test("autoplay rejection offers play with sound, not silent playback", async () => {
  const { ids, torrents, watch } = createHarness();
  await watch(); torrents[0].ready(); ids.video.blockNext = true; ids.video.metadata(); await tick();
  assert.equal(ids.soundFallback.hidden, false);
  assert.equal(ids.video.muted, false);
  ids.soundFallback.click(); await tick();
  assert.equal(ids.video.paused, false);
  assert.equal(ids.soundFallback.hidden, true);
});
test("subtitle switching produces WebVTT and off removes the old track", async () => {
  const { ids, torrents, watch, fetches } = createHarness();
  await watch(); torrents[0].ready(); ids.video.metadata(); await tick();
  ids.subtitleSelect.value = "0"; ids.subtitleSelect.dispatchEvent(event("change")); await tick();
  assert.equal(ids.video.children.length, 1);
  assert.equal(ids.video.children[0].srclang, "en");
  assert.match(await fetches[0].text(), /^WEBVTT/);
  ids.subtitleSelect.value = "1"; ids.subtitleSelect.dispatchEvent(event("change")); await tick();
  assert.equal(ids.video.children.length, 1);
  assert.equal(ids.video.children[0].srclang, "de");
  ids.subtitleSelect.value = ""; ids.subtitleSelect.dispatchEvent(event("change"));
  assert.equal(ids.video.children.length, 0);
});
test("late subtitle and torrent events are ignored after stop or switching", async () => {
  let resolve;
  const subtitlePromise = new Promise(done => { resolve = done; });
  const { ids, torrents, watch, clients } = createHarness({ subtitlePromise });
  await watch(); torrents[0].ready(); ids.video.metadata(); await tick();
  ids.subtitleSelect.value = "0"; ids.subtitleSelect.dispatchEvent(event("change"));
  ids.closePlayer.click(); assert.equal(clients[0].destroyed, true);
  resolve(new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nold").buffer);
  await tick();
  assert.equal(ids.video.children.length, 0);
  assert.equal(ids.playerSection.hidden, true);
  await watch(); torrents[0].ready();
  assert.equal(ids.video.src, null);
  torrents[1].ready(); ids.video.metadata(); await tick();
  assert.equal(ids.video.src, "mock://Sintel.mp4");
});
test("quality switch keeps playback position and paused state", async () => {
  const { ids, torrents, watch } = createHarness({ variants: true });
  await watch(); torrents[0].ready(); ids.video.metadata(); await tick();
  ids.video.currentTime = 50;
  ids.playPause.click();
  ids.qualitySelect.value = "1"; ids.qualitySelect.onchange();
  ids.video.metadata(); await tick();
  assert.equal(ids.video.src, "mock://Sintel.1080p.mp4");
  assert.equal(ids.video.currentTime, 50);
  assert.equal(ids.video.paused, true);
});
test("fullscreen and CSS rotation fallback can both be toggled", async () => {
  const { ids, torrents, watch, document } = createHarness();
  await watch(); torrents[0].ready(); ids.video.metadata(); await tick();
  ids.fullscreenButton.click(); await tick();
  assert.equal(document.fullscreenElement, ids.videoStage);
  ids.rotateButton.click(); await tick();
  assert.ok(ids.videoStage.classList.contains("rotated"));
  ids.rotateButton.click(); await tick();
  assert.ok(!ids.videoStage.classList.contains("rotated"));
  ids.fullscreenButton.click(); await tick();
  assert.equal(document.fullscreenElement, null);
});

test("closing the player during service-worker startup cannot start an old client", async () => {
  let resolve;
  const delayedService = new Promise(done => { resolve = done; });
  const { ids, clients, watch } = createHarness({ delayedService });
  await watch();
  ids.closePlayer.click();
  resolve({ active: {} });
  await tick();
  assert.equal(clients.length, 0);
  assert.equal(ids.playerSection.hidden, true);
});
test("an old play rejection cannot display fallback over a newer video", async () => {
  let reject;
  const pending = new Promise((_, fail) => { reject = fail; });
  const { ids, torrents, watch } = createHarness({ variants: true });
  await watch(); torrents[0].ready(); ids.video.deferPlay = pending; ids.video.metadata(); await tick();
  delete ids.video.deferPlay;
  ids.qualitySelect.value = "1"; ids.qualitySelect.onchange();
  ids.video.metadata();
  reject(new DOMException("blocked", "NotAllowedError"));
  await tick();
  assert.equal(ids.soundFallback.hidden, true);
  assert.equal(ids.video.paused, false);
});


test("one settings gear opens and closes the grouped player settings", async () => {
  const { ids, watch, document } = createHarness();
  await watch();
  assert.equal(ids.settingsPanel.hidden, true);
  ids.settingsButton.click();
  assert.equal(ids.settingsPanel.hidden, false);
  assert.equal(ids.settingsButton.getAttribute("aria-expanded"), "true");
  assert.equal(ids.settingsPanel.parentElement, document.body, "portrait panel must escape the clipped player shell");
  assert.ok(ids.settingsPanel.classList.contains("settings-panel-portrait"));
  ids.settingsButton.click();
  assert.equal(ids.settingsPanel.hidden, true);
  assert.equal(ids.settingsButton.getAttribute("aria-expanded"), "false");
  assert.equal(ids.settingsPanel.parentElement, ids.settingsMenu, "closing restores the panel beside its gear");
  assert.ok(!ids.settingsPanel.classList.contains("settings-panel-portrait"));
});

test("ambient option is removed and portrait settings are a centred bottom sheet", () => {
  const css = readFileSync(new URL("../site/styles.css", import.meta.url), "utf8");
  assert.doesNotMatch(html, /ambient/i);
  assert.doesNotMatch(js, /ambient/i);
  assert.doesNotMatch(css, /ambient-mode|settings-ambient|ambientToggle/i);
  assert.match(js, /document\.body\.append\(panel\)/);
  assert.match(js, /settings-panel-portrait/);
  assert.match(css, /\.settings-panel-portrait\{[\s\S]*position:fixed!important;[\s\S]*left:50%!important;[\s\S]*bottom:/);
  assert.match(css, /max-height:min\(78dvh,calc\(100dvh/);
  const worker = readFileSync(new URL("../site/sw.js", import.meta.url), "utf8");
  assert.match(worker, /cinema-watcher-shell-v21/);
  assert.match(js, /updateViaCache: "none"/);
  assert.match(js, /registration\.update\(\)/);
});

test("subtitle appearance controls update their live opacity readout", async () => {
  const { ids, watch } = createHarness();
  await watch();
  ids.subtitleOpacity.value = "65";
  ids.subtitleOpacity.dispatchEvent(event("input"));
  assert.equal(ids.subtitleOpacityValue.textContent, "65%");
  ids.resetSubtitleStyle.click();
  assert.equal(ids.subtitleOpacityValue.textContent, "80%");
});
