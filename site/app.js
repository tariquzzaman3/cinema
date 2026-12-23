import WebTorrent from "https://esm.sh/webtorrent@3.0.21/dist/webtorrent.min.js";

(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const video = $("video");
  let client = null;
  let currentTorrent = null;
  let deferredInstall = null;
  let progressTimer = null;
  let selectedMovie = null;

  const bytes = (n) => {
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + " " + units[i];
  };
  const duration = (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0) return "—";
    const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h ? `${h}:${String(m).padStart(2,"0")}:${String(r).padStart(2,"0")}` : `${m}:${String(r).padStart(2,"0")}`;
  };
  const safeText = (value) => String(value ?? "");
  function showError(message) {
    $("errorMessage").textContent = message;
    $("errorMessage").hidden = false;
    $("playerMessage").hidden = true;
  }
  function setLoading(title, detail) {
    $("playerMessage").hidden = false;
    $("playerMessage").querySelector("strong").textContent = title;
    $("playerMessageDetail").textContent = detail || "";
  }
  function updateTorrentStats() {
    if (!currentTorrent) return;
    const t = currentTorrent;
    const pct = Math.max(0, Math.min(100, (t.progress || 0) * 100));
    const speed = t.downloadSpeed || 0;
    const remaining = Math.max(0, (t.length || 0) - (t.downloaded || 0));
    const eta = speed > 0 ? remaining / speed : Infinity;
    $("downloadPercent").textContent = pct.toFixed(1) + "%";
    $("downloadSize").textContent = bytes(t.downloaded || 0) + " / " + bytes(t.length || 0);
    $("downloadFill").style.width = pct + "%";
    $("downloadSpeed").textContent = bytes(speed) + "/s";
    $("downloadEta").textContent = pct >= 100 ? "Complete" : Number.isFinite(eta) ? duration(eta) : "Waiting for peers";
    $("peerCount").textContent = String(t.numPeers ?? 0);
    $("torrentStatus").textContent = pct >= 100 ? "Complete" : t.numPeers ? "Downloading" : "Finding peers";
  }
  function stopCurrent() {
    if (progressTimer) clearInterval(progressTimer);
    progressTimer = null;
    if (client) {
      try { client.destroy(); } catch (_) {}
    }
    client = null;
    currentTorrent = null;
    video.pause();
    video.removeAttribute("src");
    video.load();
    $("playerSection").hidden = true;
    $("soundFallback").hidden = true;
    $("errorMessage").hidden = true;
    $("playerMessage").hidden = false;
    $("downloadPercent").textContent = "0%";
    $("downloadSize").textContent = "0 B / —";
    $("downloadFill").style.width = "0%";
    $("downloadSpeed").textContent = "0 B/s";
    $("downloadEta").textContent = "Calculating…";
    $("peerCount").textContent = "0";
    $("torrentStatus").textContent = "Waiting";
  }
  function addMovieCard(movie) {
    const card = document.createElement("article");
    card.className = "movie-card";
    const poster = document.createElement("div");
    poster.className = "poster";
    if (movie.poster_url) {
      const img = document.createElement("img");
      img.src = movie.poster_url;
      img.alt = safeText(movie.title) + " poster";
      img.loading = "lazy";
      poster.append(img);
    } else {
      const mark = document.createElement("span");
      mark.className = "poster-placeholder";
      mark.textContent = "OC";
      poster.append(mark);
    }
    const info = document.createElement("div");
    info.className = "movie-info";
    const title = document.createElement("h3");
    title.textContent = safeText(movie.title);
    const meta = document.createElement("p");
    meta.textContent = [movie.year, movie.license].filter(Boolean).join(" · ");
    const button = document.createElement("button");
    button.className = "watch-button";
    button.textContent = "Watch movie";
    button.addEventListener("click", () => startMovie(movie));
    info.append(title, meta, button);
    card.append(poster, info);
    $("movieGrid").append(card);
  }
  async function loadCatalogue() {
    try {
      const response = await fetch("./data/catalog.json", { cache: "no-store" });
      if (!response.ok) throw new Error("Catalogue file not found");
      const data = await response.json();
      const movies = Array.isArray(data) ? data : (data.movies || []);
      $("movieGrid").replaceChildren();
      const testMode = new URLSearchParams(location.search).get("test") === "sintel";
      if (testMode) {
        const sintelTest = {
          title: "Sintel — WebTorrent test",
          year: "2010",
          license: "CC BY 3.0 · test only",
          magnet_uri: "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Fexplodie.org%3A6969&tr=udp%3A%2F%2Ftracker.coppersurfer.tk%3A6969&tr=udp%3A%2F%2Ftracker.empire-js.us%3A1337&tr=udp%3A%2F%2Ftracker.leechers-paradise.org%3A6969&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337&tr=wss%3A%2F%2Ftracker.btorrent.xyz&tr=wss%3A%2F%2Ftracker.fastcast.nz&tr=wss%3A%2F%2Ftracker.openwebtorrent.com&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F&xs=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2Fsintel.torrent"
        };
        $("movieCount").textContent = "Private test mode · not in catalogue";
        addMovieCard(sintelTest);
        const notice = document.createElement("p");
        notice.className = "empty-state";
        notice.textContent = "TEST ONLY — Sintel is loaded from a temporary test link. It is not added to the public movie catalogue.";
        $("movieGrid").prepend(notice);
      } else {
        movies.forEach(addMovieCard);
        $("movieCount").textContent = movies.length + (movies.length === 1 ? " film" : " films");
        if (!movies.length) {
          $("movieGrid").innerHTML = '<div class="empty-state">The catalogue is being prepared. Films appear here only after their distribution rights and exact files have been reviewed. No unverified movie is available to stream.</div>';
        }
      }
    } catch (error) {
      $("movieCount").textContent = "Catalogue unavailable";
      $("movieGrid").innerHTML = '<div class="empty-state">Could not load the movie catalogue. Check that <code>site/data/catalog.json</code> is published with the website.</div>';
    }
  }
  async function startMovie(movie) {
    if (!movie || !movie.magnet_uri) {
      alert("This catalogue entry has no browser-compatible magnet link.");
      return;
    }
    stopCurrent();
    selectedMovie = movie;
    $("playerSection").hidden = false;
    $("playerTitle").textContent = safeText(movie.title);
    $("playerSection").scrollIntoView({ behavior: "smooth", block: "start" });
    setLoading("Connecting to peers…", "Finding WebRTC-compatible peers");
    if (typeof WebTorrent !== "function") {
      showError("The WebTorrent library could not load. Check your internet connection and reload.");
      return;
    }
    if (!WebTorrent.WEBRTC_SUPPORT) {
      showError("This browser does not support WebRTC, which is required for browser torrent playback.");
      return;
    }
    try {
      setLoading("Preparing video streaming…", "Activating the OpenCinema streaming service");
      const registration = await navigator.serviceWorker.register("./sw.js");
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await Promise.race([
          new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true })),
          new Promise((resolve) => setTimeout(resolve, 10000))
        ]);
      }
      if (!navigator.serviceWorker.controller) {
        throw new Error("The streaming service is installed but this page is not controlled yet. Reload OpenCinema once, then try again.");
      }
      client = new WebTorrent();
      client.createServer({ controller: registration });
      currentTorrent = client.add(movie.magnet_uri, { announce: movie.announce || undefined }, (torrent) => {
        currentTorrent = torrent;
        const mediaFiles = torrent.files.filter((f) => /\.(mp4|webm|m4v|ogv)$/i.test(f.name));
        if (!mediaFiles.length) {
          showError("No browser-playable MP4, WebM or OGV video was found in this torrent.");
          return;
        }
        const quality = $("qualitySelect");
        quality.replaceChildren(new Option("Auto quality", "auto"));
        mediaFiles.forEach((file, index) => quality.append(new Option(file.name, String(index))));
        quality.disabled = mediaFiles.length < 2;
        quality.title = mediaFiles.length < 2 ? "This torrent contains only one video version." : "Choose an available video file/version.";
        const attachMediaFile = (mediaFile) => {
          video.pause();
          video.removeAttribute("src");
          video.load();
          $("soundFallback").hidden = true;
          setLoading("Loading video stream…", mediaFile.name);
          let playbackInFlight = false;
          let playbackAllowed = false;
          const tryPlayback = () => {
            if (playbackInFlight || playbackAllowed || video.readyState < HTMLMediaElement.HAVE_METADATA) return;
            playbackInFlight = true;
            video.muted = false;
            video.volume = Number($("volume").value);
            video.play().then(() => {
              playbackAllowed = true;
              $("soundFallback").hidden = true;
              $("playerMessage").hidden = true;
            }).catch((error) => {
              if (error && error.name === "NotAllowedError") {
                $("playerMessage").hidden = true;
                $("soundFallback").hidden = false;
                $("soundFallback").textContent = "▶ Play with sound";
                playbackAllowed = true;
              } else {
                playbackAllowed = false;
                $("playerMessage").hidden = false;
                $("playerMessage").querySelector("strong").textContent = "Waiting for video data…";
                $("playerMessageDetail").textContent = "Playback will retry when the stream is ready";
              }
            }).finally(() => { playbackInFlight = false; });
          };
          video.addEventListener("loadedmetadata", tryPlayback, { once: true });
          video.addEventListener("canplay", tryPlayback, { once: true });
          try {
            mediaFile.streamTo(video);
          } catch (error) {
            showError("Could not create the video stream: " + error.message);
          }
        };
        attachMediaFile(mediaFiles[0]);
        quality.onchange = () => {
          const index = Number(quality.value);
          if (Number.isInteger(index) && mediaFiles[index]) attachMediaFile(mediaFiles[index]);
        };
        buildSubtitleOptions(torrent.files);
        updateTorrentStats();
      });
      currentTorrent.on("error", (error) => showError("Torrent error: " + error.message));
      currentTorrent.on("warning", (warning) => console.warn("WebTorrent:", warning));
      progressTimer = setInterval(updateTorrentStats, 1000);
    } catch (error) {
      showError("Could not start torrent: " + error.message);
    }
  }
  function buildSubtitleOptions(files) {
    const select = $("subtitleSelect");
    select.replaceChildren(new Option("Subtitles off", ""));
    const subtitleFiles = files.filter((f) => /\.(srt|vtt)$/i.test(f.name));
    subtitleFiles.forEach((file) => {
      const option = new Option(file.name, file.name);
      select.append(option);
    });
    select.disabled = subtitleFiles.length === 0;
  }
  function formatTime() {
    $("playTime").textContent = duration(video.currentTime) + " / " + duration(video.duration);
    if (Number.isFinite(video.duration) && video.duration > 0 && !$("seekBar").matches(":active")) {
      $("seekBar").value = String(Math.round(video.currentTime / video.duration * 1000));
    }
  }
  $("playPause").addEventListener("click", () => {
    if (video.paused) video.play().catch(() => { $("soundFallback").hidden = false; });
    else video.pause();
  });
  video.addEventListener("play", () => { $("playPause").textContent = "Ⅱ"; $("playPause").setAttribute("aria-label", "Pause"); });
  video.addEventListener("pause", () => { $("playPause").textContent = "▶"; $("playPause").setAttribute("aria-label", "Play"); });
  video.addEventListener("timeupdate", formatTime);
  video.addEventListener("loadedmetadata", formatTime);
  video.addEventListener("waiting", () => setLoading("Buffering…", "Waiting for more video data"));
  video.addEventListener("playing", () => { $("playerMessage").hidden = true; $("soundFallback").hidden = true; });
  video.addEventListener("error", () => {
    const mediaError = video.error;
    const reasons = { 1: "Playback was cancelled.", 2: "The browser could not fetch the video stream.", 3: "The browser could not decode this video.", 4: "This video format or stream is not supported by the browser." };
    showError("Video playback error: " + (mediaError ? reasons[mediaError.code] || "Unknown media error." : "Unknown media error."));
  });
  video.addEventListener("volumechange", () => {
    $("muteButton").textContent = video.muted || video.volume === 0 ? "🔇" : "🔊";
    $("volume").value = String(video.volume);
  });
  $("seekBar").addEventListener("input", () => {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      const target = Number($("seekBar").value) / 1000 * video.duration;
      $("playTime").textContent = duration(target) + " / " + duration(video.duration);
    }
  });
  $("seekBar").addEventListener("change", () => {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = Number($("seekBar").value) / 1000 * video.duration;
    }
  });
  $("muteButton").addEventListener("click", () => { video.muted = !video.muted; });
  $("volume").addEventListener("input", () => { video.volume = Number($("volume").value); video.muted = video.volume === 0; });
  $("speedSelect").addEventListener("change", () => { video.playbackRate = Number($("speedSelect").value); });
  $("soundFallback").addEventListener("click", () => {
    video.muted = false;
    video.play().then(() => { $("soundFallback").hidden = true; }).catch(() => {
      $("soundFallback").textContent = "Tap again to allow playback";
    });
  });
  function updateFullscreenButton() {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    $("fullscreenButton").textContent = active ? "⤢" : "⛶";
    $("fullscreenButton").setAttribute("aria-label", active ? "Exit fullscreen" : "Enter fullscreen");
    $("fullscreenButton").title = active ? "Exit fullscreen" : "Fullscreen";
  }
  document.addEventListener("fullscreenchange", updateFullscreenButton);
  document.addEventListener("webkitfullscreenchange", updateFullscreenButton);
  $("fullscreenButton").addEventListener("click", async () => {
    const stage = $("videoStage");
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } else if (stage.requestFullscreen) {
        await stage.requestFullscreen();
      } else if (stage.webkitRequestFullscreen) {
        stage.webkitRequestFullscreen();
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      } else {
        showError("Fullscreen is not available in this browser. Rotate your phone and use the browser's full-screen option if available.");
      }
    } catch (_) {
      showError("The browser could not enter fullscreen. Try rotating your phone or using its auto-rotate setting.");
    }
    updateFullscreenButton();
  });
  $("rotateButton").addEventListener("click", async () => {
    try {
      if (screen.orientation && screen.orientation.lock) {
        if (screen.orientation.type.startsWith("landscape")) screen.orientation.unlock();
        else await screen.orientation.lock("landscape");
      } else {
        showError("Screen rotation lock is not supported here. Use your phone's auto-rotate setting.");
      }
    } catch (_) {
      showError("The browser blocked screen rotation. Enter fullscreen first or enable auto-rotate on your phone.");
    }
  });
  $("subtitleSelect").addEventListener("change", async () => {
    // SRT/VTT conversion is intentionally not guessed here. VTT is supported natively;
    // SRT needs a real parser/conversion step before it can be attached safely.
    const selected = $("subtitleSelect").value;
    if (!selected) {
      Array.from(video.textTracks).forEach((track) => { track.mode = "disabled"; });
      return;
    }
    if (!selected.toLowerCase().endsWith(".vtt") || !currentTorrent) {
      alert("This subtitle is an SRT file. SRT-to-VTT conversion will be added in the next player pass.");
      $("subtitleSelect").value = "";
      return;
    }
    const file = currentTorrent.files.find((f) => f.name === selected);
    if (!file) return;
    const blob = await new Promise((resolve, reject) => file.getBlob((err, result) => err ? reject(err) : resolve(result)));
    const url = URL.createObjectURL(blob);
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = selected;
    track.srclang = "en";
    track.src = url;
    video.append(track);
    track.track.mode = "showing";
  });
  $("qualitySelect").disabled = true;
  $("qualitySelect").title = "Quality selection requires separate authorized video encodes; a single torrent file has one quality.";
  $("closePlayer").addEventListener("click", stopCurrent);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstall = event;
    $("installButton").hidden = false;
  });
  $("installButton").addEventListener("click", async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    $("installButton").hidden = true;
  });
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(console.warn));
  }
  loadCatalogue();
})();