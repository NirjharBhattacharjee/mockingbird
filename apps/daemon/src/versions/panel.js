// The review panel (#363): what the open thread changed, as words with stills,
// a timeline of its clips, and its versions. Shares page.js's state.

let range = null; // { from, to, label } when a version is picked in History
let tab = "changes";

// biome-ignore lint/correctness/noUnusedVariables: page.js calls it after each load
function panel() {
  const mine = state.threads.find((t) => t.name === thread);
  const onMain = thread === state.main;
  $("ahead").textContent = onMain
    ? `The main version. ${state.threads.length - 1} other thread${state.threads.length === 2 ? "" : "s"}.`
    : `${mine?.ahead ?? 0} version${mine?.ahead === 1 ? "" : "s"} not in ${state.main} yet`;
  $("merge").hidden = onMain || !mine?.ahead;
  $("merge").textContent = `Merge into ${state.main}`;
  history();
  show();
}

function history() {
  $("history").replaceChildren(
    ...state.commits.map((c, i) => {
      const li = el(
        "li",
        {},
        el("span", { className: "sha", textContent: c.short }),
        el("span", { textContent: c.subject }),
        el("span", { className: "when" }, el("span", { textContent: `${ago(c.time)} ago` })),
      );
      li.onclick = () => {
        range = {
          from: state.commits[i + 1]?.sha ?? "root",
          to: c.sha,
          label: `Version ${c.short}: ${c.subject}`,
        };
        setTab("changes");
      };
      if (i) {
        const rb = el("button", { type: "button", textContent: "Roll back" });
        rb.onclick = (e) => {
          e.stopPropagation();
          if (
            confirm(
              `Put ${thread} back as it was at ${c.short}? This adds a new version; nothing is lost.`,
            )
          )
            act("/api/rollback", { sha: c.sha });
        };
        li.querySelector(".when").append(rb);
      }
      return li;
    }),
  );
}

function current() {
  if (range) return range;
  const to = state.commits[0]?.sha;
  const label =
    thread === state.main
      ? "The last version"
      : `Everything ${thread} changed since it left ${state.main}`;
  return { from: state.base, to, label };
}

function setTab(name) {
  tab = name;
  for (const b of document.querySelectorAll(".tabs button"))
    b.classList.toggle("on", b.dataset.tab === name);
  for (const t of document.querySelectorAll(".tab")) t.hidden = t.id !== name;
  show();
}

let shown = 0; // the latest show(): an older, slower answer mustn't paint over it

function show() {
  shown++;
  if (tab === "changes") changes();
  if (tab === "timeline") timeline();
}

async function changes() {
  const box = $("changes");
  const { from, to, label } = current();
  if (!to)
    return box.replaceChildren(el("p", { className: "none", textContent: "No versions yet." }));
  if (from === to)
    return box.replaceChildren(
      el("p", { className: "none", textContent: `${label}: nothing yet.` }),
    );
  box.replaceChildren(
    el("p", { className: "none", textContent: "Reading the changes and their stills…" }),
  );
  const n = shown;
  const list = await (
    await fetch(`/api/diff?thread=${encodeURIComponent(thread)}&from=${from}&to=${to}`)
  ).json();
  if (n !== shown) return;
  if (list.error) return toast(list.error, true);
  const head = el("p", { className: "none", textContent: label });
  if (!list.length)
    return box.replaceChildren(head, el("p", { className: "none", textContent: "No changes." }));
  box.replaceChildren(
    head,
    ...list.map((c) => {
      const card = el("div", { className: "change" }, el("p", { textContent: c.text }));
      if (c.before || c.after) {
        const shot = (name, src) =>
          el(
            "figure",
            {},
            el("figcaption", { textContent: name }),
            src
              ? el("img", { src, alt: `${name}: ${c.text}` })
              : el("p", { className: "none", textContent: "—" }),
          );
        card.append(
          el("div", { className: "stills" }, shot("before", c.before), shot("after", c.after)),
        );
      }
      return card;
    }),
  );
}

async function timeline() {
  const box = $("timeline");
  const { from, to, label } = current();
  if (!to)
    return box.replaceChildren(el("p", { className: "none", textContent: "No versions yet." }));
  const get = async (rev) =>
    (await fetch(`/api/project?thread=${encodeURIComponent(thread)}&rev=${rev}`)).json();
  const n = shown;
  const [a, b] = await Promise.all([get(from), get(to)]);
  if (n !== shown) return;
  const was = new Map((a.clips ?? []).map((c) => [c.id, c]));
  const now = new Set((b.clips ?? []).map((c) => c.id));
  const kind = (c) => {
    const o = was.get(c.id);
    if (!o) return "added";
    return o.from !== c.from || o.to !== c.to || o.path !== c.path ? "changed" : "";
  };
  const total = Math.max(length(a), length(b), 0.1);
  box.replaceChildren(
    el("p", { className: "none", textContent: label }),
    track("Before", a, (c) => (now.has(c.id) ? "" : "removed"), total),
    track("After", b, kind, total),
    el(
      "div",
      { className: "legend" },
      el("span", { textContent: "green: new" }),
      el("span", { textContent: "amber: trimmed or moved" }),
      el("span", { textContent: "red: removed" }),
    ),
  );
}

const length = (p) => (p.clips ?? []).reduce((s, c) => s + (c.to - c.from), 0);

/** One version's clips as blocks as wide as they last, with its texts under them. */
function track(name, p, kind, total) {
  const lane = el("div", { className: "lane" });
  const starts = new Map();
  let t = 0;
  for (const c of p.clips ?? []) {
    starts.set(c.id, t);
    const d = c.to - c.from;
    t += d;
    lane.append(
      el("div", {
        className: `clip ${kind(c)}`,
        style: `width:${(d / total) * 100}%`,
        textContent: `${c.id} · ${c.path.split("/").pop()}`,
        title: `${c.id}: ${c.path} ${c.from}s–${c.to}s (${d.toFixed(1)}s)`,
      }),
    );
  }
  const texts = el("div", { className: "texts" });
  for (const x of p.texts ?? []) {
    const at = (x.clip ? (starts.get(x.clip) ?? 0) : 0) + x.from;
    texts.append(
      el("span", {
        style: `left:${(at / total) * 100}%;width:${((x.to - x.from) / total) * 100}%`,
        textContent: x.text,
        title: x.text,
      }),
    );
  }
  return el(
    "div",
    { className: "track" },
    el("h4", { textContent: `${name} · ${(t || 0).toFixed(1)}s` }),
    lane,
    texts,
  );
}
