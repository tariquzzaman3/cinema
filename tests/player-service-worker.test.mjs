import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFile } from "node:fs/promises";

test("service worker fetches the current catalogue before using its offline cache", async () => {
  const source = await readFile(new URL("../site/sw.js", import.meta.url), "utf8");
  const listeners = {};
  const stored = new Map();
  const cache = {
    async addAll() {},
    async put(request, response) { stored.set(request.url, response.clone()); },
    async match(request) { return stored.get(request.url)?.clone() || null; }
  };
  const caches = {
    async open() { return cache; },
    async keys() { return ["opencinema-shell-v9"]; },
    async delete(key) { return key === "opencinema-shell-v9"; },
    async match(request) { return cache.match(request); }
  };
  let fetchCount = 0;
  const self = {
    registration: { scope: "https://example.test/opencinema-importer/" },
    location: { origin: "https://example.test" },
    addEventListener(type, callback) { listeners[type] = callback; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} }
  };
  const context = {
    self, caches, clients: self.clients, URL, Request, Response, ReadableStream,
    fetch: async () => new Response(JSON.stringify({ version: ++fetchCount }), {
      status: 200, headers: { "Content-Type": "application/json" }
    }),
    setTimeout, clearTimeout, MessageChannel
  };
  runInNewContext(source, context);
  const request = () => new Request("https://example.test/opencinema-importer/data/catalog.json", { cache: "no-store" });
  const load = async () => {
    let responsePromise;
    listeners.fetch({
      request: request(),
      respondWith(promise) { responsePromise = promise; }
    });
    return JSON.parse(await (await responsePromise).text());
  };

  assert.deepEqual(await load(), { version: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await load(), { version: 2 });
  assert.equal(fetchCount, 2);
});
