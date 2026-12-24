/**
 * Mneme landing page: promo video controls and the live agent command screen.
 * No libraries. Animations pause when off-screen and respect reduced motion.
 */
(function (global) {
  "use strict";
  const doc = global.document;
  const reduced = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ------------------------------------------------------------ promo video
  function initPromo() {
    const v = doc.querySelector("[data-promo-video]");
    if (!v) return;
    const sound = doc.querySelector("[data-promo-sound]");
    const play = doc.querySelector("[data-promo-play]");
    const label = doc.querySelector("[data-promo-sound-label]");
    v.muted = true; v.loop = true; v.playsInline = true;
    const tryPlay = () => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
    const sync = () => {
      const muted = v.muted;
      sound.setAttribute("aria-pressed", String(!muted));
      sound.setAttribute("aria-label", muted ? "Unmute video" : "Mute video");
      sound.classList.toggle("is-on", !muted);
      if (label) label.textContent = muted ? "Unmute" : "Mute";
      const paused = v.paused;
      play.classList.toggle("is-paused", paused);
      play.setAttribute("aria-pressed", String(paused));
      play.setAttribute("aria-label", paused ? "Play video" : "Pause video");
    };
    sound.addEventListener("click", () => { v.muted = !v.muted; if (!v.muted && v.volume === 0) v.volume = 1; if (v.paused) tryPlay(); sync(); });
    play.addEventListener("click", () => { if (v.paused) { userPaused = false; tryPlay(); } else { userPaused = true; v.pause(); } sync(); });
    ["play", "pause", "volumechange"].forEach((e) => v.addEventListener(e, sync));
    let userPaused = false;
    // Play only while visible (saves battery), never fight a user pause.
    if ("IntersectionObserver" in global) {
      new IntersectionObserver((entries) => entries.forEach((en) => {
        if (en.isIntersecting) { if (!userPaused) tryPlay(); }
        else if (!v.paused) v.pause();
      }), { threshold: 0.2 }).observe(v);
    } else tryPlay();
    sync();
  }

  // ------------------------------------------------------------ live agent command screen
  const SCENARIOS = [
    {
      label: "Watch tech & AI coins",
      cmd: "Watch for tech and AI coins on Solana, Ethereum, and BNB",
      reply: ["Saved to memory: watch tech and AI coins.", "Scanning new launches on Solana, Ethereum and BNB Chain every minute.", "3 matches so far: $NEURAL (Solana), $GPTX (Ethereum), $BOTAI (BNB)."],
      chips: [["Rule", "Tech & AI coins"], ["Chains", "SOL · ETH · BNB"], ["Watcher", "On"]],
      chains: ["solana", "ethereum", "bsc"]
    },
    {
      label: "Rugcheck a CA",
      cmd: "Rugcheck this CA and flag any bundled wallets",
      reply: ["Rugcheck done: risk score 91/100, High Risk.", "Top 10 holders own 68%. 14 wallets were funded in one bundle.", "Flagged and remembered. I'll warn you if this CA shows up again."],
      chips: [["Rugcheck", "91/100 High"], ["Bundle", "14 wallets"], ["Memory", "Flagged CA"]],
      chains: ["solana"]
    },
    {
      label: "Viral news trends",
      cmd: "Alert me on viral news trends and prep a launch",
      reply: ["Tracking Know Your Meme, Google Trends and breaking news.", "Rising now: a viral robot dog clip, up 340% in 2 hours.", "Launch prepped: name, ticker, story and logo, ready for your signature."],
      chips: [["Trend", "Robot dog clip"], ["Launch", "Ready to sign"], ["Alert", "Viral news"]],
      chains: ["solana"]
    },
    {
      label: "BTC & ETH alerts",
      cmd: "Ping me if Bitcoin drops 5% or ETH breaks $4,000",
      reply: ["Two price rules saved to memory.", "Watching BTC and ETH live, every minute.", "No trade happens without your wallet signature."],
      chips: [["Rule", "BTC -5%"], ["Rule", "ETH > $4,000"], ["Chains", "BTC · ETH"]],
      chains: ["bitcoin", "ethereum"]
    }
  ];

  function hashHex(str) {
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); }
    const a = (h1 >>> 0).toString(16).padStart(8, "0"), b = (h2 >>> 0).toString(16).padStart(8, "0");
    return "0x" + a.slice(0, 4) + "…" + b.slice(-4);
  }

  function customScenario(text) {
    const t = text.toLowerCase();
    const chains = [];
    if (/sol/.test(t)) chains.push("solana");
    if (/eth|ether/.test(t)) chains.push("ethereum");
    if (/bnb|bsc|binance/.test(t)) chains.push("bsc");
    if (/btc|bitcoin|rune|ordinal/.test(t)) chains.push("bitcoin");
    if (!chains.length) chains.push("solana", "ethereum", "bsc", "bitcoin");
    const names = { solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", bitcoin: "Bitcoin" };
    const on = chains.map((c) => names[c]).join(", ");
    let reply, chips;
    if (/rug|safe|ca\b|contract|scam|bundle/.test(t)) {
      reply = ["Paste the CA in Rugcheck and I'll score it from 0 to 100.", "I check top holders, insiders, bundles, mint and freeze authority.", "Every scan is remembered for next time."];
      chips = [["Rule", "Rugcheck CAs"], ["Check", "Bundles & insiders"]];
    } else if (/trend|viral|news|meme|launch/.test(t)) {
      reply = ["Saved: watch viral trends.", "Scanning news and meme feeds for what's about to blow up.", "I'll prep a launch you can sign in one click."];
      chips = [["Trend", "Viral watch"], ["Launch", "Prep on match"]];
    } else if (/buy|sell|swap|trade|drop|price|\$/.test(t)) {
      reply = ["Saved as a trading rule.", "When it triggers, I prepare the swap and wait for your signature.", "Nothing moves without you."];
      chips = [["Rule", "Price trigger"], ["Signing", "Wallet only"]];
    } else {
      reply = ["Got it. Saved to memory.", "Watching on " + on + ".", "I'll apply this to every job from now on."];
      chips = [["Rule", text.length > 22 ? text.slice(0, 21) + "…" : text]];
    }
    chips.push(["Chains", chains.map((c) => ({ solana: "SOL", ethereum: "ETH", bsc: "BNB", bitcoin: "BTC" }[c])).join(" · ")]);
    return { label: "Your command", cmd: text, reply, chips, chains, custom: true };
  }

  function initCommandScreen() {
    const root = doc.querySelector("[data-cmd-screen]");
    if (!root) return;
    const log = root.querySelector("[data-cmd-log]");
    const chipsBox = root.querySelector("[data-cmd-chips]");
    const countEl = root.querySelector("[data-cmd-count]");
    const hashEl = root.querySelector("[data-cmd-hash]");
    const presets = root.querySelector("[data-cmd-presets]");
    const form = root.querySelector("[data-cmd-form]");
    const input = root.querySelector("[data-cmd-input]");
    presets.innerHTML = SCENARIOS.map((s, i) => '<button type="button" class="cmd-preset" data-cmd-preset="' + i + '">' + esc(s.label) + '</button>').join("");

    let idx = 0, run = 0, visible = false, autoTimer = 0, holdUntil = 0, memory = [];
    const wait = (ms) => new Promise((r) => setTimeout(r, reduced ? 0 : ms));

    function setActivePreset(i) { presets.querySelectorAll("[data-cmd-preset]").forEach((b) => b.classList.toggle("is-active", Number(b.getAttribute("data-cmd-preset")) === i)); }
    function setChains(list) { root.querySelectorAll("[data-chain-dot]").forEach((el) => el.classList.toggle("is-on", list.includes(el.getAttribute("data-chain-dot")))); }
    function addChips(chips) {
      chips.forEach(([k, v]) => {
        memory.unshift(k + ": " + v);
        const el = doc.createElement("span");
        el.className = "cmd-chip is-new";
        el.innerHTML = "<b>" + esc(k) + "</b>" + esc(v);
        chipsBox.prepend(el);
        setTimeout(() => el.classList.remove("is-new"), 900);
      });
      while (chipsBox.children.length > 6) chipsBox.lastElementChild.remove();
      memory = memory.slice(0, 40);
      countEl.textContent = String(memory.length);
      hashEl.textContent = hashHex(memory.join("|"));
      hashEl.classList.remove("flash"); void hashEl.offsetWidth; hashEl.classList.add("flash");
    }

    async function play(s, presetIndex) {
      const my = ++run;
      clearTimeout(autoTimer);
      setActivePreset(presetIndex);
      setChains(s.chains);
      while (log.children.length > 4) log.firstElementChild.remove();
      const user = doc.createElement("div");
      user.className = "cmd-msg cmd-msg--user";
      user.innerHTML = '<span class="cmd-who">You</span><span class="cmd-bubble"><span class="cmd-text"></span><span class="cmd-caret" aria-hidden="true"></span></span>';
      log.appendChild(user);
      const txt = user.querySelector(".cmd-text");
      if (reduced) txt.textContent = s.cmd;
      else for (let i = 1; i <= s.cmd.length; i++) { if (my !== run) return; txt.textContent = s.cmd.slice(0, i); await wait(s.custom ? 8 : 26 + Math.random() * 30); }
      user.querySelector(".cmd-caret").remove();
      if (my !== run) return;
      const bot = doc.createElement("div");
      bot.className = "cmd-msg cmd-msg--agent";
      bot.innerHTML = '<span class="cmd-who">Agent</span><span class="cmd-thinking" aria-label="Thinking"><i></i><i></i><i></i></span>';
      log.appendChild(bot);
      log.scrollTop = log.scrollHeight;
      await wait(650);
      if (my !== run) return;
      bot.querySelector(".cmd-thinking").remove();
      const ul = doc.createElement("ul");
      ul.className = "cmd-reply";
      bot.appendChild(ul);
      for (const line of s.reply) {
        if (my !== run) return;
        const li = doc.createElement("li");
        li.textContent = line;
        ul.appendChild(li);
        log.scrollTop = log.scrollHeight;
        await wait(520);
      }
      addChips(s.chips);
      if (my !== run) return;
      scheduleNext();
    }
    function scheduleNext() {
      clearTimeout(autoTimer);
      autoTimer = setTimeout(() => {
        if (!visible || Date.now() < holdUntil) { scheduleNext(); return; }
        idx = (idx + 1) % SCENARIOS.length;
        play(SCENARIOS[idx], idx);
      }, 4200);
    }
    presets.addEventListener("click", (e) => {
      const b = e.target.closest("[data-cmd-preset]");
      if (!b) return;
      idx = Number(b.getAttribute("data-cmd-preset"));
      holdUntil = Date.now() + 9000;
      play(SCENARIOS[idx], idx);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const t = String(input.value || "").trim();
      if (!t) { input.focus(); return; }
      input.value = "";
      holdUntil = Date.now() + 15000;
      play(customScenario(t), -1);
    });
    let started = false;
    const start = () => { if (started) return; started = true; play(SCENARIOS[0], 0); };
    if ("IntersectionObserver" in global) {
      new IntersectionObserver((entries) => entries.forEach((en) => { visible = en.isIntersecting; if (visible) start(); }), { threshold: 0.25 }).observe(root);
    } else { visible = true; start(); }
    global.MnemeCommandScreen = { play: (text) => play(customScenario(text), -1), scenarios: SCENARIOS };
  }

  function init() { try { initPromo(); } catch (e) {} try { initCommandScreen(); } catch (e) {} }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init); else init();
})(window);
