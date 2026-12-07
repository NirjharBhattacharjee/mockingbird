// The workspace page: threads on the left, the thread's conversation in the
// middle, and what it changed on the right (#363).
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
let state = { commits: [], threads: [], chat: [] };
let thread = "";
const started = new Map(); // thread -> when its agent run began, for the "working" line

function toast(msg, err) {
  const t = $("toast");
  t.textContent = msg;
  t.className = `show${err ? " err" : ""}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = ""), 3500);
}

async function post(path, body) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ thread, ...body }),
  });
  return r;
}

async function act(path, body) {
  const j = await (await post(path, body)).json();
  if (j.error) {
    toast(j.error, true);
    return false;
  }
  if (j.thread) thread = j.thread;
  toast(j.message);
  range = null;
  await load();
  return true;
}

const ago = (t) => {
  const s = Date.now() / 1000 - t;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

async function load() {
  state = await (await fetch(`/api/state?thread=${encodeURIComponent(thread)}`)).json();
  if (state.error) return toast(state.error, true);
  thread = state.thread;
  const project = state.dir.split("/.git/")[0];
  $("project").textContent = project.split("/").pop();
  $("project").title = project;
  $("crumb").replaceChildren(el("span", { textContent: `${$("project").textContent} / ` }), thread);
  $("dir").textContent = state.dir;
  $("branch").textContent = thread;
  sidebar();
  conversation();
  panel();
  // While any agent works, keep the sidebar's spinners honest.
  clearTimeout(load.poll);
  if (state.threads.some((t) => t.running)) load.poll = setTimeout(refresh, 3000);
}

async function refresh() {
  const busyBefore = state.threads.find((t) => t.name === thread)?.running;
  const next = await (await fetch(`/api/state?thread=${encodeURIComponent(thread)}`)).json();
  if (next.error) return;
  // A finished run changes the conversation and versions: load it all again.
  if (busyBefore && !next.threads.find((t) => t.name === thread)?.running) return load();
  state.threads = next.threads;
  sidebar();
  if (state.threads.some((t) => t.running)) load.poll = setTimeout(refresh, 3000);
}

function sidebar() {
  $("threads").replaceChildren(
    ...state.threads.map((t) => {
      const li = el(
        "li",
        { className: t.name === thread ? "on" : "" },
        el(
          "div",
          { className: "top" },
          el("span", { className: "name", textContent: t.name }),
          el(
            "span",
            {},
            t.running ? el("span", { className: "spin", title: "agent working" }) : ago(t.time),
          ),
        ),
        el("div", { className: "sub", textContent: t.subject || "no versions yet" }),
      );
      if (t.ahead)
        li.querySelector(".top").append(
          el("span", { className: "badge", textContent: `+${t.ahead}` }),
        );
      li.onclick = () => {
        thread = t.name;
        range = null;
        load();
      };
      return li;
    }),
  );
}

function conversation() {
  const log = $("log");
  log.replaceChildren(
    ...(state.chat.length
      ? state.chat.map((m) => el("div", { className: `msg ${m.who}`, textContent: m.text }))
      : [
          el("div", {
            className: "msg agent empty",
            textContent: `Nothing asked in ${thread} yet. Ask for an edit below; it happens in this thread's own copy of the project.`,
          }),
        ]),
  );
  log.scrollTop = log.scrollHeight;
  const agents = state.agents.map((a, i) => [String(i), a]);
  const pick = $("agent").value;
  $("agent").replaceChildren(...agents.map(([v, text]) => new Option(text, v, false, v === pick)));
  $("composer").hidden = !agents.length;
  const running = state.threads.find((t) => t.name === thread)?.running;
  $("send").disabled = running;
  working(running);
}

function working(running) {
  clearInterval(working.timer);
  $("working").hidden = !running;
  if (!running) return;
  const tick = () => {
    const s = Math.round((Date.now() - (started.get(thread) ?? Date.now())) / 1000);
    $("working").textContent =
      `● Agent working on ${thread}${started.has(thread) ? ` · ${s}s` : ""}`;
  };
  tick();
  working.timer = setInterval(tick, 1000);
}

$("newThread").onsubmit = (e) => {
  e.preventDefault();
  act("/api/thread", { name: $("newName").value.trim() }).then((ok) => {
    if (ok) $("newName").value = "";
  });
};
$("merge").onclick = async () => {
  const name = thread;
  thread = state.main;
  if (!(await act("/api/merge", { name }))) thread = name;
};
$("togglePanel").onclick = () => $("app").classList.toggle("nopanel");
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => setTab(b.dataset.tab);
$("prompt").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
};
$("composer").onsubmit = async (e) => {
  e.preventDefault();
  const prompt = $("prompt").value.trim();
  if (!prompt || $("send").disabled) return;
  const mine = thread;
  $("prompt").value = "";
  $("log").querySelector(".empty")?.remove();
  $("log").append(el("div", { className: "msg you", textContent: prompt }));
  const out = el("div", { className: "msg agent" });
  $("log").append(out);
  $("send").disabled = true;
  started.set(mine, Date.now());
  working(true);
  const r = await post("/api/agent", { prompt, agent: $("agent").value });
  if (!r.ok) {
    toast((await r.json()).error, true);
    started.delete(mine);
    return load();
  }
  refresh(); // the sidebar shows the spinner; the conversation keeps streaming
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (thread === mine) {
      out.textContent += dec.decode(value, { stream: true });
      $("log").scrollTop = $("log").scrollHeight;
    }
  }
  started.delete(mine);
  if (thread === mine) await load();
};
load();
