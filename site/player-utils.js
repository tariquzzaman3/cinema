// Pure helpers shared by the player and its regression tests.
export function formatBytes(value) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.max(0, Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1));
  return (value / 1024 ** index).toFixed(index ? 1 : 0) + " " + units[index];
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

function normalise(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

// A SubRip timestamp may have one or more hour digits, with comma or dot
// milliseconds. Validate the ranges before producing WebVTT timestamps.
function timestamp(raw) {
  const match = raw.match(/^(\d+):([0-5]\d):([0-5]\d)[,.](\d{3})$/);
  if (!match) return null;
  const [, h, m, s, ms] = match;
  const milliseconds = ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);
  if (!Number.isSafeInteger(milliseconds)) return null;
  return { milliseconds, text: `${h.padStart(2, "0")}:${m}:${s}.${ms}` };
}

export function subtitleToVtt(text, filename) {
  const input = normalise(text);
  if (/\.vtt$/i.test(filename)) {
    if (!/^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/.test(input)) throw new Error("Invalid WebVTT subtitle.");
    return input;
  }
  if (!/\.srt$/i.test(filename)) throw new Error("Unsupported subtitle format.");
  const cues = [];
  for (const block of input.trim().split(/\n[ \t]*\n+/)) {
    const lines = block.split("\n");
    if (/^\s*\d+\s*$/.test(lines[0])) lines.shift();
    const timing = lines.shift()?.trim().match(/^(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/);
    if (!timing || !lines.some(line => line.trim())) continue;
    const start = timestamp(timing[1]), end = timestamp(timing[2]);
    if (!start || !end || end.milliseconds <= start.milliseconds) continue;
    // Keep caption text as text, retaining only WebVTT's safe basic formatting.
    const caption = lines.join("\n")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/&lt;(\/?(?:b|i|u))&gt;/gi, (_, tag) => "<" + tag.toLowerCase() + ">");
    cues.push({ start: start.milliseconds, text: `${start.text} --> ${end.text}\n${caption}` });
  }
  if (!cues.length) throw new Error("No valid subtitle cues were found.");
  cues.sort((a, b) => a.start - b.start);
  return "WEBVTT\n\n" + cues.map(cue => cue.text).join("\n\n") + "\n";
}

export function subtitleLanguage(name) {
  const match = name.match(/[._ -]([a-z]{2,3}(?:-[a-z]{2})?)\.(?:srt|vtt)$/i);
  const code = match ? match[1].toLowerCase() : "und";
  try {
    const label = code === "und" ? name : new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    return { code, label };
  } catch {
    return { code: "und", label: name };
  }
}

export function torrentStats(torrent) {
  const progress = Number.isFinite(torrent.progress) ? Math.max(0, Math.min(1, torrent.progress)) : 0;
  const total = Number.isFinite(torrent.length) ? Math.max(0, torrent.length) : 0;
  const downloaded = Number.isFinite(torrent.downloaded) ? Math.max(0, torrent.downloaded) : 0;
  const speed = Number.isFinite(torrent.downloadSpeed) ? Math.max(0, torrent.downloadSpeed) : 0;
  const peers = Number.isFinite(torrent.numPeers) ? Math.max(0, torrent.numPeers) : 0;
  const complete = progress >= 1;
  const percent = complete ? "100.0%" : Math.min(99.9, progress * 100).toFixed(1) + "%";
  const eta = complete ? "Complete" : total && speed ? formatDuration(Math.ceil(Math.max(0, total - downloaded) / speed)) : peers ? "Calculating…" : "Waiting for peers";
  return { percent, complete, eta, speed: formatBytes(speed) + "/s", size: formatBytes(downloaded) + " / " + (total ? formatBytes(total) : "—"), peers: String(peers), status: complete ? "Complete" : speed > 0 ? "Downloading" : peers ? "Waiting for data" : "Finding peers" };
}

// Treat files as alternative qualities only when filenames identify distinct
// resolutions of the same title. Otherwise these are separate video files.
export function videoChoices(files) {
  const candidates = files.filter(file => /\.(mp4|webm|m4v|ogv)$/i.test(file.name));
  const items = candidates.map(file => {
    const stem = file.name.replace(/\.[^.]+$/, "");
    const match = stem.match(/(?:^|[ ._\-])(2160|1440|1080|720|480|360|240)p(?:$|[ ._\-])/i);
    const resolution = match ? Number(match[1]) : 0;
    const title = match ? stem.replace(match[0], " ").replace(/[ ._\-]+/g, " ").trim().toLowerCase() : stem.toLowerCase();
    return { file, resolution, title };
  });
  const variants = items.length > 1 && items.every(item => item.resolution && item.title === items[0].title)
    && new Set(items.map(item => item.resolution)).size === items.length;
  return { items, variants };
}
