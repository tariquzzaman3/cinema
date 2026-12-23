import { test } from "node:test";
import assert from "node:assert/strict";
import { formatBytes, formatDuration, subtitleToVtt, subtitleLanguage, torrentStats, videoChoices } from "../site/player-utils.js";

test("converts Sintel-style SRT subtitles (CRLF, BOM, multiline and hour times)", () => {
  const srt = "\uFEFF1\r\n00:00:01,000 --> 00:00:04,500\r\nHello\r\n<i>world</i>\r\n\r\n2\r\n01:02:03,125 --> 01:02:05,000\r\nA & B";
  const expected = "WEBVTT\n\n00:00:01.000 --> 00:00:04.500\nHello\n<i>world</i>\n\n01:02:03.125 --> 01:02:05.000\nA &amp; B\n";
  assert.equal(subtitleToVtt(srt, "Sintel.en.srt"), expected);
});
test("accepts native VTT and rejects bad input", () => {
  const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\nHello";
  assert.equal(subtitleToVtt("\uFEFF" + vtt, "test.vtt"), vtt);
  assert.throws(() => subtitleToVtt("not a caption", "test.srt"), /No valid/);
  assert.throws(() => subtitleToVtt("bad", "test.vtt"), /Invalid/);
  assert.throws(() => subtitleToVtt("1\n00:00:04,000 --> 00:00:02,000\nInvalid", "test.srt"), /No valid/);
});
test("skips bad cues, orders valid cues and escapes markup", () => {
  const srt = "3\n00:00:05,000 --> 00:00:06,000\n<evil>\n\nBAD\n\n1\n00:00:01,000 --> 00:00:02,000\nFirst";
  const vtt = subtitleToVtt(srt, "test.srt");
  assert.ok(vtt.indexOf("First") < vtt.indexOf("&lt;evil&gt;"));
});
test("language labels match filenames and don't invent unknown languages", () => {
  assert.deepEqual(subtitleLanguage("Sintel.en.srt"), { code: "en", label: "English" });
  assert.deepEqual(subtitleLanguage("Sintel.de.srt"), { code: "de", label: "German" });
  assert.deepEqual(subtitleLanguage("Sintel.srt"), { code: "und", label: "Sintel.srt" });
});
test("download stats differentiate waiting, downloading and complete", () => {
  assert.equal(torrentStats({}).status, "Finding peers");
  assert.equal(torrentStats({ numPeers: 2 }).status, "Waiting for data");
  const downloading = torrentStats({ progress: .276, length: 100000, downloaded: 27600, downloadSpeed: 1000, numPeers: 2 });
  assert.equal(downloading.percent, "27.6%");
  assert.equal(downloading.eta, "1:13");
  assert.equal(downloading.peers, "2");
  assert.equal(torrentStats({ progress: .99999 }).percent, "99.9%");
  assert.equal(torrentStats({ done: true, progress: .5 }).percent, "50.0%");
  assert.equal(torrentStats({ progress: 1, downloadSpeed: 0 }).eta, "Complete");
});
test("one video has original quality; real variants are distinguished from different films", () => {
  assert.equal(videoChoices([{ name: "Sintel.mp4" }, { name: "Sintel.en.srt" }]).items.length, 1);
  assert.equal(videoChoices([{ name: "Film.720p.mp4" }, { name: "Film.1080p.mp4" }]).variants, true);
  assert.equal(videoChoices([{ name: "Film.720p.mp4" }, { name: "Trailer.1080p.mp4" }]).variants, false);
  assert.equal(videoChoices([{ name: "Film.mp4" }, { name: "Trailer.mp4" }]).variants, false);
});
test("time and byte formatting handle unknown values", () => {
  assert.equal(formatDuration(Infinity), "—");
  assert.equal(formatDuration(3661), "1:01:01");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(.5), "1 B");
});
