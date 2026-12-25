import { formatDuration as duration, subtitleToVtt, subtitleLanguage, torrentStats, videoChoices } from "./player-utils.js";

(async () => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let territoryCheck = null;
  try {
    const response = await fetch("/api/territory", { cache: "no-store" });
    if (response.ok) territoryCheck = await response.json();
    else territoryCheck = { allowed: false, blocked: response.status === 451 };
  } catch (_) {
    territoryCheck = { allowed: false, unavailable: true };
  }
  if (territoryCheck?.allowed !== true) {
    const message = territoryCheck?.blocked
      ? "Access to the film library and streaming service is limited to visitors in Bangladesh."
      : "Connect to the internet so Cinema Watcher can verify that the service is being accessed from Bangladesh.";
    document.body.innerHTML = '<main style="min-height:100vh;display:grid;place-items:center;padding:28px;box-sizing:border-box;background:#090b10;color:#f4f6fb;font:16px system-ui;text-align:center"><section style="max-width:560px"><h1>Cinema Watcher is available only in Bangladesh</h1><p style="color:#9aa4b5;line-height:1.7">' + message + '</p></section></main>';
    return;
  }
  const video = $("video");
  const stage = $("videoStage");
  const controls = $("playerControls");
  // Load the pinned library independently of the catalogue. If the CDN is
  // unavailable, the rest of the site still opens and the player can explain why.
  const torrentLibrary = import("https://esm.sh/webtorrent@3.0.21/dist/webtorrent.min.js")
    .then(module => ({ WebTorrent: module.default }))
    .catch(error => ({ error }));
  let client = null;
  let currentTorrent = null;
  let progressTimer = null;
  let progressSession = 0;
  let source = null;
  let subtitleFiles = [];
  let subtitleToken = 0;
  let subtitleTrack = null;
  let subtitleUrl = null;
  let deferredInstall = null;
  let noticeTimer = null;
  let controlsTimer = null;
  let lastVolume = 1;
  let orientationLocked = false;
  let seeking = false;

  const safeText = (value) => String(value ?? "");
  const active = (session) => progressSession === session;
  const sourceActive = (state) => source === state && active(state.session);
  const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const finiteDuration = () => Number.isFinite(video.duration) && video.duration > 0;

  function showNotice(message) {
    clearTimeout(noticeTimer);
    $("playerNotice").textContent = message;
    $("playerNotice").hidden = false;
    noticeTimer = setTimeout(() => { $("playerNotice").hidden = true; }, 5000);
    revealControls();
  }
  function showError(message) {
    $("errorMessage").textContent = message;
    $("errorMessage").hidden = false;
    $("playerMessage").hidden = true;
    $("soundFallback").hidden = true;
    revealControls();
  }
  function setLoading(title, detail) {
    if (!$("errorMessage").hidden || !$("soundFallback").hidden) return;
    $("playerMessage").hidden = false;
    $("playerMessage").querySelector("strong").textContent = title;
    $("playerMessageDetail").textContent = detail || "";
    revealControls();
  }
  function updateTorrentStats() {
    if (!currentTorrent) return;
    const stats = torrentStats(currentTorrent);
    $("downloadPercent").textContent = stats.percent;
    $("downloadSize").textContent = stats.size;
    $("downloadFill").style.width = stats.percent;
    $("downloadTrack").setAttribute("aria-valuenow", String(parseFloat(stats.percent)));
    $("downloadSpeed").textContent = stats.speed;
    $("downloadEta").textContent = stats.eta;
    $("peerCount").textContent = stats.peers;
    $("torrentStatus").textContent = stats.status;
    $("streamProgress").textContent = `${stats.percent} · ${stats.speed} · ${stats.eta} · ${stats.peers} peers`;
  }
  function resetStats() {
    $("downloadPercent").textContent = "0%";
    $("downloadSize").textContent = "0 B / —";
    $("downloadFill").style.width = "0%";
    $("downloadTrack").setAttribute("aria-valuenow", "0");
    $("downloadSpeed").textContent = "0 B/s";
    $("downloadEta").textContent = "Calculating…";
    $("peerCount").textContent = "0";
    $("torrentStatus").textContent = "Waiting";
    $("streamProgress").textContent = "";
  }
  function clearSubtitle() {
    subtitleToken++;
    if (subtitleTrack) {
      subtitleTrack.track.mode = "disabled";
      subtitleTrack.remove();
    }
    subtitleTrack = null;
    if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    subtitleUrl = null;
  }
  function clearSource() {
    const previous = source;
    source = null;
    previous?.listeners.abort();
    clearSubtitle();
    video.pause();
    video.removeAttribute("src");
    video.load();
    seeking = false;
    $("seekBar").value = "0";
    $("seekBar").disabled = true;
    $("playTime").textContent = "0:00 / —";
    $("playPause").disabled = true;
    updatePlayButton();
  }
  function stopCurrent() {
    progressSession++;
    clearInterval(progressTimer);
    clearTimeout(noticeTimer);
    clearTimeout(controlsTimer);
    progressTimer = null;
    clearSource();
    const oldClient = client;
    client = null;
    currentTorrent = null;
    if (oldClient) {
      try { oldClient.destroy(); } catch (error) { console.warn("Torrent cleanup:", error); }
    }
    if (fullscreenElement() === stage) exitFullscreen().catch(console.warn);
    if (video.webkitDisplayingFullscreen) {
      try { video.webkitExitFullscreen?.(); } catch (_) {}
    }
    resetRotation();
    subtitleFiles = [];
    $("subtitleSelect").replaceChildren(new Option("Subtitles off", ""));
    $("subtitleSelect").disabled = true;
    $("qualitySelect").replaceChildren(new Option("Original quality", "0"));
    $("qualitySelect").disabled = true;
    $("qualitySelect").onchange = null;
    renderSelectOptions("subtitleSelect", "subtitleMenuOptions");
    renderSelectOptions("speedSelect", "speedMenuOptions"); 
    renderSelectOptions("qualitySelect", "qualityMenuOptions");
    $("playerSection").hidden = true;
    $("soundFallback").hidden = true;
    $("errorMessage").hidden = true;
    $("playerNotice").hidden = true;
    $("playerMessage").hidden = false;
    resetStats();
  }
  function addMovieCard(movie, targetId = "movieGrid") {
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
      const mark = document.createElement("img");
      mark.className = "poster-placeholder-logo";
      mark.src = "./icon.svg";
      mark.alt = "";
      mark.setAttribute("aria-hidden", "true");
      poster.append(mark);
    }
    const info = document.createElement("div");
    info.className = "movie-info";
    const title = document.createElement("h3");
    title.textContent = safeText(movie.title);
    const meta = document.createElement("p");
    meta.textContent = [movie.year, movie.language, movie.category, movie.license].filter(Boolean).join(" · ");
    const button = document.createElement("button");
    button.className = "watch-button";
    button.textContent = "Watch movie";
    button.addEventListener("click", () => startMovie(movie));
    info.append(title, meta, button);
    card.append(poster, info);
    $(targetId).append(card);
  }
  let catalogueMovies = [];
  let selectedCategory = "all";
  let featuredFilmIds = [];
  let availableCategories = [];
  let availableTags = [];
  function renderCategoryFilters(categories) {
    const wrap=$("categoryFilters");if(!wrap)return;availableCategories=[...new Set([...(categories||[]),...catalogueMovies.map(m=>m.category)].filter(Boolean))];wrap.replaceChildren();
    for(const name of ["all",...availableCategories]){const button=document.createElement("button");button.type="button";button.className="category-chip"+(name===selectedCategory?" active":"");if(button.dataset)button.dataset.category=name;button.textContent=name==="all"?"All films":name;button.addEventListener("click",()=>{selectedCategory=name;const select=$("categoryFilter");if(select)select.value=name;renderCategoryFilters(availableCategories);renderFilteredMovies();});wrap.append(button);}
    const categorySelect=$("categoryFilter");if(categorySelect){const current=categorySelect.value;categorySelect.replaceChildren(new Option("All categories","all"));availableCategories.forEach(x=>categorySelect.append(new Option(x,x)));categorySelect.value=availableCategories.includes(current)?current:"all";}
  }
  function fillFilter(id,values,firstLabel){const select=$(id);if(!select)return;const old=select.value;select.replaceChildren(new Option(firstLabel,"all"));[...new Set(values.filter(Boolean).map(String))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).forEach(value=>select.append(new Option(value,value)));select.value=[...select.options].some(o=>o.value===old)?old:"all";}
  function refreshLibraryFilters(){fillFilter("yearFilter",catalogueMovies.map(m=>m.year),"All years");fillFilter("languageFilter",catalogueMovies.map(m=>m.language),"All languages");const tags=[...availableTags,...catalogueMovies.flatMap(m=>Array.isArray(m.tags)?m.tags:[])];fillFilter("tagFilter",tags,"All tags");}
  function renderFeaturedMovies(){const section=$("featuredSection"),grid=$("featuredGrid");if(!section||!grid)return;grid.replaceChildren();const chosen=featuredFilmIds.map(id=>catalogueMovies.find(m=>String(m.id)===String(id))).filter(Boolean);section.hidden=!chosen.length;chosen.forEach(movie=>addMovieCard(movie,"featuredGrid"));}
  function renderFilteredMovies(){
    const query=String($("movieSearch")?.value||"").trim().toLowerCase(),year=$("yearFilter")?.value||"all",language=$("languageFilter")?.value||"all",tag=$("tagFilter")?.value||"all";
    const category=$("categoryFilter")?.value||selectedCategory;
    const rows=catalogueMovies.filter(movie=>{
      const tags=Array.isArray(movie.tags)?movie.tags:[];
      return (!query||[movie.title,movie.year,movie.language,movie.category,...tags].filter(Boolean).join(" ").toLowerCase().includes(query))
        &&(year==="all"||String(movie.year||"")===year)
        &&(language==="all"||String(movie.language||"")===language)
        &&(tag==="all"||tags.includes(tag))
        &&(category==="all"||(movie.category||"Classic")===category);
    });
    const grid=$("movieGrid");if(!grid)return;grid.replaceChildren();rows.forEach(movie=>addMovieCard(movie));if(!rows.length){const empty=document.createElement("div");empty.className="empty-state";empty.textContent="No films match these search filters.";grid.append(empty);}const count=$("movieCount");if(count)count.textContent=rows.length+(rows.length===1?" film":" films");
  }
  function setupLibraryFilters(){const search=$("movieSearch"),button=$("movieSearchButton");if(button)button.addEventListener("click",renderFilteredMovies);if(search)search.addEventListener("keydown",event=>{if(event.key==="Enter")renderFilteredMovies();});["yearFilter","languageFilter","tagFilter"].forEach(id=>$(id)?.addEventListener("change",renderFilteredMovies));$("categoryFilter")?.addEventListener("change",event=>{selectedCategory=event.target.value;renderCategoryFilters(availableCategories);renderFilteredMovies();});}
  async function loadCatalogue() {
    try {
      const response=await fetch("/api/catalog",{cache:"no-store"});if(!response.ok)throw new Error("Catalogue file not found");
      const data=await response.json(),movies=Array.isArray(data)?data:(data.movies||[]);catalogueMovies=movies;
      // Keep the movie grid visible even if optional filter controls fail to initialize.
      renderFilteredMovies();
      try{
        renderCategoryFilters(availableCategories);refreshLibraryFilters();
        const settingsResponse=await fetch("/api/public-settings",{cache:"no-store"});
        if(settingsResponse.ok){const settings=await settingsResponse.json();if(Array.isArray(settings.categories))renderCategoryFilters([...settings.categories,...movies.map(m=>m.category)]);availableTags=Array.isArray(settings.tags)?settings.tags:[];refreshLibraryFilters();featuredFilmIds=Array.isArray(settings.featuredFilmIds)?settings.featuredFilmIds:[];renderFeaturedMovies();renderFilteredMovies();}
      }catch(filterError){console.warn("Movie filters could not be initialized",filterError);}
      if(!movies.length){$("movieGrid").innerHTML='<div class="empty-state">The catalogue is being prepared. Films appear here only after their distribution rights and exact files have been reviewed. No unverified movie is available to stream.</div>';}
    }catch(error){$("movieCount").textContent="Catalogue unavailable";$("movieGrid").innerHTML='<div class="empty-state">Could not load the movie catalogue. Check that <code>site/data/catalog.json</code> is published with the website.</div>';}
  }

  async function initialiseStreamingService() {
    if (!("serviceWorker" in navigator)) throw new Error("This browser does not support the streaming service.");
    // Keep the same registration, controller and WebTorrent server setup that
    // worked for Sintel. Bound the wait so a failed install cannot spin forever.
    const registration = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("The streaming service did not activate. Reload Cinema Watcher and try again.")), 15000);
    });
    let listener;
    try {
      await Promise.race([navigator.serviceWorker.ready, deadline]);
      if (!navigator.serviceWorker.controller) {
        await Promise.race([
          new Promise(resolve => {
            listener = resolve;
            navigator.serviceWorker.addEventListener("controllerchange", listener, { once: true });
            if (navigator.serviceWorker.controller) resolve();
          }),
          deadline
        ]);
      }
    } finally {
      clearTimeout(timer);
      if (listener) navigator.serviceWorker.removeEventListener("controllerchange", listener);
    }
    return registration;
  }

  async function startMovie(movie) {
    if (!movie || !movie.magnet_uri) {
      alert("This catalogue entry has no browser-compatible magnet link.");
      return;
    }
    stopCurrent();
    const session = progressSession;
    $("playerSection").hidden = false;
    $("playerTitle").textContent = safeText(movie.title);
    $("playerSection").scrollIntoView({ behavior: "smooth", block: "start" });
    // Initial autoplay always requests audio, not muted playback.
    video.muted = false;
    if (video.volume === 0) video.volume = lastVolume || 1;
    setLoading("Preparing video streaming…", "Activating the Cinema Watcher streaming service");
    try {
      const { WebTorrent, error: libraryError } = await torrentLibrary;
      if (!active(session)) return;
      if (libraryError || typeof WebTorrent !== "function") {
        showError("The WebTorrent library could not load. Check your internet connection and reload.");
        return;
      }
      if (!WebTorrent.WEBRTC_SUPPORT) {
        showError("This browser does not support WebRTC, which is required for torrent playback.");
        return;
      }
      const registration = await initialiseStreamingService();
      if (!active(session)) return;
      const newClient = new WebTorrent();
      client = newClient;
      newClient.on("error", error => {
        if (active(session) && client === newClient) showError("Torrent client error: " + error.message);
      });
      newClient.createServer({ controller: registration });
      setLoading("Connecting to peers…", "Finding browser-compatible WebRTC peers");
      const torrent = newClient.add(movie.magnet_uri, { announce: movie.announce || undefined }, readyTorrent => {
        if (!active(session) || client !== newClient) return;
        currentTorrent = readyTorrent;
        const { items, variants } = videoChoices(readyTorrent.files);
        if (!items.length) {
          showError("No browser-compatible MP4, WebM, M4V or OGV video was found in this torrent.");
          return;
        }
        const quality = $("qualitySelect");
        const label = variants ? "Playback quality" : items.length > 1 ? "Video file" : "Playback quality";
        quality.setAttribute("aria-label", label);
        quality.replaceChildren(...items.map((item, index) => new Option(
          variants ? item.resolution + "p" : items.length > 1 ? item.file.name : "Original quality", String(index)
        )));
        quality.disabled = items.length < 2;
        quality.title = items.length < 2 ? "One video encode is available." : variants ? "Choose an available video quality." : "Choose a video file.";
        renderSelectOptions("qualitySelect", "qualityMenuOptions");
        buildSubtitleOptions(readyTorrent.files);
        attachMediaFile(items[0].file, session);
        quality.onchange = () => {
          if (!active(session)) return;
          const index = Number(quality.value);
          if (!Number.isInteger(index) || !items[index] || source?.file === items[index].file) return;
          const previousTime = variants && finiteDuration() ? video.currentTime : 0;
          const shouldPlay = source?.wantPlayback !== false && !video.ended;
          attachMediaFile(items[index].file, session, { previousTime, shouldPlay });
        };
        updateTorrentStats();
      });
      currentTorrent = torrent;
      torrent.on("error", error => {
        if (active(session)) showError("Torrent error: " + error.message);
      });
      torrent.on("warning", warning => { if (active(session)) console.warn("WebTorrent:", warning); });
      progressTimer = setInterval(updateTorrentStats, 1000);
      updateTorrentStats();
    } catch (error) {
      if (active(session)) showError("Could not start torrent: " + error.message);
    }
  }

  function attachMediaFile(file, session, { previousTime = 0, shouldPlay = true } = {}) {
    const selectedSubtitle = $("subtitleSelect").value;
    clearSource();
    $("errorMessage").hidden = true;
    $("soundFallback").hidden = true;
    $("playerNotice").hidden = true;
    const state = { session, file, listeners: new AbortController(), wantPlayback: shouldPlay, pending: false, blocked: false, hasPlayed: false, attempt: 0 };
    source = state;
    $("playPause").disabled = false;
    setLoading("Loading video stream…", file.name);
    const options = { signal: state.listeners.signal };
    video.addEventListener("loadedmetadata", () => {
      if (!sourceActive(state)) return;
      if (previousTime > 0 && finiteDuration()) {
        try { video.currentTime = Math.min(previousTime, Math.max(0, video.duration - 0.1)); } catch (_) {}
      }
      video.playbackRate = Number($("speedSelect").value);
      if ($("qualitySelect").disabled && video.videoHeight) {
        $("qualitySelect").options[0].textContent = video.videoHeight + "p · Original";
        renderSelectOptions("qualitySelect", "qualityMenuOptions");
      }
      formatTime();
      if (selectedSubtitle && $("subtitleSelect").value === selectedSubtitle) loadSubtitle(selectedSubtitle);
      if (state.wantPlayback) requestPlayback(state);
      else $("playerMessage").hidden = true;
    }, { ...options, once: true });
    video.addEventListener("canplay", () => {
      if (!sourceActive(state)) return;
      if (state.wantPlayback && !state.blocked && video.paused) requestPlayback(state);
      if (!state.wantPlayback || !video.paused) $("playerMessage").hidden = true;
    }, options);
    try {
      // The known-good WebTorrent service-worker stream; no blob download or
      // artificial completion threshold is introduced.
      file.streamTo(video);
    } catch (error) {
      state.wantPlayback = false;
      showError("Could not create the video stream: " + error.message);
    }
    updatePlayButton();
  }

  function requestPlayback(state, manual = false, withSound = false) {
    if (!state || !sourceActive(state) || (state.blocked && !manual)) return;
    if (state.pending && !manual) return;
    if (!manual && video.readyState < HTMLMediaElement.HAVE_METADATA) return;
    state.wantPlayback = true;
    state.blocked = false;
    state.pending = true;
    const attempt = ++state.attempt;
    if (withSound) {
      video.muted = false;
      if (video.volume === 0) video.volume = lastVolume || 1;
    }
    $("soundFallback").hidden = true;
    $("errorMessage").hidden = true;
    updatePlayButton();
    const stillCurrent = () => sourceActive(state) && state.attempt === attempt;
    // Call play synchronously for a tap, preserving browser user activation.
    Promise.resolve(video.play()).then(() => {
      if (!stillCurrent()) return;
      state.blocked = false;
      $("soundFallback").hidden = true;
      $("playerMessage").hidden = true;
    }).catch(error => {
      if (!stillCurrent() || !state.wantPlayback) return;
      if (error.name === "NotAllowedError") {
        state.blocked = true;
        state.wantPlayback = false;
        $("playerMessage").hidden = true;
        $("soundFallback").textContent = "▶ Play with sound";
        $("soundFallback").hidden = false;
      } else if (error.name !== "AbortError") {
        state.wantPlayback = false;
        showError("Playback could not start: " + (error.message || error.name));
      }
    }).finally(() => {
      if (!stillCurrent()) return;
      state.pending = false;
      updatePlayButton();
    });
  }

  function togglePlay() {
    const state = source;
    if (!state) return;
    if (!video.paused || state.pending) {
      state.wantPlayback = false;
      state.pending = false;
      state.attempt++;
      video.pause();
      $("playerMessage").hidden = true;
      $("soundFallback").hidden = true;
      updatePlayButton();
    } else {
      if (video.ended) video.currentTime = 0;
      requestPlayback(state, true, state.blocked);
    }
    revealControls();
  }
  function updatePlayButton() {
    const playing = !video.paused || Boolean(source?.pending);
    $("playPause").textContent = playing ? "Ⅱ" : "▶";
    $("playPause").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("playPause").title = playing ? "Pause" : "Play";
  }
  function formatTime() {
    $("seekBar").disabled = !source || !finiteDuration();
    if (!seeking && finiteDuration()) $("seekBar").value = String(Math.round(video.currentTime / video.duration * 1000));
    if (!seeking) $("playTime").textContent = duration(video.currentTime) + " / " + duration(video.duration);
    let end = 0;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= video.currentTime + 0.2 && video.buffered.end(i) >= video.currentTime) {
        end = video.buffered.end(i);
        break;
      }
    }
    const buffered = finiteDuration() ? Math.min(100, end / video.duration * 100) : 0;
    $("seekBar").style.setProperty("--buffered", buffered + "%");
    $("seekBar").style.setProperty("--played", Number($("seekBar").value) / 10 + "%");
  }
  function syncVolume() {
    const muted = video.muted || video.volume === 0;
    if (video.volume > 0) lastVolume = video.volume;
    $("muteButton").textContent = muted ? "🔇" : "🔊";
    $("muteButton").setAttribute("aria-label", muted ? "Unmute" : "Mute");
    $("muteButton").title = muted ? "Unmute" : "Mute";
    $("volume").value = String(video.muted ? 0 : video.volume);
  }

  function restoreSettingsPanel() {
    const panel = $("settingsPanel");
    if (panel.parentElement !== $("settingsMenu")) $("settingsMenu").append(panel);
    panel.classList.remove("settings-panel-portrait");
  }
  function syncSettingsPanelPlacement() {
    const panel = $("settingsPanel");
    if (panel.hidden) return;
    const portraitPhone = matchMedia("(max-width: 700px) and (orientation: portrait)").matches;
    const isFullscreen = fullscreenElement() === stage;
    if (portraitPhone && !isFullscreen) {
      if (panel.parentElement !== document.body) document.body.append(panel);
      panel.classList.add("settings-panel-portrait");
    } else {
      restoreSettingsPanel();
    }
  }
  function closePlayerMenus() {
    $("settingsPanel").hidden = true;
    $("settingsButton").setAttribute("aria-expanded", "false");
    restoreSettingsPanel();
  }
  function renderSelectOptions(selectId, optionsId) {
    const select = $(selectId), list = $(optionsId);
    if (!select || !list) return;
    list.replaceChildren();
    Array.from(select.options).forEach(option => {
      const choice = document.createElement("button");
      choice.type = "button"; choice.className = "player-menu-option";
      choice.textContent = option.textContent; choice.disabled = option.disabled || (selectId === "qualitySelect" && select.disabled);
      choice.setAttribute("aria-pressed", String(option.value === select.value));
      choice.addEventListener("click", () => {
        if (option.disabled) return;
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        renderSelectOptions(selectId, optionsId);
      });
      list.append(choice);
    });
  }
  function setupPlayerMenus() {
    $("settingsButton").addEventListener("click", () => {
      const open = $("settingsPanel").hidden;
      closePlayerMenus();
      $("settingsPanel").hidden = !open;
      $("settingsButton").setAttribute("aria-expanded", String(open));
      if (open) {
        renderSelectOptions("speedSelect", "speedMenuOptions");
        renderSelectOptions("qualitySelect", "qualityMenuOptions");
        renderSelectOptions("subtitleSelect", "subtitleMenuOptions");
        syncSettingsPanelPlacement();
      }
    });
    document.addEventListener("pointerdown", event => {
      if (!event.target.closest?.("#settingsMenu, #settingsPanel")) closePlayerMenus();
    });
    document.addEventListener("keydown", event => { if (event.key === "Escape") closePlayerMenus(); });
    document.addEventListener("fullscreenchange", syncSettingsPanelPlacement);
    document.addEventListener("webkitfullscreenchange", syncSettingsPanelPlacement);
    window.addEventListener("resize", syncSettingsPanelPlacement);
    window.addEventListener("orientationchange", syncSettingsPanelPlacement);
    renderSelectOptions("speedSelect", "speedMenuOptions");
    renderSelectOptions("qualitySelect", "qualityMenuOptions");
    renderSelectOptions("subtitleSelect", "subtitleMenuOptions");
  }

  const defaultSubtitleStyle = { size:"100", color:"#ffffff", background:"black", opacity:"80", font:"system-ui" };
  function applySubtitleStyle() {
    const size=$("subtitleSize").value||defaultSubtitleStyle.size;
    const color=$("subtitleColor").value||defaultSubtitleStyle.color;
    const background=$("subtitleBackground").value||defaultSubtitleStyle.background;
    const opacity=Number($("subtitleOpacity").value??defaultSubtitleStyle.opacity)/100;
    const font=$("subtitleFont").value||defaultSubtitleStyle.font;
    const rgb=background==="dark"?[32,36,44]:[0,0,0];
    video.style.setProperty("--caption-color",color);
    video.style.setProperty("--caption-size",size+"%");
    video.style.setProperty("--caption-font",font);
    video.style.setProperty("--caption-background",background==="transparent"?"transparent":`rgba(${rgb.join(",")},${opacity})`);
    $("subtitleOpacityValue").textContent=$("subtitleOpacity").value+"%";
  }
  function resetSubtitleCustomization() {
    $("subtitleSize").value=defaultSubtitleStyle.size; $("subtitleColor").value=defaultSubtitleStyle.color;
    $("subtitleBackground").value=defaultSubtitleStyle.background; $("subtitleOpacity").value=defaultSubtitleStyle.opacity;
    $("subtitleFont").value=defaultSubtitleStyle.font; applySubtitleStyle();
  }
  function buildSubtitleOptions(files) {
    clearSubtitle();
    subtitleFiles = files.filter(file => /\.(srt|vtt)$/i.test(file.name));
    const select = $("subtitleSelect");
    select.replaceChildren(new Option("Subtitles off", ""));
    subtitleFiles.forEach((file, index) => {
      const { label } = subtitleLanguage(file.name);
      const option = new Option(label, String(index));
      option.title = file.path || file.name;
      select.append(option);
    });
    select.disabled = subtitleFiles.length === 0;
    renderSelectOptions("subtitleSelect", "subtitleMenuOptions");
  }
  async function loadSubtitle(selected) {
    clearSubtitle();
    if (!selected || !source) return;
    const file = subtitleFiles[Number(selected)];
    if (!file) return;
    const token = subtitleToken;
    const state = source;
    const valid = () => subtitleToken === token && sourceActive(state);
    try {
      const subtitleSize = Number(file.length ?? file.size ?? 0);
      if (subtitleSize > 5 * 1024 * 1024) throw new Error("This subtitle is too large (maximum 5 MB).");
      showNotice("Loading subtitle…");
      const contents = await file.arrayBuffer();
      if (!valid()) return;
      const text = new TextDecoder("utf-8").decode(contents);
      const vtt = subtitleToVtt(text, file.name);
      const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
      const track = document.createElement("track");
      const { code, label } = subtitleLanguage(file.name);
      track.kind = "subtitles";
      track.label = label;
      track.srclang = code;
      track.src = url;
      track.addEventListener("load", () => {
        if (valid()) showNotice(label + " subtitles");
      }, { once: true });
      track.addEventListener("error", () => {
        if (!valid()) return;
        clearSubtitle();
        $("subtitleSelect").value = "";
        showNotice("This subtitle could not be displayed.");
      }, { once: true });
      subtitleTrack = track;
      subtitleUrl = url;
      video.append(track);
      track.track.mode = "showing";
    } catch (error) {
      if (!valid()) return;
      clearSubtitle();
      $("subtitleSelect").value = "";
      showNotice("Subtitles unavailable: " + error.message);
    }
  }

  function revealControls() {
    clearTimeout(controlsTimer);
    stage.classList.remove("controls-hidden");
    if (!source || video.paused || video.ended || seeking || !$("playerMessage").hidden || !$("soundFallback").hidden) return;
    controlsTimer = setTimeout(() => {
      if (!video.paused && !video.ended && !seeking && $("playerMessage").hidden && $("soundFallback").hidden && !controls.matches(":focus-within")) {
        stage.classList.add("controls-hidden");
      }
    }, 3200);
  }
  function resetRotation() {
    stage.classList.remove("rotated");
    if (orientationLocked) {
      try { screen.orientation?.unlock(); } catch (_) {}
    }
    orientationLocked = false;
    $("rotateButton").setAttribute("aria-pressed", "false");
  }
  function updateFullscreenButton() {
    const isFullscreen = fullscreenElement() === stage || Boolean(video.webkitDisplayingFullscreen);
    $("fullscreenButton").textContent = isFullscreen ? "⤢" : "⛶";
    $("fullscreenButton").setAttribute("aria-label", isFullscreen ? "Exit fullscreen" : "Enter fullscreen");
    $("fullscreenButton").title = isFullscreen ? "Exit fullscreen" : "Fullscreen";
    if (!isFullscreen) resetRotation();
    revealControls();
  }
  async function enterFullscreen() {
    if (stage.requestFullscreen) await stage.requestFullscreen();
    else if (stage.webkitRequestFullscreen) stage.webkitRequestFullscreen();
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    else throw new Error("Fullscreen is unavailable.");
  }
  async function exitFullscreen() {
    if (document.exitFullscreen && document.fullscreenElement) await document.exitFullscreen();
    else if (document.webkitExitFullscreen && document.webkitFullscreenElement) document.webkitExitFullscreen();
    else if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
  }
  async function rotate() {
    if (stage.classList.contains("rotated") || orientationLocked) {
      resetRotation();
      revealControls();
      return;
    }
    try {
      if (fullscreenElement() !== stage) await enterFullscreen();
      if (fullscreenElement() !== stage) {
        showNotice("Use your device's rotation control in native fullscreen.");
        return;
      }
      const target = innerWidth >= innerHeight ? "portrait" : "landscape";
      try {
        if (!screen.orientation?.lock) throw new Error("Rotation lock unavailable");
        await screen.orientation.lock(target);
        if (fullscreenElement() !== stage) { screen.orientation.unlock(); return; }
        orientationLocked = true;
      } catch (_) {
        // A CSS rotation of the entire player is available if the phone or
        // browser refuses screen orientation lock.
        if (fullscreenElement() !== stage) return;
        stage.classList.add("rotated");
      }
      $("rotateButton").setAttribute("aria-pressed", "true");
    } catch (_) {
      showNotice("Fullscreen rotation is unavailable. Enable auto-rotate on your phone.");
    }
    revealControls();
  }


  // Contact form: messages are stored privately in D1 by the Worker.
  const contactDialog = $("contactDialog");
  $("contactButton").addEventListener("click", () => contactDialog.showModal());
  $("contactClose").addEventListener("click", () => contactDialog.close());
  contactDialog.addEventListener("click", event => {
    if (event.target === contactDialog) contactDialog.close();
  });
  $("contactForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = $("contactSubmit");
    const status = $("contactStatus");
    submit.disabled = true;
    status.textContent = "Sending your message…";
    const data = new FormData(form);
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: data.get("name"),
          email: data.get("email"),
          message: data.get("message"),
          website: data.get("website")
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not send your message.");
      status.textContent = "Thank you. Your message has been received.";
      form.reset();
      setTimeout(() => contactDialog.close(), 1600);
    } catch (error) {
      status.textContent = error.message || "Please try again later.";
    } finally {
      submit.disabled = false;
    }
  });

  setupLibraryFilters();
  setupPlayerMenus();
  resetSubtitleCustomization();
  $("playPause").addEventListener("click", togglePlay);
  $("soundFallback").addEventListener("click", () => requestPlayback(source, true, true));
  video.addEventListener("play", updatePlayButton);
  video.addEventListener("pause", () => {
    // A pause from native media controls should also prevent autoplay retries.
    if (source?.hasPlayed && !source.pending && video.paused) source.wantPlayback = false;
    updatePlayButton();
    revealControls();
  });
  video.addEventListener("ended", () => {
    if (source) source.wantPlayback = false;
    $("playerMessage").hidden = true;
    updatePlayButton();
    revealControls();
  });
  ["timeupdate", "loadedmetadata", "durationchange", "progress", "seeked"].forEach(event => video.addEventListener(event, formatTime));
  video.addEventListener("waiting", () => {
    if (source?.wantPlayback && !source.blocked) setLoading("Buffering…", "Waiting for more video data");
  });
  video.addEventListener("playing", () => {
    if (!source) return;
    source.hasPlayed = true;
    $("playerMessage").hidden = true;
    $("soundFallback").hidden = true;
    $("errorMessage").hidden = true;
    updatePlayButton();
    revealControls();
  });
  video.addEventListener("error", () => {
    if (!source || !video.error || !video.getAttribute("src")) return;
    const reasons = { 1: "Playback was cancelled.", 2: "The browser could not fetch the video stream.", 3: "The browser could not decode this video.", 4: "This video format or stream is not supported by the browser." };
    source.wantPlayback = false;
    showError("Video playback error: " + (reasons[video.error.code] || "Unknown media error."));
  });
  video.addEventListener("volumechange", syncVolume);
  const seek = $("seekBar");
  seek.addEventListener("input", () => {
    if (!finiteDuration()) return;
    seeking = true;
    seek.style.setProperty("--played", Number(seek.value) / 10 + "%");
    $("playTime").textContent = duration(Number(seek.value) / 1000 * video.duration) + " / " + duration(video.duration);
  });
  seek.addEventListener("change", () => {
    if (finiteDuration()) video.currentTime = Number(seek.value) / 1000 * video.duration;
    seeking = false;
    formatTime();
    revealControls();
  });
  seek.addEventListener("pointercancel", () => { seeking = false; formatTime(); });
  seek.addEventListener("blur", () => { if (seeking) { seeking = false; formatTime(); } });
  $("muteButton").addEventListener("click", () => {
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) video.volume = lastVolume || 1;
    } else video.muted = true;
    syncVolume();
  });
  $("volume").addEventListener("input", () => {
    video.volume = Number($("volume").value);
    video.muted = video.volume === 0;
    syncVolume();
  });
  $("speedSelect").addEventListener("change", () => {
    video.playbackRate = Number($("speedSelect").value);
    renderSelectOptions("speedSelect", "speedMenuOptions");
  });
  ["subtitleSize","subtitleColor","subtitleBackground","subtitleOpacity","subtitleFont"].forEach(id => {
    $(id).addEventListener("input", applySubtitleStyle);
    $(id).addEventListener("change", applySubtitleStyle);
  });
  $("resetSubtitleStyle").addEventListener("click", resetSubtitleCustomization);
  $("subtitleSelect").addEventListener("change", event => {
    if (!event.target.value) { clearSubtitle(); showNotice("Subtitles off"); }
    else loadSubtitle(event.target.value);
    renderSelectOptions("subtitleSelect", "subtitleMenuOptions");
  });
  $("subtitleUploadInput").addEventListener("change", event => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(srt|vtt)$/i.test(file.name)) { showNotice("Choose an .srt or .vtt subtitle file."); return; }
    if (file.size > 5 * 1024 * 1024) { showNotice("Subtitle file is too large. Maximum size is 5 MB."); return; }
    if (!source) { showNotice("Start a movie before adding its subtitle."); return; }
    subtitleFiles.push(file);
    const index = subtitleFiles.length - 1;
    $("subtitleSelect").append(new Option("Device: " + file.name, String(index)));
    $("subtitleSelect").disabled = false;
    $("subtitleSelect").value = String(index);
    renderSelectOptions("subtitleSelect", "subtitleMenuOptions");
    closePlayerMenus();
    loadSubtitle(String(index));
  });
  $("fullscreenButton").addEventListener("click", async () => {
    try {
      if (fullscreenElement() === stage || video.webkitDisplayingFullscreen) await exitFullscreen();
      else await enterFullscreen();
    } catch (_) { showNotice("Fullscreen is not available in this browser."); }
    updateFullscreenButton();
  });
  $("rotateButton").addEventListener("click", rotate);
  ["fullscreenchange", "webkitfullscreenchange"].forEach(event => document.addEventListener(event, updateFullscreenButton));
  ["webkitbeginfullscreen", "webkitendfullscreen"].forEach(event => video.addEventListener(event, updateFullscreenButton));
  ["pointermove", "pointerdown", "focusin"].forEach(event => stage.addEventListener(event, revealControls));
  controls.addEventListener("focusout", revealControls);
  video.addEventListener("click", () => {
    if (stage.classList.contains("controls-hidden") || matchMedia("(pointer: coarse)").matches) revealControls();
    else togglePlay();
  });
  stage.addEventListener("keydown", event => {
    if (event.target !== stage && event.target !== video) return;
    if (event.code === "Space" || event.key.toLowerCase() === "k") { event.preventDefault(); togglePlay(); }
    else if (event.key.toLowerCase() === "m") $("muteButton").click();
    else if (event.key.toLowerCase() === "f") $("fullscreenButton").click();
    else if (finiteDuration() && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + (event.key === "ArrowRight" ? 5 : -5)));
    }
    revealControls();
  });
  $("closePlayer").addEventListener("click", stopCurrent);
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstall = event;
    $("installButton").hidden = false;
  });
  const themeButton=$("themeButton");
  function applyTheme(theme){if(document.documentElement)document.documentElement.dataset.theme=theme;themeButton.textContent=theme==="dark"?"☀":"☾";themeButton.setAttribute("aria-label",theme==="dark"?"Switch to light theme":"Switch to dark theme");themeButton.title=theme==="dark"?"Switch to light theme":"Switch to dark theme";try{localStorage.setItem("cinema-watcher-theme",theme);}catch(_){}}
  let savedTheme="dark";try{savedTheme=localStorage.getItem("cinema-watcher-theme")||"dark";}catch(_){}applyTheme(savedTheme==="light"?"light":"dark");
  themeButton.addEventListener("click",()=>applyTheme(document.documentElement.dataset.theme==="dark"?"light":"dark"));
  $("installButton").addEventListener("click", async () => {
    if (!deferredInstall) return;
    try { await deferredInstall.prompt(); await deferredInstall.userChoice; }
    finally { deferredInstall = null; $("installButton").hidden = true; }
  });
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(registration => registration.update().catch(() => {})).catch(console.warn));
  }
  resetStats();
  updatePlayButton();
  syncVolume();
  loadCatalogue();
})();
