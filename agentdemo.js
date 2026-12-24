/* Mneme v13: interactive multi-agent chat demo on the start page. */
(function (global) {
  "use strict";
  const doc = global.document;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduced = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const CA_RE = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/;
  const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  const AGENTS = {
    scout: { name: "Scout", role: "Launch Hunter", href: "#create/launch",
      chips: ["Watch for AI coins", "Scan new launches", "Any cat coins today?"],
      intro: [
        { who: "you", text: "Alert me on new Solana tokens with over 50 SOL liquidity and an X account." },
        { who: "agent", text: "Saved to memory. I'm watching every new launch now. Here's what I caught in the last hour:", card: "launches" }
      ] },
    aegis: { name: "Aegis", role: "CA & Rugcheck Analyst", href: "#create/analyst",
      chips: ["Rugcheck BONK", "Is this CA safe?", "What do you check?"],
      intro: [
        { who: "you", text: "Rugcheck " + BONK },
        { who: "agent", text: "Checked and saved. BONK looks healthy:", card: "rug" }
      ] },
    volt: { name: "Volt", role: "Memecoin Trader", href: "#create/meme",
      chips: ["Quote 0.1 SOL to BONK", "What's trending?", "Buy WIF if it dips 10%"],
      intro: [
        { who: "you", text: "Quote 0.1 SOL to BONK" },
        { who: "agent", text: "Live Jupiter route ready. Your wallet signs, nobody else:", card: "quote" }
      ] },
    atlas: { name: "Atlas", role: "Portfolio Rebalancer", href: "#create/rebalance",
      chips: ["Check my balance", "Keep SOL at 50%", "Why rebalance?"],
      intro: [
        { who: "you", text: "Keep me at 50% SOL, 40% USDC, 10% memecoins." },
        { who: "agent", text: "Targets saved. You're drifting a little, here's the check:", card: "portfolio" }
      ] }
  };

  const chk = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" focusable="false"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CARDS = {
    launches: () => '<div class="dcard"><div class="dcard-head"><span>Launch watch</span><em class="dpill dpill--live">Watching</em></div>' +
      [["NEURA", "AI agent coin", "84 SOL", "2m", true], ["GPTCAT", "AI x cat", "61 SOL", "9m", true], ["ZOOM", "No X account", "12 SOL", "14m", false]].map((r) =>
        '<div class="drow"><span class="dtk">' + r[0].slice(0, 2) + '</span><div class="dmain"><strong>$' + r[0] + '</strong><small>' + r[1] + ' · ' + r[3] + ' ago</small></div><span class="dval">' + r[2] + '</span><span class="dtag ' + (r[4] ? "is-ok" : "is-skip") + '">' + (r[4] ? "Caught" : "Skipped") + '</span></div>').join("") + '</div>',
    rug: () => '<div class="dcard"><div class="dcard-head"><span>Rugcheck · BONK</span><em class="dpill dpill--ok">Low risk</em></div><div class="drug"><div class="dring" style="--p:12"><strong>12</strong><small>/100</small></div><ul class="dchecks">' +
      ["Mint authority revoked", "Freeze authority revoked", "Top 10 holders 18%", "Liquidity locked"].map((t) => '<li>' + chk + t + '</li>').join("") + '</ul></div></div>',
    quote: () => '<div class="dcard"><div class="dcard-head"><span>Swap quote</span><em class="dpill">Jupiter</em></div><div class="dquote"><div><small>You pay</small><strong>0.1 SOL</strong></div><span class="darrow" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><div><small>You get about</small><strong>741,200 BONK</strong></div></div>' +
      '<div class="dmeta"><span>Platform fee 0.25%</span><span>Slippage 1%</span></div><a class="dbtn" href="#create/meme">Sign &amp; swap in Volt</a></div>',
    portfolio: () => '<div class="dcard"><div class="dcard-head"><span>Balance check</span><em class="dpill dpill--warn">Drift 8%</em></div>' +
      [["SOL", 58, 50], ["USDC", 33, 40], ["Memecoins", 9, 10]].map((r) => '<div class="dbar"><div class="dbar-top"><strong>' + r[0] + '</strong><small>' + r[1] + '% now · target ' + r[2] + '%</small></div><div class="dtrack"><i style="width:' + r[1] + '%"></i><b style="left:' + r[2] + '%"></b></div></div>').join("") +
      '<p class="dnote">Suggested: move 0.42 SOL to USDC. One signature.</p></div>',
    trends: () => '<div class="dcard"><div class="dcard-head"><span>Rising now</span><em class="dpill dpill--live">Live feeds</em></div>' +
      [["AI agents", "+42% attention"], ["Cat coins", "+18% attention"], ["Holiday memes", "+65% attention"]].map((r) => '<div class="drow"><span class="dtk">' + r[0].slice(0, 2).toUpperCase() + '</span><div class="dmain"><strong>' + r[0] + '</strong><small>' + r[1] + '</small></div><span class="dtag is-ok">Make coin</span></div>').join("") + '</div>',
    scan: (ca) => '<div class="dcard"><div class="dcard-head"><span>Rugcheck · ' + esc(ca.slice(0, 4) + "…" + ca.slice(-4)) + '</span><em class="dpill dpill--live">Ready</em></div><p class="dnote">Authorities, holders, bundles, liquidity and insiders, scored in one number with a bubble map.</p><a class="dbtn" href="#create/analyst">Run live Rugcheck in Aegis</a></div>',
    memory: (t) => '<div class="dcard dcard--mem"><div class="dcard-head"><span>Saved to memory</span><em class="dpill dpill--ok">Rule</em></div><p class="dmem">' + esc(t) + '</p></div>'
  };

  function replyFor(key, raw) {
    const t = raw.toLowerCase();
    const a = AGENTS[key];
    if (/^(hi|hey|hello|yo|gm)\b/.test(t) && t.split(/\s+/).length <= 3) return { text: { scout: "Hey. Radar's on. Tell me what to watch.", aegis: "Hello. Paste any CA and I'll check it.", volt: "Yo. Want a quote or what's trending?", atlas: "Hello. Want a balance check?" }[key] };
    const ca = (raw.match(CA_RE) || [])[0];
    if (ca && ca !== BONK) return { text: key === "aegis" ? "Got the CA and saved it. Open me to scan it on live data:" : "That's a job for Aegis. Saved the CA for a live scan:", card: "scan", arg: ca };
    if (ca || /rug|safe|scam|check .*ca|is this/.test(t)) return key === "aegis" ? { text: "Scanned and saved to memory:", card: "rug" } : { text: "Quick check done. Aegis keeps the full report:", card: "rug" };
    if (/quote|swap|buy|sell|trade|dip/.test(t)) {
      if (/if|when|dip|drop|below/.test(t)) return { text: "Rule saved. When it triggers I'll prepare the swap for your signature.", card: "memory", arg: raw };
      return { text: key === "volt" ? "Best route right now:" : "Here's the live route. Volt can sign it for you:", card: "quote" };
    }
    if (/balance|portfolio|wallet|rebalanc|target|%/.test(t)) return { text: key === "atlas" ? (/keep|target|at \d/.test(t) ? "Target saved. Current check:" : "Here's where you stand:") : "Atlas handles balances. Here's a quick look:", card: "portfolio" };
    if (/trend|viral|hot|rising|what'?s up/.test(t)) return { text: "Top rising themes from live news and social feeds:", card: "trends" };
    if (/launch|new|scan|caught|any .*coins?/.test(t)) return { text: "Latest launches against your rules:", card: "launches" };
    if (/watch|track|alert|notify|remember|only|ignore|avoid|look out/.test(t)) return { text: "Got it. I'll remember that for good and apply it everywhere.", card: "memory", arg: raw };
    if (/what do you (check|do)|how|why/.test(t)) return { text: { scout: "I scan every new launch, match it against your rules and only alert you on what fits.", aegis: "Mint and freeze authority, holder concentration, bundles, liquidity and insiders. Then one clear score.", volt: "I find the move and quote it live on Jupiter. Your own wallet signs every trade.", atlas: "Drift creeps in as prices move. I keep your targets and tell you the one swap that fixes it." }[key] };
    return { text: "Saved. I'll remember \u201c" + raw.slice(0, 80) + "\u201d. Open " + a.name + " to run it on live data.", card: "memory", arg: raw };
  }

  function init() {
    const root = doc.querySelector("[data-ademo]");
    if (!root) return;
    const log = root.querySelector("[data-ademo-log]");
    const chips = root.querySelector("[data-ademo-chips]");
    const form = root.querySelector("[data-ademo-form]");
    const input = root.querySelector("[data-ademo-input]");
    const open = root.querySelector("[data-ademo-open]");
    const nameEl = root.querySelector("[data-ademo-name]");
    const roleEl = root.querySelector("[data-ademo-role]");
    const av = root.querySelector("[data-ademo-av]");
    const tabs = [...root.querySelectorAll("[data-ademo-agent]")];
    const threads = {};
    let cur = "scout"; let busy = 0;

    function msgHtml(m, key) {
      if (m.who === "you") return '<div class="dmsg dmsg--you"><div class="dbubble">' + esc(m.text) + '</div></div>';
      return '<div class="dmsg dmsg--agent"><img class="dmsg-av" src="assets/mascots/' + key + '-160.png" width="30" height="30" alt=""><div class="dmsg-body"><div class="dbubble">' + esc(m.text) + '</div>' + (m.card ? CARDS[m.card](m.arg) : "") + '</div></div>';
    }
    function render(animate) {
      const th = threads[cur] || (threads[cur] = AGENTS[cur].intro.slice());
      log.innerHTML = th.map((m) => msgHtml(m, cur)).join("");
      if (animate && !reduced) { log.classList.remove("is-swap"); void log.offsetWidth; log.classList.add("is-swap"); }
      log.scrollTop = log.scrollHeight;
    }
    function select(key, focus) {
      if (!AGENTS[key]) return;
      cur = key; const a = AGENTS[key];
      tabs.forEach((t) => { const on = t.getAttribute("data-ademo-agent") === key; t.classList.toggle("is-active", on); t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; });
      nameEl.textContent = a.name; roleEl.textContent = a.role;
      av.src = "assets/mascots/" + key + "-160.png"; av.alt = a.name;
      open.href = a.href; open.textContent = "Open " + a.name;
      input.placeholder = "Message " + a.name + "…";
      chips.innerHTML = a.chips.map((c) => '<button type="button" class="dchip" data-ademo-chip>' + esc(c) + '</button>').join("");
      root.setAttribute("data-agent", key);
      render(true);
      if (focus) tabs.find((t) => t.getAttribute("data-ademo-agent") === key).focus();
    }
    async function send(text) {
      text = String(text || "").trim().slice(0, 200);
      if (!text) return;
      const key = cur; const th = threads[key];
      th.push({ who: "you", text });
      render(false);
      const typing = doc.createElement("div");
      typing.className = "dmsg dmsg--agent dmsg--typing";
      typing.innerHTML = '<img class="dmsg-av" src="assets/mascots/' + key + '-160.png" width="30" height="30" alt=""><div class="dbubble dtyping" aria-label="' + esc(AGENTS[key].name) + ' is typing"><i></i><i></i><i></i></div>';
      log.appendChild(typing); log.scrollTop = log.scrollHeight;
      busy++;
      await wait(reduced ? 120 : 650 + Math.random() * 350);
      busy--;
      const r = replyFor(key, text);
      th.push({ who: "agent", text: r.text, card: r.card, arg: r.arg });
      if (th.length > 14) th.splice(0, th.length - 14);
      if (cur === key) render(false);
    }
    tabs.forEach((t) => t.addEventListener("click", () => select(t.getAttribute("data-ademo-agent"))));
    root.querySelector("[role=tablist]").addEventListener("keydown", (e) => {
      const keys = tabs.map((t) => t.getAttribute("data-ademo-agent")); const i = keys.indexOf(cur);
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); select(keys[(i + 1) % keys.length], true); }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); select(keys[(i + keys.length - 1) % keys.length], true); }
    });
    chips.addEventListener("click", (e) => { const b = e.target.closest("[data-ademo-chip]"); if (b) send(b.textContent); });
    form.addEventListener("submit", (e) => { e.preventDefault(); const v = input.value; input.value = ""; send(v); });
    select("scout");
    global.MnemeAgentDemo = { select, send, get current() { return cur; } };
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init); else init();
})(window);
