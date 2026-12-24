const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};
const SESSION_SECONDS = 8 * 60 * 60;
const OTP_SECONDS = 5 * 60;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}
function randomHex(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(value => value.toString(16).padStart(2, "0")).join("");
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) difference |= (left[i] || 0) ^ (right[i] || 0);
  return difference === 0;
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
}
function originAllowed(request) {
  const origin = request.headers.get("Origin");
  return Boolean(origin && origin === new URL(request.url).origin);
}
async function parseJson(request, maxBytes = 12000) {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new Error("Request too large");
  return JSON.parse(text);
}
async function rateLimit(env, key, limit, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT window_started, request_count FROM rate_limits WHERE rate_key = ?").bind(key).first();
  if (!row || now - row.window_started >= windowSeconds) {
    await env.DB.prepare("INSERT INTO rate_limits (rate_key, window_started, request_count) VALUES (?, ?, 1) ON CONFLICT(rate_key) DO UPDATE SET window_started = excluded.window_started, request_count = 1").bind(key, now).run();
    return true;
  }
  if (row.request_count >= limit) return false;
  await env.DB.prepare("UPDATE rate_limits SET request_count = request_count + 1 WHERE rate_key = ?").bind(key).run();
  return true;
}
async function clientKey(request, env, prefix) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return prefix + ":" + await sha256(ip + ":" + ((env.SESSION_SECRET || env.ADMIN_PASSWORD) || "cinema-watcher"));
}
async function sendEmail(env, { to, subject, html, replyTo }) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return false;
  const payload = { from: env.RESEND_FROM_EMAIL, to: [to], subject, html };
  if (replyTo) payload.reply_to = replyTo;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  return response.ok;
}
async function contact(request, env) {
  if (!originAllowed(request)) return json({ ok: false, error: "Request origin rejected" }, 403);
  const key = await clientKey(request, env, "contact");
  if (!await rateLimit(env, key, 5, 3600)) return json({ ok: false, error: "Please wait before sending another message." }, 429);
  let body;
  try { body = await parseJson(request); } catch { return json({ ok: false, error: "Invalid request." }, 400); }
  if (body.website) return json({ ok: true });
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim();
  const message = String(body.message || "").trim();
  if (name.length < 1 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || message.length < 1 || message.length > 5000) {
    return json({ ok: false, error: "Please check your name, email and message." }, 400);
  }
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO contact_messages (id, name, email, message) VALUES (?, ?, ?, ?)").bind(id, name, email, message).run();
  let notificationSent = false;
  if (env.ADMIN_EMAIL) {
    notificationSent = await sendEmail(env, {
      to: env.ADMIN_EMAIL,
      subject: "New Cinema Watcher contact message",
      replyTo: email,
      html: "<h2>New contact message</h2><p><b>Name:</b> " + escapeHtml(name) + "</p><p><b>Email:</b> " + escapeHtml(email) + "</p><p>" + escapeHtml(message).replace(/\n/g, "<br>") + "</p>"
    }).catch(() => false);
  }
  return json({ ok: true, saved: true, notificationSent });
}
async function adminLogin(request, env) {
  if (!originAllowed(request)) return json({ ok: false, error: "Request origin rejected" }, 403);
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || !env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    return json({ ok: false, error: "Admin sign-in is not configured yet." }, 503);
  }
  const key = await clientKey(request, env, "admin-login");
  if (!await rateLimit(env, key, 5, 900)) return json({ ok: false, error: "Too many attempts. Try again later." }, 429);
  let body;
  try { body = await parseJson(request, 3000); } catch { return json({ ok: false, error: "Invalid request." }, 400); }
  const email = String(body.email || "").trim().toLowerCase();
  if (!safeEqual(email, env.ADMIN_EMAIL.trim().toLowerCase()) || !safeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
    return json({ ok: false, error: "Email or password is incorrect." }, 401);
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  const challengeId = crypto.randomUUID();
  const codeHash = await sha256(challengeId + ":" + code + ":" + (env.SESSION_SECRET || env.ADMIN_PASSWORD));
  const expiresAt = new Date(Date.now() + OTP_SECONDS * 1000).toISOString();
  await env.DB.prepare("DELETE FROM login_challenges WHERE email = ?").bind(env.ADMIN_EMAIL.toLowerCase()).run();
  await env.DB.prepare("INSERT INTO login_challenges (id, email, code_hash, expires_at) VALUES (?, ?, ?, ?)").bind(challengeId, env.ADMIN_EMAIL.toLowerCase(), codeHash, expiresAt).run();
  const sent = await sendEmail(env, {
    to: env.ADMIN_EMAIL,
    subject: "Your Cinema Watcher admin sign-in code",
    html: "<p>Your one-time sign-in code is:</p><p style='font-size:30px;font-weight:bold;letter-spacing:8px'>" + code + "</p><p>This code expires in five minutes. If you did not request it, ignore this email.</p>"
  }).catch(() => false);
  if (!sent) {
    await env.DB.prepare("DELETE FROM login_challenges WHERE id = ?").bind(challengeId).run();
    return json({ ok: false, error: "Could not send verification email. Check email settings." }, 502);
  }
  return json({ ok: true, challengeId });
}
async function adminVerify(request, env) {
  if (!originAllowed(request)) return json({ ok: false, error: "Request origin rejected" }, 403);
  let body;
  try { body = await parseJson(request, 2000); } catch { return json({ ok: false, error: "Invalid request." }, 400); }
  const challengeId = String(body.challengeId || "");
  const code = String(body.code || "");
  if (!/^[0-9a-f-]{36}$/i.test(challengeId) || !/^\d{6}$/.test(code)) return json({ ok: false, error: "Enter the six-digit code." }, 400);
  const challenge = await env.DB.prepare("SELECT id, code_hash, attempts, expires_at FROM login_challenges WHERE id = ?").bind(challengeId).first();
  if (!challenge || Date.parse(challenge.expires_at) < Date.now() || challenge.attempts >= 5) {
    if (challenge) await env.DB.prepare("DELETE FROM login_challenges WHERE id = ?").bind(challengeId).run();
    return json({ ok: false, error: "The code expired. Sign in again." }, 401);
  }
  const submittedHash = await sha256(challengeId + ":" + code + ":" + (env.SESSION_SECRET || env.ADMIN_PASSWORD));
  if (!safeEqual(submittedHash, challenge.code_hash)) {
    await env.DB.prepare("UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?").bind(challengeId).run();
    return json({ ok: false, error: "Incorrect code." }, 401);
  }
  await env.DB.prepare("DELETE FROM login_challenges WHERE id = ?").bind(challengeId).run();
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await env.DB.prepare("INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)").bind(tokenHash, expiresAt).run();
  return json({ ok: true }, 200, { "set-cookie": "cw_admin=" + token + "; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=" + SESSION_SECONDS });
}
function cookieValue(request, name) {
  const item = (request.headers.get("Cookie") || "").split(";").map(part => part.trim()).find(part => part.startsWith(name + "="));
  return item ? item.slice(name.length + 1) : "";
}
async function requireAdmin(request, env) {
  const token = cookieValue(request, "cw_admin");
  if (!token) return false;
  const hash = await sha256(token);
  return Boolean(await env.DB.prepare("SELECT token_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > ?").bind(hash, new Date().toISOString()).first());
}
async function adminApi(request, env, url) {
  if (url.pathname === "/api/admin/login" && request.method === "POST") return adminLogin(request, env);
  if (url.pathname === "/api/admin/verify" && request.method === "POST") return adminVerify(request, env);
  if (url.pathname === "/api/admin/logout" && request.method === "POST") {
    if (!originAllowed(request)) return json({ ok: false }, 403);
    const token = cookieValue(request, "cw_admin");
    if (token) await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "set-cookie": "cw_admin=; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=0" });
  }
  if (!await requireAdmin(request, env)) return json({ ok: false, error: "Please sign in again." }, 401);
  if (url.pathname === "/api/admin/messages" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT id, name, email, message, status, created_at FROM contact_messages ORDER BY created_at DESC LIMIT 200").all();
    return json({ ok: true, messages: result.results || [] });
  }
  const match = url.pathname.match(/^\/api\/admin\/messages\/([0-9a-f-]{36})$/i);
  if (match && request.method === "PATCH") {
    if (!originAllowed(request)) return json({ ok: false }, 403);
    let body;
    try { body = await parseJson(request, 1000); } catch { return json({ ok: false, error: "Invalid request." }, 400); }
    const status = String(body.status || "");
    if (!["new", "read", "replied", "archived"].includes(status)) return json({ ok: false, error: "Invalid status." }, 400);
    await env.DB.prepare("UPDATE contact_messages SET status = ?, updated_at = ? WHERE id = ?").bind(status, new Date().toISOString(), match[1]).run();
    return json({ ok: true });
  }
  if (match && request.method === "DELETE") {
    if (!originAllowed(request)) return json({ ok: false }, 403);
    await env.DB.prepare("DELETE FROM contact_messages WHERE id = ?").bind(match[1]).run();
    return json({ ok: true });
  }
  return json({ ok: false, error: "Admin endpoint not found." }, 404);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, service: "cinema-watcher", databaseConfigured: Boolean(env.DB) });
      if (url.pathname === "/api/contact" && request.method === "POST") return await contact(request, env);
      if (url.pathname.startsWith("/api/admin/")) return await adminApi(request, env, url);
      if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "API endpoint not found" }, 404);
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error("Cinema Watcher request failed:", error);
      return json({ ok: false, error: "A server error occurred. Please try again." }, 500);
    }
  }
};
