const CACHE = "cinema-watcher-shell-v20";
let webTorrentCancellable = false;

function webTorrentFetchResponse(event) {
  const requestUrl = event.request.url;
  const scope = self.registration.scope;
  if (!requestUrl.includes(scope + "webtorrent/")) return null;
  if (requestUrl.includes(scope + "webtorrent/keepalive/")) return new Response();
  if (requestUrl.includes(scope + "webtorrent/cancel/")) {
    return new Response(new ReadableStream({ cancel() { webTorrentCancellable = true; } }));
  }
  return serveWebTorrentRequest(event);
}

async function serveWebTorrentRequest({ request }) {
  const { url, method, headers, destination } = request;
  const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
  if (!windows.length) return new Response("No Cinema Watcher page is available to serve this torrent stream.", { status: 503 });
  const [data, port] = await new Promise((resolve, reject) => {
    let answered = false;
    const timeout = setTimeout(() => {
      if (!answered) reject(new Error("Timed out waiting for the Cinema Watcher torrent client."));
    }, 10000);
    for (const client of windows) {
      const channel = new MessageChannel();
      const { port1, port2 } = channel;
      port1.onmessage = ({ data }) => {
        if (answered) return;
        answered = true;
        clearTimeout(timeout);
        resolve([data, port1]);
      };
      client.postMessage({
        url,
        method,
        headers: Object.fromEntries(headers.entries()),
        scope: self.registration.scope,
        destination,
        type: "webtorrent"
      }, [port2]);
    }
  });

  let timeOut = null;
  const cleanup = () => {
    port.postMessage(false);
    clearTimeout(timeOut);
    port.onmessage = null;
  };
  if (data.body !== "STREAM") {
    cleanup();
    return new Response(data.body, data);
  }
  return new Response(new ReadableStream({
    pull(controller) {
      return new Promise((resolve) => {
        port.onmessage = ({ data: chunk }) => {
          if (chunk) controller.enqueue(chunk);
          else { cleanup(); controller.close(); }
          resolve();
        };
        if (!webTorrentCancellable) {
          clearTimeout(timeOut);
          if (destination !== "document") {
            timeOut = setTimeout(() => { cleanup(); resolve(); }, 5000);
          }
        }
        port.postMessage(true);
      });
    },
    cancel() { cleanup(); }
  }), data);
}

const SHELL = ["./", "./index.html", "./styles.css", "./app.js", "./player-utils.js", "./manifest.webmanifest", "./icon.svg", "./data/catalog.json"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(SHELL.map((path) => new Request(path, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => (key.startsWith("cinema-watcher-shell-") || key.startsWith("opencinema-shell-")) && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Never cache authenticated admin API responses or private contact data.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/archive-07-console") || url.pathname.startsWith("/record-room")) return;
  const torrentResponse = webTorrentFetchResponse(event);
  if (torrentResponse) {
    event.respondWith(torrentResponse);
    return;
  }

  // The importer can publish a new approved catalogue without changing the
  // app shell. Always ask the network for the catalogue first, then refresh
  // its offline fallback; otherwise cache-first can hide newly approved films.
  const catalogueUrl = new URL("./data/catalog.json", self.registration.scope);
  if (url.href === catalogueUrl.href) {
    event.respondWith(fetch(event.request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(new Request(catalogueUrl.href), copy));
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(new Request(catalogueUrl.href));
      return cached || new Response("The movie catalogue is temporarily unavailable.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }));
    return;
  }

  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    }
    return response;
  })));
});
