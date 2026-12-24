const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Keep backend routes separate from the public static website.
    if (url.pathname === "/api/health" && request.method === "GET") {
      return Response.json(
        {
          ok: true,
          service: "cinema-watcher",
          databaseConfigured: Boolean(env.DB)
        },
        { headers: jsonHeaders }
      );
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json(
        { ok: false, error: "API endpoint not found" },
        { status: 404, headers: jsonHeaders }
      );
    }

    // All non-API requests continue to use the existing site files.
    return env.ASSETS.fetch(request);
  }
};
