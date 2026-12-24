(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let challengeId = "";
  const status = (message, target = "loginStatus") => { $(target).textContent = message; };
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials: "same-origin", headers: { "content-type": "application/json", ...(options.headers || {}) }, ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
  }
  $("passwordForm").addEventListener("submit", async event => {
    event.preventDefault(); status("Checking credentials…");
    const button = $("passwordForm").querySelector("button[type=submit]"); button.disabled = true;
    try {
      const data = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ email: $("adminEmail").value, password: $("adminPassword").value }) });
      challengeId = data.challengeId; $("passwordForm").hidden = true; $("otpForm").hidden = false; $("otpCode").focus(); status("Verification code sent.");
    } catch (error) { status(error.message); } finally { button.disabled = false; }
  });
  $("otpForm").addEventListener("submit", async event => {
    event.preventDefault(); status("Verifying code…");
    const button = $("otpForm").querySelector("button[type=submit]"); button.disabled = true;
    try {
      await api("/api/admin/verify", { method: "POST", body: JSON.stringify({ challengeId, code: $("otpCode").value }) });
      $("loginPanel").hidden = true; $("inboxPanel").hidden = false; await loadMessages();
    } catch (error) { status(error.message); } finally { button.disabled = false; }
  });
  $("backToPassword").addEventListener("click", () => {
    challengeId = ""; $("otpForm").hidden = true; $("passwordForm").hidden = false; $("otpCode").value = ""; status("");
  });
  function createMessageCard(message) {
    const card = document.createElement("article"); card.className = "admin-message";
    const heading = document.createElement("div"); heading.className = "admin-message-heading";
    const title = document.createElement("h2"); title.textContent = message.name;
    const date = document.createElement("time"); date.textContent = new Date(message.created_at).toLocaleString(); heading.append(title, date);
    const email = document.createElement("a"); email.href = "mailto:" + message.email; email.textContent = message.email;
    const body = document.createElement("p"); body.textContent = message.message;
    const actions = document.createElement("div"); actions.className = "admin-message-actions";
    const select = document.createElement("select");
    for (const value of ["new", "read", "replied", "archived"]) { const option = new Option(value[0].toUpperCase() + value.slice(1), value); option.selected = value === message.status; select.add(option); }
    select.addEventListener("change", async () => {
      try { await api("/api/admin/messages/" + message.id, { method: "PATCH", body: JSON.stringify({ status: select.value }) }); status("Message status updated.", "inboxStatus"); }
      catch (error) { status(error.message, "inboxStatus"); }
    });
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "quiet-button"; remove.textContent = "Delete";
    remove.addEventListener("click", async () => {
      if (!confirm("Permanently delete this message?")) return;
      try { await api("/api/admin/messages/" + message.id, { method: "DELETE" }); card.remove(); status("Message deleted.", "inboxStatus"); }
      catch (error) { status(error.message, "inboxStatus"); }
    });
    actions.append(select, remove); card.append(heading, email, body, actions); return card;
  }
  async function loadMessages() {
    status("Loading messages…", "inboxStatus");
    try {
      const data = await api("/api/admin/messages", { method: "GET", headers: {} });
      const list = $("messageList"); list.replaceChildren();
      if (!data.messages.length) { const empty = document.createElement("p"); empty.className = "admin-empty"; empty.textContent = "No contact messages yet."; list.append(empty); }
      else data.messages.forEach(message => list.append(createMessageCard(message)));
      status(data.messages.length + " message(s)", "inboxStatus");
    } catch (error) {
      status(error.message, "inboxStatus");
      if (error.message.toLowerCase().includes("sign in")) { $("inboxPanel").hidden = true; $("loginPanel").hidden = false; }
    }
  }
  $("logoutButton").addEventListener("click", async () => {
    try { await api("/api/admin/logout", { method: "POST", body: "{}" }); } catch (_) {}
    $("inboxPanel").hidden = true; $("loginPanel").hidden = false; $("passwordForm").reset(); $("otpForm").reset();
    $("passwordForm").hidden = false; $("otpForm").hidden = true; challengeId = "";
  });
})();
