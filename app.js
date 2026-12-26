/**
 * Mneme app (app.js) — v12
 * Routes: #landing, #markets, #portfolio, #dashboard, #create, #create-own, #create/<starter>, #agent/<id>[/tab]
 * Wallets, balances, Jupiter swaps and launch hand-offs go through window.MnemeSolanaAdapter.
 * Rugcheck + trend radar: window.MnemeRugcheck / window.MnemeTrends (signals.js).
 * Market data: window.MnemeMarkets (markets.js) + window.MnemeIntel (intel.js).
 * Everything is live: rules prepare swaps, and only your wallet signs them.
 */

(function (global) {
  "use strict";

  const Adapter = global.MnemeSolanaAdapter;
  const M = global.MnemeMarkets;
  const SESSION_KEY = "mneme_connected_wallet_v1";
  const INSTALL_URLS = {
    phantom: "https://phantom.com/download",
    solflare: "https://solflare.com/download",
    metamask: "https://metamask.io/download/"
  };
  const WALLET_NAMES = { phantom: "Phantom", solflare: "Solflare", metamask: "MetaMask", evm: "Browser wallet", local: "Local session" };
  const CHECK_EVERY_MS = 60 * 1000;

  const state = {
    wallet: null,
    data: { agents: [], activity: [] },
    lastReceipt: null,
    marketsError: false,
    marketsLoaded: false,
    topMemes: null,
    newTokens: null,
    marketsTab: "trending",
    trending: null,
    newPairs: null,
    radar: null,
    portfolio: null,
    portfolioLoading: false,
    searchResults: null,
    searchQuery: "",
    detected: {}
  };

  const STARTERS = {
    launch: { name: "Scout", role: "Launch Hunter", mascot: "scout", desc: "Watches new token launches with deterministic rules and remembers every launch it caught or skipped." },
    analyst: { name: "Aegis", role: "CA & Rugcheck Analyst", mascot: "aegis", desc: "Rugchecks and analyzes any CA you paste, remembers every scan, and copies coins for a real launch." },
    meme: { name: "Volt", role: "Memecoin Trader", mascot: "volt", desc: "Tracks trending memecoins and prepares Jupiter swaps that your own wallet signs." },
    rebalance: { name: "Atlas", role: "Portfolio Rebalancer", mascot: "atlas", desc: "Keeps your real wallet at target percentages with signed rebalancing swaps." }
  };
  const OLD_STARTER_NAMES = { launch: "Launch Hunter", analyst: "CA & Rugcheck Analyst", meme: "Memecoin Trader", rebalance: "Portfolio Rebalancer" };

  // ================================================================ v12 mascots + chatbot-first agent workspace
  const MASCOTS = {
    scout: { name: "Scout", role: "Launch Hunter", tail: "Tell me what coins to watch, paste a CA, or ask for viral trends." },
    aegis: { name: "Aegis", role: "CA & Rugcheck Analyst", tail: "Paste any Solana CA and I'll show the risk score, holders and a bubble map." },
    volt: { name: "Volt", role: "Memecoin Trader", tail: "Ask me for a live quote, a swap, or what's trending right now." },
    atlas: { name: "Atlas", role: "Portfolio Rebalancer", tail: "I watch your wallet, keep your targets and remember every move." },
    nova: { name: "Nova", role: "Custom agent", tail: "Tell me anything once and I'll remember it, check coins and find trends.", custom: true },
    koda: { name: "Koda", role: "Custom agent", tail: "Give me your rules in plain words. I'll keep them and never forget.", custom: true },
    lyra: { name: "Lyra", role: "Custom agent", tail: "Tell me what matters to you and I'll keep watch, quietly and always.", custom: true },
    vex: { name: "Vex", role: "Custom agent", tail: "Point me at a coin or a theme. I'll track it and report back fast.", custom: true }
  };
  const MASCOT_KEYS = ["scout", "aegis", "volt", "atlas"];
  const CUSTOM_MASCOTS = ["nova", "koda", "lyra", "vex"];
  const KIND_MASCOT = { launch: "scout", analyst: "aegis", meme: "volt", rebalance: "atlas", custom: "nova" };
  const BONK_CA = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const MASCOT_CHIPS = {
    nova: ["Rugcheck BONK", "Show viral trends", "Watch for tech & AI coins", "Quote 0.1 SOL to BONK"],
    koda: ["Watch for cat & dog coins", "Rugcheck BONK", "Show viral trends", "What do you remember?"],
    lyra: ["Show viral trends", "Scan new launches", "Rugcheck BONK", "What do you remember?"],
    vex: ["Scan new launches", "Quote 0.1 SOL to BONK", "Rugcheck BONK", "Show viral trends"],
    scout: ["Watch for tech & AI coins", "Scan new launches", "Show viral trends", "Rugcheck BONK"],
    aegis: ["Rugcheck BONK", "Is " + BONK_CA + " safe?", "Scan new launches", "What do you remember?"],
    volt: ["Quote 0.1 SOL to BONK", "Show viral trends", "Scan new launches", "Rugcheck BONK"],
    atlas: ["Check my wallet", "Quote 0.5 SOL to USDC", "What do you remember?", "Rugcheck BONK"]
  };
  function mascotOf(a) { const m = a && a.mascot; return MASCOTS[m] ? m : (KIND_MASCOT[a && a.kind] || "nova"); }
  function mascotImg(key, size, opts) {
    const k = MASCOTS[key] ? key : "nova";
    const o = opts || {};
    const small = size <= 80;
    return '<img class="mascot-img' + (o.cls ? " " + o.cls : "") + '" src="assets/mascots/' + k + (small ? "-160" : "") + '.png"' + (small ? ' srcset="assets/mascots/' + k + '-160.png 1x, assets/mascots/' + k + '-320.png 2x"' : "") +
      ' width="' + size + '" height="' + size + '" alt="' + (o.alt != null ? esc(o.alt) : esc(MASCOTS[k].name) + ' mascot') + '"' + (o.eager ? ' loading="eager" fetchpriority="high"' : ' loading="lazy"') + ' decoding="async">';
  }
  function roleOf(a) { return STARTERS[a.kind] ? STARTERS[a.kind].role : "Custom agent"; }

  const chatPending = new Set();
  const chatScrolled = new Set();
  const chatQuotes = new Map();
  function chatMsgs(a) { a.chat = Array.isArray(a.chat) ? a.chat : []; return a.chat; }
  function pushChat(a, who, text, card) {
    const m = { id: uid("c"), who, text: noEmoji(text || ""), time: new Date().toISOString() };
    if (card) m.card = card;
    chatMsgs(a).push(m);
    if (a.chat.length > 150) a.chat.splice(0, a.chat.length - 150);
    return m;
  }
  function greetingFor(a) {
    const k = mascotOf(a);
    return "I'm " + a.name + ". " + MASCOTS[k].tail;
  }
  function chipsFor(a) { return MASCOT_CHIPS[mascotOf(a)] || MASCOT_CHIPS.nova; }
  function chipLabel(c) { return c.length > 40 ? c.replace(BONK_CA, "BONK CA") : c; }
  function promptChips(a, cls) {
    return '<div class="chat-chips' + (cls ? " " + cls : "") + '">' + chipsFor(a).map((c) => '<button type="button" class="chat-chip" data-chat-ask="' + esc(c) + '">' + esc(chipLabel(c)) + '</button>').join("") + '</div>';
  }

  // ---- inline cards
  function riskRing(score, key) {
    const s = Math.max(0, Math.min(100, Number(score) || 0));
    const C = 2 * Math.PI * 26;
    return '<div class="risk-ring risk-ring--' + esc(key) + '"><svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><circle cx="32" cy="32" r="26" class="rr-track"/><circle cx="32" cy="32" r="26" class="rr-val" stroke-dasharray="' + (C * s / 100).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 32 32)"/></svg><div class="rr-num"><strong>' + Math.round(s) + '</strong><small>/100</small></div></div>';
  }
  function statCls(level) { return level === "bad" ? "is-bad" : level === "warn" ? "is-warn" : "is-ok"; }
  function rugCardHtml(a, card) {
    const r = a.rugchecks.find((x) => x.mint === card.mint);
    if (!r) return '<div class="ccard"><p class="field-hint">This scan is no longer in memory. Ask me to rugcheck it again.</p></div>';
    const sc = rugScore(r);
    const v = rugVerdict(r);
    const top10 = r.nonLpTop10Pct != null ? r.nonLpTop10Pct : r.top10Pct;
    const t10l = top10 == null ? "warn" : top10 > 50 ? "bad" : top10 > 25 ? "warn" : "ok";
    const insL = r.insiderPct != null && r.insiderPct > 10 ? "bad" : (r.insiderCount || 0) > 0 ? "warn" : "ok";
    const bundL = r.bundleLevel || (r.bundled ? "bad" : "ok");
    const liq = r.totalLiquidityUsd;
    const liqL = liq == null ? "warn" : liq < 20000 ? "bad" : liq < 100000 ? "warn" : "ok";
    const stat = (label, val, lvl) => '<div class="cstat ' + statCls(lvl) + '"><span>' + label + '</span><strong>' + val + '</strong></div>';
    return '<div class="ccard ccard-rug">' +
      '<div class="crug-head">' + riskRing(sc, v.key) +
        '<div class="crug-id"><span class="cverdict cverdict--' + esc(v.key) + '">' + esc(v.level) + '</span><strong>' + esc(r.symbol || shortAddr(r.mint)) + (r.name && String(r.name).toLowerCase() !== String(r.symbol || "").toLowerCase() ? ' <small class="muted">' + esc(r.name) + '</small>' : '') + '</strong><span class="muted mono small">' + esc(shortAddr(r.mint)) + ' · Risk score ' + Math.round(sc) + '/100</span></div></div>' +
      '<div class="cstats">' +
        stat("Top 10", top10 != null ? top10.toFixed(1) + "%" : "n/a", t10l) +
        stat("Insiders", r.insiderCount != null ? String(r.insiderCount) + (r.insiderPct != null ? " · " + r.insiderPct.toFixed(1) + "%" : "") : "n/a", insL) +
        stat("Bundles", r.bundled ? "Likely" : bundL === "bad" ? "Flagged" : bundL === "warn" ? "Some" : "None seen", bundL) +
        stat("Liquidity", liq != null ? compact(liq) : "n/a", liqL) +
      '</div>' +
      '<div class="cactions">' +
        '<button type="button" class="btn btn-secondary btn-sm" data-chat-bubble="' + esc(r.mint) + '">View Bubble Map</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-chart-open="solana|' + esc(r.mint) + '|' + esc(r.pairAddress || "") + '|' + esc(r.symbol || "") + '">' + ICON.chart + 'Open Live Chart</button>' +
        '<button type="button" class="btn btn-primary btn-sm" data-chat-vamp="' + esc(r.mint) + '">Vamp &amp; Launch</button>' +
      '</div></div>';
  }
  function trendCardsHtml(a, m) {
    const items = (m.card.items || []);
    return '<div class="ctrends">' + items.map((x, i) => '<article class="ctrend">' +
      '<div class="ctrend-top"><span class="tag tag-kind tag-kind--' + esc(x.t.kind || "news") + '">' + esc(x.t.label || "Breaking News") + '</span><span class="muted small">' + esc(x.t.source || "") + '</span></div>' +
      '<h4>' + (x.t.url ? '<a href="' + esc(x.t.url) + '" target="_blank" rel="noopener noreferrer">' + esc(x.t.topic) + '</a>' : esc(x.t.topic)) + '</h4>' +
      (x.t.metric ? '<p class="muted small">' + esc(x.t.metric) + '</p>' : '') +
      '<div class="ctrend-foot"><span class="ctick">$' + esc(x.c.symbol) + '</span><button type="button" class="btn btn-primary btn-sm" data-chat-make="' + esc(m.id) + ':' + i + '">Make memecoin</button></div>' +
    '</article>').join("") + '</div>';
  }
  function launchCardsHtml(a, m) {
    const items = m.card.items || [];
    if (!items.length) return '<div class="ccard"><p class="field-hint">No new launches came back from DexScreener just now.</p></div>';
    return '<div class="claunches">' + items.map((l) => '<div class="claunch">' + tokenImg(l.image, l.symbol || l.name) +
      '<div class="claunch-main"><strong>' + esc(l.symbol || shortAddr(l.address)) + '</strong> <span class="tag tag-chain">' + esc(l.chain || l.chainId) + '</span>' + (l.match ? ' <span class="tag tag-ok">Matches memory</span>' : '') +
      '<span class="muted small">Liq ' + compact(l.liquidityUsd) + ' · Vol ' + compact(l.volume24h) + ' · ' + esc(ageText(l.pairCreatedAt)) + '</span></div>' +
      '<div class="claunch-act"><button type="button" class="mini-btn mini-btn-chart" data-chart-open="' + esc((l.chainId || "solana") + "|" + l.address + "|" + (l.pairAddress || "") + "|" + (l.symbol || "")) + '">' + ICON.chart + 'Chart</button>' +
      (l.chainId === "solana" ? '<button type="button" class="mini-btn" data-chat-ask="rugcheck ' + esc(l.address) + '">Rugcheck</button>' : '') + '</div></div>').join("") + '</div>';
  }
  function quoteCardHtml(a, m) {
    const q = m.card;
    return '<div class="ccard ccard-quote">' +
      '<div class="cquote-row"><div><span>You pay</span><strong>' + qty(q.amount) + ' ' + esc(q.fromSym) + '</strong>' + (q.inUsd != null ? '<small>approx. ' + usd(q.inUsd) + '</small>' : '') + '</div>' +
      '<span class="cquote-arrow">' + ICON.right + '</span>' +
      '<div><span>You receive</span><strong>' + qty(q.outUi) + ' ' + esc(q.toSym) + '</strong><small>min ' + qty(q.minUi) + '</small></div></div>' +
      '<div class="cquote-meta"><span>Price impact <strong class="' + (q.impact > 3 ? "is-down" : "") + '">' + (q.impact < 0.01 ? "&lt;0.01" : q.impact.toFixed(2)) + '%</strong></span><span>Route <strong>' + esc(q.route || "Direct") + '</strong></span><span class="cfee">Platform fee: ' + esc(q.fee) + '</span></div>' +
      '<div class="cactions"><button type="button" class="btn btn-primary btn-sm" data-chat-swap="' + esc(m.id) + '">Sign &amp; Swap</button><a class="mini-btn" href="' + esc(Adapter.jupiterUrl(q.fromMint, q.toMint)) + '" target="_blank" rel="noopener noreferrer">Open in Jupiter ' + ICON.ext + '</a><span class="muted small">Live Jupiter quote · ' + esc(formatTime(q.at)) + '</span></div></div>';
  }
  function savedCardHtml(a, m) {
    const c = m.card;
    return '<div class="ccard ccard-saved"><div class="csaved-head"><span class="saved-pill">' + ICON.check + 'Saved to memory</span>' + (c.labels || []).map((l) => '<span class="chip">' + esc(l) + '</span>').join("") + '</div>' +
      ((c.matches || []).length ? '<p class="muted small" style="margin:10px 0 6px;">Live tokens matching this right now</p><div class="cmatch">' + c.matches.map((l) => '<button type="button" class="cmatch-item" data-chart-open="' + esc((l.chainId || "solana") + "|" + l.address + "|" + (l.pairAddress || "") + "|" + (l.symbol || "")) + '">' + tokenImg(l.image, l.symbol) + '<span><strong>' + esc(l.symbol || shortAddr(l.address)) + '</strong><small class="muted">' + esc(l.chain || "") + '</small></span></button>').join("") + '</div>' : '') +
    '</div>';
  }
  function memoryCardHtml(a) {
    const st = memoryStats(a);
    const kws = (a.launch.keywords || []).map(themeLabel);
    const ints = (a.interests || []).map((x) => themeLabel(x.key));
    const tags = [...new Set(kws.concat(ints))];
    return '<div class="ccard ccard-mem"><div class="cmem-stats"><span><strong>' + st.rules + '</strong> rules</span><span><strong>' + (a.history || []).length + '</strong> memories</span><span><strong>' + st.rugchecks + '</strong> Rugchecks</span><span class="mono small muted">state ' + esc(stateHash(a).slice(0, 10)) + '</span></div>' +
      (tags.length ? '<div class="link-chips">' + tags.slice(0, 14).map((t) => '<span class="chip">' + esc(t) + '</span>').join("") + '</div>' : '') +
      (a.memories.length ? '<ul class="cmem-list">' + a.memories.slice(0, 5).map((x) => '<li><span>' + esc(x.text) + '</span><small class="muted">' + esc(formatTime(x.createdAt)) + '</small></li>').join("") + '</ul>' : '<p class="field-hint">No rules saved yet. Tell me what to watch.</p>') +
      '<div class="cactions"><button type="button" class="mini-btn" data-chat-tab="overview">Open Memory</button></div></div>';
  }
  function walletCardHtml(a) {
    if (!isRealWallet()) return '<div class="ccard"><p class="field-hint" style="margin:0 0 10px;">No wallet connected. Rugcheck, trends and launch scans need no money.</p><button type="button" class="btn btn-primary btn-sm" data-chat-connect>Connect Wallet</button></div>';
    const p = state.portfolio;
    if (!p || !p.ok) return '<div class="ccard"><p class="field-hint" style="margin:0;">Couldn\'t read on-chain balances right now. Try again in a moment.</p></div>';
    return '<div class="ccard ccard-wallet"><div class="cwallet-total"><span class="muted small">' + esc(state.wallet.label) + ' · ' + esc(Adapter.shortenAddress(state.wallet.address, 4, 4)) + '</span><strong>' + usd(walletTotal()) + '</strong></div>' +
      '<ul class="cwallet-list">' + walletItems().slice(0, 6).map((x) => '<li><span>' + esc(x.symbol) + '</span><span class="muted">' + qty(x.amount) + '</span><strong>' + usd(x.usdValue) + '</strong></li>').join("") + '</ul></div>';
  }
  function chatCardHtml(a, m) {
    const c = m.card;
    if (!c) return "";
    if (c.type === "rug") return rugCardHtml(a, c);
    if (c.type === "trends") return trendCardsHtml(a, m);
    if (c.type === "launches") return launchCardsHtml(a, m);
    if (c.type === "quote") return quoteCardHtml(a, m);
    if (c.type === "saved") return savedCardHtml(a, m);
    if (c.type === "memory") return memoryCardHtml(a);
    if (c.type === "wallet") return walletCardHtml(a);
    if (c.type === "chips") return promptChips(a, "chat-chips--inline");
    if (c.type === "tab") return '<div class="cactions"><button type="button" class="btn btn-secondary btn-sm" data-chat-tab="' + esc(c.tab) + '">' + esc(c.label) + '</button></div>';
    return "";
  }
  function chatLogHtml(a) {
    const msgs = chatMsgs(a);
    const k = mascotOf(a);
    const pending = chatPending.has(a.id);
    if (!msgs.length && !pending) {
      return '<div class="chat-welcome"><div class="chat-welcome-orb">' + mascotImg(k, 176, { eager: true, cls: "chat-welcome-img" }) + '</div>' +
        '<h2 class="chat-welcome-title">' + esc(greetingFor(a)) + '</h2>' + promptChips(a) + '</div>';
    }
    return msgs.map((m) => m.who === "you"
      ? '<div class="msg msg--you"><div class="msg-bubble">' + esc(m.text) + '</div></div>'
      : '<div class="msg msg--agent">' + mascotImg(k, 36, { cls: "msg-avatar", alt: "" }) + '<div class="msg-body">' + (m.text ? '<div class="msg-bubble">' + esc(m.text) + '</div>' : '') + chatCardHtml(a, m) + '</div></div>'
    ).join("") +
      (pending ? '<div class="msg msg--agent msg--typing">' + mascotImg(k, 36, { cls: "msg-avatar", alt: "" }) + '<div class="msg-body"><div class="msg-bubble typing"><span class="dots"><i></i><i></i><i></i></span>' + esc(a.name) + ' is thinking…</div></div></div>' : '') +
      (!pending ? promptChips(a, "chat-chips--after") : '');
  }
  function chatTab(a) {
    return '<div class="chat" data-chat>' +
      '<div class="chat-log" data-chat-log aria-live="polite">' + chatLogHtml(a) + '</div>' +
      '<form class="chat-composer" data-chat-form autocomplete="off"><label class="sr-only" for="chat-input">Message ' + esc(a.name) + '</label>' +
        '<input class="chat-input" id="chat-input" name="msg" maxlength="400" placeholder="Message ' + esc(a.name) + '..." enterkeyhint="send">' +
        '<button type="submit" class="chat-send" aria-label="Send">' + SVG('<path d="M5 12h13"/><path d="M12 5l7 7-7 7"/>') + '<span>Send</span></button></form>' +
      '<p class="chat-foot">Remembers this chat in your browser · trades only run when your wallet signs</p>' +
    '</div>';
  }
  function updateChatLog(a, scroll) {
    const log = appMount.querySelector("[data-chat-log]");
    if (!log || parseRoute(global.location.hash).agentId !== a.id) return;
    log.innerHTML = chatLogHtml(a);
    bindImgFallbacks(log);
    if (scroll) requestAnimationFrame(() => { const c = appMount.querySelector("[data-chat-form]"); if (c) global.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }); });
  }

  // ---- conversational engine
  const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
  const RULE_VERBS = /\b(look ?out|watch|track|alert|notify|tell me when|let me know|keep an eye|focus on|monitor|follow|ignore|avoid|remember (that|to)|only (show|alert|watch))\b/;
  const NOT_SYMBOL = new Set(["my", "me", "it", "this", "that", "the", "wallet", "memory", "launches", "launch", "new", "trends", "trend", "portfolio", "balance", "coins", "coin", "tokens", "token", "everything", "all", "out"]);
  function voice(a, kind) {
    const k = mascotOf(a);
    const V = {
      hi: { nova: "Hey, good to see you.", koda: "Hi there. Ready to help.", lyra: "Hello. I'm listening.", vex: "Hey. Eyes open.", scout: "Hey. Radar's on.", aegis: "Hello. Ready when you are.", volt: "Yo. Let's move.", atlas: "Hello. Everything is steady." },
      done: { nova: "Done.", koda: "Got it.", lyra: "Kept safe.", vex: "Tracked.", scout: "Locked in.", aegis: "Noted.", volt: "On it.", atlas: "Saved." }
    };
    return (V[kind] && V[kind][k]) || "";
  }
  function capabilities(a) {
    return voice(a, "hi") + " Here's what I can do in this chat: paste a Solana CA and I'll Rugcheck it, ask for viral trends and I'll suggest memecoins, tell me what to watch and I'll remember it, say \"scan launches\" for new coins, or \"swap 0.1 SOL to BONK\" for a live Jupiter quote.";
  }
  async function chatRug(a, mint) {
    const r = await rugcheckCA(a, mint);
    if (!r.ok) return { text: "I couldn't reach RugCheck for " + shortAddr(mint) + " right now" + (r.message ? " (" + r.message + ")" : "") + ". Try again in a moment." };
    const rep = r.report;
    a._rug = rep; a._rugError = null;
    const sc = Math.round(rugScore(rep));
    const v = rugVerdict(rep);
    const lead = v.key === "safe" ? "Looks clean." : v.key === "caution" ? "Some things to watch." : "Careful with this one.";
    return { text: lead + " " + (rep.symbol || shortAddr(mint)) + " scores " + sc + "/100 on risk: " + v.level + ". Saved to memory.", card: { type: "rug", mint: rep.mint } };
  }
  async function resolveSym(s) {
    const x = String(s || "").trim().replace(/^\$/, "");
    if (!x) return null;
    try { return await Adapter.resolveToken(x); } catch { return null; }
  }
  function parseSwap(t) {
    let m = t.match(/\b(?:swap|quote|trade|convert)\s+(?:me\s+)?\$?([0-9]*\.?[0-9]+)?\s*\$?([A-Za-z0-9]{2,44})\s+(?:to|for|into|->)\s+\$?([A-Za-z0-9]{2,44})/i);
    if (m) return { amount: m[1] ? Number(m[1]) : (/^usdc$/i.test(m[2]) ? 10 : 0.1), from: m[2], to: m[3] };
    m = t.match(/\bbuy\s+(?:(\$)?([0-9]*\.?[0-9]+)\s*(sol|usdc)?\s*(?:of|worth of|in)?\s+)?\$?([A-Za-z0-9]{2,44})(?:\s+(?:with|using)\s+([0-9]*\.?[0-9]+)?\s*(sol|usdc))?/i);
    if (m) {
      const amt = m[2] ? Number(m[2]) : m[5] ? Number(m[5]) : null;
      const unit = m[3] || m[6] || (m[1] ? "USDC" : "SOL");
      return { amount: amt != null ? amt : (/usdc/i.test(unit) ? 10 : 0.1), from: unit.toUpperCase(), to: m[4] };
    }
    m = t.match(/\bsell\s+(?:(all|[0-9]*\.?[0-9]+)\s+(?:of\s+)?)?\$?([A-Za-z0-9]{2,44})(?:\s+(?:to|for|into)\s+\$?([A-Za-z0-9]{2,44}))?/i);
    if (m) return { amount: m[1] && m[1] !== "all" ? Number(m[1]) : null, from: m[2], to: m[3] || "SOL" };
    return null;
  }
  async function chatQuote(a, t) {
    const p = parseSwap(t);
    if (!p) return { text: "Tell me the pair and amount, for example \"swap 0.1 SOL to BONK\" or \"quote 0.5 SOL to USDC\".", card: { type: "tab", tab: "trading", label: "Open Trading" } };
    const [from, to] = await Promise.all([resolveSym(p.from), resolveSym(p.to)]);
    if (!from || !to) return { text: "I couldn't find " + (!from ? p.from : p.to) + " on Solana. Try the ticker or paste its mint.", card: { type: "tab", tab: "trading", label: "Open Trading" } };
    if (from.mint === to.mint) return { text: "Those are the same token. Pick two different ones." };
    if (!(p.amount > 0)) { a._swap = { from: from.symbol, to: to.symbol, amount: "" }; return { text: "How much " + from.symbol + " should I sell? I pre-filled the Trading tab for you.", card: { type: "tab", tab: "trading", label: "Open Trading" } }; }
    const info = await Adapter.tokenInfo([from.mint, to.mint]);
    const fi = info.get(from.mint) || from, ti = info.get(to.mint) || to;
    const inUsd = fi.usdPrice != null ? p.amount * fi.usdPrice : null;
    if (a.risk.maxTradeUsd > 0 && inUsd != null && inUsd > a.risk.maxTradeUsd) return { text: "That's about " + usd(inUsd) + ", above your max trade of " + usd(a.risk.maxTradeUsd) + ". I won't quote it." };
    let q;
    try { q = await Adapter.jupQuote({ inputMint: from.mint, outputMint: to.mint, amountUi: p.amount, inputDecimals: fi.decimals }); }
    catch (ex) { return { text: ((ex && ex.message) || "Jupiter didn't return a route.") + " You can retry from the Trading tab.", card: { type: "tab", tab: "trading", label: "Open Trading" } }; }
    const outUi = Number(q.outAmount) / Math.pow(10, ti.decimals);
    const minUi = Number(q.otherAmountThreshold) / Math.pow(10, ti.decimals);
    const route = [...new Set((q.routePlan || []).map((r) => r.swapInfo && r.swapInfo.label).filter(Boolean))].join(" > ");
    const card = { type: "quote", fromSym: fi.symbol || from.symbol, toSym: ti.symbol || to.symbol, fromMint: from.mint, toMint: to.mint, amount: p.amount, outUi, minUi, inUsd, impact: Number(q.priceImpactPct) * 100, route, fee: Adapter.feeLabel(), at: new Date().toISOString() };
    return { text: voice(a, "done") + " Live Jupiter quote: " + qty(p.amount) + " " + card.fromSym + " gets you about " + qty(outUi) + " " + card.toSym + ".", card, quote: { q, from: fi, to: ti, amount: p.amount, outUi } };
  }
  function pickTrends(items) {
    const out = []; const seen = new Set();
    items.forEach((t) => { if (out.length < 4 && !seen.has(t.kind)) { seen.add(t.kind); out.push(t); } });
    items.forEach((t) => { if (out.length < 4 && !out.includes(t)) out.push(t); });
    return out;
  }
  async function chatTrends(a) {
    const r = await withTimeout(loadRadar(), 20000);
    const items = r && r.items ? r.items : [];
    if (!items.length) return { text: "The live trend feeds didn't answer just now. Give it a moment and ask again." };
    const list = pickTrends(items).map((t) => {
      const c = t.concept || global.MnemeTrends.coinFromTrend(t);
      return { t: { topic: t.topic, label: t.label, kind: t.kind, source: t.source, url: t.url, metric: t.metric, context: t.context }, c: { name: c.name, symbol: c.symbol, description: c.description, links: c.links, hook: c.hook, angle: c.angle } };
    });
    remember(a, "agent", "trend", "Shared " + list.length + " live trends in chat: " + list.map((x) => x.t.topic).join("; ").slice(0, 200));
    return { text: "Here's what's taking off right now. Tap Make memecoin and I'll pre-fill the Launcher.", card: { type: "trends", items: list } };
  }
  function launchSnap(l, a) {
    return { symbol: l.symbol, name: l.name, address: l.address, chain: l.chain, chainId: l.chainId, pairAddress: l.pairAddress || "", liquidityUsd: l.liquidityUsd, volume24h: l.volume24h, pairCreatedAt: l.pairCreatedAt, image: l.image, url: l.url, match: a ? tokenMatchesInterest(a, (l.name || "") + " " + (l.symbol || "") + " " + (l.description || ""), l.symbol) : false };
  }
  async function chatLaunches(a) {
    const res = await withTimeout(scanIntel({ announce: false }), 20000);
    const all = (state.launches || []).slice();
    if (!all.length) return { text: res && !res.ok ? "DexScreener didn't answer just now. Try again in a moment." : "Nothing new came in on this scan. I'll keep watching." };
    all.sort((x, y) => (Number(y.pairCreatedAt) || 0) - (Number(x.pairCreatedAt) || 0));
    const snaps = all.map((l) => Object.assign(launchSnap(l, null), { match: ((a.launches || {})[l.key] || {}).status === "caught" }));
    const picked = snaps.filter((s) => s.match).slice(0, 2);
    snaps.forEach((s) => { if (picked.length < 4 && !picked.includes(s)) picked.push(s); });
    const top = picked;
    const caught = Object.values(a.launches || {}).filter((x) => x.status === "caught").length;
    saveWalletState();
    return { text: "Scanned " + all.length + " fresh tokens. Newest " + top.length + " below" + (caught ? ", and " + caught + " caught by your rules are in memory." : "."), card: { type: "launches", items: top } };
  }
  async function chatRule(a, t) {
    const res = tellAgent(a, t);
    const labels = [];
    (res.mem.intents || []).forEach((i) => { (i.keywords || []).forEach((k) => labels.push(themeLabel(k))); if (i.type === "launch_liquidity") labels.push("Min liquidity " + i.amount + (i.unit === "sol" ? " SOL" : " USD")); if (i.type === "launch_socials") labels.push("Needs socials"); if (i.type === "launch_chains") labels.push(chainName(i.chains)); });
    if (state.launches == null) await withTimeout(scanIntel({ announce: false }), 8000);
    const pool = (state.launches || []).concat((state.topMemes || []).map((x) => ({ symbol: x.symbol, name: x.name, address: x.address || x.tokenAddress, chain: x.chain, chainId: x.chainId, pairAddress: x.pairAddress, image: x.image || x.icon })));
    const seen = new Set();
    const matches = interestKeys(a).length ? pool.filter((l) => l && l.address && tokenMatchesInterest(a, (l.name || "") + " " + (l.symbol || ""), l.symbol)).filter((l) => !seen.has(l.address) && seen.add(l.address)).slice(0, 6).map((l) => launchSnap(l, null)) : [];
    const understood = res.mem.understood ? res.mem.understood.replace(/^Got it\.\s*/, "") : "";
    const text = understood ? voice(a, "done") + " " + understood.split(". Saved to memory")[0].replace(/\.$/, "") + ". I'll check every new launch and trend against it." : voice(a, "done") + " I saved that as a note in my memory and I'll keep it in mind.";
    return { text, card: { type: "saved", labels: [...new Set(labels)].slice(0, 6), matches }, remembered: true };
  }
  async function chatRespond(a, raw) {
    const t = String(raw || "").trim();
    const low = t.toLowerCase();
    const addr = (t.match(ADDR_RE) || [])[1];
    const R = global.MnemeRugcheck;
    if (addr && /^0x/i.test(addr)) return { text: "That's an EVM contract. My live Rugcheck covers Solana mints, but the Launcher can analyze and copy it.", card: { type: "tab", tab: "analyzer", label: "Open Launcher" } };
    if (addr && R.isSolanaMint(addr) && !/\b(swap|quote|buy|sell)\b/.test(low)) {
      if (/\b(deployer|dev wallet|creator)\b/.test(low)) return chatRule(a, t);
      return chatRug(a, addr);
    }
    if (/\b(swap|quote|buy|sell|convert)\b/.test(low) && !/\b(if|when|below|above|drops?|rises?|every|whenever)\b/.test(low)) return chatQuote(a, t);
    if (/\b(what do you remember|my memory|your memory|show (me )?(my )?memory|my rules|what (have|did) (i|you) (told|tell|save|saved)|memories)\b/.test(low)) return { text: "Here's what I'm holding in memory for you.", card: { type: "memory" } };
    if (RULE_VERBS.test(low)) return chatRule(a, t);
    if (/\b(wallet|portfolio|balance|balances|holdings)\b/.test(low)) {
      if (isRealWallet() && !state.portfolio && !state.portfolioLoading) await withTimeout(loadPortfolio(), 12000);
      return { text: isRealWallet() ? "Here's your wallet, read live on-chain." : "You're in a local session, so there's no wallet to read yet.", card: { type: "wallet" } };
    }
    const rs = t.match(/^(?:rug\s?check|check|scan|analy[sz]e|is)\s+\$?([A-Za-z0-9]{2,12})(?:\s+(?:safe|a rug|legit))?\s*\??$/i);
    if (rs && !NOT_SYMBOL.has(rs[1].toLowerCase()) && !/^(launches|trends)$/i.test(rs[1])) {
      const tok = await resolveSym(rs[1]);
      if (tok && tok.mint) return chatRug(a, tok.mint);
      return { text: "I couldn't find a Solana token called " + rs[1] + ". Paste its contract address and I'll scan it." };
    }
    if (/\b(trend|trends|trending|viral|what'?s hot|memecoin ideas?|coin ideas?|meme ideas?|narratives?)\b/.test(low)) return chatTrends(a);
    if (/\b(scan|new coins|new tokens|new launches|just launched|latest launches|launches|fresh coins)\b/.test(low)) return chatLaunches(a);
    const intents = listen(t);
    if (intents.length) return chatRule(a, t);
    if (/^(hi|hey|hello|yo|gm|sup|hiya|howdy|good (morning|evening|afternoon))\b/.test(low)) return { text: voice(a, "hi") + " " + greetingFor(a), card: { type: "chips" } };
    if (/\b(who are you|what are you|your name|about you)\b/.test(low)) return { text: "I'm " + a.name + ", your " + roleOf(a) + " on Mneme. I keep a cryptographic memory of everything you tell me and every coin I check, so nothing gets lost between sessions.", card: { type: "chips" } };
    if (/\b(what can you do|help|how do|how does|commands|features|what now)\b/.test(low)) return { text: capabilities(a), card: { type: "chips" } };
    if (/\b(thanks|thank you|thx|ty|nice|great|cool)\b/.test(low)) return { text: "Anytime. I'll keep watching and remember everything." };
    return { text: "I didn't catch an action in that, so I kept it as part of our chat. " + capabilities(a).replace(voice(a, "hi") + " ", ""), card: { type: "chips" } };
  }
  async function chatSend(a, text) {
    const t = String(text || "").trim().slice(0, 400);
    if (!t || chatPending.has(a.id)) return;
    pushChat(a, "you", t);
    chatPending.add(a.id);
    saveWalletState();
    updateChatLog(a, true);
    let res;
    try { res = await chatRespond(a, t); }
    catch (ex) { res = { text: "Something on the live data side didn't answer just now. Try again in a moment." }; }
    chatPending.delete(a.id);
    if (!res.remembered) { remember(a, "you", "chat", t); remember(a, "agent", "reply", res.text); }
    const m = pushChat(a, "agent", res.text, res.card);
    if (res.quote) chatQuotes.set(m.id, Object.assign({ at: Date.now() }, res.quote));
    saveWalletState();
    if (parseRoute(global.location.hash).agentId === a.id && currentTab(a) === "chat") {
      const hd = appMount.querySelector("[data-agent-state]"); if (hd) hd.textContent = "State " + stateHash(a).slice(0, 10) + " · " + (a.history || []).length + " memories";
      updateChatLog(a, true);
    }
    updateLogoState();
  }
  function makeCoinFromSnap(a, x) {
    const c = Object.assign({}, x.c);
    let image = null;
    try { image = global.MnemeEmblem.render(c); } catch {}
    a._vamp = { source: "trend", address: "", name: c.name, symbol: c.symbol, description: c.description, links: c.links, image, trendTopic: x.t.topic, trendSource: x.t.source, trendLabel: x.t.label, chain: "Solana", devBuy: 0 };
    a._launchState = null; a._vampLaunch = null; a._launchMode = "trend";
    remember(a, "agent", "trend", "Drafted memecoin $" + c.symbol + " (" + c.name + ") from live " + (x.t.label || "trend") + " \"" + x.t.topic + "\" in chat.");
    saveWalletState();
    goTab(a, "analyzer");
    setTimeout(() => appMount.querySelector("#vamp-card")?.scrollIntoView({ block: "start", behavior: "smooth" }), 80);
  }
  function bindBubbleMaps(root) {
    root.querySelectorAll("[data-bubblemap]").forEach((map) => {
      const detail = map.querySelector("[data-bm-detail]");
      const pick = (g) => { map.querySelectorAll(".bub.is-on").forEach((x) => x.classList.remove("is-on")); g.classList.add("is-on"); detail.innerHTML = bubbleDetail(g.getAttribute("data-addr"), g.getAttribute("data-pct"), g.getAttribute("data-cls")); };
      map.querySelectorAll("[data-bubble]").forEach((g) => { g.addEventListener("mouseenter", () => pick(g)); g.addEventListener("click", () => pick(g)); g.addEventListener("focus", () => pick(g)); });
      map.addEventListener("click", (e) => { const b = e.target.closest("[data-copy-addr]"); if (b) copyText(b.getAttribute("data-copy-addr"), "Address copied"); });
    });
  }
  async function chatSignSwap(a, msgId, btn) {
    const m = chatMsgs(a).find((x) => x.id === msgId);
    if (!m || !m.card) return;
    const c = m.card;
    const cached = chatQuotes.get(msgId);
    if (!Adapter.canSignSolana(state.wallet) || !cached || Date.now() - cached.at > 60000) {
      a._swap = { from: c.fromSym, to: c.toMint, amount: c.amount };
      saveWalletState();
      showToast(Adapter.canSignSolana(state.wallet) ? "Quote expired. Your swap is pre-filled: get a fresh quote and sign." : "Connect Phantom or Solflare to sign. Your swap is pre-filled.");
      goTab(a, "trading");
      if (!Adapter.canSignSolana(state.wallet)) setTimeout(onConnectClick, 120);
      return;
    }
    btn.disabled = true; const prev = btn.textContent; btn.textContent = "Approve in " + state.wallet.label + "…";
    try {
      const built = await Adapter.jupBuildSwapWithFee(cached.q, state.wallet.address);
      const sig = await Adapter.signAndSendTransaction(state.wallet.provider, state.wallet.address, built.tx);
      logTrade(a, { signature: sig, inSymbol: cached.from.symbol, outSymbol: cached.to.symbol, inAmount: cached.amount, outAmount: cached.outUi, inMint: cached.from.mint, outMint: cached.to.mint, status: "sent", reason: "Swap from chat" });
      chatQuotes.delete(msgId);
      pushChat(a, "agent", "Sent. Confirming on-chain now. Signature " + shortAddr(sig) + ".");
      saveWalletState(); updateChatLog(a, true);
      Adapter.confirmSignature(sig).then((st) => { const tr = a.trades.find((x) => x.signature === sig); if (tr) tr.status = st.status; saveWalletState(); showToast(st.status === "failed" ? "Swap failed on-chain." : st.status === "pending" ? "Swap still pending. Check Solscan." : "Swap confirmed on-chain."); });
    } catch (ex) {
      btn.disabled = false; btn.textContent = prev;
      showToast((ex && ex.message) || "The swap didn't go through.");
    }
  }
  function bindChat(a) {
    const box = appMount.querySelector("[data-chat]");
    if (!box) return;
    const form = box.querySelector("[data-chat-form]");
    const input = box.querySelector("#chat-input");
    form.addEventListener("submit", (e) => { e.preventDefault(); const v = input.value; input.value = ""; chatSend(a, v); });
    box.addEventListener("click", (e) => {
      const ask = e.target.closest("[data-chat-ask]");
      if (ask) { chatSend(a, ask.getAttribute("data-chat-ask")); return; }
      const bub = e.target.closest("[data-chat-bubble]");
      if (bub) {
        const r = a.rugchecks.find((x) => x.mint === bub.getAttribute("data-chat-bubble"));
        if (r) { openModal((r.symbol || shortAddr(r.mint)) + " holder bubble map", '<div class="chat-bm">' + bubbleMapHtml(r) + '</div>'); bindBubbleMaps(modalBody); }
        return;
      }
      const vamp = e.target.closest("[data-chat-vamp]");
      if (vamp) { a._pendingAnalyze = vamp.getAttribute("data-chat-vamp"); a._launchMode = "vamp"; goTab(a, "analyzer"); return; }
      const mk = e.target.closest("[data-chat-make]");
      if (mk) { const [mid, idx] = mk.getAttribute("data-chat-make").split(":"); const m = chatMsgs(a).find((x) => x.id === mid); const x = m && m.card && m.card.items && m.card.items[Number(idx)]; if (x) makeCoinFromSnap(a, x); return; }
      const sw = e.target.closest("[data-chat-swap]");
      if (sw) { chatSignSwap(a, sw.getAttribute("data-chat-swap"), sw); return; }
      const tb = e.target.closest("[data-chat-tab]");
      if (tb) { goTab(a, tb.getAttribute("data-chat-tab")); return; }
      if (e.target.closest("[data-chat-connect]")) onConnectClick();
    });
    bindImgFallbacks(box);
    if (chatMsgs(a).length && !chatScrolled.has(a.id)) { chatScrolled.add(a.id); requestAnimationFrame(() => global.scrollTo(0, document.documentElement.scrollHeight)); }
  }

  // ---------------------------------------------------------------- utilities

  // Minimal inline SVG icons (stroke=currentColor). No emoji anywhere.
  const SVG = (d, cls) => '<svg class="ico' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + d + '</svg>';
  const ICON = {
    check: SVG('<path d="M5 12.5l4.2 4.2L19 7"/>'),
    alert: SVG('<path d="M12 3.5l9 16H3l9-16z"/><path d="M12 10v4.2"/><path d="M12 17.2v.1"/>'),
    flame: SVG('<path d="M12 21c-3.6 0-6.5-2.6-6.5-6.2 0-3.3 2.3-5.2 3.6-7.6.4 1.6 1.3 2.7 2.4 3.2C11.6 7 12.9 4.6 15.4 3c-.3 2.7.9 4.6 2.2 6.3 1.1 1.5 1.9 3.1 1.9 5.5 0 3.6-3.9 6.2-7.5 6.2z"/>'),
    spark: SVG('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5"/>'),
    layers: SVG('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
    right: SVG('<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>'),
    left: SVG('<path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/>'),
    ext: SVG('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    x: SVG('<path d="M6 6l12 12M18 6L6 18"/>'),
    chart: SVG('<path d="M4 19V5"/><path d="M4 19h16"/><path d="M7 15l4-5 3 3 5-7"/>')
  };
  // strip emoji / pictographs from any text we render (live token names included)
  const EMOJI_RE = /[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu;
  function noEmoji(v) { return String(v ?? "").replace(EMOJI_RE, ""); }
  function esc(v) {
    return noEmoji(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function storeKey(address) { return "mneme_state_v1_" + address; }
  function loadWalletState(wallet) {
    const fallback = { agents: [], activity: [] };
    if (!wallet || !wallet.address) return fallback;
    try {
      const raw = global.localStorage.getItem(storeKey(wallet.address));
      if (!raw) return fallback;
      const p = JSON.parse(raw);
      const data = { agents: Array.isArray(p.agents) ? p.agents : [], activity: Array.isArray(p.activity) ? p.activity.filter((x) => !/simulat/i.test(String(x.summary || ""))) : [] };
      data.agents.forEach(normalizeAgent);
      return data;
    } catch { return fallback; }
  }
  function uid(prefix) { return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7); }
  function saveWalletState() {
    if (!state.wallet) return;
    try { global.localStorage.setItem(storeKey(state.wallet.address), JSON.stringify(state.data)); } catch {}
  }
  function saveSession(w) {
    try { if (w) global.localStorage.setItem(SESSION_KEY, JSON.stringify(w)); else global.localStorage.removeItem(SESSION_KEY); } catch {}
  }
  function restoreSession() {
    try {
      const raw = global.localStorage.getItem(SESSION_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (s && s.address) { state.wallet = s; state.data = loadWalletState(s); }
    } catch {}
  }
  function formatTime(iso) {
    try { return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
    catch { return iso || ""; }
  }
  function usdPnl(v) {
    let n = Number(v || 0);
    if (Math.abs(n) < 0.005) n = 0; // hide floating-point dust in profit/loss
    return usd(n);
  }

  function usd(v, opts) {
    const n = Number(v || 0);
    const a = Math.abs(n);
    let d = 2;
    if (a > 0 && a < 0.000001) return "$" + n.toExponential(3);
    if (a > 0 && a < 0.01) d = 6;
    else if (a < 1) d = 4;
    if (opts && opts.compact && a >= 1000) return "$" + Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format(n);
    return (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function compact(v) {
    if (v == null || !Number.isFinite(Number(v))) return "–";
    return "$" + Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 }).format(Number(v));
  }
  function qty(v) {
    const n = Number(v || 0);
    if (n !== 0 && Math.abs(n) < 0.0001) return n.toExponential(3);
    return n.toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) >= 1000 ? 2 : 6 });
  }
  function pct(v) {
    if (v == null || !Number.isFinite(Number(v))) return "–";
    const n = Number(v);
    return (n > 0 ? "+" : "") + n.toFixed(2) + "%";
  }
  function pctClass(v) { return v == null ? "" : Number(v) >= 0 ? "is-up" : "is-down"; }
  let toastTimer = null;
  function showToast(msg) {
    const el = document.querySelector("[data-toast]");
    if (!el) return;
    el.textContent = noEmoji(msg);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
  }
  /** Synchronous copy (works inside the click, before focus moves to a new tab). */
  function copySync(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.top = "-1000px"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand && document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch (_) { return false; }
  }
  async function copyQuiet(text) {
    if (copySync(text)) return true;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (_) {}
    return false;
  }
  function copyText(text, label) {
    copyQuiet(text).then((ok) => showToast(ok ? label : "Couldn't copy automatically. Select the text and press Cmd+C."));
  }
  function pushActivity(agentId, agentName, type, summary) {
    const entry = { id: uid("act"), agentId, agentName, type, summary, timestamp: new Date().toISOString() };
    state.data.activity.unshift(entry);
    if (state.data.activity.length > 80) state.data.activity.length = 80;
    if (agentId) {
      const a = state.data.agents.find((x) => x.id === agentId);
      if (a) { a.activity = a.activity || []; a.activity.unshift(entry); if (a.activity.length > 60) a.activity.length = 60; }
    }
  }
  function findAgent(id) { return state.data.agents.find((a) => a.id === id); }
  function sym(id) { return M.symbolOf(id); }

  // ---------------------------------------------------------------- agent model
  function normalizeAgent(a) {
    a.memories = Array.isArray(a.memories) ? a.memories : [];
    a.activity = Array.isArray(a.activity) ? a.activity : [];
    delete a.wallet;
    a.status = a.status || "active";
    a.kind = a.kind || "custom";
    a.chat = Array.isArray(a.chat) ? a.chat.filter((m) => m && m.id) : [];
    if (!MASCOTS[a.mascot]) a.mascot = KIND_MASCOT[a.kind] || "nova";
    if (OLD_STARTER_NAMES[a.kind] && typeof a.name === "string" && a.name.indexOf(OLD_STARTER_NAMES[a.kind]) === 0) a.name = STARTERS[a.kind].name + a.name.slice(OLD_STARTER_NAMES[a.kind].length);
    delete a.portfolio;
    a.signals = Array.isArray(a.signals) ? a.signals : [];
    a.orders = Array.isArray(a.orders) ? a.orders : [];
    a.trades = (Array.isArray(a.trades) ? a.trades : []).filter((t) => t && t.signature);
    if (Array.isArray(a.history)) a.history = a.history.filter((h) => !/simulat/i.test(String(h.text || "")));
    a.orders = (Array.isArray(a.orders) ? a.orders : []).filter((o) => !/simulat/i.test(String(o.lastError || "")));
    a.watchlist = Array.isArray(a.watchlist) ? a.watchlist : [];
    a.risk = Object.assign({ maxPositionPct: 25, maxTradeUsd: 0, minLiquidityUsd: 0 }, a.risk || {});
    delete a.risk.stopLossPct; delete a.risk.takeProfitPct;
    a.strategy = Object.assign({ rebalance: { enabled: false, targets: {}, driftPct: 5 } }, a.strategy || {});
    delete a.strategy.dca;
    const tg = {};
    Object.entries(a.strategy.rebalance.targets || {}).forEach(([k, v]) => { const key = k === "cash" ? "USDC" : (M.getAsset(k) ? M.getAsset(k).symbol : k).toUpperCase(); tg[key] = v; });
    a.strategy.rebalance.targets = tg;
    a.alerts = (Array.isArray(a.alerts) ? a.alerts : []).filter((al) => al.metric !== "cash");
    a.alerts = Array.isArray(a.alerts) ? a.alerts : [];
    a.log = Array.isArray(a.log) ? a.log : [];
    ensureIntel(a);
    // migrate old single SOL price alert
    if (a.automation && a.automation.priceAlert && a.automation.priceAlert.enabled && !a._migratedAlert) {
      a.alerts.push({ id: uid("al"), assetId: "solana", metric: "price", cond: a.automation.priceAlert.condition || "below", value: Number(a.automation.priceAlert.targetPrice), triggered: false });
    }
    a._migratedAlert = true;
    return a;
  }

  function price(id) { return M.priceOf(id); }

  // ---------------------------------------------------------------- real wallet & signed execution
  function walletItems() { return state.portfolio && Array.isArray(state.portfolio.items) ? state.portfolio.items : []; }
  function walletTotal() { return state.portfolio ? Number(state.portfolio.totalUsd || 0) : 0; }
  function walletItem(symbol) { return walletItems().find((x) => String(x.symbol).toUpperCase() === String(symbol).toUpperCase()) || null; }
  function walletPct(symbol) {
    const t = walletTotal();
    const it = walletItem(symbol);
    return t > 0 && it && it.usdValue ? (it.usdValue / t) * 100 : 0;
  }
  function isRealWallet() { return Boolean(state.wallet && state.wallet.provider !== "local"); }

  async function loadPortfolio() {
    if (!isRealWallet()) { state.portfolio = null; return null; }
    if (state.portfolioLoading) return state.portfolio;
    state.portfolioLoading = true;
    try {
      const p = await Adapter.getPortfolio(state.wallet);
      p.at = new Date().toISOString();
      state.portfolio = p;
    } catch (err) {
      state.portfolio = { ok: false, items: [], totalUsd: 0, errors: [(err && err.message) || "Balances unavailable."], at: new Date().toISOString() };
    } finally { state.portfolioLoading = false; }
    return state.portfolio;
  }

  /** Log a REAL swap that the user's wallet signed (with its transaction signature). */
  function logTrade(a, t) {
    a.trades.unshift(Object.assign({ id: uid("tr"), time: new Date().toISOString() }, t));
    if (a.trades.length > 100) a.trades.length = 100;
    const text = "Signed swap: " + qty(t.inAmount) + " " + t.inSymbol + " to ~" + qty(t.outAmount) + " " + t.outSymbol + " · tx " + shortAddr(t.signature) + ". " + (t.reason || "");
    remember(a, "agent", "trade", text);
    pushActivity(a.id, a.name, "Swap", text);
  }

  function signalLabel(s) {
    return s.side === "buy" ? "Buy " + usd(s.usd) + " of " + s.symbol : "Sell " + s.pct + "% of " + s.symbol;
  }

  /**
   * Deterministic rules never move money on their own. When a rule fires, the agent
   * prepares the exact swap and waits for your wallet signature (Signed Execution).
   */
  function queueSignal(a, s) {
    a.signals = Array.isArray(a.signals) ? a.signals : [];
    const existing = s.key ? a.signals.find((x) => x.status === "ready" && x.key === s.key) : a.signals.find((x) => x.status === "ready" && x.reason === s.reason);
    if (existing) { Object.assign(existing, s, { time: new Date().toISOString() }); return { ok: true, message: signalLabel(existing) + " is ready to sign.", signal: existing }; }
    const sig = Object.assign({ id: uid("sg"), time: new Date().toISOString(), status: "ready" }, s);
    a.signals.unshift(sig);
    if (a.signals.length > 40) a.signals.length = 40;
    const label = signalLabel(sig);
    remember(a, "agent", "signal", label + " — prepared and waiting for your wallet signature. " + (s.reason || ""));
    pushActivity(a.id, a.name, "Signal", label + " ready to sign.");
    return { ok: true, message: label + " is ready. Review & sign it in Trading & Risk.", signal: sig };
  }

  function buy(a, assetId, usdAmount, reason) {
    let amount = Number(usdAmount);
    if (!(amount > 0)) return { ok: false, message: "Enter an amount above 0." };
    const r = a.risk;
    const notes = [];
    if (r.maxTradeUsd > 0 && amount > r.maxTradeUsd) { amount = r.maxTradeUsd; notes.push("capped at your max trade of " + usd(r.maxTradeUsd)); }
    if (r.minLiquidityUsd > 0) {
      const q = M.getQuote(assetId);
      if (q && q.liquidity != null && q.liquidity < r.minLiquidityUsd) return { ok: false, message: "Skipped: " + sym(assetId) + " liquidity is " + compact(q.liquidity) + ", below your minimum of " + compact(r.minLiquidityUsd) + "." };
    }
    return queueSignal(a, { side: "buy", assetId, symbol: sym(assetId), usd: Math.round(amount * 100) / 100, reason: reason + (notes.length ? " (" + notes.join(", ") + ")" : "") });
  }

  function sell(a, assetId, fraction, reason) {
    const f = Math.max(0, Math.min(1, Number(fraction)));
    if (!(f > 0)) return { ok: false, message: "Choose how much to sell." };
    return queueSignal(a, { side: "sell", assetId, symbol: sym(assetId), pct: Math.round(f * 100), reason });
  }

  function orderLabel(o) {
    const s = sym(o.assetId);
    if (o.kind === "limit_buy") return "Limit buy " + usd(o.usd) + " of " + s + " at " + usd(o.price) + " or lower";
    if (o.kind === "limit_sell") return "Limit sell " + o.pct + "% of " + s + " at " + usd(o.price) + " or higher";
    if (o.kind === "take_profit") return "Take profit: sell " + o.pct + "% of " + s + " at " + usd(o.price) + " or higher";
    if (o.kind === "stop_loss") return "Stop loss: sell " + o.pct + "% of " + s + " at " + usd(o.price) + " or lower";
    if (o.kind === "trailing_stop") return "Trailing stop: sell " + o.pct + "% of " + s + " if it falls " + o.trailPct + "% from its high";
    return o.kind;
  }

  function addOrder(a, o) {
    const order = { id: uid("ord"), status: "open", createdAt: new Date().toISOString(), peak: price(o.assetId) || null, ...o };
    a.orders.unshift(order);
    pushActivity(a.id, a.name, "Order", "Order added: " + orderLabel(order) + ".");
    return order;
  }

  // ---------------------------------------------------------------- plain-language rules
  function parseNum(s) {
    if (!s) return null;
    let t = s.replace(/[$,\s]/g, "").toLowerCase();
    let mult = 1;
    if (t.endsWith("k")) { mult = 1e3; t = t.slice(0, -1); }
    else if (t.endsWith("m")) { mult = 1e6; t = t.slice(0, -1); }
    const n = Number(t) * mult;
    return Number.isFinite(n) ? n : null;
  }
  const NUM = "\\$?\\s*([0-9][0-9,]*\\.?[0-9]*\\s*[km]?)";

  function findSymbolIn(text) {
    const tokens = String(text).replace(/[$,]/g, " ").split(/\s+/);
    for (const tk of tokens) {
      const clean = tk.replace(/[^A-Za-z0-9]/g, "");
      if (!clean || /^[0-9.]+$/.test(clean)) continue;
      const a = M.findBySymbol(clean);
      if (a && !a.stable && clean.length >= 2 && clean === clean.toUpperCase()) return a;
    }
    // names like "bitcoin" or "dogecoin"
    const lower = String(text).toLowerCase();
    return M.BUILTIN.find((a) => lower.includes(a.name.toLowerCase()) && a.name.length > 2) || null;
  }

  /**
   * Understand trading rules written in plain words, for example:
   *  "Buy $50 of BONK if it drops below $0.00002"
   *  "Sell half of WIF if it goes above $3"
   *  "Sell all PEPE if it falls 20%"
   *  "Take profit on SOL at $80"  /  "Stop loss on ETH at $2000"
   *  "Tell me if DOGE goes above $0.50"
   *  "Tell me if my balance goes below 100 USDC"
   */
  function parseRule(text) {
    const raw = String(text || "");
    const t = raw.toLowerCase();
    const asset = findSymbolIn(raw);
    const assetId = asset ? asset.id : null;

    const dirBelow = /\b(below|under|drops?|falls?|dips?|less than)\b/.test(t);
    const dirAbove = /\b(above|over|rises?|goes up|more than|reaches|hits)\b/.test(t);
    const priceMatch = raw.match(new RegExp("(?:below|under|above|over|at|to|drops? (?:below|to)|falls? (?:below|to)|reaches|hits)\\s*" + NUM, "i"));
    const pctMatch = t.match(/([0-9]+\.?[0-9]*)\s*%/);

    if (/\btrailing\b/.test(t) && pctMatch && assetId) return { type: "trailing_stop", assetId, trailPct: Number(pctMatch[1]), pct: 100 };
    if (/\bstop[\s-]?loss\b/.test(t) && assetId && priceMatch) return { type: "stop_loss", assetId, price: parseNum(priceMatch[1]), pct: 100 };
    if (/\btake[\s-]?profit\b/.test(t) && assetId && priceMatch) return { type: "take_profit", assetId, price: parseNum(priceMatch[1]), pct: 100 };

    if (/\bbuy\b/.test(t) && assetId) {
      const amt = raw.match(new RegExp(NUM + "\\s*(?:usdc|usd|dollars)?\\s*(?:of|worth of|in)?", "i"));
      const amount = amt ? parseNum(amt[1]) : null;
      if (amount && priceMatch && (dirBelow || dirAbove)) return { type: dirBelow ? "limit_buy" : "buy_above", assetId, usd: amount, price: parseNum(priceMatch[1]) };
      if (amount && !priceMatch) return { type: "buy_now", assetId, usd: amount };
    }
    if (/\bsell\b/.test(t) && assetId) {
      let portion = 100;
      if (/\bhalf\b/.test(t)) portion = 50;
      else if (/\ball\b|\beverything\b/.test(t)) portion = 100;
      else { const pm = t.match(/sell\s+([0-9]+)\s*%/); if (pm) portion = Number(pm[1]); }
      if (pctMatch && /\b(fall|falls|drop|drops|down)\b/.test(t)) return { type: "stop_loss_pct", assetId, dropPct: Number(pctMatch[1]), pct: portion };
      if (pctMatch && /\b(rise|rises|up|gain|gains)\b/.test(t)) return { type: "take_profit_pct", assetId, gainPct: Number(pctMatch[1]), pct: portion };
      if (priceMatch && dirAbove) return { type: "take_profit", assetId, price: parseNum(priceMatch[1]), pct: portion };
      if (priceMatch && dirBelow) return { type: "stop_loss", assetId, price: parseNum(priceMatch[1]), pct: portion };
      if (!priceMatch && !pctMatch) return { type: "sell_now", assetId, pct: portion };
    }
    if (assetId && priceMatch && (dirBelow || dirAbove)) {
      return { type: dirAbove && !dirBelow ? "alert_above" : "alert_below", assetId, price: parseNum(priceMatch[1]) };
    }
    return null;
  }

  function ruleSummary(r) {
    if (!r) return "";
    const s = r.assetId ? sym(r.assetId) : "";
    switch (r.type) {
      case "limit_buy": return "Buy " + usd(r.usd) + " of " + s + " when it is at or below " + usd(r.price) + " (you sign)";
      case "buy_above": return "Buy " + usd(r.usd) + " of " + s + " when it is at or above " + usd(r.price) + " (you sign)";
      case "buy_now": return "Buy " + usd(r.usd) + " of " + s + " now (you sign)";
      case "sell_now": return "Sell " + r.pct + "% of " + s + " now (you sign)";
      case "take_profit": return "Sell " + r.pct + "% of " + s + " at " + usd(r.price) + " or higher (you sign)";
      case "stop_loss": return "Sell " + r.pct + "% of " + s + " at " + usd(r.price) + " or lower (you sign)";
      case "trailing_stop": return "Sell " + s + " if it falls " + r.trailPct + "% from its high (you sign)";
      case "stop_loss_pct": return "Sell " + r.pct + "% of " + s + " if it falls " + r.dropPct + "% from the price when the rule was saved";
      case "take_profit_pct": return "Sell " + r.pct + "% of " + s + " if it rises " + r.gainPct + "% from the price when the rule was saved";
      case "alert_above": return "Alert when " + s + " goes above " + usd(r.price);
      case "alert_below": return "Alert when " + s + " goes below " + usd(r.price);
      default: return "";
    }
  }

  /** Turn a saved rule into orders/alerts/strategy. Immediate buys/sells run now. */
  function applyRule(a, mem) {
    const r = mem.rule;
    if (!r) return "";
    if (r.type === "buy_now") return buy(a, r.assetId, r.usd, "Rule: \"" + mem.text + "\"").message;
    if (r.type === "sell_now") return sell(a, r.assetId, r.pct / 100, "Rule: \"" + mem.text + "\"").message;
    if (r.type === "limit_buy" || r.type === "buy_above") { addOrder(a, { kind: "limit_buy", assetId: r.assetId, usd: r.usd, price: r.price, trigger: r.type === "buy_above" ? "above" : "below", ruleId: mem.id }); return "Order added."; }
    if (r.type === "take_profit" || r.type === "stop_loss") { addOrder(a, { kind: r.type, assetId: r.assetId, price: r.price, pct: r.pct, ruleId: mem.id }); return "Order added."; }
    if (r.type === "trailing_stop") { addOrder(a, { kind: "trailing_stop", assetId: r.assetId, trailPct: r.trailPct, pct: r.pct, ruleId: mem.id }); return "Order added."; }
    if (r.type === "stop_loss_pct" || r.type === "take_profit_pct") {
      const p = price(r.assetId);
      if (p == null) return "No live price yet, so the order was not added.";
      const target = r.type === "stop_loss_pct" ? p * (1 - r.dropPct / 100) : p * (1 + r.gainPct / 100);
      addOrder(a, { kind: r.type === "stop_loss_pct" ? "stop_loss" : "take_profit", assetId: r.assetId, price: target, pct: r.pct, ruleId: mem.id });
      return "Order added.";
    }
    if (r.type === "alert_above" || r.type === "alert_below") {
      a.alerts.push({ id: uid("al"), assetId: r.assetId, metric: "price", cond: r.type === "alert_above" ? "above" : "below", value: r.price, triggered: false, ruleId: mem.id });
      return "Alert added.";
    }
    return "";
  }

  // ---------------------------------------------------------------- engine
  function notify(title, body) {
    showToast(title + ": " + body);
    try { if ("Notification" in global && Notification.permission === "granted") new Notification("Mneme · " + title, { body }); } catch {}
  }

  function agentAssetIds(a) {
    const ids = new Set(["bitcoin", "ethereum", "solana", "usd-coin"]);
    a.orders.forEach((o) => ids.add(o.assetId));
    a.watchlist.forEach((id) => ids.add(id));
    a.alerts.forEach((al) => { if (al.assetId) ids.add(al.assetId); });
    a.signals.forEach((sg) => { if (sg.assetId && !String(sg.assetId).startsWith("sym:")) ids.add(sg.assetId); });
    return [...ids];
  }

  function allAssetIds() {
    const ids = new Set(M.BUILTIN.map((x) => x.id));
    state.data.agents.forEach((a) => agentAssetIds(a).forEach((id) => ids.add(id)));
    (state.topMemes || []).forEach((x) => ids.add(x.id));
    return [...ids];
  }

  async function refreshMarkets() {
    const ok = await M.refresh(allAssetIds());
    state.marketsLoaded = true;
    state.marketsError = !ok;
    return ok;
  }

  /** Run one agent's deterministic rules: orders -> signals, rebalancing -> signals, alerts. */
  function runAgent(a, { announce = true } = {}) {
    const notes = [];
    if (a.status !== "active") { a.lastRun = a.lastRun || null; return notes; }

    a.orders.forEach((o) => {
      if (o.status !== "open") return;
      const p = price(o.assetId);
      if (p == null) return;
      let fire = false;
      if (o.kind === "limit_buy") fire = o.trigger === "above" ? p >= o.price : p <= o.price;
      else if (o.kind === "limit_sell" || o.kind === "take_profit") fire = p >= o.price;
      else if (o.kind === "stop_loss") fire = p <= o.price;
      else if (o.kind === "trailing_stop") { o.peak = Math.max(o.peak || p, p); fire = p <= o.peak * (1 - o.trailPct / 100); }
      if (!fire) return;
      const reason = orderLabel(o) + " — live price " + usd(p) + (o.kind === "trailing_stop" ? ", high " + usd(o.peak) : "");
      const res = o.kind === "limit_buy" ? buy(a, o.assetId, o.usd, reason) : sell(a, o.assetId, o.pct / 100, reason);
      if (res.ok) {
        o.status = "triggered"; o.filledAt = new Date().toISOString();
        notes.push({ level: "trade", text: res.message });
        if (announce) notify(a.name, res.message);
      } else o.lastError = res.message;
    });

    // rebalancing against the REAL connected wallet
    const rb = a.strategy.rebalance;
    if (rb.enabled && rb.targets && Object.keys(rb.targets).length && state.portfolio && state.portfolio.ok && walletTotal() > 0) {
      const total = walletTotal();
      const drift = Number(rb.driftPct || 5);
      Object.entries(rb.targets).forEach(([symbol, target]) => {
        if (symbol === "USDC") return; // the USDC leg is the other side of each swap
        const cur = walletPct(symbol);
        if (Math.abs(cur - Number(target)) <= drift) return;
        const diffUsd = (Math.abs(cur - Number(target)) / 100) * total;
        if (diffUsd < 1) return;
        const it = walletItem(symbol);
        const asset = M.findBySymbol(symbol);
        const assetId = asset ? asset.id : "sym:" + symbol;
        const reason = "Rebalance: " + symbol + " is " + cur.toFixed(1) + "% of your wallet, target " + target + "%";
        const res = cur > Number(target) && it && it.usdValue
          ? queueSignal(a, { side: "sell", assetId, symbol, pct: Math.max(1, Math.min(100, Math.round((diffUsd / it.usdValue) * 100))), reason, key: "rb:" + symbol })
          : queueSignal(a, { side: "buy", assetId, symbol, usd: Math.round(diffUsd * 100) / 100, reason, key: "rb:" + symbol });
        if (res.ok) notes.push({ level: "trade", text: res.message });
      });
    }

    a.alerts.forEach((al) => {
      if (al.metric === "cash") return;
      let hit = false, text = "";
      const q = M.getQuote(al.assetId);
      if (!q) return;
      const s = sym(al.assetId);
      if (al.metric === "price") { hit = al.cond === "above" ? q.price > al.value : q.price < al.value; text = s + " is " + usd(q.price); }
      else if (al.metric === "change24h") { if (q.change24h == null) return; hit = al.cond === "above" ? q.change24h > al.value : q.change24h < -Math.abs(al.value); text = s + " moved " + pct(q.change24h) + " in 24h"; }
      else if (al.metric === "volume") { if (q.volume24h == null) return; hit = q.volume24h > al.value; text = s + " 24h volume is " + compact(q.volume24h); }
      else if (al.metric === "liquidity") { if (q.liquidity == null) { al.note = "Liquidity data is only available for tokens found on DexScreener."; return; } hit = q.liquidity < al.value; text = s + " liquidity is " + compact(q.liquidity); }
      al.lastText = text;
      if (hit && !al.triggered) {
        const msg = "Alert: " + text + ".";
        notes.push({ level: "alert", text: msg });
        pushActivity(a.id, a.name, "Alert", msg);
        if (announce) notify(a.name, msg);
      }
      al.triggered = hit;
    });

    a.lastRun = new Date().toISOString();
    a.lastNotes = notes;
    return notes;
  }

  function agentHasAlert(a) {
    return a.status === "active" && (a.alerts.some((al) => al.triggered) || (a.lastNotes || []).some((n) => n.level === "alert"));
  }

  let running = false;
  async function runAll({ announce = true } = {}) {
    if (running) return;
    running = true;
    try {
      await refreshMarkets();
      if (isRealWallet()) await loadPortfolio();
      if (state.wallet && (!M.quotesAge || M.quotesAge() < 5 * 60 * 1000)) {
        state.data.agents.forEach((a) => runAgent(a, { announce }));
        saveWalletState();
      }
    } finally { running = false; }
    updateLogoState();
  }

  function updateLogoState() {
    const stage = document.querySelector("[data-mind3d]");
    const api = stage && stage.__mnemeLogo;
    if (!api) return;
    const agents = state.wallet ? state.data.agents : [];
    api.setAgentState({ agents: agents.length, alert: agents.some(agentHasAlert) });
  }

  // ---------------------------------------------------------------- CA box
  document.querySelectorAll("[data-ca-box]").forEach((btn) => {
    btn.addEventListener("click", () => showToast("The contract address (CA) is coming soon."));
  });

  // ---------------------------------------------------------------- wallet
  const walletBtn = document.querySelector("[data-wallet-btn]");
  const walletModal = document.querySelector("[data-wallet-modal]");
  const modalTitle = walletModal?.querySelector("[data-wallet-modal-title]");
  const modalBody = walletModal?.querySelector("[data-wallet-modal-body]");
  let connecting = false;

  function updateWalletHeader() {
    const menu = document.querySelector("[data-wallet-menu]");
    if (state.wallet) {
      if (walletBtn) walletBtn.hidden = true;
      if (menu) {
        menu.hidden = false;
        const lbl = menu.querySelector("[data-wallet-menu-label]");
        const isLocal = state.wallet.provider === "local";
        if (lbl) lbl.textContent = isLocal ? "Local session" : Adapter.shortenAddress(state.wallet.address, 4, 4);
        menu.title = isLocal ? "Local session: agents and memory saved in this browser, no wallet connected" : "Signed in with " + state.wallet.label + ": " + state.wallet.address;
      }
    } else {
      if (walletBtn) { walletBtn.hidden = false; walletBtn.textContent = "Connect Wallet"; }
      if (menu) { menu.hidden = true; closeWalletMenu(); }
    }
  }
  function closeWalletMenu() {
    const dd = document.querySelector("[data-wallet-dropdown]");
    const menu = document.querySelector("[data-wallet-menu]");
    if (dd) dd.hidden = true;
    if (menu) menu.setAttribute("aria-expanded", "false");
  }

  let lastFocus = null;
  function openModal(title, html) {
    if (!walletModal) return;
    if (walletModal.hidden) lastFocus = document.activeElement;
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    walletModal.hidden = false;
    const card = walletModal.querySelector(".modal-card");
    card.setAttribute("tabindex", "-1");
    card.focus({ preventScroll: true });
  }
  function closeModal() {
    if (!walletModal || walletModal.hidden) return;
    walletModal.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function refreshDetected() {
    const d = Adapter.detectWallets();
    state.detected = { phantom: d.phantom, solflare: d.solflare, metamask: d.metamask, evm: d.evm, evmName: d.evmName };
    return d;
  }

  function contextNotes() {
    const ctx = Adapter.pageContext();
    const any = state.detected.phantom || state.detected.solflare || state.detected.metamask || state.detected.evm;
    const notes = [];
    if (ctx.isFile) {
      notes.push('<div class="modal-note"><strong>This page is opened from a file.</strong> Browsers usually hide wallet extensions on pages opened straight from a file, even when they are installed. Double-click <strong>Start Mneme.command</strong> in the folder (on a Mac, right-click it and choose Open if asked), or run <code>python3 -m http.server 8080</code>, then open <code>http://localhost:8080</code> in Chrome or Brave. Or use the demo wallet.</div>');
    } else if (ctx.isSafari && !any) {
      notes.push('<div class="modal-note">You seem to be using Safari. If your wallet is installed but not found, check that its extension is turned on for this website, or open this page in Chrome or Brave.</div>');
    }
    if (ctx.isMobile && !any) {
      notes.push('<div class="modal-note">On a phone, open this page inside your wallet app\'s browser to connect.</div>');
    }
    return notes.join("");
  }

  function walletOption(id, name, sub) {
    const found = state.detected[id];
    return '<button type="button" class="wallet-option" data-connect-provider="' + id + '">' +
      '<span><strong>' + esc(name) + '</strong><small>' + esc(sub) + '</small></span>' +
      '<span class="wallet-status ' + (found ? "is-found" : "") + '">' + (found ? "Detected" : "Not detected") + '</span>' +
      '</button>';
  }

  function showChooseModal(changing) {
    refreshDetected();
    openModal(changing ? "Change wallet" : "Choose a wallet",
      '<p class="modal-copy">' + (changing ? "Pick the wallet you want to use instead. Each wallet has its own saved agents." : "Pick a wallet to see your real balances and sign swaps. Connecting never moves crypto.") + '</p>' +
      contextNotes() +
      '<div class="wallet-options">' +
        walletOption("phantom", "Phantom", "Solana and more") +
        walletOption("solflare", "Solflare", "Solana") +
        walletOption("metamask", "MetaMask", "Ethereum, Base, BNB Chain and other EVM chains") +
        (state.detected.evm ? walletOption("evm", state.detected.evmName || "Browser wallet", "EVM wallet") : "") +
      '</div>' +
      '<div class="modal-actions" style="margin-top:10px;">' +
        '<button type="button" class="btn btn-secondary" data-connect-provider="local">Continue without wallet</button>' +
      '</div>' +
      '<p class="modal-foot">No wallet? Continue without one: agents, memory, Rugcheck, analysis and launch watching all work with no money. Swaps always need your own wallet signature.</p>'
    );
    ["phantom", "solflare", "metamask"].forEach((w) => Adapter.waitForWallet(w, 1500).then(() => updateChooserStatus()));
  }

  function updateChooserStatus() {
    if (!walletModal || walletModal.hidden || !modalBody.querySelector(".wallet-options")) return;
    refreshDetected();
    modalBody.querySelectorAll("[data-connect-provider]").forEach((btn) => {
      const id = btn.getAttribute("data-connect-provider");
      const st = btn.querySelector(".wallet-status");
      if (!st) return;
      st.textContent = state.detected[id] ? "Detected" : "Not detected";
      st.classList.toggle("is-found", Boolean(state.detected[id]));
    });
  }

  function showMissingModal(id) {
    const name = WALLET_NAMES[id] || "Wallet";
    const url = INSTALL_URLS[id] || INSTALL_URLS.metamask;
    refreshDetected();
    openModal(name + " not found",
      '<p class="modal-copy">' + esc(name) + ' wasn\'t found in this browser.</p>' +
      contextNotes() +
      '<ol class="plain-steps modal-steps">' +
        '<li>Install ' + esc(name) + ' from its official site.</li>' +
        '<li>Reload this page.</li>' +
        '<li>Click <strong>Connect Wallet</strong> and choose ' + esc(name) + '.</li>' +
      '</ol>' +
      '<div class="modal-actions">' +
        '<a class="btn btn-primary" href="' + url + '" target="_blank" rel="noopener noreferrer">Get ' + esc(name) + '</a>' +
        '<button type="button" class="btn btn-secondary" data-connect-provider="local">Continue without wallet</button>' +
        '<button type="button" class="btn btn-ghost" data-back-choices>Back to wallet choices</button>' +
      '</div>'
    );
  }

  function showAccountModal() {
    const w = state.wallet;
    if (w.provider === "local") {
      openModal("Local session",
        '<p class="modal-copy">Your agents, memory and Rugcheck history are saved in this browser. No wallet is connected, so nothing can be signed or spent. Connect Phantom or Solflare when you want to sign a swap or launch.</p>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn btn-primary" data-change-wallet>Connect Phantom or Solflare</button>' +
          '<a class="btn btn-secondary" href="#dashboard" data-close-on-nav>Go to my agents</a>' +
          '<button type="button" class="btn btn-ghost" data-disconnect-modal>End session</button>' +
        '</div>'
      );
      return;
    }
    openModal("Your wallet",
      '<p class="modal-copy">Signed in with ' + esc(w.label) + '.</p>' +
      '<div class="addr-row" style="margin-bottom:16px;"><span class="addr-text">' + esc(w.address) + '</span></div>' +
      '<div class="modal-actions">' +
        '<a class="btn btn-primary" href="#dashboard" data-close-on-nav>Go to my agents</a>' +
        '<button type="button" class="btn btn-secondary" data-change-wallet>Change wallet</button>' +
        '<button type="button" class="btn btn-ghost" data-disconnect-modal>Disconnect</button>' +
      '</div>'
    );
  }

  // Live account switching: Phantom / Solflare "accountChanged", Wallet Standard "change", MetaMask "accountsChanged".
  let stopAccountWatch = null;
  function startAccountWatch() {
    if (stopAccountWatch) { stopAccountWatch(); stopAccountWatch = null; }
    if (!state.wallet || state.wallet.provider === "local") return;
    stopAccountWatch = Adapter.watchAccount(state.wallet.provider, onAccountSwitched);
  }
  function onAccountSwitched(addr) {
    if (!state.wallet || state.wallet.provider === "local") return;
    if (!addr) { showToast(state.wallet.label + " account changed. Approve the connection in " + state.wallet.label + " to continue."); return; }
    if (addr === state.wallet.address) return;
    applySwitchedAccount(addr);
  }
  function applySwitchedAccount(addr) {
    saveWalletState();
    const w = Object.assign({}, state.wallet, { address: addr });
    state.wallet = w;
    state.data = loadWalletState(w);
    state.lastReceipt = null;
    state.portfolio = null;
    saveSession(w);
    updateWalletHeader();
    updateLogoState();
    if (walletModal && !walletModal.hidden && modalBody.querySelector("[data-switcher]")) showSwitcherModal();
    showToast("Switched to " + Adapter.shortenAddress(addr, 4, 4));
    renderRoute();
    runAll().then(() => softRender());
    if (isRealWallet()) loadPortfolio().then(() => { const v = parseRoute(global.location.hash); if (!isTyping() && (v.view === "portfolio" || v.agentId)) renderRoute(); });
  }
  global.__mnemeAccountSwitched = onAccountSwitched; // used by QA

  function switchOption(id, name) {
    const active = state.wallet && state.wallet.provider === id;
    const found = state.detected[id];
    return '<button type="button" class="wallet-option' + (active ? " is-active" : "") + '" data-switch-provider="' + id + '">' +
      '<span><strong>' + esc(name) + '</strong></span>' +
      '<span class="wallet-status ' + (active || found ? "is-found" : "") + '">' + (active ? "Active" : found ? "Detected" : "Not detected") + '</span></button>';
  }
  function showSwitcherModal() {
    refreshDetected();
    const w = state.wallet;
    const sol = w.provider === "phantom" || w.provider === "solflare";
    openModal("Change wallet",
      '<div class="switcher" data-switcher>' +
        '<div class="switch-current"><span class="switch-dot" aria-hidden="true"></span><div><small>Active account · ' + esc(w.label) + '</small><strong class="mono" data-switch-addr>' + esc(Adapter.shortenAddress(w.address, 6, 6)) + '</strong></div></div>' +
        '<p class="switch-tip">' + (sol ? 'To switch between ' + esc(w.label) + ' accounts, open the ' + esc(w.label) + ' extension and select another account — Mneme updates automatically.' : 'To switch accounts, select another account in ' + esc(w.label) + ' — Mneme updates automatically.') + '</p>' +
        '<div class="wallet-options">' + switchOption("phantom", "Phantom") + switchOption("solflare", "Solflare") + switchOption("metamask", "MetaMask") + '</div>' +
        '<div class="modal-actions" style="margin-top:12px;">' +
          '<button type="button" class="btn btn-primary" data-reprompt>Disconnect &amp; re-prompt</button>' +
          '<button type="button" class="btn btn-ghost" data-disconnect-modal>Disconnect</button>' +
        '</div>' +
      '</div>');
  }
  async function repromptWallet() {
    if (!state.wallet) return;
    const p = state.wallet.provider;
    await disconnect(true);
    await new Promise((r) => setTimeout(r, 250));
    connect(p);
  }
  async function switchProvider(id) {
    if (state.wallet && state.wallet.provider === id) { showToast("Already using " + state.wallet.label + ". Pick another account inside the extension."); return; }
    await disconnect(true);
    connect(id);
  }

  async function connect(providerName, opts) {
    if (connecting) return;
    if (providerName !== "local") {
      let d = refreshDetected();
      if (!d[providerName]) {
        const btn = modalBody.querySelector('[data-connect-provider="' + providerName + '"] .wallet-status');
        if (btn) btn.textContent = "Looking…";
        d = await Adapter.waitForWallet(providerName, 1500);
        refreshDetected();
        if (!d[providerName]) { showMissingModal(providerName); return; }
      }
    }
    connecting = true;
    try {
      const connected = await Adapter.connectWallet(providerName);
      state.wallet = connected;
      state.data = loadWalletState(connected);
      saveSession(connected);
      startAccountWatch();
      closeModal();
      state.portfolio = null;
      const silent = opts && opts.silent;
      if (!silent) showToast(providerName === "local" ? "Local session started — no wallet or money needed" : "Connected with " + connected.label);
      const route = parseRoute(global.location.hash);
      if (silent) { /* caller navigates */ }
      else if (route.view === "landing") navigate("#dashboard");
      else renderRoute();
      runAll().then(() => softRender());
    } catch (err) {
      if (err && err.code === "NOT_FOUND") { showMissingModal(providerName); return; }
      const msg = (err && err.message) || "Could not connect the wallet.";
      openModal("Couldn't connect",
        '<p class="modal-error" style="margin-top:0;">' + esc(msg) + '</p>' +
        '<div class="modal-actions" style="margin-top:16px;">' +
          '<button type="button" class="btn btn-primary" data-connect-provider="' + esc(providerName) + '">Try again</button>' +
          '<button type="button" class="btn btn-secondary" data-connect-provider="local">Continue without wallet</button>' +
          '<button type="button" class="btn btn-ghost" data-back-choices>Back to wallet choices</button>' +
        '</div>'
      );
    } finally {
      connecting = false;
      updateWalletHeader();
    }
  }

  function onConnectClick() {
    if (state.wallet) { showAccountModal(); return; }
    if (connecting) return;
    showChooseModal(false);
  }

  async function disconnect(silent) {
    if (!state.wallet) return;
    if (stopAccountWatch) { stopAccountWatch(); stopAccountWatch = null; }
    await Adapter.disconnectWallet(state.wallet.provider);
    state.wallet = null;
    state.data = { agents: [], activity: [] };
    state.lastReceipt = null;
    state.portfolio = null;
    saveSession(null);
    updateWalletHeader();
    closeModal();
    updateLogoState();
    if (!silent) showToast("Disconnected");
    renderRoute();
  }

  async function changeWallet() {
    closeWalletMenu();
    if (state.wallet && state.wallet.provider !== "local") { showSwitcherModal(); return; }
    if (state.wallet) await disconnect(true);
    showChooseModal(true);
  }

  walletBtn?.addEventListener("click", onConnectClick);
  Adapter.onWalletsChanged(() => updateChooserStatus());

  const walletMenu = document.querySelector("[data-wallet-menu]");
  walletMenu?.addEventListener("click", (e) => {
    e.stopPropagation();
    const dd = document.querySelector("[data-wallet-dropdown]");
    const open = dd.hidden;
    dd.hidden = !open;
    walletMenu.setAttribute("aria-expanded", String(open));
  });
  document.querySelector("[data-wallet-dropdown]")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-menu-account]")) { closeWalletMenu(); showAccountModal(); }
    if (e.target.closest("[data-menu-agents]")) closeWalletMenu();
    if (e.target.closest("[data-menu-change]")) changeWallet();
    if (e.target.closest("[data-menu-disconnect]")) { closeWalletMenu(); disconnect(); }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".wallet-menu-wrap")) closeWalletMenu(); });

  walletModal?.querySelector("[data-close-wallet-modal]")?.addEventListener("click", closeModal);
  walletModal?.addEventListener("click", (e) => {
    if (e.target === walletModal) { closeModal(); return; }
    const providerBtn = e.target.closest("[data-connect-provider]");
    if (providerBtn) { connect(providerBtn.getAttribute("data-connect-provider")); return; }
    if (e.target.closest("[data-disconnect-modal]")) { disconnect(); return; }
    const sw = e.target.closest("[data-switch-provider]");
    if (sw) { switchProvider(sw.getAttribute("data-switch-provider")); return; }
    if (e.target.closest("[data-reprompt]")) { repromptWallet(); return; }
    if (e.target.closest("[data-change-wallet]")) { changeWallet(); return; }
    if (e.target.closest("[data-back-choices]")) { showChooseModal(false); return; }
    if (e.target.closest("[data-close-on-nav]")) closeModal();
  });

  // ---------------------------------------------------------------- router
  const landingView = document.getElementById("view-landing");
  const appView = document.getElementById("view-app");
  const appMount = document.querySelector("[data-app-mount]");
  const landingNav = document.querySelector("[data-landing-nav]");
  const appNav = document.querySelector("[data-app-nav]");


  // ================================================================ memory & listening (v7)
  const Intel = global.MnemeIntel;
  const COCKPIT_TABS = [
    ["chat", "Chat"],
    ["rugcheck", "Rugcheck"],
    ["analyzer", "Launcher"],
    ["launches", "Launches"],
    ["trends", "Trends"],
    ["trading", "Trading"],
    ["overview", "Memory"]
  ];
  const TAB_ALIAS = { launcher: "analyzer", memory: "overview" };
  const TAB_SLUG = { analyzer: "launcher", overview: "memory" };

  const THEMES = [
    { key: "ai", label: "AI", words: ["ai", "a.i.", "gpt", "agent", "agents", "bot", "neural", "agi", "llm"] },
    { key: "cat", label: "Cat", words: ["cat", "cats", "kitty", "kitten", "meow", "neko", "popcat", "mew"] },
    { key: "dog", label: "Dog", words: ["dog", "dogs", "doge", "inu", "shib", "shiba", "puppy", "pup", "wif", "bonk", "floki"] },
    { key: "frog", label: "Frog", words: ["frog", "frogs", "pepe", "apepe", "toad", "kek"] },
    { key: "political", label: "Political", words: ["trump", "maga", "biden", "president", "politic", "politics", "political", "election", "kamala"] },
    { key: "penguin", label: "Penguin", words: ["penguin", "penguins", "pengu", "pudgy"] },
    { key: "monkey", label: "Monkey", words: ["monkey", "ape", "apes", "chimp"] },
    { key: "bird", label: "Bird", words: ["bird", "duck", "owl", "eagle"] },
    { key: "food", label: "Food", words: ["pizza", "burger", "banana", "taco", "sushi", "cheese"] },
    { key: "space", label: "Space", words: ["moon", "mars", "rocket", "space", "star"] },
    { key: "gaming", label: "Gaming", words: ["game", "gaming", "play", "arcade"] },
    { key: "anime", label: "Anime", words: ["anime", "manga", "waifu"] },
    // narrative categories any agent can watch ("look out for tech coins", "news coins", ...)
    { key: "tech", label: "Tech", words: ["tech", "technology", "ai", "robot", "robots", "robotics", "quantum", "chip", "chips", "nvidia", "openai", "grok", "tesla", "spacex", "apple", "software", "cyber", "compute", "gpu", "depin", "cloud", "neural", "llm", "agi"] },
    { key: "robotics", label: "Robotics", words: ["robot", "robots", "robotics", "android", "humanoid", "optimus", "droid", "mech"] },
    { key: "meme", label: "Meme", words: ["meme", "memes", "lol", "based", "chad", "wojak", "degen", "pepe", "doge", "frog", "cat", "dog", "inu", "bonk", "wif", "moon", "troll", "kek", "brainrot", "sigma", "rizz", "skibidi"] },
    { key: "news", label: "News", words: ["news", "breaking", "headline", "trump", "elon", "musk", "president", "election", "court", "judge", "senate", "congress", "tariff", "ceo", "fired", "resign", "fed", "leak", "scandal", "announcement"] },
    { key: "viral", label: "Viral", words: ["viral", "trend", "trending", "tiktok", "challenge", "internet", "reddit", "tweet"] },
    { key: "defi", label: "DeFi", words: ["defi", "yield", "swap", "dex", "lend", "lending", "staking", "vault", "perp", "perps", "liquidity"] },
    { key: "animal", label: "Animal", words: ["animal", "cat", "dog", "frog", "penguin", "monkey", "bird", "hippo", "bear", "bull", "fish", "shark", "goat", "duck", "otter", "panda", "pig", "horse", "fox", "wolf", "lion", "tiger"] },
    { key: "celebrity", label: "Celebrity", words: ["celebrity", "celeb", "rapper", "singer", "actor", "kardashian", "swift", "drake", "kanye", "ye", "mrbeast", "streamer", "influencer"] },
    { key: "sports", label: "Sports", words: ["sports", "football", "soccer", "nba", "nfl", "ufc", "f1", "messi", "ronaldo", "lebron", "olympics", "worldcup"] },
    { key: "music", label: "Music", words: ["music", "song", "album", "rap", "hiphop", "concert", "dj", "beat"] }
  ];
  const CATEGORY_KEYS = new Set(["tech", "ai", "robotics", "meme", "news", "viral", "defi", "gaming", "animal", "political", "celebrity", "sports", "music", "space", "food", "anime"]);
  const STOP = new Set("the and for with from this that your you are was were will can our its not but all new coin token tokens meme memes memecoin memecoins official community crypto solana ethereum base chain blockchain of to in on a an is it by at as be or we us they their has have more launch launched welcome join now live buy every where only time original when what them just most than then could should would make made like get got one two best first next last here there these those other others which who how why out off per via real based world today about after before also very much many some any into over built powered network finance future project protocol treasury rewards utility staking ecosystem coming soon pump pumped fun swap dex says said want wants need needs know people life love good great".split(" "));

  function themeWords(text) {
    return String(text || "").toLowerCase().replace(/[^a-z0-9.\s]/g, " ").split(/\s+/).filter(Boolean);
  }
  function detectThemes(text) {
    const words = themeWords(text);
    const joined = " " + words.join(" ") + " ";
    return THEMES.filter((th) => th.words.some((w) => words.includes(w) || (w.length > 3 && words.some((x) => x.startsWith(w) && x.length <= w.length + 2)) || (w === "ai" && joined.includes(" ai ")))).map((th) => th.key);
  }
  function themeLabel(key) {
    const th = THEMES.find((x) => x.key === key);
    return th ? th.label : key;
  }

  const CHAIN_OPTIONS = [["all", "All chains"], ["solana", "Solana"], ["base", "Base"], ["ethereum", "Ethereum"], ["bsc", "BNB Chain"], ["arbitrum", "Arbitrum"], ["polygon", "Polygon"], ["avalanche", "Avalanche"], ["optimism", "Optimism"], ["sui", "Sui"], ["ton", "TON"], ["tron", "Tron"], ["pulsechain", "PulseChain"], ["abstract", "Abstract"], ["sonic", "Sonic"], ["berachain", "Berachain"]];
  const CHAIN_WORDS = { solana: "solana", sol: "solana", base: "base", ethereum: "ethereum", eth: "ethereum", bnb: "bsc", bsc: "bsc", "bnb chain": "bsc", binance: "bsc", arbitrum: "arbitrum", arb: "arbitrum", polygon: "polygon", matic: "polygon", avalanche: "avalanche", avax: "avalanche", optimism: "optimism", op: "optimism", sui: "sui", ton: "ton", tron: "tron", pulsechain: "pulsechain", pulse: "pulsechain", abstract: "abstract", sonic: "sonic", berachain: "berachain", bera: "berachain" };
  function chainName(id) { const o = CHAIN_OPTIONS.find((x) => x[0] === id); return o ? o[1] : id; }

  function ensureIntel(a) {
    a.history = Array.isArray(a.history) ? a.history : [];
    a.launch = Object.assign({ enabled: a.kind === "launch", minLiqSol: null, minLiqUsd: null, requireTwitter: false, requireTelegram: false, deployers: [], keywords: [], chains: "all" }, a.launch || {});
    a.launches = a.launches && typeof a.launches === "object" ? a.launches : {};
    a.analyzed = Array.isArray(a.analyzed) ? a.analyzed : [];
    a.interests = Array.isArray(a.interests) ? a.interests : [];
    a.pinnedTrends = Array.isArray(a.pinnedTrends) ? a.pinnedTrends : [];
    a.trendAlerts = Array.isArray(a.trendAlerts) ? a.trendAlerts : [];
    a.rugchecks = Array.isArray(a.rugchecks) ? a.rugchecks : [];
    a.launchesMade = Array.isArray(a.launchesMade) ? a.launchesMade : [];
    a.signals = Array.isArray(a.signals) ? a.signals : [];
    delete a.simLaunches;
    return a;
  }

  /** Full chronological memory: what the user said and what the agent did. */
  function remember(a, who, kind, text, extra) {
    ensureIntel(a);
    a.history.push(Object.assign({ id: uid("h"), time: new Date().toISOString(), who, kind, text }, extra || {}));
    if (a.history.length > 400) a.history.splice(0, a.history.length - 400);
  }

  function shortAddr(x) { return Adapter.shortenAddress(x, 4, 4); }

  // ---------------------------------------------------------------- listening
  const ADDR_RE = /(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})/;

  function findKeywords(text) {
    const out = [];
    const quoted = [...String(text).matchAll(/["'“”]([^"'“”]{2,30})["'“”]/g)].map((m) => m[1].trim());
    quoted.forEach((q) => out.push(q.toLowerCase()));
    const low = String(text).toLowerCase();
    // broad categories only count when you actually name them ("tech coins", "news coins"), not via a related word
    const GENERIC = { tech: /\btech|technolog/, meme: /\bmemes?\b|memecoin|meme ?coin/, news: /\bnews|headline|breaking/, viral: /\bviral|trending/, animal: /\banimal/, celebrity: /\bceleb/, sports: /\bsport/, music: /\bmusic|song/, defi: /\bdefi\b/, robotics: /\brobot/ };
    detectThemes(String(text).replace(/memecoins?|coins?/gi, " ")).forEach((k) => { if (!GENERIC[k] || GENERIC[k].test(low)) out.push(k); });
    if (/memecoins?|meme ?coins?/.test(low) && !out.includes("meme") && !out.length) out.push("meme");
    return [...new Set(out)];
  }

  /** Free-form topic words from a watch instruction ("look out for quantum computing coins" -> quantum, computing). */
  function topicWords(text) {
    const after = String(text).toLowerCase().replace(/.*?\b(?:for|on|about|of)\b/, " ");
    return [...new Set(themeWords(after).filter((w) => w.length >= 3 && !STOP.has(w) && !/^(coins?|tokens?|memecoins?|meme ?coins?|launch(?:es)?|new|ones|any|that|which|please|me|look|out|watch|alert|notify|keep|eye|related|based|themed|type|kind|style|narrative|narratives)$/.test(w)))].slice(0, 4);
  }

  /**
   * Understand anything the user tells the agent. Returns a list of intents.
   */
  function listen(text) {
    const raw = String(text || "").trim();
    const t = raw.toLowerCase();
    const intents = [];
    const addrMatch = raw.match(ADDR_RE);
    const addr = addrMatch && Intel.isAddress(addrMatch[1]) ? addrMatch[1] : null;

    // "rugcheck <CA>" / "is <CA> safe"
    if (addr && /\b(rug ?check|rugcheck|safe|safety|scam|rug|rugged|honeypot|risky)\b/.test(t)) return [{ type: "rugcheck", address: addr }];
    // plain contract address, or "analyze <CA>"
    if (addr && (raw === addr || /\b(analy[sz]e|check|look up|lookup|research|copy|vamp)\b/.test(t)) && !/\bdeployer|creator|dev\b/.test(t)) {
      return [{ type: "analyze", address: addr }];
    }
    if (addr && /\b(deployer|creator|dev|developer)\b/.test(t)) {
      intents.push({ type: "watch_deployer", address: addr });
    }

    const mentionsLaunch = /\b(new tokens?|new coins?|new memecoins?|launches|launch|launched|new listings?|new pairs?)\b/.test(t);
    const liq = raw.match(/(?:liquidity\s*(?:of\s*)?(?:above|over|more than|at least|>=|>)?\s*(?:>|>=)?\s*\$?\s*([0-9][0-9,.]*\s*[km]?)|([0-9][0-9,.]*\s*[km]?)\s*(\+)?\s*(sol|usd|usdc|\$)?\s*(?:\+|or more)?\s*(?:in\s*)?liquidity)/i);
    if (liq && (mentionsLaunch || /liquidity/i.test(raw))) {
      const amountStr = liq[1] || liq[2];
      const unit = (liq[4] || (liq[1] && /\$/.test(raw.slice(Math.max(0, liq.index - 1), liq.index + liq[0].length)) ? "usd" : "") || "").toLowerCase();
      const amount = parseNum(amountStr);
      if (amount != null) intents.push({ type: "launch_liquidity", unit: unit === "sol" || (!unit && amount < 100000 && /\bsol\b/.test(t)) ? "sol" : "usd", amount });
    } else if (mentionsLaunch && /\bliquidity\b/.test(t)) {
      const n = raw.match(/([0-9][0-9,.]*\s*[km]?)\s*(sol|usd|usdc)?/i);
      if (n) intents.push({ type: "launch_liquidity", unit: (n[2] || "").toLowerCase() === "sol" ? "sol" : "usd", amount: parseNum(n[1]) });
    }
    const socialContext = mentionsLaunch || /\bnotify|notification|alert|show|tell\b/.test(t) || /\bonly\b/.test(t);
    if (socialContext && /\b(twitter|x\.com|\bx\b)\b/.test(t) && /\btelegram|tg\b/.test(t)) intents.push({ type: "launch_socials", twitter: true, telegram: true });
    else if (socialContext && /\b(twitter|x\.com)\b/.test(t) && /\b(has|have|with|needs?)\b/.test(t)) intents.push({ type: "launch_socials", twitter: true, telegram: false });
    else if (socialContext && /\btelegram\b/.test(t) && /\b(has|have|with|needs?)\b/.test(t)) intents.push({ type: "launch_socials", twitter: false, telegram: true });

    const kw = findKeywords(raw);
    const watchish = /\b(look(?:ing)?\s*out\s*for|watch(?:ing)?(?:\s*out)?\s*for|keep (?:an )?eye on|be on the lookout for|scan for|hunt(?:ing)?(?:\s*for)?|spot|find me|search for|notify me (?:on|about|of|when)|alert me (?:on|about|to|of|for)|tell me about|flag|monitor)\b/.test(t);
    const trendish = /\b(track|trends?|interested in|interests?|follow|watch|like|likes|care about|looking for|alert me (?:on|about|when))\b/.test(t);
    if (watchish && !addr && !intents.some((i) => i.type === "analyze")) {
      // "look out for tech coins", "watch for AI and robotics coins", "alert me on viral political coins", or any topic
      let keys = kw.slice();
      if (!keys.length) keys = topicWords(raw);
      if (keys.length) intents.push({ type: "watch_category", keywords: keys });
    } else if (kw.length && (trendish || mentionsLaunch) && !intents.some((i) => i.type === "analyze")) {
      intents.push({ type: mentionsLaunch && !/\btrack|trend/.test(t) ? "launch_keywords" : "interests", keywords: kw });
    }
    const chainRe = /\b(?:only|just|prefer)\s+(?:on\s+|show\s+|watch\s+|want\s+)?(solana|sol|base|ethereum|eth|bnb chain|bnb|bsc|arbitrum|arb|polygon|matic|avalanche|avax|optimism|sui|ton|tron|pulsechain|pulse|abstract|sonic|berachain|bera)\b|\b(solana|base|ethereum|bnb chain|bnb|bsc|arbitrum|polygon|avalanche|optimism|sui|ton|tron|pulsechain|abstract|sonic|berachain)[- ]only\b/;
    const cm = t.match(chainRe);
    if (cm && CHAIN_WORDS[cm[1] || cm[2]]) intents.push({ type: "launch_chains", chains: CHAIN_WORDS[cm[1] || cm[2]] });
    else if (/\b(all chains|any chain|every chain|every network|all networks)\b/.test(t)) intents.push({ type: "launch_chains", chains: "all" });
    if (mentionsLaunch && !intents.length) intents.push({ type: "launch_on" });

    const trade = parseRule(raw);
    if (trade && !intents.some((i) => i.type.startsWith("launch")) && !addr) intents.push({ type: "trade", rule: trade });
    return intents;
  }

  /** Forgetting a memory also undoes what it changed (unless another remembered rule still asks for it). */
  function undoIntents(a, mem) {
    const others = a.memories.filter((m) => m.id !== mem.id).flatMap((m) => m.intents || []);
    const still = (fn) => others.some(fn);
    let launchChanged = false;
    (mem.intents || []).forEach((i) => {
      if (i.type === "launch_liquidity") {
        if (i.unit === "sol" && a.launch.minLiqSol === i.amount && !still((o) => o.type === "launch_liquidity" && o.unit === "sol")) { a.launch.minLiqSol = null; launchChanged = true; }
        if (i.unit !== "sol" && a.launch.minLiqUsd === i.amount && !still((o) => o.type === "launch_liquidity" && o.unit !== "sol")) { a.launch.minLiqUsd = null; launchChanged = true; }
      } else if (i.type === "launch_socials") {
        if (i.twitter && !still((o) => o.type === "launch_socials" && o.twitter)) { a.launch.requireTwitter = false; launchChanged = true; }
        if (i.telegram && !still((o) => o.type === "launch_socials" && o.telegram)) { a.launch.requireTelegram = false; launchChanged = true; }
      } else if (i.type === "launch_keywords") {
        a.launch.keywords = a.launch.keywords.filter((k) => !i.keywords.includes(k) || still((o) => o.type === "launch_keywords" && o.keywords.includes(k))); launchChanged = true;
      } else if (i.type === "watch_deployer") {
        if (!still((o) => o.type === "watch_deployer" && o.address === i.address)) { a.launch.deployers = a.launch.deployers.filter((d) => d !== i.address); launchChanged = true; }
      } else if (i.type === "launch_chains") {
        if (!still((o) => o.type === "launch_chains")) { a.launch.chains = "all"; launchChanged = true; }
      } else if (i.type === "interests") {
        a.interests = a.interests.filter((x) => x.source !== "you" || !i.keywords.includes(x.key) || still((o) => o.type === "interests" && o.keywords.includes(x.key)));
      } else if (i.type === "watch_category") {
        const keep = (k) => still((o) => (o.type === "watch_category" || o.type === "launch_keywords" || o.type === "interests") && o.keywords.includes(k));
        a.launch.keywords = a.launch.keywords.filter((k) => !i.keywords.includes(k) || keep(k));
        a.interests = a.interests.filter((x) => x.source !== "you" || !i.keywords.includes(x.key) || keep(x.key));
        launchChanged = true;
      }
    });
    if (launchChanged) reevaluateLaunches(a);
  }
  function intentSummary(a, i) {
    switch (i.type) {
      case "analyze": return "Analyze contract " + shortAddr(i.address);
      case "rugcheck": return "Rugcheck " + shortAddr(i.address);
      case "watch_deployer": return "Watch launches from deployer " + shortAddr(i.address);
      case "launch_liquidity": return "Launch Watcher: only show new tokens with more than " + (i.unit === "sol" ? i.amount + " SOL" : usd(i.amount)) + " liquidity";
      case "launch_socials": return "Launch Watcher: only show new tokens with " + [i.twitter ? "Twitter/X" : "", i.telegram ? "Telegram" : ""].filter(Boolean).join(" + ");
      case "launch_keywords": return "Launch Watcher: look for " + i.keywords.map(themeLabel).join(", ");
      case "launch_on": return "Launch Watcher: watch new token launches";
      case "launch_chains": return i.chains && i.chains !== "all" ? "Launch Watcher: " + chainName(i.chains) + " tokens only" : "Launch Watcher: tokens on all chains";
      case "watch_category": return "Watching for " + i.keywords.map(themeLabel).join(", ") + " coins in new launches and live trends";
      case "interests": return "Track trends: " + i.keywords.map(themeLabel).join(", ");
      case "trade": return ruleSummary(i.rule);
      default: return "";
    }
  }

  /** Apply one thing the user told the agent. Returns { reply, analyze }. */
  function tellAgent(a, text) {
    ensureIntel(a);
    const intents = listen(text);
    const mem = { id: uid("mem"), text, rule: null, intents, createdAt: new Date().toISOString() };
    a.memories.unshift(mem);
    remember(a, "you", "instruction", text);
    const parts = [];
    let analyze = null;
    let rugcheck = null;
    intents.forEach((i) => {
      if (i.type === "trade") { mem.rule = i.rule; parts.push(ruleSummary(i.rule) + ". " + applyRule(a, mem)); }
      else if (i.type === "rugcheck") { rugcheck = i.address; parts.push("Running Rugcheck on " + shortAddr(i.address) + "."); }
      else if (i.type === "analyze") { analyze = i.address; parts.push("Looking up " + shortAddr(i.address) + "."); }
      else if (i.type === "watch_deployer") { if (!a.launch.deployers.includes(i.address)) a.launch.deployers.push(i.address); a.launch.enabled = true; parts.push(intentSummary(a, i) + "."); }
      else if (i.type === "launch_liquidity") { if (i.unit === "sol") a.launch.minLiqSol = i.amount; else a.launch.minLiqUsd = i.amount; a.launch.enabled = true; parts.push(intentSummary(a, i) + "."); }
      else if (i.type === "launch_socials") { if (i.twitter) a.launch.requireTwitter = true; if (i.telegram) a.launch.requireTelegram = true; a.launch.enabled = true; parts.push(intentSummary(a, i) + "."); }
      else if (i.type === "launch_keywords") { i.keywords.forEach((k) => { if (!a.launch.keywords.includes(k)) a.launch.keywords.push(k); }); a.launch.enabled = true; parts.push(intentSummary(a, i) + "."); }
      else if (i.type === "launch_on") { a.launch.enabled = true; parts.push("Launch Watcher is on."); }
      else if (i.type === "launch_chains") { a.launch.chains = i.chains; parts.push(intentSummary(a, i) + "."); }
      else if (i.type === "interests") { i.keywords.forEach((k) => addInterest(a, k, "you")); parts.push(intentSummary(a, i) + "."); }
      else if (i.type === "watch_category") {
        i.keywords.forEach((k) => { if (!a.launch.keywords.includes(k)) a.launch.keywords.push(k); addInterest(a, k, "you"); });
        a.launch.enabled = true;
        parts.push(intentSummary(a, i) + ". Saved to memory as Launch Watcher keywords and trend interests: " + i.keywords.map(themeLabel).join(", ") + ".");
      }
    });
    if (intents.some((i) => i.type.startsWith("launch") || i.type === "watch_deployer" || i.type === "watch_category")) reevaluateLaunches(a);
    mem.understood = parts.join(" ");
    const reply = parts.length ? "Got it. " + parts.join(" ") : "Saved to memory as a note. I couldn't turn it into an action, but I'll keep it.";
    remember(a, "agent", "reply", reply);
    pushActivity(a.id, a.name, "Memory", parts.length ? "Remembered: " + parts.join(" ") : 'Saved a note: "' + text.slice(0, 70) + '"');
    return { reply, analyze, rugcheck, mem };
  }

  function addInterest(a, key, source) {
    ensureIntel(a);
    key = String(key || "").trim().toLowerCase();
    if (!key) return;
    const hit = a.interests.find((x) => x.key === key);
    if (hit) { hit.count = (hit.count || 1) + 1; hit.lastAt = new Date().toISOString(); }
    else a.interests.push({ key, source, count: 1, lastAt: new Date().toISOString() });
  }

  // ---------------------------------------------------------------- launch watcher
  function launchRulesActive(a) {
    const l = a.launch;
    return l.enabled || l.minLiqSol != null || l.minLiqUsd != null || l.requireTwitter || l.requireTelegram || l.deployers.length || l.keywords.length;
  }

  function launchRulesText(a) {
    const l = a.launch;
    const parts = [];
    if (l.minLiqSol != null) parts.push("liquidity above " + l.minLiqSol + " SOL");
    if (l.minLiqUsd != null) parts.push("liquidity above " + usd(l.minLiqUsd));
    if (l.requireTwitter && l.requireTelegram) parts.push("has Twitter/X + Telegram");
    else if (l.requireTwitter) parts.push("has Twitter/X");
    else if (l.requireTelegram) parts.push("has Telegram");
    if (l.keywords.length) parts.push("name or description mentions " + l.keywords.map(themeLabel).join(" or "));
    if (l.deployers.length) parts.push("deployer is " + l.deployers.map(shortAddr).join(" or "));
    if (l.chains && l.chains !== "all") parts.push(chainName(l.chains) + " only");
    return parts.length ? parts.join(", ") : "no filters yet (every new token matches)";
  }

  function keywordHit(l, keywords) {
    if (!keywords.length) return true;
    const text = (l.name + " " + l.symbol + " " + l.description).toLowerCase();
    const themes = detectThemes(text);
    return keywords.some((k) => themes.includes(k) || text.includes(k));
  }

  /** Decide if a launch matches the agent's remembered rules. */
  function evaluateLaunch(a, l) {
    const r = a.launch;
    const reasons = [];
    const fails = [];
    const sol = price("solana");
    if (r.chains && r.chains !== "all" && l.chainId !== r.chains) fails.push("not on " + chainName(r.chains));
    if (r.minLiqSol != null) {
      if (l.liquidityUsd == null) fails.push("liquidity unknown");
      else if (sol == null) fails.push("SOL price not loaded, can't convert liquidity to SOL");
      else {
        const liqSol = l.liquidityUsd / sol;
        if (liqSol > r.minLiqSol) reasons.push("liquidity " + liqSol.toFixed(1) + " SOL is above " + r.minLiqSol + " SOL");
        else fails.push("liquidity " + liqSol.toFixed(1) + " SOL is not above " + r.minLiqSol + " SOL");
      }
    }
    if (r.minLiqUsd != null) {
      if (l.liquidityUsd == null) fails.push("liquidity unknown");
      else if (l.liquidityUsd > r.minLiqUsd) reasons.push("liquidity " + compact(l.liquidityUsd) + " is above " + compact(r.minLiqUsd));
      else fails.push("liquidity " + compact(l.liquidityUsd) + " is not above " + compact(r.minLiqUsd));
    }
    if (r.requireTwitter) { if (l.hasTwitter) reasons.push("has Twitter/X"); else fails.push("no Twitter/X link"); }
    if (r.requireTelegram) { if (l.hasTelegram) reasons.push("has Telegram"); else fails.push("no Telegram link"); }
    if (r.keywords.length) { if (keywordHit(l, r.keywords)) reasons.push("matches " + r.keywords.map(themeLabel).join("/")); else fails.push("doesn't match " + r.keywords.map(themeLabel).join("/")); }
    if (r.deployers.length) {
      if (!l.deployer) fails.push("deployer address not available from DexScreener");
      else if (r.deployers.some((d) => d.toLowerCase() === String(l.deployer).toLowerCase())) reasons.push("deployer " + shortAddr(l.deployer) + " is watched");
      else fails.push("deployer is not one you watch");
    }
    return { match: fails.length === 0, reason: fails.length ? "Skipped: " + fails.join("; ") : "Matched" + (reasons.length ? ": " + reasons.join(", ") : " (no filters set)") };
  }

  /** Re-check remembered launches after the rules change. */
  function reevaluateLaunches(a) {
    Object.values(a.launches).forEach((x) => {
      const ev = evaluateLaunch(a, x);
      if (x.status === "caught" && !ev.match) remember(a, "agent", "skip", (x.symbol || shortAddr(x.address)) + " no longer matches your updated launch rules. " + ev.reason);
      x.status = ev.match ? "caught" : "skipped";
      x.reason = ev.reason;
    });
  }

  function snapshotLaunch(l) {
    return { key: l.key, chainId: l.chainId, chain: l.chain, address: l.address, symbol: l.symbol, name: l.name, image: l.image, liquidityUsd: l.liquidityUsd, volume24h: l.volume24h, priceUsd: l.priceUsd, hasTwitter: l.hasTwitter, hasTelegram: l.hasTelegram, pairCreatedAt: l.pairCreatedAt, url: l.url, description: (l.description || "").slice(0, 300), deployer: l.deployer || null, manual: !!l.manual };
  }

  /** Run the Launch Watcher and trend checks for one agent on a list of launches. */
  function processLaunches(a, launches, { announce = true } = {}) {
    ensureIntel(a);
    if (a.status !== "active") return { matched: 0, skipped: 0, fresh: 0 };
    let matched = 0, skipped = 0, fresh = 0;
    const watch = launchRulesActive(a);
    launches.forEach((l) => {
      if (watch) {
        const prev = a.launches[l.key];
        const ev = evaluateLaunch(a, l);
        if (!prev) {
          fresh++;
          a.launches[l.key] = Object.assign(snapshotLaunch(l), { status: ev.match ? "caught" : "skipped", reason: ev.reason, seenAt: new Date().toISOString(), rules: launchRulesText(a) });
          if (ev.match) {
            matched++;
            remember(a, "agent", "launch", "Caught new token " + (l.symbol || shortAddr(l.address)) + " (" + l.chain + "). " + ev.reason + ".");
            pushActivity(a.id, a.name, "Launch", "Caught " + (l.symbol || shortAddr(l.address)) + ": " + ev.reason);
          } else skipped++;
        } else {
          // keep latest numbers; re-check skipped ones in case liquidity or socials changed
          Object.assign(prev, snapshotLaunch(l), { manual: prev.manual });
          if (prev.status === "skipped" && ev.match) {
            prev.status = "caught"; prev.reason = ev.reason + " (on a later check)"; prev.seenAt = new Date().toISOString();
            matched++;
            remember(a, "agent", "launch", "Caught new token " + (l.symbol || shortAddr(l.address)) + " (" + l.chain + ") on a later check. " + ev.reason + ".");
          }
        }
      }
      checkTrendMatch(a, l, announce);
    });
    // cap memory of launches
    const keys = Object.keys(a.launches);
    if (keys.length > 300) keys.sort((x, y) => new Date(a.launches[x].seenAt) - new Date(a.launches[y].seenAt)).slice(0, keys.length - 300).forEach((k) => delete a.launches[k]);
    a.launchLastScan = new Date().toISOString();
    if (matched && announce) notify(a.name, matched + " new token" + (matched > 1 ? "s" : "") + " matched your launch rules.");
    return { matched, skipped, fresh };
  }

  // ---------------------------------------------------------------- trends
  function trendSources() {
    const out = [];
    (state.launches || []).forEach((l) => out.push({ key: l.key, symbol: l.symbol, name: l.name, text: l.name + " " + l.symbol + " " + l.description, chain: l.chain, change24h: l.change24h, volume24h: l.volume24h, kind: "new", address: l.address, image: l.image }));
    (state.topMemes || []).forEach((m) => {
      const q = M.getQuote(m.id) || {};
      out.push({ key: m.id, symbol: m.symbol, name: m.name, text: m.name + " " + m.symbol, chain: m.chain, change24h: q.change24h, volume24h: q.volume24h, kind: "meme" });
    });
    return out;
  }

  function computeTrends() {
    const src = trendSources();
    const map = new Map();
    const bump = (key, label, s) => {
      if (!map.has(key)) map.set(key, { key, label, count: 0, newCount: 0, changeSum: 0, changeN: 0, examples: [] });
      const t = map.get(key);
      t.count++;
      if (s.kind === "new") t.newCount++;
      if (s.change24h != null) { t.changeSum += Number(s.change24h); t.changeN++; }
      if (t.examples.length < 4 && s.symbol) t.examples.push(s.symbol);
    };
    src.forEach((s) => detectThemes(s.text).forEach((k) => bump(k, themeLabel(k), s)));
    // recurring plain words in new-token names and descriptions
    const wordCount = new Map();
    src.filter((s) => s.kind === "new").forEach((s) => {
      new Set(themeWords(s.text).filter((w) => w.length >= 4 && !STOP.has(w) && !/^[0-9.]+$/.test(w))).forEach((w) => {
        if (!wordCount.has(w)) wordCount.set(w, []);
        wordCount.get(w).push(s);
      });
    });
    wordCount.forEach((list, w) => {
      if (list.length >= 2 && !THEMES.some((th) => th.words.includes(w))) list.forEach((s) => bump(w, w, s));
    });
    return [...map.values()].map((t) => Object.assign(t, { avgChange: t.changeN ? t.changeSum / t.changeN : null }))
      .sort((a, b) => b.count - a.count || (b.avgChange || 0) - (a.avgChange || 0));
  }

  function interestKeys(a) {
    ensureIntel(a);
    return [...new Set([...a.interests.map((x) => x.key), ...a.pinnedTrends])];
  }

  function tokenMatchesInterest(a, text, symbol) {
    const keys = interestKeys(a);
    if (!keys.length) return [];
    const low = String(text || "").toLowerCase();
    const themes = detectThemes(low);
    const hits = keys.filter((k) => themes.includes(k) || low.includes(k) || (symbol && String(symbol).toLowerCase() === k));
    // similar to previously analyzed coins by name
    return hits;
  }

  function checkTrendMatch(a, l, announce) {
    const hits = tokenMatchesInterest(a, l.name + " " + l.symbol + " " + l.description, l.symbol);
    if (!hits.length) return;
    if (a.trendAlerts.some((x) => x.key === l.key)) return;
    const alert = { id: uid("ta"), key: l.key, time: new Date().toISOString(), symbol: l.symbol, name: l.name, chain: l.chain, address: l.address, image: l.image, interests: hits, liquidityUsd: l.liquidityUsd, reason: "New token matches your interest: " + hits.map(themeLabel).join(", ") };
    a.trendAlerts.unshift(alert);
    if (a.trendAlerts.length > 60) a.trendAlerts.length = 60;
    remember(a, "agent", "trend", "Trend alert: " + (l.symbol || shortAddr(l.address)) + " (" + l.chain + "). " + alert.reason + ".");
    pushActivity(a.id, a.name, "Trend", alert.reason + " — " + (l.symbol || shortAddr(l.address)));
    if (announce) notify(a.name, alert.reason + ": " + (l.symbol || ""));
  }

  let intelRunning = false;
  async function scanIntel({ announce = true } = {}) {
    if (intelRunning) return null;
    intelRunning = true;
    try {
      const res = await Intel.latestLaunches();
      state.launchesOk = res.ok;
      state.launchesTried = true;
      if (res.ok) state.launches = res.launches;
      else if (!state.launches) state.launches = [];
      if (state.topMemes == null) { try { state.topMemes = await M.topMemes(40); } catch { state.topMemes = []; } }
      if (state.wallet && res.ok) {
        state.data.agents.forEach((a) => processLaunches(a, state.launches, { announce }));
        saveWalletState();
      }
      return res;
    } finally { intelRunning = false; }
  }

  // ---------------------------------------------------------------- CA analysis
  function verdictFor(t) {
    const notes = [];
    let risk = 0;
    if (t.liquidityUsd == null) notes.push("Liquidity unknown.");
    else if (t.liquidityUsd < 10000) { notes.push("Very low liquidity (" + compact(t.liquidityUsd) + "): price is easy to move and hard to sell."); risk += 2; }
    else if (t.liquidityUsd < 100000) { notes.push("Moderate liquidity (" + compact(t.liquidityUsd) + ")."); risk += 1; }
    else notes.push("Good liquidity (" + compact(t.liquidityUsd) + ").");
    if (t.pairCreatedAt) {
      const days = (Date.now() - t.pairCreatedAt) / 864e5;
      if (days < 2) { notes.push("Very new pair (" + (days < 1 ? Math.round(days * 24) + " hours" : days.toFixed(1) + " days") + " old)."); risk += 2; }
      else if (days < 14) { notes.push("Young pair (" + Math.round(days) + " days old)."); risk += 1; }
      else notes.push("Pair is " + Math.round(days) + " days old.");
    }
    const socials = [t.hasTwitter ? "Twitter/X" : "", t.hasTelegram ? "Telegram" : "", t.hasWebsite ? "website" : ""].filter(Boolean);
    if (!socials.length) { notes.push("No social links listed on DexScreener."); risk += 1; }
    else notes.push("Socials listed: " + socials.join(", ") + ".");
    if (t.change24h != null && Math.abs(t.change24h) > 50) { notes.push("Big 24h move (" + pct(t.change24h) + ")."); risk += 1; }
    const level = risk >= 4 ? "High risk" : risk >= 2 ? "Medium risk" : "Lower risk";
    return { level, notes };
  }

  function similarTokens(a, t) {
    const themes = detectThemes(t.name + " " + t.symbol + " " + (t.description || ""));
    const nameWords = new Set(themeWords(t.name + " " + t.symbol).filter((w) => w.length >= 3 && !STOP.has(w)));
    const cands = [];
    const add = (c) => { if (c.symbol && String(c.symbol).toUpperCase() !== String(t.symbol).toUpperCase()) cands.push(c); };
    M.BUILTIN.forEach((b) => add({ symbol: b.symbol, name: b.name, chain: b.chain, source: "Built-in list", text: b.name + " " + b.symbol }));
    (state.topMemes || []).forEach((m) => add({ symbol: m.symbol, name: m.name, chain: m.chain, source: "Top memecoins", text: m.name + " " + m.symbol }));
    (state.launches || []).forEach((l) => add({ symbol: l.symbol, name: l.name, chain: l.chain, source: "New tokens", text: l.name + " " + l.symbol + " " + l.description }));
    a.analyzed.forEach((x) => { if (x.address.toLowerCase() !== t.address.toLowerCase()) add({ symbol: x.symbol, name: x.name, chain: x.chain, source: "Analyzed before", text: x.name + " " + x.symbol + " " + (x.description || ""), address: x.address }); });
    const scored = [];
    const seen = new Set();
    cands.forEach((c) => {
      const k = String(c.symbol).toUpperCase();
      if (seen.has(k)) return;
      seen.add(k);
      const ct = detectThemes(c.text);
      const shared = ct.filter((x) => themes.includes(x));
      const cw = themeWords(c.text);
      const nameHit = cw.some((w) => nameWords.has(w));
      let score = shared.length * 2 + (nameHit ? 3 : 0) + (c.chain === t.chain ? 0.5 : 0);
      if (score <= 0.5) return;
      const why = [shared.length ? "same theme: " + shared.map(themeLabel).join(", ") : "", nameHit ? "similar name" : "", c.chain === t.chain ? "same chain" : ""].filter(Boolean).join(", ");
      scored.push(Object.assign({}, c, { score, why }));
    });
    return scored.sort((x, y) => y.score - x.score).slice(0, 6);
  }

  function cleanTicker(sym) { return noEmoji(sym).replace(/^\$+/, "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10); }
  function copyOf(t) {
    const name = noEmoji(t.name || "").trim();
    const symbol = cleanTicker(t.symbol || name) || "COIN";
    const description = noEmoji(t.description || "").trim() || ("$" + symbol + ": a community memecoin on " + (t.chain || "Solana") + ", inspired by " + (name || symbol) + ". Same spirit, fresh launch.");
    return { source: "ca", address: t.address, name: name || symbol, symbol, image: t.image || null, description, links: t.links || [], chain: t.chain, liquidityUsd: t.liquidityUsd };
  }

  async function analyzeCA(a, address) {
    ensureIntel(a);
    const addr = String(address || "").trim();
    if (!Intel.isAddress(addr)) return { ok: false, message: "That doesn't look like a contract address. Paste a Solana address or an 0x… address." };
    const t = await Intel.lookupToken(addr);
    if (!t) return { ok: false, message: "Couldn't load data from DexScreener right now. Try again in a moment." };
    if (!t.found) return { ok: false, message: "DexScreener has no trading pairs for " + shortAddr(addr) + ". Check the address." };
    const verdict = verdictFor(t);
    const entry = Object.assign({}, t, { verdict, analyzedAt: new Date().toISOString(), themes: detectThemes(t.name + " " + t.symbol + " " + (t.description || "")) });
    a.analyzed = a.analyzed.filter((x) => x.address.toLowerCase() !== addr.toLowerCase());
    a.analyzed.unshift(entry);
    if (a.analyzed.length > 50) a.analyzed.length = 50;
    entry.themes.forEach((k) => addInterest(a, k, "analyzed"));
    // Copy / Vamp is filled in automatically from the pasted coin: picture, name, ticker, description, socials.
    a._vamp = copyOf(entry);
    a._vampLaunch = null;
    a._launchState = null;
    remember(a, "agent", "analysis", "Analyzed " + (t.symbol || shortAddr(addr)) + " (" + t.name + ", " + t.chain + "): " + verdict.level + ". " + verdict.notes.join(" "));
    pushActivity(a.id, a.name, "Analysis", "Analyzed " + (t.symbol || shortAddr(addr)) + ": " + verdict.level);
    return { ok: true, entry };
  }


  // ---------------------------------------------------------------- memory & intelligence UI
  function currentTab(a) {
    const r = parseRoute(global.location.hash);
    const t0 = r.tab || "chat";
    const t = TAB_ALIAS[t0] || t0;
    return COCKPIT_TABS.some(([k]) => k === t) ? t : "chat";
  }
  function goTab(a, tab) {
    a._tab = tab;
    const h = "#agent/" + encodeURIComponent(a.id) + (tab === "chat" ? "" : "/" + (TAB_SLUG[tab] || tab));
    navigate(h);
  }

  function tokenImg(src, label, cls) {
    const letter = esc(String(label || "?").slice(0, 1).toUpperCase());
    if (!src) return '<span class="tok-img tok-fallback ' + (cls || "") + '" aria-hidden="true">' + letter + '</span>';
    return '<img class="tok-img ' + (cls || "") + '" src="' + esc(src) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-letter="' + letter + '">';
  }

  function ageText(ms) {
    if (!ms) return "–";
    const h = (Date.now() - ms) / 36e5;
    if (h < 0) return "–";
    return h < 1 ? Math.round(h * 60) + " min" : h < 48 ? h.toFixed(1) + " h" : Math.round(h / 24) + " d";
  }
  function liqSolText(liqUsd) {
    const sol = price("solana");
    if (liqUsd == null || sol == null) return "";
    return " (" + (liqUsd / sol).toFixed(1) + " SOL)";
  }
  function linksHtml(links) {
    if (!links || !links.length) return '<span class="muted">No links listed</span>';
    const names = { twitter: "Twitter/X", telegram: "Telegram", website: "Website", discord: "Discord", tiktok: "TikTok", instagram: "Instagram", docs: "Docs" };
    return '<span class="link-chips">' + links.map((l) => '<a class="chip" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(names[l.kind] || l.label || "Link") + '</a>').join("") + '</span>';
  }

  function memoryStats(a) {
    ensureIntel(a);
    const caught = Object.values(a.launches).filter((x) => x.status === "caught").length;
    return {
      rules: a.memories.length,
      analyzed: a.analyzed.length,
      trends: interestKeys(a).length,
      rugchecks: a.rugchecks.length,
      caught
    };
  }

  function historyHtml(a, limit) {
    ensureIntel(a);
    if (!a.history.length) return '<p class="field-hint">Nothing yet. Tell the agent something above, and everything you say and everything it does will be listed here.</p>';
    const items = a.history.slice().reverse().slice(0, limit || 60);
    return '<ol class="history">' + items.map((h) => '<li class="history-item ' + (h.who === "you" ? "from-you" : "from-agent") + '">' +
      '<div class="history-head"><span class="who">' + (h.who === "you" ? "You" : "Agent") + '</span><span class="tag">' + esc(kindName(h.kind)) + '</span><span class="time">' + esc(formatTime(h.time)) + '</span></div>' +
      '<p>' + esc(h.text) + '</p></li>').join("") + '</ol>' +
      (a.history.length > (limit || 60) ? '<p class="field-hint">Showing the latest ' + (limit || 60) + ' of ' + a.history.length + '.</p>' : "");
  }
  function kindName(k) {
    return { instruction: "You said", reply: "Reply", launch: "Launch", skip: "Skip", analysis: "Analysis", trend: "Trend", trade: "Trade", vamp: "Copy", launch_handoff: "Launch hand-off", rugcheck: "Rugcheck", signal: "Signal", rule: "Rule" }[k] || k;
  }

  function listenBar(a) {
    return '<section class="holo holo-wide listen-hub" id="listen-hub"><div class="holo-head"><h2>Tell ' + esc(a.name) + '</h2><span class="tag">' + a.memories.length + ' saved</span></div>' +
      '<p class="listen-lead">Plain words. It remembers and applies it everywhere.</p>' +
      '<form class="listen-form" data-listen-form><label class="sr-only" for="listen-text">Tell the agent what to do</label>' +
        '<textarea class="textarea listen-input" id="listen-text" name="text" rows="2" required placeholder="e.g. alert me on new tokens with >50 SOL liquidity"></textarea>' +
        '<button type="submit" class="btn btn-primary">Tell agent</button></form>' +
      '<div class="listen-examples">' + ["alert me on new tokens with >50 SOL liquidity", "is DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 safe?", "track AI and cat memecoins", "buy $50 of BONK if it drops below $0.00002"].map((x) => '<button type="button" class="chip chip-btn" data-listen-example="' + esc(x) + '">' + esc(x.length > 46 ? x.slice(0, 44) + "…" : x) + '</button>').join("") +
        '<span class="chip chip-muted">or paste a contract address</span></div>' +
      (a._lastReply ? '<p class="listen-reply" role="status"><strong>Agent:</strong> ' + esc(a._lastReply) + '</p>' : "") +
      '</section>';
  }

  function rulesListHtml(a) {
    if (!a.memories.length) return '<p class="field-hint">Nothing saved yet.</p>';
    return '<ul class="list">' + a.memories.map((m) => {
      const understood = m.understood != null ? m.understood : (m.rule ? ruleSummary(m.rule) : "");
      return '<li class="list-item"><div class="list-item-head"><span class="tag">' + (understood ? "Rule" : "Note") + '</span><span style="display:flex;gap:8px;align-items:center;"><span class="time">' + esc(formatTime(m.createdAt)) + '</span><button type="button" class="mini-btn" data-delete-memory="' + esc(m.id) + '">Forget</button></span></div>' +
        '<p>' + esc(m.text) + '</p>' + (understood ? '<p class="rule-understood">Understood: ' + esc(understood) + '</p>' : '<p class="rule-understood is-muted">Saved as a note.</p>') + '</li>';
    }).join("") + '</ul>';
  }

  function overviewTab(a) {
    const st = memoryStats(a);
    const trader = a.kind === "meme" || a.kind === "rebalance";
    return '<div class="cockpit-grid">' +
      listenBar(a) +
      '<section class="holo holo-core">' + hudCore(a) +
        '<div class="hud-stats">' +
          '<div><span>Rules</span><strong>' + st.rules + '</strong></div>' +
          '<div><span>CAs analyzed</span><strong>' + st.analyzed + '</strong></div>' +
          '<div><span>Rugchecks</span><strong>' + st.rugchecks + '</strong></div>' +
          '<div><span>Launches caught</span><strong>' + st.caught + '</strong></div>' +
        '</div>' +
        (trader ? '<p class="field-hint cockpit-status">' + (isRealWallet() ? (state.portfolio && state.portfolio.ok ? 'Wallet on-chain: ' + usd(walletTotal()) + ' · ' : '') + '<a class="link" href="#agent/' + encodeURIComponent(a.id) + '/trading">Open Trading &amp; Risk ' + ICON.right + '</a>' : 'Connect Phantom or Solflare to trade with signed swaps.') + '</p>' : '<p class="field-hint cockpit-status">No funds needed: this agent only reads public on-chain data.</p>') +
      '</section>' +
      '<section class="holo"><div class="holo-head"><h2>What I remember</h2><span class="tag">' + a.memories.length + '</span></div>' + rulesListHtml(a) + '</section>' +
      (a.rugchecks.length ? '<section class="holo"><div class="holo-head"><h2>Rugcheck history</h2><span class="tag">' + a.rugchecks.length + '</span></div>' + rugHistoryHtml(a, 5) + '</section>' : '') +
      '<section class="holo holo-wide"><div class="holo-head"><h2>History</h2></div>' + historyHtml(a, 60) + '</section>' +
      '<section class="holo holo-wallet holo-wide"><div class="holo-head"><h2>Memory fingerprint</h2></div>' +
        '<div class="addr-row"><span class="addr-text mono">' + esc(stateHash(a)) + '</span></div>' +

      '</section>' +
    '</div>';
  }

  function launchRow(l, extra) {
    return '<div class="launch-row">' + tokenImg(l.image, l.symbol || l.name) +
      '<div class="launch-main"><div class="launch-title"><strong>' + esc(l.symbol || shortAddr(l.address)) + '</strong> <small class="muted">' + esc(l.name || "") + '</small> <span class="tag">' + esc(l.chain) + '</span>' + (l.manual ? ' <span class="tag">Manual test</span>' : "") + '</div>' +
      '<div class="launch-meta">Liquidity ' + compact(l.liquidityUsd) + esc(liqSolText(l.liquidityUsd)) + ' · Volume 24h ' + compact(l.volume24h) + ' · Age ' + ageText(l.pairCreatedAt) + ' · ' + (l.hasTwitter ? '<span class="soc-ok">' + ICON.check + 'Twitter/X</span>' : '<span class="soc-no">no Twitter/X</span>') + ' · ' + (l.hasTelegram ? '<span class="soc-ok">' + ICON.check + 'Telegram</span>' : '<span class="soc-no">no Telegram</span>') + '</div>' +
      (extra || "") +
      '<div class="launch-meta mono">' + esc(l.address) + '</div></div>' +
      '<div class="launch-actions">' + (l.url && !l.manual ? '<a class="mini-btn" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">DexScreener</a>' : "") +
      '<button type="button" class="mini-btn" data-analyze-ca="' + esc(l.address) + '">Analyze</button></div></div>';
  }

  function launchesTab(a) {
    const l = a.launch;
    const all = Object.values(a.launches).sort((x, y) => new Date(y.seenAt) - new Date(x.seenAt));
    const caught = all.filter((x) => x.status === "caught");
    const skipped = all.filter((x) => x.status === "skipped");
    const filter = a._launchFilter || "caught";
    const shown = filter === "caught" ? caught : filter === "skipped" ? skipped : all;
    const feed = state.launchesOk === false ? '<p class="field-hint">Couldn\'t load new tokens from DexScreener right now. The watcher will try again every minute while the page is open.</p>'
      : state.launches == null ? '<p class="field-hint">Loading new tokens…</p>'
      : !launchRulesActive(a) ? '<p class="field-hint">The watcher is off. Tell the agent a launch rule, for example "alert me on new tokens with >50 SOL liquidity", or turn it on below.</p>'
      : caught.length ? caught.slice(0, 12).map((x) => launchRow(x, '<p class="rule-understood">' + esc(x.reason) + '</p>')).join("")
      : '<p class="field-hint">No new tokens match your rules yet. Checked ' + state.launches.length + ' recent tokens.</p>';
    return '<div class="cockpit-grid">' +
      '<section class="holo"><div class="holo-head"><h2>Watcher rules</h2><span class="tag">' + (launchRulesActive(a) ? "On" : "Off") + '</span></div>' +
        '<p class="field-hint hint-soft" style="margin-top:0;">' + esc(launchRulesText(a)) + '</p>' +
        '<form class="form-stack compact-form" data-launch-form>' +
          '<label class="check-row"><input type="checkbox" name="enabled" ' + (l.enabled ? "checked" : "") + '> Watch new token launches</label>' +
          '<div class="form-row"><div class="field"><label for="lw-sol">Minimum liquidity (SOL)</label><input class="input" id="lw-sol" name="sol" type="number" step="any" min="0" value="' + esc(l.minLiqSol ?? "") + '" placeholder="e.g. 50"></div>' +
          '<div class="field"><label for="lw-usd">Minimum liquidity ($)</label><input class="input" id="lw-usd" name="usd" type="number" step="any" min="0" value="' + esc(l.minLiqUsd ?? "") + '" placeholder="optional"></div></div>' +
          '<label class="check-row"><input type="checkbox" name="twitter" ' + (l.requireTwitter ? "checked" : "") + '> Must have Twitter/X</label>' +
          '<label class="check-row"><input type="checkbox" name="telegram" ' + (l.requireTelegram ? "checked" : "") + '> Must have Telegram</label>' +
          '<div class="field"><label for="lw-chains">Chain</label><select class="select" id="lw-chains" name="chains" data-chain-select>' + CHAIN_OPTIONS.map(([v, n]) => '<option value="' + v + '"' + ((l.chains || "all") === v ? " selected" : "") + '>' + n + '</option>').join("") + '</select></div>' +
          '<div class="field"><label for="lw-keywords">Keywords or themes (comma separated)</label><input class="input" id="lw-keywords" name="keywords" value="' + esc(l.keywords.join(", ")) + '" placeholder="e.g. ai, cat"></div>' +
          '<div class="field"><label for="lw-deployer">Watch a deployer address</label><div class="inline-setting"><input class="input" id="lw-deployer" name="deployer" placeholder="Paste deployer address" style="flex:1 1 160px;"><button class="mini-btn" type="button" data-add-deployer>Add</button></div>' +
            (l.deployers.length ? '<div class="link-chips" style="margin-top:6px;">' + l.deployers.map((d) => '<span class="chip">' + esc(shortAddr(d)) + ' <button type="button" class="chip-x" data-del-deployer="' + esc(d) + '" aria-label="Remove deployer">×</button></span>').join("") + '</div>' : "") +
            '<span class="field-hint">Checked on test launches below.</span></div>' +
          '<button type="submit" class="btn btn-secondary">Save watcher rules</button>' +
        '</form>' +
      '</section>' +
      '<section class="holo"><div class="holo-head"><h2>Matched launches</h2><button type="button" class="mini-btn" data-scan-launches>Scan now</button></div>' +
        '' + (a.launchLastScan ? '<p class="field-hint hint-soft" style="margin-top:0;">Last scan ' + esc(formatTime(a.launchLastScan)) + '</p>' : '') + '' +
        '<div class="launch-list">' + feed + '</div>' +
      '</section>' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Caught &amp; skipped</h2><span class="tag">' + caught.length + ' caught · ' + skipped.length + ' skipped</span></div>' +
        '<div class="seg" role="tablist"><button type="button" class="seg-btn ' + (filter === "caught" ? "is-active" : "") + '" data-launch-filter="caught">Caught (' + caught.length + ')</button><button type="button" class="seg-btn ' + (filter === "skipped" ? "is-active" : "") + '" data-launch-filter="skipped">Skipped (' + skipped.length + ')</button><button type="button" class="seg-btn ' + (filter === "all" ? "is-active" : "") + '" data-launch-filter="all">All (' + all.length + ')</button></div>' +
        '<div class="launch-list">' + (shown.length ? shown.slice(0, 40).map((x) => launchRow(x, '<p class="' + (x.status === "caught" ? "rule-understood" : "rule-understood is-muted") + '">' + (x.status === "caught" ? "Caught · " : "Skipped · ") + esc(x.reason.replace(/^Skipped: /, "")) + ' · ' + esc(formatTime(x.seenAt)) + '</p>')).join("") : '<p class="field-hint">Nothing here yet.</p>') + '</div>' +
        '<details class="manual-test"><summary>Test a launch by hand</summary>' +
          '<form class="form-stack compact-form" data-manual-launch>' +
            '<div class="form-row"><div class="field"><label for="ml-name">Token name or ticker</label><input class="input" id="ml-name" name="name" required placeholder="e.g. TESTCAT"></div>' +
            '<div class="field"><label for="ml-liq">Liquidity (SOL)</label><input class="input" id="ml-liq" name="liq" type="number" step="any" min="0" placeholder="e.g. 80"></div></div>' +
            '<div class="field"><label for="ml-deployer">Deployer address (optional)</label><input class="input" id="ml-deployer" name="deployer"></div>' +
            '<label class="check-row"><input type="checkbox" name="twitter"> Has Twitter/X</label><label class="check-row"><input type="checkbox" name="telegram"> Has Telegram</label>' +
            '<button type="submit" class="btn btn-secondary">Check this test launch</button>' +
          '</form></details>' +
      '</section>' +
    '</div>';
  }

  function analysisHtml(a) {
    const t = a._analysis || a.analyzed[0];
    if (a._analysisError) return '<p class="modal-error">' + esc(a._analysisError) + '</p>';
    if (!t) return '';
    const v = t.verdict || verdictFor(t);
    const sim = similarTokens(a, t);
    const metric = (label, value) => '<div><span>' + label + '</span><strong>' + value + '</strong></div>';
    return '<div class="analysis">' +
      '<div class="analysis-head">' + tokenImg(t.image, t.symbol, "tok-img-lg") +
        '<div><h3>' + esc(t.name) + ' <span class="muted">' + esc(t.symbol) + '</span></h3>' +
        '<div class="launch-meta">' + esc(t.chain) + ' · ' + esc(t.dex || "") + ' · ' + esc(t.pairCount) + ' pair' + (t.pairCount === 1 ? "" : "s") + '</div>' +
        '<div class="launch-meta mono">' + esc(t.address) + '</div></div>' +
        '<span class="tag ' + (v.level === "High risk" ? "tag-warn" : "") + '">' + esc(v.level) + '</span></div>' +
      (t.description ? '<p class="analysis-desc">' + esc(t.description) + '</p>' : "") +
      '<div class="metric-grid">' +
        metric("Price", t.priceUsd != null ? usd(t.priceUsd) : "–") +
        metric("Liquidity", compact(t.liquidityUsd) + esc(liqSolText(t.liquidityUsd))) +
        metric("Volume 24h", compact(t.volume24h)) +
        metric("Market cap", compact(t.marketCap)) +
        metric("FDV", compact(t.fdv)) +
        metric("Change 24h", '<span class="' + pctClass(t.change24h) + '">' + pct(t.change24h) + '</span>') +
        metric("Pair age", ageText(t.pairCreatedAt)) +
        metric("Holders &amp; safety", '<button type="button" class="mini-btn" data-goto-rug="' + esc(t.address) + '"' + (Intel.isAddress(t.address) === "solana" ? "" : " disabled") + '>Run Rugcheck ' + ICON.right + '</button>') +
      '</div>' +
      '<p class="field-hint">Socials: ' + linksHtml(t.links) + '</p>' +
      '<ul class="plain-steps risk-notes">' + v.notes.map((n) => '<li>' + esc(n) + '</li>').join("") + '</ul>' +
      (t.url ? '<p class="field-hint"><a href="' + esc(t.url) + '" target="_blank" rel="noopener noreferrer">Open on DexScreener</a></p>' : "") +
      '<div class="similar"><h4>Similar past tokens</h4>' + (sim.length ? '<ul class="list">' + sim.map((s) => '<li class="list-item"><strong>' + esc(s.symbol) + '</strong> <small class="muted">' + esc(s.name) + ' · ' + esc(s.chain || "") + ' · ' + esc(s.source) + '</small><p class="rule-understood is-muted">' + esc(s.why) + '</p></li>').join("") + '</ul>' : '<p class="field-hint">No similar tokens found by name, theme or chain.</p>') + '</div>' +
    '</div>';
  }

  const LAUNCH_STEPS = [["upload", "Uploading metadata"], ["build", "Building transaction"], ["approve", "Approve in wallet"], ["live", "Live on Pump.fun"]];
  function linkOf(v, kind) { const l = (v.links || []).find((x) => x.kind === kind); return l ? l.url : ""; }
  function launchStatusHtml(st) {
    if (!st) return "";
    const idx = LAUNCH_STEPS.findIndex(([k]) => k === st.step);
    return '<ol class="launch-progress" data-launch-progress>' + LAUNCH_STEPS.map(([k, label], i) => {
      const cls = st.error && i === idx ? "is-error" : i < idx || st.step === "live" ? "is-done" : i === idx ? "is-active" : "";
      return '<li class="' + cls + '"><span>' + (i < idx || st.step === "live" ? ICON.check : i + 1) + '</span>' + label + '</li>';
    }).join("") + '</ol>' +
      (st.error ? '<p class="modal-error">' + esc(st.error) + '</p>' : '') +
      (st.step === "live" && st.mint ? '<div class="success-box launch-done"><strong>Live on Pump.fun.</strong> <a class="link" href="https://pump.fun/coin/' + esc(st.mint) + '" target="_blank" rel="noopener noreferrer">View coin ' + ICON.ext + '</a> · <a class="link" href="https://solscan.io/tx/' + esc(st.signature) + '" target="_blank" rel="noopener noreferrer">Solscan transaction ' + ICON.ext + '</a><div class="mono small">Mint ' + esc(st.mint) + '</div><button type="button" class="mini-btn" data-goto-rug="' + esc(st.mint) + '">Rugcheck it</button></div>' : '');
  }

  function vampHtml(a) {
    const v = a._vamp;
    if (!v) return '<section class="holo holo-wide vamp-card" id="vamp-card"><div class="holo-head"><h2>Coin launcher</h2><span class="tag tag-soft">Pump.fun</span></div><p class="field-hint">Paste a CA above or pick a trend to fill this in.</p></section>';
    const fromTrend = v.source === "trend";
    const st = a._launchState;
    const busy = st && !st.error && st.step !== "live";
    const canSign = Adapter.canSignSolana(state.wallet);
    const jwt = Adapter.getPinataJwt();
    return '<section class="holo holo-wide vamp-card" id="vamp-card">' +
      '<div class="holo-head"><h2>Coin launcher · Pump.fun</h2><span class="tag">' + (fromTrend ? 'From ' + esc((v.trendLabel || "trend").toLowerCase()) + ' · ' + esc(v.trendSource || "") : 'Copied from ' + esc(shortAddr(v.address))) + '</span></div>' +
      '<div class="vamp-edit">' +
        '<div class="vamp-logo">' + tokenImg(v.image, v.symbol, "tok-img-xl") +
          '<label class="mini-btn upload-btn">Upload my own<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-vamp-upload hidden></label></div>' +
        '<div class="form-stack compact-form" style="flex:1;min-width:0;">' +
          '<div class="form-row"><div class="field"><label for="vamp-name">Name</label><input class="input" id="vamp-name" data-vamp-field="name" maxlength="32" value="' + esc(v.name) + '"></div>' +
          '<div class="field"><label for="vamp-symbol">Ticker</label><input class="input" id="vamp-symbol" data-vamp-field="symbol" maxlength="10" value="' + esc(v.symbol) + '"></div></div>' +
          '<div class="field"><label for="vamp-desc">Description</label><textarea class="textarea" id="vamp-desc" rows="3" data-vamp-field="description" placeholder="Add a short description or narrative hook.">' + esc(v.description || "") + '</textarea></div>' +
          '<details class="vamp-socials"' + (linkOf(v, "twitter") || linkOf(v, "telegram") ? " open" : "") + '><summary>Socials (optional)</summary><div class="form-row form-row-3">' +
            '<div class="field"><label for="vamp-tw">X / Twitter</label><input class="input" id="vamp-tw" data-vamp-link="twitter" value="' + esc(linkOf(v, "twitter")) + '" placeholder="https://x.com/…"></div>' +
            '<div class="field"><label for="vamp-tg">Telegram</label><input class="input" id="vamp-tg" data-vamp-link="telegram" value="' + esc(linkOf(v, "telegram")) + '" placeholder="https://t.me/…"></div>' +
            '<div class="field"><label for="vamp-web">Website</label><input class="input" id="vamp-web" data-vamp-link="website" value="' + esc(linkOf(v, "website")) + '" placeholder="https://…"></div></div></details>' +
          '<div class="form-row"><div class="field"><label for="vamp-buy">Initial dev buy (SOL)</label><input class="input" id="vamp-buy" data-vamp-field="devBuy" type="number" min="0" step="0.01" value="' + esc(v.devBuy != null ? v.devBuy : 0) + '" placeholder="0"><span class="field-hint">0 = no buy</span></div>' +
          '<div class="field"><label>Network</label><div class="net-pill"><span class="sdot sdot-ok"></span>Solana mainnet · Pump.fun bonding curve</div></div></div>' +
        '</div></div>' +
      '<details class="ipfs-key"' + (jwt ? "" : " open") + '><summary>IPFS key for token metadata ' + (jwt ? '<span class="tag">Saved</span>' : '<span class="tag tag-warn">Needed once</span>') + '</summary>' +
        '<p class="field-hint">Free key from <a class="link" href="https://app.pinata.cloud/developers/api-keys" target="_blank" rel="noopener noreferrer">app.pinata.cloud</a>. Saved in this browser.</p>' +
        '<form class="inline-setting" data-pinata-form><input class="input" name="jwt" type="password" autocomplete="off" spellcheck="false" placeholder="Paste Pinata JWT (eyJ…)" value="' + (jwt ? "••••••••••••" : "") + '" aria-label="Pinata JWT" style="flex:1 1 240px;"><button class="mini-btn" type="submit">Save key</button>' + (jwt ? '<button class="mini-btn" type="button" data-pinata-clear>Remove</button>' : '') + '</form></details>' +
      '<div class="vamp-actions">' +
        '<button type="button" class="btn btn-primary btn-launch-sol" data-launch-onsite' + (busy ? " disabled" : "") + '>' + (busy ? "Launching…" : "Launch Token on Solana (Pump.fun)") + '</button>' +
        '<button type="button" class="mini-btn" data-download-logo>Download logo</button>' +
        '<button type="button" class="mini-btn" data-copy-vamp>Copy metadata</button>' +
      '</div>' +
      '<div data-launch-status>' + launchStatusHtml(st) + '</div>' +
      '<p class="fee-line">Network fee about 0.02 SOL · Platform fee: ' + Adapter.feeLabel() + ' of the dev buy</p>' +
      (a.launchesMade.length ? '<details class="manual-test"><summary>Your launches (' + a.launchesMade.length + ')</summary><ul class="list">' + a.launchesMade.map((x) => '<li class="list-item"><div class="list-item-head"><strong>' + esc(x.name) + ' <small class="muted">' + esc(x.symbol) + '</small></strong><span class="time">' + esc(formatTime(x.time)) + '</span></div><p class="rule-understood is-muted">' + esc(x.padName || "Pump.fun") + (x.mint ? ' · <a class="link mono" href="https://pump.fun/coin/' + esc(x.mint) + '" target="_blank" rel="noopener noreferrer">' + esc(shortAddr(x.mint)) + '</a>' : ' · hand-off opened') + '</p></li>').join("") + '</ul></details>' : '') +
    '</section>';
  }

  function trendPickerHtml(a) {
    const r = state.radar;
    if (!r) return '<p class="field-hint scan-pulse">Scanning live news &amp; social trend feeds…</p>';
    if (!r.items.length) return '<p class="field-hint">Couldn\'t load live trend feeds right now. Try Rescan in a moment.</p>';
    return '<div class="radar-grid radar-grid--compact">' + r.items.slice(0, 6).map((t, i) => radarCard(t, i, a)).join("") + '</div>';
  }

  function analyzerTab(a) {
    const mode = a._launchMode || "ca";
    return '<div class="cockpit-grid">' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Analyze &amp; vamp a coin</h2></div>' +
        '<div class="seg" role="tablist" aria-label="Launch source"><button type="button" class="seg-btn ' + (mode === "ca" ? "is-active" : "") + '" data-launch-mode="ca">Paste a CA</button><button type="button" class="seg-btn ' + (mode === "trend" ? "is-active" : "") + '" data-launch-mode="trend">From a trend</button></div>' +
        (mode === "ca"
          ? '<form class="listen-form" data-ca-form style="margin-top:12px;"><label class="sr-only" for="ca-input">Contract address</label><input class="input" id="ca-input" name="ca" required placeholder="Paste any contract address (Solana or 0x…)" value="' + esc(a._caInput || "") + '" autocomplete="off" spellcheck="false"><button type="submit" class="btn btn-primary">Analyze &amp; Vamp</button></form>' +
            '<div style="margin-top:14px;">' + (a._analyzing ? '<p class="field-hint scan-pulse">Loading live contract telemetry…</p>' : analysisHtml(a)) + '</div>'
          : '<div style="margin-top:12px;"><div class="holo-head" style="margin-bottom:8px;"><h3 class="sub-h">Upcoming trends</h3><button type="button" class="mini-btn" data-scan-radar>Rescan</button></div>' + trendPickerHtml(a) + '</div>') +
      '</section>' +
      vampHtml(a) +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Analyzed coins</h2><span class="tag">' + a.analyzed.length + '</span></div>' +
        (a.analyzed.length ? '<ul class="list">' + a.analyzed.map((x) => '<li class="list-item analyzed-item">' + tokenImg(x.image, x.symbol) + '<div style="flex:1;min-width:0;"><div class="list-item-head"><strong>' + esc(x.symbol) + ' <small class="muted">' + esc(x.name) + ' · ' + esc(x.chain) + '</small></strong><span class="time">' + esc(formatTime(x.analyzedAt)) + '</span></div><p class="rule-understood is-muted">' + esc(x.verdict ? x.verdict.level : "") + ' · liquidity ' + compact(x.liquidityUsd) + '</p></div><button type="button" class="mini-btn" data-reopen-ca="' + esc(x.address) + '">Open</button></li>').join("") + '</ul>' : '<p class="field-hint">Nothing yet.</p>') +
      '</section>' +
    '</div>';
  }

  // ---------------------------------------------------------------- upcoming trends radar
  function trendInterestHits(a, t) {
    if (!a) return [];
    const keys = interestKeys(a);
    if (!keys.length) return [];
    const text = (t.topic + " " + (t.context || "") + " " + (t.label || "")).toLowerCase();
    const themes = detectThemes(text);
    if (t.kind === "tech") themes.push("tech");
    if (t.kind === "news" || t.kind === "speculation") themes.push("news");
    if (t.kind === "meme") themes.push("meme", "viral");
    return keys.filter((k) => themes.includes(k) || (k.length > 3 && text.includes(k)));
  }
  function radarCard(t, i, a) {
    const c = t.concept || global.MnemeTrends.coinFromTrend(t);
    const hits = trendInterestHits(a, t);
    return '<article class="radar-card radar-card--' + esc(t.kind || "news") + '">' +
      '<div class="radar-top"><span class="tag tag-kind tag-kind--' + esc(t.kind || "news") + '">' + esc(t.label || "Breaking News") + '</span><span class="radar-src">' + esc(t.source) + '</span>' + (t.cross && t.cross.length ? '<span class="tag tag-cross" title="Also seen on ' + esc(t.cross.join(", ")) + '">×' + (t.cross.length + 1) + ' sources</span>' : '') + '</div>' +
      '<h4><a href="' + esc(t.url) + '" target="_blank" rel="noopener noreferrer">' + esc(t.topic) + '</a></h4>' +
      (t.context ? '<p class="radar-context">' + esc(t.context) + '</p>' : '') +
      '<p class="muted radar-metric">' + esc(t.metric || "") + '</p>' +
      (hits.length ? '<p class="radar-hit">' + ICON.check + 'Matches your watch: ' + esc(hits.map(themeLabel).join(", ")) + '</p>' : '') +
      '<div class="concept"><span class="concept-angle">' + esc(c.angle || "Memecoin concept") + '</span><strong>' + esc(c.name) + ' <span class="concept-tk">$' + esc(c.symbol) + '</span></strong><p>' + esc(c.hook) + '</p></div>' +
      '<button type="button" class="btn btn-primary btn-sm" data-make-coin="' + i + '">Make memecoin</button>' +
    '</article>';
  }

  let radarLoading = null;
  function loadRadar(force) {
    if (radarLoading) return radarLoading;
    if (state.radar && !force && Date.now() - new Date(state.radar.at).getTime() < 10 * 60 * 1000) return Promise.resolve(state.radar);
    radarLoading = global.MnemeTrends.upcoming().then((r) => { state.radar = r; if (r && r.items && r.items.length) cacheSet("radar", r); return r; }).catch(() => { state.radar = { items: [], sources: {}, at: new Date().toISOString() }; return state.radar; }).finally(() => { radarLoading = null; });
    return radarLoading;
  }

  function radarSection(a) {
    const r = state.radar;
    const kinds = [["all", "All"], ["meme", "Viral Meme"], ["news", "Breaking News"], ["speculation", "Speculation"], ["pop", "Pop Culture"], ["tech", "Tech Drama"]];
    const f = state.radarFilter || "all";
    const list = r ? r.items.map((t, i) => [t, i]).filter(([t]) => f === "all" || t.kind === f) : [];
    return '<section class="holo holo-wide radar"><div class="holo-head"><h2>Upcoming trends</h2><button type="button" class="mini-btn" data-scan-radar>Rescan</button></div>' +

      (r && r.items.length ? '<div class="seg seg-wrap" role="tablist" aria-label="Trend type">' + kinds.map(([k, l]) => '<button type="button" class="seg-btn ' + (f === k ? "is-active" : "") + '" data-radar-filter="' + k + '">' + l + (k === "all" ? "" : ' <small>' + r.items.filter((t) => t.kind === k).length + '</small>') + '</button>').join("") + '</div>' : '') +
      (!r ? '<p class="field-hint scan-pulse">Scanning live news &amp; social feeds…</p>' : !r.items.length ? '<p class="field-hint">Couldn\'t load live trend feeds right now. Try Rescan in a moment.</p>' :
        '<div class="radar-grid">' + (list.length ? list.slice(0, 12).map(([t, i]) => radarCard(t, i, a)).join("") : '<p class="field-hint">Nothing in this category right now.</p>') + '</div>' +
        '<p class="field-hint radar-caption">Scanned ' + esc(formatTime(r.at)) + (r.via === "browser" ? ' (browser mode: start Mneme with server.py for Know Your Meme, Google Trends, Google News and Reddit)' : '') + ' · ' + Object.entries(r.sources).map(([k, n]) => esc(k) + " " + n).join(" · ") + '.</p>') +
    '</section>';
  }

  function makeCoinFromTrend(a, idx) {
    const t = state.radar && state.radar.items[idx];
    if (!t) return;
    const c = t.concept || global.MnemeTrends.coinFromTrend(t);
    let image = null;
    try { image = global.MnemeEmblem.render(c); } catch {}
    a._vamp = { source: "trend", address: "", name: c.name, symbol: c.symbol, description: c.description, links: c.links, image, trendTopic: t.topic, trendSource: t.source, trendLabel: t.label, chain: "Solana", devBuy: 0 };
    a._launchState = null;
    a._vampLaunch = null;
    a._launchMode = "trend";
    remember(a, "agent", "trend", "Drafted memecoin $" + c.symbol + " (" + c.name + ") from live " + (t.label || "trend") + " \"" + t.topic + "\" (" + (t.metric || "") + " on " + t.source + ").");
    saveWalletState();
    goTab(a, "analyzer");
    setTimeout(() => appMount.querySelector("#vamp-card")?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  }

  // ---------------------------------------------------------------- Rugcheck (live RugCheck API)
  const NR = '<span class="muted nr">Not reported</span>';
  function pctPlain(v, d) { return v == null ? NR : Number(v).toFixed(d == null ? 2 : d) + "%"; }
  function authCell(active, val) {
    if (val === undefined) return NR;
    return active ? '<span class="auth auth-bad"><span class="sdot sdot-bad"></span>Active</span>' : '<span class="auth auth-ok"><span class="sdot sdot-ok"></span>Revoked</span>';
  }
  function verdictBadge(v, score) {
    if (!v) return "";
    return '<span class="verdict verdict--' + esc(v.key) + '">' + esc(v.level) + (score != null ? ' · ' + esc(score) + '/100' : '') + '</span>';
  }
  function rugScore(r) { return r.mnemeScore != null ? r.mnemeScore : r.scoreNormalised; }
  function rugVerdict(r) { const sc = rugScore(r); return sc == null ? r.verdict : global.MnemeRugcheck.verdictOf(sc); }

  async function rugcheckCA(a, mint) {
    ensureIntel(a);
    const R = global.MnemeRugcheck;
    const r = await R.scan(mint);
    if (!r.ok) return r;
    const rep = r.report;
    a.rugchecks = a.rugchecks.filter((x) => x.mint !== rep.mint);
    a.rugchecks.unshift(rep);
    if (a.rugchecks.length > 40) a.rugchecks.length = 40;
    const label = rep.symbol || shortAddr(rep.mint);
    const parts = [
      "Top 10 holders " + (rep.nonLpTop10Pct != null ? rep.nonLpTop10Pct.toFixed(1) + "% excluding pools" : rep.top10Pct != null ? rep.top10Pct.toFixed(1) + "%" : "not reported"),
      "insiders " + (rep.insiderCount != null ? rep.insiderCount : "not reported") + (rep.insiderPct != null ? " holding " + rep.insiderPct.toFixed(1) + "%" : ""),
      "mint authority " + (rep.mintAuthority === undefined ? "not reported" : rep.mintAuthorityActive ? "ACTIVE" : "revoked"),
      "freeze authority " + (rep.freezeAuthority === undefined ? "not reported" : rep.freezeAuthorityActive ? "ACTIVE" : "revoked"),
      "LP locked " + (rep.lpLockedPct != null ? rep.lpLockedPct.toFixed(1) + "%" : "not reported")
    ];
    remember(a, "agent", "rugcheck", "Rugcheck " + label + ": " + rep.verdict.level + " (risk score " + rep.mnemeScore + "/100" + (rep.scoreNormalised != null ? ", RugCheck " + rep.scoreNormalised : "") + ")" + (rep.bundled ? ". Likely bundled / extreme concentration" : "") + ". " + parts.join(", ") + ".");
    pushActivity(a.id, a.name, "Rugcheck", label + ": " + rep.verdict.level + " · " + rep.mnemeScore + "/100");
    return { ok: true, report: rep };
  }

  function rugHistoryHtml(a, limit) {
    if (!a.rugchecks.length) return '<p class="field-hint">Nothing yet.</p>';
    return '<ul class="list">' + a.rugchecks.slice(0, limit || 40).map((x) => '<li class="list-item analyzed-item">' + tokenImg(x.image, x.symbol) +
      '<div style="flex:1;min-width:0;"><div class="list-item-head"><strong>' + esc(x.symbol || shortAddr(x.mint)) + ' <small class="muted">' + esc(x.name || "") + '</small></strong><span class="time">' + esc(formatTime(x.checkedAt)) + '</span></div>' +
      '<p class="rule-understood is-muted">' + verdictBadge(rugVerdict(x), rugScore(x)) + ' · top 10 ' + (x.nonLpTop10Pct != null ? x.nonLpTop10Pct.toFixed(1) + "%" : x.top10Pct != null ? x.top10Pct.toFixed(1) + "%" : "n/r") + (x.bundled ? ' · <span class="stat-bad">likely bundled</span>' : '') + '</p></div>' +
      '<button type="button" class="mini-btn" data-reopen-rug="' + esc(x.mint) + '">Open</button></li>').join("") + '</ul>';
  }

  // ---- holder classification shared by the table and the bubble map
  function holderClass(h) {
    if (h.lp) return { key: "lp", label: h.label && h.label.length < 26 && h.label !== "LP / pool" ? "LP / Pool · " + h.label : "LP / Pool" };
    if (h.burn) return { key: "other", label: "Burn" };
    if (h.cex) return { key: "other", label: h.cex + " (exchange)" };
    if (h.insider) return { key: "insider", label: "Insider" };
    if (h.creator) return { key: "insider", label: "Creator (insider)" };
    if (h.bundle) return { key: "insider", label: "Likely bundle" };
    if ((h.pct || 0) > 5) return { key: "whale", label: h.similar ? "Whale · similar balance" : "Whale" };
    return { key: "holder", label: h.similar ? "Holder · similar balance" : "Holder" };
  }

  /** Circle-packed holder bubble map (SVG). Bubble area is proportional to % of supply. */
  function bubbleMapHtml(r) {
    const hs = (r.topHolders || []).filter((h) => h.pct != null && h.pct > 0).slice(0, 20);
    if (!hs.length) return '<p class="field-hint">Holder data not reported, so there is no bubble map for this token.</p>';
    const W = 640, H = 360;
    const total = hs.reduce((acc, h) => acc + h.pct, 0);
    const k = Math.sqrt((0.34 * W * H) / (Math.PI * total));
    const nodes = hs.map((h, i) => ({ h, i, r: Math.max(7, k * Math.sqrt(h.pct)), x: 0, y: 0, cls: holderClass(h) }));
    const order = nodes.slice().sort((a, b) => b.r - a.r);
    const placed = [];
    order.forEach((n, idx) => {
      if (!idx) { n.x = 0; n.y = 0; placed.push(n); return; }
      let best = null;
      for (let d = 0; d < 2000 && !best; d += 2) {
        const steps = Math.max(12, Math.round(d / 3));
        for (let s2 = 0; s2 < steps; s2++) {
          const ang = (s2 / steps) * Math.PI * 2 + idx * 0.7;
          const x = Math.cos(ang) * d * 1.35, y = Math.sin(ang) * d * 0.8;
          if (placed.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + n.r + 3)) { best = { x, y }; break; }
        }
      }
      n.x = best ? best.x : 0; n.y = best ? best.y : 0; placed.push(n);
    });
    const minX = Math.min(...placed.map((n) => n.x - n.r)), maxX = Math.max(...placed.map((n) => n.x + n.r));
    const minY = Math.min(...placed.map((n) => n.y - n.r)), maxY = Math.max(...placed.map((n) => n.y + n.r));
    const sc = Math.min((W - 24) / (maxX - minX), (H - 24) / (maxY - minY), 1.6);
    const ox = W / 2 - ((minX + maxX) / 2) * sc, oy = H / 2 - ((minY + maxY) / 2) * sc;
    nodes.forEach((n) => { n.cx = ox + n.x * sc; n.cy = oy + n.y * sc; n.rr = n.r * sc; });
    const bundle = nodes.filter((n) => n.cls.key === "insider");
    let lines = "";
    for (let i = 0; i < bundle.length; i++) for (let j = i + 1; j < bundle.length; j++) {
      if (bundle.length > 6 && j !== i + 1 && j !== i + 2) continue;
      lines += '<line x1="' + bundle[i].cx.toFixed(1) + '" y1="' + bundle[i].cy.toFixed(1) + '" x2="' + bundle[j].cx.toFixed(1) + '" y2="' + bundle[j].cy.toFixed(1) + '"/>';
    }
    const grid = Array.from({ length: 9 }, (_, i) => '<line x1="' + (i * 80) + '" y1="0" x2="' + (i * 80) + '" y2="' + H + '"/>').join("") + Array.from({ length: 5 }, (_, i) => '<line x1="0" y1="' + (i * 90) + '" x2="' + W + '" y2="' + (i * 90) + '"/>').join("");
    const bubbles = nodes.map((n) => '<g class="bub bub--' + n.cls.key + '" tabindex="0" role="button" data-bubble data-addr="' + esc(n.h.address) + '" data-pct="' + n.h.pct.toFixed(3) + '" data-cls="' + esc(n.cls.label) + '" aria-label="' + esc(n.cls.label + " " + n.h.pct.toFixed(2) + "% " + n.h.address) + '">' +
      '<circle cx="' + n.cx.toFixed(1) + '" cy="' + n.cy.toFixed(1) + '" r="' + n.rr.toFixed(1) + '"/>' +
      (n.rr >= 15 ? '<text x="' + n.cx.toFixed(1) + '" y="' + (n.cy + 4).toFixed(1) + '">' + (n.h.pct >= 10 ? n.h.pct.toFixed(0) : n.h.pct.toFixed(1)) + '%</text>' : '') + '</g>').join("");
    const first = nodes.find((n) => n.cls.key !== "lp") || nodes[0];
    const legend = [["lp", "LP / Pool"], ["insider", "Insider / bundle cluster"], ["whale", "Whale (>5%)"], ["holder", "Holder"], ["other", "Exchange / burn"]]
      .filter(([kk]) => nodes.some((n) => n.cls.key === kk)).map(([kk, l]) => '<span class="bm-key"><i class="bm-dot bm-dot--' + kk + '"></i>' + l + '</span>').join("");
    return '<div class="bubblemap" data-bubblemap>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" class="bm-svg" role="img" aria-label="Holder bubble map: top ' + nodes.length + ' holders sized by share of supply">' +
        '<g class="bm-grid">' + grid + '</g><g class="bm-links">' + lines + '</g>' + bubbles + '</svg>' +
      '<div class="bm-detail" data-bm-detail aria-live="polite">' + bubbleDetail(first.h.address, first.h.pct, first.cls.label) + '</div>' +
      '<div class="bm-legend">' + legend + '</div>' +
      '<a class="bm-ext" href="https://app.bubblemaps.io/sol/token/' + esc(r.mint) + '" target="_blank" rel="noopener noreferrer">Open full map on Bubblemaps ' + ICON.ext + '</a>' +
    '</div>';
  }
  function bubbleDetail(addr, pctV, cls) {
    const key = /LP/.test(cls) ? "lp" : /Insider|bundle|Creator/i.test(cls) ? "insider" : /Whale/.test(cls) ? "whale" : /exchange|Burn/i.test(cls) ? "other" : "holder";
    return '<span class="bm-cls bm-cls--' + key + '">' + esc(cls) + '</span><strong class="bm-pct">' + Number(pctV).toFixed(2) + '%</strong>' +
      '<span class="mono bm-addr">' + esc(shortAddr(addr)) + '</span>' +
      '<button type="button" class="mini-btn" data-copy-addr="' + esc(addr) + '">Copy address</button>' +
      '<a class="mini-btn" href="https://solscan.io/account/' + esc(addr) + '" target="_blank" rel="noopener noreferrer">Solscan</a>';
  }

  function rugReportHtml(r) {
    if (!r) return '';
    const G = global.MnemeRugcheck.grade;
    const score = rugScore(r);
    const v = rugVerdict(r);
    const sg = G.score(score);
    const legacy = r.model !== "mneme-v10";
    const top10 = r.nonLpTop10Pct != null ? r.nonLpTop10Pct : r.top10Pct;
    const bundleLvl = r.bundleLevel || (r.insiderCount ? "bad" : "good");
    const cell = (label, value, cls, sub) => '<div class="rstat' + (cls ? ' rstat--' + cls : '') + '"><span class="rstat-label">' + label + '</span><strong class="rstat-value' + (cls ? ' stat-' + cls : '') + '">' + value + '</strong>' + (sub ? '<small>' + sub + '</small>' : '') + (cls ? '<i class="rstat-pill stat-pill-' + cls + '">' + (cls === "good" ? "Good" : cls === "warn" ? "Caution" : "Risk") + '</i>' : '') + '</div>';
    const insVal = r.insiderCount == null ? NR : esc(r.insiderCount) + (r.cluster && r.cluster.count >= 3 ? ' <span class="rstat-plus">+ ' + r.cluster.count + ' bundle</span>' : '');
    const insSub = [r.insiderPct != null ? "insiders hold " + r.insiderPct.toFixed(1) + "%" : "", r.insiderNetworks ? r.insiderNetworks + " network" + (r.insiderNetworks === 1 ? "" : "s") : "", r.cluster && r.cluster.count >= 3 ? r.cluster.count + " look-alike wallets hold " + r.cluster.pct.toFixed(1) + "%" : ""].filter(Boolean).join(" · ");
    const flags = (r.riskFlags || []).slice(0, 6);
    return '<div class="rug-report">' +
      '<div class="rug-head">' + tokenImg(r.image, r.symbol, "tok-img-lg") +
        '<div class="rug-id"><h3>' + esc(r.name || "Unknown token") + ' <span class="muted">' + esc(r.symbol || "") + '</span></h3>' +
          '<div class="launch-meta mono">' + esc(r.mint) + '</div>' +
          '<div class="launch-meta">' + (r.priceUsd != null ? 'Price ' + usd(r.priceUsd) + ' · ' : '') + (r.marketCap != null ? 'MCap ' + compact(r.marketCap) + ' · ' : '') + (r.launchpad ? 'Launched via ' + esc(r.launchpad) : 'Solana') + '</div></div>' +
        '<div class="score-dial score-dial--' + (sg || "none") + '"><span class="score-num stat-' + (sg || "none") + '">' + (score != null ? esc(score) : "–") + '</span><span class="score-of">/100</span><span class="score-verdict verdict verdict--' + esc(v ? v.key : "caution") + '">' + esc(v ? v.level : "Not reported") + '</span><small>Risk score</small></div>' +
      '</div>' +
      (r.bundled ? '<p class="rug-alarm">' + ICON.alert + '<strong>Likely bundled / extreme concentration.</strong> A small group of linked or look-alike wallets controls most of the supply.</p>' : '') +
      (r.rugged ? '<p class="rug-alarm">' + ICON.alert + '<strong>RugCheck marks this token as RUGGED.</strong></p>' : '') +
      '<div class="rstat-grid">' +
        cell("Top 10 holders", top10 != null ? top10.toFixed(1) + "%" : NR, G.top10(top10), r.nonLpTop10Pct != null && r.top10Pct != null ? "excl. pools · raw " + r.top10Pct.toFixed(1) + "%" : "") +
        cell("Insiders / bundles", insVal, r.insiderCount == null && !legacy ? null : bundleLvl, insSub) +
        cell("Mint authority", r.mintAuthority === undefined ? NR : r.mintAuthorityActive ? "Active" : "Revoked", G.auth(r.mintAuthorityActive, r.mintAuthority), r.mintAuthorityActive ? "can print more tokens" : "") +
        cell("Freeze authority", r.freezeAuthority === undefined ? NR : r.freezeAuthorityActive ? "Active" : "Revoked", G.auth(r.freezeAuthorityActive, r.freezeAuthority), r.freezeAuthorityActive ? "can freeze wallets" : "") +
        cell("LP locked / burned", r.lpLockedPct == null ? NR : r.lpLockedPct.toFixed(1) + "%", G.lp(r.lpLockedPct), r.bondingCurve ? "bonding curve pool" : r.lpProviders != null ? esc(r.lpProviders) + " LP providers" : "") +
        cell("Total liquidity", r.totalLiquidityUsd == null ? NR : compact(r.totalLiquidityUsd), G.liq(r.totalLiquidityUsd), "") +
      '</div>' +
      (flags.length ? '<div class="why"><h4>Why this score</h4><ul class="why-list">' + flags.map((f) => '<li class="why-' + esc(f.level) + '"><span class="sdot sdot-' + (f.level === "bad" ? "bad" : f.level === "warn" ? "wait" : "ok") + '"></span>' + esc(f.text) + '</li>').join("") + '</ul>' +
        '<p class="field-hint">Strict model: the higher of RugCheck\'s score (' + (r.scoreNormalised != null ? esc(r.scoreNormalised) : "n/r") + ') and Mneme\'s concentration and bundle score (' + esc(r.concentrationScore != null ? r.concentrationScore : "n/r") + ').' + (r.mature ? ' Deeply traded token with many holders, so whale size alone is weighted lightly.' : '') + '</p></div>'
        : (legacy ? '<p class="field-hint">Saved by an earlier version. Run Rugcheck again for the strict v10 score and bubble map.</p>' : '<div class="why"><h4>Why this score</h4><p class="field-hint" style="margin:0;">No concentration, insider or authority warnings found.</p></div>')) +
      '<div class="rug-map"><div class="holo-head"><h4>Holder bubble map</h4><span class="tag">Top ' + Math.min(20, (r.topHolders || []).length) + ' holders</span></div>' + bubbleMapHtml(r) + '</div>' +
      '<details class="rug-more"><summary>Top holders table</summary>' + (r.topHolders && r.topHolders.length ? '<div class="table-wrap"><table class="market-table holders-table"><thead><tr><th>#</th><th>Owner</th><th class="num">Share</th><th>Type</th></tr></thead><tbody>' +
          r.topHolders.map((h, i) => { const c = holderClass(h); return '<tr><td>' + (i + 1) + '</td><td class="mono"><a href="https://solscan.io/account/' + esc(h.address) + '" target="_blank" rel="noopener noreferrer">' + esc(shortAddr(h.address)) + '</a></td><td class="num">' + pctPlain(h.pct, 2) + '</td><td><span class="badge badge-' + c.key + '">' + esc(c.label) + '</span></td></tr>'; }).join("") + '</tbody></table></div>' : '<p class="field-hint">' + NR + '</p>') + '</details>' +
      '<details class="rug-more"><summary>RugCheck risk flags (' + r.risks.length + ')</summary>' + (r.risks.length ? '<ul class="risk-flags">' + r.risks.map((f) => '<li class="flag flag--' + esc(f.level || "info") + '"><strong>' + esc(f.name) + '</strong>' + (f.value ? ' <span class="muted">' + esc(f.value) + '</span>' : '') + (f.description ? '<p>' + esc(f.description) + '</p>' : '') + '</li>').join("") + '</ul>' : '<p class="field-hint">RugCheck reported no risk flags.</p>') + '</details>' +
      '<div class="vamp-actions"><button type="button" class="btn btn-primary" data-analyze-ca="' + esc(r.mint) + '">Analyze &amp; Vamp this CA</button>' +
        '<button type="button" class="btn btn-secondary" data-chart-open="solana|' + esc(r.mint) + '|' + esc(r.pairAddress || "") + '|' + esc(r.symbol || "") + '">Chart</button>' +
        '<a class="mini-btn" href="https://rugcheck.xyz/tokens/' + esc(r.mint) + '" target="_blank" rel="noopener noreferrer">RugCheck ' + ICON.ext + '</a>' +
        (r.dexUrl ? '<a class="mini-btn" href="' + esc(r.dexUrl) + '" target="_blank" rel="noopener noreferrer">DexScreener ' + ICON.ext + '</a>' : '') + '</div>' +
      '<p class="field-hint">Checked ' + esc(formatTime(r.checkedAt)) + '.</p>' +
    '</div>';
  }

  function rugcheckTab(a) {
    return '<div class="cockpit-grid">' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Rugcheck</h2></div>' +
        '<form class="listen-form" data-rug-form><label class="sr-only" for="rug-input">Solana token address</label><input class="input" id="rug-input" name="mint" required placeholder="Paste a Solana token CA (mint address)" value="' + esc(a._rugInput || "") + '" autocomplete="off" spellcheck="false"><button type="submit" class="btn btn-primary">Run Rugcheck</button></form>' +
        '<div style="margin-top:14px;">' + (a._rugLoading ? '<p class="field-hint scan-pulse">Scanning contract telemetry…</p>' : a._rugError ? '<p class="modal-error">' + esc(a._rugError) + '</p>' : rugReportHtml(a._rug || a.rugchecks[0])) + '</div>' +
      '</section>' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Rugcheck history</h2><span class="tag">' + a.rugchecks.length + '</span></div>' + rugHistoryHtml(a) + '</section>' +
    '</div>';
  }

  function trendsTab(a) {
    const trends = state.launches == null ? null : computeTrends();
    const keys = interestKeys(a);
    return '<div class="cockpit-grid">' + radarSection(a) +
      '<section class="holo"><div class="holo-head"><h2>Emerging trends</h2><span class="tag tag-live">Live</span></div>' +
        (state.launchesOk === false && !(state.topMemes || []).length ? '<p class="field-hint">Couldn\'t load live trend data right now.</p>' : trends == null ? '<p class="field-hint">Loading…</p>' : !trends.length ? '<p class="field-hint">No clear trends right now.</p>' :
        '<ul class="list trend-list">' + trends.slice(0, 6).map((t) => {
          const pinned = a.pinnedTrends.includes(t.key);
          const interested = keys.includes(t.key);
          return '<li class="list-item"><div class="list-item-head"><strong>' + esc(t.label) + (interested ? ' <span class="tag">In memory</span>' : "") + '</strong><button type="button" class="mini-btn" data-pin-trend="' + esc(t.key) + '">' + (pinned ? "Unpin" : "Pin") + '</button></div>' +
            '<p class="muted">' + t.count + ' coins (' + t.newCount + ' new)' + (t.avgChange != null ? ' · avg 24h <span class="' + pctClass(t.avgChange) + '">' + pct(t.avgChange) + '</span>' : "") + (t.examples.length ? " · " + esc(t.examples.join(", ")) : "") + '</p></li>';
        }).join("") + '</ul>') +
      '</section>' +
      '<section class="holo"><div class="holo-head"><h2>Trend alerts</h2><span class="tag">' + a.trendAlerts.length + '</span></div>' +
        (a.trendAlerts.length ? '<div class="launch-list">' + a.trendAlerts.slice(0, 15).map((x) => '<div class="launch-row">' + tokenImg(x.image, x.symbol) + '<div class="launch-main"><div class="launch-title"><strong>' + esc(x.symbol || shortAddr(x.address)) + '</strong> <small class="muted">' + esc(x.name || "") + '</small> <span class="tag">' + esc(x.chain) + '</span></div><p class="rule-understood">' + esc(x.reason) + ' · ' + esc(formatTime(x.time)) + '</p></div><div class="launch-actions"><button type="button" class="mini-btn" data-analyze-ca="' + esc(x.address) + '">Analyze</button></div></div>').join("") + '</div>' : '<p class="field-hint">No trend alerts yet. Alerts appear when a new token matches your interests or pinned trends.</p>') +
      '</section>' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Trend memory</h2><span class="tag">' + keys.length + '</span></div>' +
        '<form class="inline-setting" data-interest-form><input class="input" name="interest" placeholder="Add an interest, e.g. frog" aria-label="Add an interest" style="flex:1 1 160px;"><button class="mini-btn" type="submit">Remember</button></form>' +
        (a.interests.length || a.pinnedTrends.length ? '<div class="link-chips" style="margin-top:10px;">' + a.interests.map((x) => '<span class="chip">' + esc(themeLabel(x.key)) + ' <small class="muted">' + (x.source === "analyzed" ? "from analyzed coins" : "you told me") + '</small> <button type="button" class="chip-x" data-del-interest="' + esc(x.key) + '" aria-label="Forget">×</button></span>').join("") +
          a.pinnedTrends.filter((k) => !a.interests.some((x) => x.key === k)).map((k) => '<span class="chip">' + esc(themeLabel(k)) + ' <small class="muted">pinned</small> <button type="button" class="chip-x" data-pin-trend="' + esc(k) + '" aria-label="Unpin">×</button></span>').join("") + '</div>' : '<p class="field-hint">Nothing remembered yet. Say "track AI and cat memecoins", pin a trend, or analyze coins.</p>') +
      '</section>' +
    '</div>';
  }

  const LANDING_ANCHORS = new Set(["", "#", "#top", "#landing", "#what-is-mneme", "#how-it-works", "#agent-functions", "#upcoming-trends", "#signed-execution", "#roadmap"]);

  function parseRoute(hash) {
    const h = (hash || "").trim();
    if (LANDING_ANCHORS.has(h)) return { view: "landing", anchor: h };
    if (h === "#markets") return { view: "markets" };
    if (h === "#portfolio") return { view: "portfolio" };
    if (h === "#treasury") return { view: "treasury" };
    if (h === "#dashboard") return { view: "dashboard" };
    if (h === "#create") return { view: "create", starter: null };
    if (h === "#create-own" || h === "#create/own") return { view: "create", starter: null, own: true };
    if (h.startsWith("#create/")) return { view: "create", starter: h.slice(8) };
    if (h === "#deposit" || h.startsWith("#deposit/")) { try { history.replaceState(null, "", "#dashboard"); } catch {} return { view: "dashboard" }; }
    if (h.startsWith("#agent/")) {
      const parts = h.slice(7).split("/");
      return { view: "agent", agentId: decodeURIComponent(parts[0]), tab: parts[1] || null };
    }
    return { view: "landing", anchor: "#top" };
  }
  function navigate(hash) {
    if (global.location.hash !== hash) { try { history.pushState(null, "", hash); } catch (_) { global.location.hash = hash; return; } }
    renderRoute();
  }
  /** Re-render the current app view after background data arrives, without moving the scroll position. */
  function softRender() {
    if (isTyping()) return;
    const r = parseRoute(global.location.hash);
    if (r.view === "landing") return;
    renderRoute({ soft: true });
  }

  // ---- top bar active state (desktop + mobile), scroll-spy and fast scrolling
  const NAV_KEYS = ["home", "how", "markets", "portfolio", "treasury", "dashboard", "create"];
  let navKey = null;
  function setActiveNav(key) {
    navKey = key;
    document.querySelectorAll("[data-nav]").forEach((l) => {
      const on = l.getAttribute("data-nav") === key;
      l.classList.toggle("is-active", on);
      if (on) l.setAttribute("aria-current", key === "how" ? "location" : "page"); else l.removeAttribute("aria-current");
    });
  }
  function navKeyFor(route) {
    if (route.view === "landing") return route.anchor === "#how-it-works" ? "how" : spyKey();
    if (route.view === "agent") return "dashboard";
    return route.view;
  }
  function headerOffset() { const h = document.querySelector("[data-header]"); return (h ? h.offsetHeight : 72) + 12; }
  function anchorY(el) { return Math.max(0, Math.round(el.getBoundingClientRect().top + global.scrollY - headerOffset())); }
  let scrollAnim = 0, spyLockUntil = 0;
  function jumpTo(y) { cancelAnimationFrame(scrollAnim); scrollAnim = 0; global.scrollTo(0, y); }
  function glideTo(y) {
    cancelAnimationFrame(scrollAnim);
    const reduced = global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const y0 = global.scrollY, d = y - y0;
    if (reduced || Math.abs(d) < 4) { jumpTo(y); return; }
    const dur = Math.min(360, 160 + Math.abs(d) * 0.06), t0 = performance.now();
    spyLockUntil = t0 + dur + 80;
    const stop = () => { cancelAnimationFrame(scrollAnim); scrollAnim = 0; };
    global.addEventListener("wheel", stop, { once: true, passive: true });
    global.addEventListener("touchstart", stop, { once: true, passive: true });
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      global.scrollTo(0, Math.round(y0 + d * e));
      scrollAnim = k < 1 ? requestAnimationFrame(step) : 0;
    };
    scrollAnim = requestAnimationFrame(step);
  }
  function spyKey() {
    const how = document.getElementById("how-it-works");
    if (!how || landingView.hidden) return "home";
    const r = how.getBoundingClientRect(), line = headerOffset() + 90;
    return r.top <= line && r.bottom > line ? "how" : "home";
  }
  let spyQueued = false;
  global.addEventListener("scroll", () => {
    if (spyQueued || landingView.hidden) return;
    spyQueued = true;
    requestAnimationFrame(() => {
      spyQueued = false;
      if (landingView.hidden || performance.now() < spyLockUntil) return;
      const k = spyKey();
      if (k !== navKey) {
        setActiveNav(k);
        const want = k === "how" ? "#how-it-works" : "#landing";
        const cur = global.location.hash;
        if ((k === "how" && cur !== want) || (k === "home" && cur === "#how-it-works")) { try { history.replaceState(null, "", want); } catch (_) {} }
      }
    });
  }, { passive: true });

  // Same-document hash links are routed synchronously (no hashchange round trip).
  function isRouteHash(h) {
    return LANDING_ANCHORS.has(h) || h === "#markets" || h === "#portfolio" || h === "#treasury" || h === "#dashboard" || h === "#create" || h === "#create-own" || h.startsWith("#create/") || h.startsWith("#agent/");
  }
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || a.target === "_blank") return;
    const h = a.getAttribute("href");
    if (h === "#") return;
    if (!isRouteHash(h)) {
      // In-page anchors (skip link etc.) scroll to their target without changing the route,
      // so they never fall through to the landing page.
      let el = null; try { el = document.getElementById(decodeURIComponent(h.slice(1))); } catch (_) {}
      if (!el) return;
      e.preventDefault();
      if (el.id === "main-content") { if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1"); try { el.focus({ preventScroll: true }); } catch (_) {} }
      glideTo(anchorY(el));
      return;
    }
    e.preventDefault();
    closeOverlays();
    const r = parseRoute(h);
    setActiveNav(navKeyFor(r));
    if (global.location.hash !== h) { try { history.pushState(null, "", h); } catch (_) {} }
    renderRoute({ fromClick: true });
  });

  /** Route changes (links, Back/Forward) close any open chart or dialog so nothing is left covering the new page. */
  function closeOverlays() {
    try { closeChart(); } catch (_) {}
    try { if (typeof walletModal !== "undefined" && walletModal && !walletModal.hidden) closeModal(); } catch (_) {}
  }
  let lastRoute = null, renderedHash = null;
  function renderRoute(opts) {
    opts = opts && typeof opts === "object" && !("type" in opts) ? opts : {};
    const route = parseRoute(global.location.hash);
    renderedHash = global.location.hash;
    const isLanding = route.view === "landing";
    const prev = lastRoute;
    lastRoute = route;

    if (isLanding) {
      const wasHidden = landingView.hidden;
      landingView.hidden = false;
      appView.hidden = true;
      if (!opts.soft) {
        const el = route.anchor && route.anchor !== "#landing" && route.anchor !== "#" && route.anchor !== "#top" && route.anchor !== "" ? document.querySelector(route.anchor) : null;
        const y = el ? anchorY(el) : 0;
        if (wasHidden || !opts.fromClick) { jumpTo(y); spyLockUntil = performance.now() + 120; }
        else glideTo(y);
      }
      setActiveNav(route.anchor === "#how-it-works" ? "how" : (opts.soft ? spyKey() : "home"));
      updateLogoState();
      return;
    }
    setActiveNav(navKeyFor(route));
    landingView.hidden = true;
    appView.hidden = false;
    const sameAgent = prev && prev.view === "agent" && route.view === "agent" && prev.agentId === route.agentId;
    if (!opts.soft && !sameAgent) jumpTo(0);

    if (route.view === "markets") { renderMarkets(); return; }
    if (route.view === "portfolio") { renderPortfolio(); return; }
    if (route.view === "treasury") { if (global.MnemeTreasury) global.MnemeTreasury.show(appMount); return; }
    if (!state.wallet && route.view !== "create") { renderGate(); return; }
    if (route.view === "dashboard") renderDashboard();
    else if (route.view === "create") renderCreate(route.starter, !!route.own);
    else if (route.view === "agent") {
      renderAgent(route.agentId);
      if (sameAgent && !opts.soft) {
        const tabs = appMount.querySelector(".cockpit-tabs");
        if (tabs) { const top = tabs.getBoundingClientRect().top; if (top < headerOffset() - 4 || top > global.innerHeight * 0.6) jumpTo(Math.max(0, global.scrollY + top - headerOffset())); }
      }
    }
  }

  function renderGate() {
    appMount.innerHTML =
      '<div class="empty-state">' +
        '<span class="cockpit-kicker">SESSION</span>' +
        '<h2>Connect a wallet, or start without one</h2>' +
        '<p>Connect Phantom, Solflare or MetaMask to see your real balances and sign swaps. Or start a local session: agents, memory, Rugcheck, analysis and launch watching all work with no wallet and no money.</p>' +
        '<div class="app-actions" style="justify-content:center;"><button type="button" class="btn btn-primary" data-gate-connect>Connect Wallet</button><button type="button" class="btn btn-secondary" data-gate-local>Continue without wallet</button></div>' +
      '</div>';
    appMount.querySelector("[data-gate-connect]")?.addEventListener("click", onConnectClick);
    appMount.querySelector("[data-gate-local]")?.addEventListener("click", () => connect("local"));
  }

  // ---------------------------------------------------------------- shared UI bits
  function assetOptions(selected, { includeCash = false } = {}) {
    const list = M.listAssets().filter((a) => includeCash || a.id !== "usd-coin");
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return list.map((a) => '<option value="' + esc(a.id) + '" ' + (a.id === selected ? "selected" : "") + '>' + esc(a.symbol) + " · " + esc(a.name) + (a.chain ? " (" + esc(a.chain) + ")" : "") + (a.dex ? " · DexScreener" : "") + '</option>').join("");
  }

  function priceCell(id) {
    const q = M.getQuote(id);
    if (!q) return state.marketsError ? "Unavailable" : "…";
    return usd(q.price);
  }

  function chartBtnFor(a) {
    if (String(a.id).startsWith("dex:")) { const parts = String(a.id).split(":"); return '<button type="button" class="mini-btn mini-btn-chart" data-chart-open="' + esc(parts[1] + "|" + parts.slice(2).join(":") + "||" + a.symbol) + '">' + ICON.chart + 'Chart</button>'; }
    return '<button type="button" class="mini-btn mini-btn-chart" data-chart-major="' + esc(a.id) + '">' + ICON.chart + 'Chart</button>';
  }
  function marketRow(a, { actions = true } = {}) {
    const q = M.getQuote(a.id) || {};
    return '<tr>' +
      '<td><button type="button" class="asset-cell coin-link" ' + (String(a.id).startsWith("dex:") ? 'data-chart-open="' + esc(String(a.id).split(":")[1] + "|" + String(a.id).split(":").slice(2).join(":") + "||" + a.symbol) + '"' : 'data-chart-major="' + esc(a.id) + '"') + ' aria-label="Open ' + esc(a.symbol) + ' chart">' + (a.image ? '<img src="' + esc(a.image) + '" alt="" width="22" height="22" loading="lazy">' : '<span class="asset-dot">' + esc(a.symbol.slice(0, 1)) + '</span>') +
        '<span><strong>' + esc(a.symbol) + '</strong><small>' + esc(a.name) + (a.chain ? " · " + esc(a.chain) : "") + '</small></span></button></td>' +
      '<td class="num">' + (q.price != null ? usd(q.price) : "…") + '</td>' +
      '<td class="num ' + pctClass(q.change1h) + '">' + pct(q.change1h) + '</td>' +
      '<td class="num ' + pctClass(q.change24h) + '">' + pct(q.change24h) + '</td>' +
      '<td class="num hide-sm ' + pctClass(q.change7d) + '">' + pct(q.change7d) + '</td>' +
      '<td class="num hide-sm">' + compact(q.volume24h) + '</td>' +
      '<td class="num hide-sm">' + (q.liquidity != null ? compact(q.liquidity) : compact(q.marketCap)) + '</td>' +
      '<td class="num"><div class="row-actions">' + chartBtnFor(a) + (actions ? '<button type="button" class="mini-btn" data-watch-asset="' + esc(a.id) + '">Watch</button>' : "") + '</div></td>' +
      '</tr>';
  }

  function marketTable(list, opts) {
    if (!list || !list.length) return '<p class="field-hint">Nothing to show yet.</p>';
    return '<div class="table-wrap"><table class="market-table markets-list"><thead><tr><th>Asset</th><th class="num">Price</th><th class="num">1h</th><th class="num">24h</th><th class="num hide-sm">7d</th><th class="num hide-sm">Volume 24h</th><th class="num hide-sm">Liquidity / MCap</th><th></th></tr></thead><tbody>' +
      list.map((a) => marketRow(a, opts)).join("") + '</tbody></table></div>';
  }

  function bindWatchButtons(root) {
    root.querySelectorAll("[data-watch-asset]").forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-watch-asset");
      if (!state.wallet) { showToast("Connect a wallet to add this to an agent."); onConnectClick(); return; }
      const agents = state.data.agents;
      if (!agents.length) { showToast("Create an agent first, then add " + sym(id) + " to its watchlist."); navigate("#create"); return; }
      const a = agents[0];
      if (!a.watchlist.includes(id)) a.watchlist.push(id);
      saveWalletState();
      showToast(sym(id) + " added to " + a.name + "'s watchlist");
    }));
  }

  // ---------------------------------------------------------------- chains (Solana, Ethereum, BNB, Bitcoin)
  let logoSeq = 0;
  function chainLogo(id, size) {
    const n = size || 14, g = "cg" + (++logoSeq);
    const open = '<svg class="chain-logo" viewBox="0 0 24 24" width="' + n + '" height="' + n + '" aria-hidden="true" focusable="false">';
    if (id === "solana") return open + '<defs><linearGradient id="' + g + '" x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#9945FF"/><stop offset="1" stop-color="#14F195"/></linearGradient></defs><path fill="url(#' + g + ')" d="M6.3 15.7a.8.8 0 0 1 .56-.23h14.3c.36 0 .54.43.28.68l-2.8 2.8a.8.8 0 0 1-.56.23H3.78c-.36 0-.54-.43-.28-.68zM6.3 4.83a.8.8 0 0 1 .56-.23h14.3c.36 0 .54.43.28.68l-2.8 2.8a.8.8 0 0 1-.56.23H3.78c-.36 0-.54-.43-.28-.68zM18.64 10.23a.8.8 0 0 0-.56-.23H3.78c-.36 0-.54.43-.28.68l2.8 2.8c.15.15.35.23.56.23h14.3c.36 0 .54-.43.28-.68z"/></svg>';
    if (id === "ethereum") return open + '<path fill="#627EEA" d="M12 1.8 5.6 12.3 12 16.1z"/><path fill="#3F55C4" d="M12 1.8v14.3l6.4-3.8z"/><path fill="#8CA0F2" d="M12 17.3 5.6 13.5 12 22.2z"/><path fill="#627EEA" d="M12 17.3v4.9l6.4-8.7z"/></svg>';
    if (id === "bsc") return open + '<path fill="#F0B90B" d="M12 2.6l3 3-3 3-3-3zM6.2 8.4l3 3-3 3-3-3zm11.6 0 3 3-3 3-3-3zM12 8.4l3 3-3 3-3-3zm0 6.8 3 3-3 3-3-3z"/></svg>';
    if (id === "bitcoin") return open + '<circle cx="12" cy="12" r="10.4" fill="#F7931A"/><path fill="#fff" d="M16.2 10.6c.2-1.5-.9-2.3-2.5-2.8l.5-2.1-1.3-.3-.5 2-1-.25.5-2-1.3-.33-.5 2.1-2.5-.62-.35 1.38s.95.22.93.23c.52.13.61.47.6.75l-1.4 5.6c-.06.15-.22.38-.58.29.01.02-.94-.23-.94-.23l-.64 1.48 2.4.6-.53 2.1 1.28.32.53-2.1 1.02.27-.52 2.08 1.3.32.53-2.1c2.2.42 3.85.25 4.55-1.74.56-1.6-.03-2.53-1.19-3.13.85-.2 1.48-.75 1.65-1.9zm-2.93 4.1c-.4 1.6-3.1.74-3.98.52l.71-2.84c.88.22 3.7.65 3.27 2.32zm.4-4.12c-.36 1.46-2.6.72-3.34.54l.64-2.58c.73.18 3.08.52 2.7 2.04z"/></svg>';
    return "";
  }
  const CHAIN_FILTERS = [["all", "All"], ["solana", "Solana"], ["ethereum", "Ethereum"], ["bsc", "BNB"], ["bitcoin", "Bitcoin"]];
  const CHAIN_NAME = { solana: "Solana", ethereum: "Ethereum", bsc: "BNB Chain", bitcoin: "Bitcoin" };
  function assetChainKey(a) {
    if (!a) return "";
    if (String(a.id || "").startsWith("dex:")) return String(a.id).split(":")[1];
    const c = String(a.chain || "");
    return c === "Solana" ? "solana" : c === "Ethereum" ? "ethereum" : c === "BNB Chain" ? "bsc" : c === "Bitcoin" ? "bitcoin" : "";
  }
  function chainTag(l) { return '<span class="tag tag-chain">' + chainLogo(l.chainId, 12) + esc(l.chain || CHAIN_NAME[l.chainId] || l.chainId) + '</span>'; }
  function chainPillsHtml() {
    const cur = state.marketsChain || "all";
    return '<div class="chain-pills" role="group" aria-label="Filter by chain">' + CHAIN_FILTERS.map(([k, label]) =>
      '<button type="button" class="chain-pill' + (cur === k ? " is-active" : "") + '" data-chain="' + k + '" aria-pressed="' + (cur === k) + '">' + (k === "all" ? '<span class="chain-all" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' : chainLogo(k, 15)) + '<span>' + label + '</span></button>').join("") + '</div>';
  }
  function byChain(rows) { const cur = state.marketsChain || "all"; return cur === "all" ? (rows || []) : (rows || []).filter((r) => r.chainId === cur); }
  function registerBtc(l) { if (l && l.chainId === "bitcoin" && l.cgId && M.registerAsset) M.registerAsset({ id: l.cgId, symbol: l.symbol, name: l.name, chain: "Bitcoin", meme: l.btcKind !== "Layer 1", image: l.image }); }
  function btcQuote(id) {
    const rows = [].concat((state.trending && state.trending.rows) || [], (state.newPairs && state.newPairs.rows) || []);
    const r = rows.find((x) => x.cgId === id);
    return r ? { price: r.priceUsd, change24h: r.change24h, volume24h: r.volume24h, marketCap: r.marketCap, image: r.image, name: r.name, symbol: r.symbol } : null;
  }

  // ---------------------------------------------------------------- markets page
  function socialBadges(l) {
    const b = [l.hasTwitter ? '<span class="badge badge-soc">X</span>' : '', l.hasTelegram ? '<span class="badge badge-soc">TG</span>' : '', l.hasWebsite ? '<span class="badge badge-soc">Web</span>' : ''].join("");
    return b || '<span class="muted small">none</span>';
  }
  function chartKey(l) { return esc(l.chainId + "|" + l.address + "|" + (l.pairAddress || "") + "|" + (l.symbol || "")); }
  function chartAttr(l) { return l.chainId === "bitcoin" && l.cgId ? 'data-chart-major="' + esc(l.cgId) + '"' : 'data-chart-open="' + chartKey(l) + '"'; }
  function toolButtons(l) {
    const sol = l.chainId === "solana";
    if (l.chainId === "bitcoin") { registerBtc(l); return '<div class="row-actions"><button type="button" class="mini-btn mini-btn-chart" ' + chartAttr(l) + '>' + ICON.chart + 'Chart</button><a class="mini-btn" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">CoinGecko</a></div>'; }
    return '<div class="row-actions">' + '<button type="button" class="mini-btn mini-btn-chart" data-chart-open="' + chartKey(l) + '">' + ICON.chart + 'Chart</button>' +
      (sol ? '<button type="button" class="mini-btn" data-tool="rugcheck" data-addr="' + esc(l.address) + '">Rugcheck</button>' : '<button type="button" class="mini-btn" disabled title="Rugcheck covers Solana tokens">Rugcheck</button>') +
      '<button type="button" class="mini-btn mini-btn-accent" data-tool="analyzer" data-addr="' + esc(l.address) + '">Analyze &amp; Vamp</button></div>';
  }
  function coinCell(l) {
    return '<button type="button" class="asset-cell coin-link" ' + chartAttr(l) + ' aria-label="Open ' + esc(l.symbol || "coin") + ' chart">' + tokenImg(l.image, l.symbol || l.name, "tok-img-sm") + '<span><strong>' + esc(l.symbol || shortAddr(l.address)) + '</strong><small>' + esc(l.name || "") + '</small></span></button>';
  }
  function trendingTable(rows) {
    return '<div class="table-wrap"><table class="market-table mkt-trending"><thead><tr><th>Coin</th><th>Chain</th><th class="num">Price</th><th class="num">24h</th><th class="num">Liquidity</th><th class="num hide-sm">Volume 24h</th><th class="num hide-sm">Boost</th><th></th></tr></thead><tbody>' +
      rows.map((l) => '<tr><td>' + coinCell(l) + '</td><td>' + chainTag(l) + '</td><td class="num">' + (l.priceUsd != null ? usd(l.priceUsd) : "–") + '<small class="mob-sub"><span class="' + pctClass(l.change24h) + '">' + pct(l.change24h) + '</span> · Liq ' + compact(l.liquidityUsd) + '</small><small class="mob-sub">Vol ' + compact(l.volume24h) + '</small></td>' +
        '<td class="num ' + pctClass(l.change24h) + '">' + pct(l.change24h) + '</td><td class="num ' + (l.liquidityUsd != null && l.liquidityUsd < 10000 ? "is-down" : "") + '">' + compact(l.liquidityUsd) + '</td>' +
        '<td class="num hide-sm">' + compact(l.volume24h) + '</td><td class="num hide-sm">' + (l.boost ? esc(l.boost) : l.btcKind ? esc(l.btcKind) : "–") + '</td><td class="num">' + toolButtons(l) + '</td></tr>').join("") + '</tbody></table></div>';
  }
  function newPairsTable(rows) {
    return '<div class="table-wrap"><table class="market-table mkt-new"><thead><tr><th>Pair</th><th>Chain</th><th class="num">Age</th><th class="num">Liquidity</th><th class="num hide-sm">Volume 24h</th><th class="hide-sm">Socials</th><th></th></tr></thead><tbody>' +
      rows.map((l) => '<tr><td>' + coinCell(l) + '</td><td>' + chainTag(l) + '</td><td class="num">' + (l.pairCreatedAt ? ageText(l.pairCreatedAt) : esc(l.btcKind || "–")) + '<small class="mob-sub">' + esc(l.chain) + '</small></td>' +
        '<td class="num ' + (l.liquidityUsd != null && l.liquidityUsd < 10000 ? "is-down" : "") + '">' + compact(l.liquidityUsd) + '<small class="mob-sub mob-soc">' + socialBadges(l) + '</small></td><td class="num hide-sm">' + compact(l.volume24h) + '</td>' +
        '<td class="hide-sm">' + socialBadges(l) + '</td><td class="num">' + toolButtons(l) + '</td></tr>').join("") + '</tbody></table></div>';
  }

  // ---- short-lived cache (memory + localStorage) for instant paints
  const CACHE_PREFIX = "mneme_cache_v11_";
  function cacheSet(k, v) { try { global.localStorage.setItem(CACHE_PREFIX + k, JSON.stringify({ t: Date.now(), v })); } catch (_) {} }
  function cacheGet(k, maxAgeMs) { try { const o = JSON.parse(global.localStorage.getItem(CACHE_PREFIX + k) || "null"); if (o && Date.now() - o.t < maxAgeMs) return o; } catch (_) {} return null; }
  const FEED_TTL = 90 * 1000;          // revalidate after 90s
  const FEED_SHOW_STALE = 30 * 60 * 1000; // stale rows still paint instantly for 30 min while refreshing
  state.feedAt = { trending: 0, newPairs: 0 };
  (function hydrateCaches() {
    const t = cacheGet("trending", FEED_SHOW_STALE); if (t && t.v && t.v.ok) { state.trending = t.v; state.feedAt.trending = t.t; }
    const n = cacheGet("newPairs", FEED_SHOW_STALE); if (n && n.v && n.v.ok) { state.newPairs = n.v; state.feedAt.newPairs = n.t; }
    const r = cacheGet("radar", 10 * 60 * 1000); if (r && r.v && r.v.items) state.radar = r.v;
  })();
  setTimeout(() => { if (state.trending) warmImages(state.trending.rows); if (state.newPairs) warmImages(state.newPairs.rows); }, 300);
  function onMarketsData() { if (parseRoute(global.location.hash).view === "markets") updateMarketsBody(); scheduleWarmLayout(); }
  // Lay out every Markets tab once, off-screen, in idle time: fonts (incl. fallback glyphs in token names),
  // images and styles are resolved before the first click, so tab switches paint in a single frame.
  let warmTimer = 0;
  function scheduleWarmLayout() {
    clearTimeout(warmTimer);
    warmTimer = setTimeout(() => {
      const run = () => {
        const box = document.createElement("div");
        box.setAttribute("aria-hidden", "true");
        box.style.cssText = "position:absolute;left:-10000px;top:0;width:" + Math.min(1140, global.innerWidth) + "px;visibility:hidden;pointer-events:none;";
        box.className = "container";
        box.innerHTML = '<div class="app-shell">' + ["trending", "new", "majors"].map((t) => marketsBodyHtml(t)).join("") + '</div>';
        box.querySelectorAll("img[loading=lazy]").forEach((i) => i.removeAttribute("loading"));
        document.body.appendChild(box);
        void box.offsetHeight;
        setTimeout(() => box.remove(), 4000);
      };
      if (global.requestIdleCallback) global.requestIdleCallback(run, { timeout: 1500 }); else run();
    }, 250);
  }
  function loadFeed(key, fn, force) {
    const flag = "_" + key + "Loading";
    if (state[flag]) return state[flag];
    if (!force && state[key] && state[key].ok && Date.now() - state.feedAt[key] < FEED_TTL) return Promise.resolve(state[key]);
    state[flag] = fn(30).then((r) => {
      if (r && r.ok) { state[key] = r; state.feedAt[key] = Date.now(); cacheSet(key, r); warmImages(r.rows); }
      else if (!state[key]) state[key] = r || { ok: false, rows: [] };
      return state[key];
    }).catch(() => { if (!state[key]) state[key] = { ok: false, rows: [] }; return state[key]; })
      .finally(() => { state[flag] = null; onMarketsData(); });
    return state[flag];
  }
  // decode row logos in idle time so switching tabs never waits on image decoding
  const warmed = new Set();
  function warmImages(rows) {
    const urls = (rows || []).map((x) => x && x.image).filter((u) => u && !warmed.has(u)).slice(0, 40);
    if (!urls.length) return;
    const run = () => urls.forEach((u) => { warmed.add(u); const im = new Image(); im.referrerPolicy = "no-referrer"; im.decoding = "async"; im.src = u; if (im.decode) im.decode().catch(() => {}); });
    if (global.requestIdleCallback) global.requestIdleCallback(run, { timeout: 2000 }); else setTimeout(run, 200);
  }
  let majorsLoading = null;
  function loadMajors(force) {
    if (majorsLoading) return majorsLoading;
    if (!force && state.marketsLoaded && M.quotesAge && M.quotesAge() < FEED_TTL) return Promise.resolve(true);
    majorsLoading = refreshMarkets().finally(() => { majorsLoading = null; onMarketsData(); });
    return majorsLoading;
  }
  function prefetchMarkets(force) {
    return Promise.all([loadFeed("trending", Intel.trending, force), loadFeed("newPairs", Intel.newPairs, force), loadMajors(force)]);
  }
  function loadMarketFeeds(force) { prefetchMarkets(force); }

  function marketsBodyHtml(tabOverride) {
    const tab = tabOverride || state.marketsTab || "trending";
    let body = "";
    const cur = state.marketsChain || "all";
    const chainEmpty = (what) => '<p class="field-hint">No ' + (cur === "all" ? "" : esc(CHAIN_NAME[cur]) + " ") + what + ' right now.</p>';
    if (state.searchResults && !tabOverride) { const sr = cur === "all" ? state.searchResults : state.searchResults.filter((a) => assetChainKey(a) === cur); body = '<p class="field-hint">Results for "' + esc(state.searchQuery) + '".</p>' + (sr.length ? marketTable(sr) : chainEmpty("results")); }
    else if (tab === "trending") {
      const r = state.trending;
      body = !r ? '<p class="field-hint scan-pulse">Loading trending memecoins…</p>' : !r.ok ? '<p class="field-hint">Couldn\'t load trending coins from DexScreener right now. Try Refresh.</p>'
        : (byChain(r.rows).length ? trendingTable(byChain(r.rows)) : chainEmpty("trending coins")) +
'';
    } else if (tab === "new") {
      const r = state.newPairs;
      body = !r ? '<p class="field-hint scan-pulse">Loading new pairs…</p>' : !r.ok ? '<p class="field-hint">Couldn\'t load new pairs from DexScreener right now. Try Refresh.</p>'
        : (byChain(r.rows).length ? newPairsTable(byChain(r.rows)) : chainEmpty("new pairs")) + (cur === "bitcoin" ? '<p class="field-hint">Bitcoin has no DEX pair launches, so this shows active Runes and BRC-20 tokens.</p>' : "") +
'';
    } else body = marketTable(cur === "all" ? M.BUILTIN : M.BUILTIN.filter((a) => assetChainKey(a) === cur), { actions: false }) + (state.marketsError ? '<p class="field-hint">Some prices could not be loaded. Refresh to try again.</p>' : "");
    const at = tab === "trending" ? state.feedAt.trending : tab === "new" ? state.feedAt.newPairs : (M.quotesAge ? Date.now() - M.quotesAge() : 0);
    const loading = tab === "trending" ? state._trendingLoading : tab === "new" ? state._newPairsLoading : majorsLoading;
    if ((tabOverride || !state.searchResults) && at > 0 && isFinite(at)) body += '<p class="field-hint feed-age"><span class="sdot ' + (loading ? "sdot-wait" : "sdot-ok") + '"></span>' + (loading ? "Refreshing live data · last update " : "Live · updated ") + esc(agoText(at)) + '</p>';
    return body;
  }
  function agoText(t) { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 5 ? "just now" : s < 60 ? s + "s ago" : Math.round(s / 60) + " min ago"; }
  function bindMarketsBody(root) {
    root.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => openTool(b.getAttribute("data-tool"), b.getAttribute("data-addr"))));
    bindImgFallbacks(root);
    bindWatchButtons(root);
  }
  function updateMarketsBody() {
    const box = appMount.querySelector("[data-mkt-body]");
    if (!box) { renderMarkets(); return; }
    const tab = state.marketsTab || "trending";
    appMount.querySelectorAll("[data-tab]").forEach((b) => { const on = b.getAttribute("data-tab") === tab && !state.searchResults; b.classList.toggle("is-active", on); b.setAttribute("aria-selected", String(on)); });
    box.innerHTML = marketsBodyHtml();
    bindMarketsBody(box);
  }

  function renderMarkets() {
    const tab = state.marketsTab || "trending";
    appMount.innerHTML =
      '<div class="app-header"><div><span class="cockpit-kicker">MARKET TELEMETRY · LIVE</span><h1 class="app-title">Markets</h1></div>' +
      '<div class="app-actions"><button type="button" class="btn btn-secondary" data-refresh-markets>Refresh</button></div></div>' +
      '<div class="tabs" role="tablist" aria-label="Market views">' +
        '<button type="button" role="tab" class="tab ' + (tab === "trending" && !state.searchResults ? "is-active" : "") + '" data-tab="trending">' + ICON.flame + 'Trending</button>' +
        '<button type="button" role="tab" class="tab ' + (tab === "new" && !state.searchResults ? "is-active" : "") + '" data-tab="new">' + ICON.spark + 'New Pairs</button>' +
        '<button type="button" role="tab" class="tab ' + (tab === "majors" && !state.searchResults ? "is-active" : "") + '" data-tab="majors">' + ICON.layers + 'Majors</button>' +
      '</div>' + chainPillsHtml() +
      '<form class="search-row" data-market-search><input class="input" type="search" name="q" placeholder="Search coin or paste CA" value="' + esc(state.searchQuery) + '" aria-label="Search coins"><button class="btn btn-secondary" type="submit">Search</button>' + (state.searchResults ? '<button class="btn btn-ghost" type="button" data-clear-search>Clear</button>' : "") + '</form>' +
      '<div class="mkt-body" data-mkt-body>' + marketsBodyHtml() + '</div>';

    appMount.querySelector("[data-market-search]")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const q = String(new FormData(e.target).get("q") || "").trim();
      if (!q) return;
      if (Intel.isAddress(q)) { openTool(Intel.isAddress(q) === "solana" ? "rugcheck" : "analyzer", q); return; }
      state.searchQuery = q;
      showToast("Searching…");
      state.searchResults = await M.search(q);
      renderMarkets();
    });
    appMount.querySelector("[data-clear-search]")?.addEventListener("click", () => { state.searchResults = null; state.searchQuery = ""; renderMarkets(); });
    appMount.querySelectorAll("[data-chain]").forEach((b) => b.addEventListener("click", () => {
      state.marketsChain = b.getAttribute("data-chain");
      appMount.querySelectorAll("[data-chain]").forEach((x) => { const on = x === b; x.classList.toggle("is-active", on); x.setAttribute("aria-pressed", String(on)); });
      updateMarketsBody();
    }));
    appMount.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      const hadSearch = !!state.searchResults;
      state.marketsTab = b.getAttribute("data-tab"); state.searchResults = null; state.searchQuery = "";
      if (hadSearch) renderMarkets(); else updateMarketsBody();
      prefetchMarkets(false);
    }));
    appMount.querySelector("[data-refresh-markets]")?.addEventListener("click", () => {
      const p = prefetchMarkets(true);
      updateMarketsBody();
      showToast("Refreshing live data…");
      return p;
    });
    bindMarketsBody(appMount.querySelector("[data-mkt-body]") || appMount);
    // stale-while-revalidate: painted above from memory, refresh quietly now
    setTimeout(() => prefetchMarkets(false), 0);
  }

  function bindImgFallbacks(root) {
    root.querySelectorAll(".tok-img[data-letter]").forEach((img) => img.addEventListener("error", () => {
      const span = document.createElement("span");
      span.className = img.className.replace("tok-img ", "tok-img tok-fallback ");
      span.textContent = img.getAttribute("data-letter");
      img.replaceWith(span);
    }, { once: true }));
  }

  /** Open Rugcheck or Analyze & Vamp for an address from anywhere (Markets, landing). Starts a local session if needed. */
  async function openTool(tool, addr) {
    if (!state.wallet) await connect("local", { silent: true });
    if (!state.wallet) return;
    let a = state.data.agents.find((x) => x.kind === "analyst") || state.data.agents[0];
    if (!a) {
      a = createAgentBase(STARTERS.analyst.name, "analyst");
      state.data.agents.unshift(a);
      remember(a, "agent", "reply", "Agent created to check coins for you. Every scan is remembered.");
      saveWalletState();
    }
    if (tool === "rugcheck") { a._rugInput = addr; a._pendingRug = addr; }
    else { a._caInput = addr; a._pendingAnalyze = addr; a._launchMode = "ca"; }
    navigate("#agent/" + encodeURIComponent(a.id) + "/" + (tool === "rugcheck" ? "rugcheck" : "analyzer"));
  }

  // ---------------------------------------------------------------- portfolio
  function tradingAgent(create) {
    let a = state.data.agents.find((x) => x.kind === "meme") || state.data.agents.find((x) => x.kind === "rebalance");
    if (!a && create) {
      a = createAgentBase(STARTERS.meme.name, "meme");
      state.data.agents.unshift(a);
      remember(a, "agent", "reply", "Agent created to prepare swaps your own wallet signs.");
      saveWalletState();
    }
    return a;
  }
  function portfolioHoldingsHtml() {
    if (!isRealWallet()) {
      return '<div class="pf-empty"><img src="assets/mneme-logo-256.png" width="56" height="56" alt=""><div><strong>Connect a wallet to see your funds</strong><p>Phantom or Solflare shows your SOL and every SPL token you already hold, with live prices. MetaMask shows your ETH balance. Mneme only reads your public address.</p></div><button type="button" class="btn btn-primary" data-pf-connect>Connect Wallet</button></div>';
    }
    const p = state.portfolio;
    if (!p) return '<p class="field-hint scan-pulse">Reading balances from the chain…</p>';
    const errs = (p.errors || []).length ? '<p class="field-hint pf-err">' + p.errors.map(esc).join(" ") + '</p>' : "";
    if (!p.items.length) return (p.ok ? '<p class="field-hint">This wallet holds no tokens right now.</p>' : "") + errs;
    const total = walletTotal();
    return '<div class="table-wrap"><table class="market-table positions-table pf-table"><thead><tr><th>Token</th><th class="num">Amount</th><th class="num hide-sm">Price</th><th class="num">Value</th><th class="num hide-sm">Share</th><th></th></tr></thead><tbody>' +
      p.items.slice(0, 60).map((x) => {
        const sol = p.chain === "solana";
        const isNative = x.mint === Adapter.SOL_MINT || !x.mint;
        const share = total > 0 && x.usdValue ? (x.usdValue / total) * 100 : 0;
        return '<tr><td><div class="asset-cell">' + tokenImg(x.icon, x.symbol, "tok-img-sm") + '<span><strong>' + esc(x.symbol) + '</strong><small>' + esc(x.name) + '</small></span></div></td>' +
          '<td class="num">' + qty(x.amount) + '<small class="mob-sub">' + (x.usdPrice != null ? usd(x.usdPrice) : "no price") + '</small></td><td class="num hide-sm">' + (x.usdPrice != null ? usd(x.usdPrice) : "–") + '</td><td class="num"><strong>' + (x.usdValue != null ? usd(x.usdValue) : "–") + '</strong></td>' +
          '<td class="num hide-sm"><span class="share-bar"><i style="width:' + Math.min(100, share).toFixed(1) + '%"></i></span>' + (share ? share.toFixed(1) + "%" : "–") + '</td>' +
          '<td class="num"><div class="row-actions">' +
            (sol ? '<button type="button" class="mini-btn mini-btn-chart" data-chart-open="' + esc("solana|" + (isNative ? Adapter.SOL_MINT : x.mint) + "|" + (x.pairAddress || "") + "|" + x.symbol) + '">' + ICON.chart + 'Chart</button>' : '') +
            (sol && !isNative && x.symbol !== "USDC" && x.symbol !== "USDT" ? '<button type="button" class="mini-btn" data-pf-rug="' + esc(x.mint) + '">Rugcheck</button>' : '') +
            (sol ? '<button type="button" class="mini-btn mini-btn-accent" data-pf-swap="' + esc(x.mint) + '" data-sym="' + esc(x.symbol) + '">Swap</button>' : '') +
          '</div></td></tr>';
      }).join("") + '</tbody></table></div>' + errs;
  }
  function renderPortfolio() {
    const real = isRealWallet();
    const p = state.portfolio;
    const agents = state.wallet ? state.data.agents : [];
    const native = real && p && p.items ? p.items.find((x) => x.symbol === "SOL" || x.symbol === "ETH") : null;
    const custom = Adapter.getCustomRpc();
    const agentGrid = agents.length ? '<div class="pf-agents">' + agents.map((a) => {
      const st = memoryStats(a);
      const on = a.status === "active";
      return '<a class="pf-agent" href="#agent/' + encodeURIComponent(a.id) + '"><div class="pf-agent-top"><span class="pf-agent-id">' + mascotImg(mascotOf(a), 44, { cls: "agent-avatar agent-avatar--sm", alt: "" }) + '<strong>' + esc(a.name) + '</strong></span><span class="status-pill"><span class="status-dot ' + (on ? "" : "status-dot--off") + '" aria-hidden="true"></span>' + (on ? "On" : "Paused") + '</span></div>' +
        '<span class="agent-job">' + esc(kindLabel(a)) + '</span>' +
        '<div class="pf-agent-meta"><span><strong>' + st.rules + '</strong> rules</span><span><strong>' + st.rugchecks + '</strong> Rugchecks</span><span><strong>' + a.signals.filter((x) => x.status === "ready").length + '</strong> to sign</span></div>' +
        '<span class="pf-open">Open ' + ICON.right + '</span></a>';
    }).join("") + '</div>' : '<div class="pf-empty pf-empty--slim"><div><strong>No agents yet</strong><p>Launch an agent and it shows up here with its status and remembered rules.</p></div><a class="btn btn-primary" href="#create">+ Launch agent</a></div>';
    appMount.innerHTML =
      '<div class="app-header"><div><span class="cockpit-kicker">PORTFOLIO · ON-CHAIN STATE</span><h1 class="app-title">Portfolio</h1></div>' +
        '<div class="app-actions">' + (real ? '<button type="button" class="btn btn-secondary" data-pf-refresh>Refresh balances</button>' : '') + '</div></div>' +
      '<div class="pf-summary">' +
        '<div class="stat-card"><span class="stat-label">Total value</span><div class="stat-value">' + (real ? (p && p.ok ? usd(walletTotal()) : state.portfolioLoading || !p ? "…" : "–") : "–") + '</div><span class="stat-meta">' + (real ? esc(state.wallet.label) + ' · <code>' + esc(Adapter.shortenAddress(state.wallet.address, 4, 4)) + '</code>' : 'No wallet connected') + '</span></div>' +
        '<div class="stat-card"><span class="stat-label">' + (native ? esc(native.symbol) + ' balance' : 'Native balance') + '</span><div class="stat-value">' + (native ? qty(native.amount) : "–") + '</div><span class="stat-meta">' + (native && native.usdValue != null ? usd(native.usdValue) : "Gas for swaps and launches") + '</span></div>' +
        '<div class="stat-card"><span class="stat-label">Tokens held</span><div class="stat-value">' + (real && p ? p.items.filter((x) => x.symbol !== "SOL" && x.symbol !== "ETH").length : "–") + '</div><span class="stat-meta">' + agents.length + ' agent' + (agents.length === 1 ? '' : 's') + ' · ' + agents.filter((a) => a.status === "active").length + ' on</span></div>' +
      '</div>' +
      '<section class="panel pf-panel"><div class="panel-head"><h2 class="panel-title">Wallet funds &amp; holdings</h2>' + (real ? '<span class="tag">On-chain · live</span>' : '') + '</div>' + portfolioHoldingsHtml() +
        '<details class="pf-rpc"' + (real && p && (p.errors || []).length ? ' open' : '') + '><summary>Custom RPC URL (optional)' + (custom ? ' <span class="tag">Saved</span>' : '') + '</summary>' +
          '<form class="inline-setting" data-rpc-form><input class="input" name="rpc" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://mainnet.helius-rpc.com/?api-key=…" value="' + esc(custom) + '" aria-label="Custom Solana RPC URL" style="flex:1 1 260px;"><button class="mini-btn" type="submit">Save</button>' + (custom ? '<button class="mini-btn" type="button" data-rpc-clear>Clear</button>' : '') + '</form>' +
          '<p class="field-hint">Free Helius or QuickNode URL. Saved in this browser.</p></details>' +
      '</section>' +
      '<section class="panel pf-panel"><div class="panel-head"><h2 class="panel-title">Your agents</h2>' + (agents.length ? '<a class="mini-btn" href="#create">+ Launch agent</a>' : '') + '</div>' + agentGrid + '</section>';
    bindImgFallbacks(appMount);
    appMount.querySelector("[data-pf-connect]")?.addEventListener("click", onConnectClick);
    appMount.querySelector("[data-pf-refresh]")?.addEventListener("click", async (e) => { e.currentTarget.disabled = true; state.portfolio = null; renderPortfolio(); await loadPortfolio(); if (parseRoute(global.location.hash).view === "portfolio") renderPortfolio(); });
    const rf = appMount.querySelector("[data-rpc-form]");
    rf?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try { Adapter.setCustomRpc(String(new FormData(rf).get("rpc") || "")); } catch (err) { showToast(err.message); return; }
      showToast(Adapter.getCustomRpc() ? "Custom RPC saved" : "Custom RPC cleared");
      if (real) { state.portfolio = null; renderPortfolio(); await loadPortfolio(); }
      if (parseRoute(global.location.hash).view === "portfolio") renderPortfolio();
    });
    appMount.querySelector("[data-rpc-clear]")?.addEventListener("click", () => { Adapter.setCustomRpc(""); showToast("Custom RPC cleared"); renderPortfolio(); });
    appMount.querySelectorAll("[data-pf-rug]").forEach((b) => b.addEventListener("click", () => openTool("rugcheck", b.getAttribute("data-pf-rug"))));
    appMount.querySelectorAll("[data-pf-swap]").forEach((b) => b.addEventListener("click", async () => {
      await ensureSession();
      const a = tradingAgent(true);
      const sym = b.getAttribute("data-sym");
      const known = Adapter.KNOWN_TOKENS.some((k) => k.symbol === sym);
      a._swap = { from: known ? sym : b.getAttribute("data-pf-swap"), to: sym === "USDC" ? "SOL" : "USDC", amount: "" };
      saveWalletState();
      navigate("#agent/" + encodeURIComponent(a.id) + "/trading");
    }));
    if (real && !state.portfolio && !state.portfolioLoading) loadPortfolio().then(() => { if (parseRoute(global.location.hash).view === "portfolio" && !isTyping()) renderPortfolio(); });
    updateLogoState();
  }

  // ---------------------------------------------------------------- live chart modal (every coin)
  const TV_EXCHANGE = { HYPE: "BYBIT:HYPEUSDT", SATS: "BINANCE:1000SATSUSDT", BABYDOGE: "BINANCE:1MBABYDOGEUSDT" };
  const MAJOR_DEX = {
    MEW: ["solana", "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5"], MOODENG: ["solana", "ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY"],
    FARTCOIN: ["solana", "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump"], POPCAT: ["solana", "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr"],
    SPX: ["ethereum", "0xe0f63a424a4439cbe457d80e4f4b51ad25b2c56c"], MOG: ["ethereum", "0xaaee1a9723aadb7afa2810263653a34ba2c21c7a"], BRETT: ["base", "0x532f27101965dd16442e59d40670faf5ebb142e4"]
  };
  function findCoinRow(chainId, address) {
    const lc = String(address || "").toLowerCase();
    const pools = [(state.trending && state.trending.rows) || [], (state.newPairs && state.newPairs.rows) || [], state.launches || [], walletItems().map((x) => ({ chainId: "solana", address: x.mint, symbol: x.symbol, name: x.name, image: x.icon, priceUsd: x.usdPrice, change24h: x.change24h, liquidityUsd: x.liquidityUsd, pairAddress: x.pairAddress }))];
    for (const list of pools) { const hit = list.find((l) => String(l.address || "").toLowerCase() === lc && (!chainId || !l.chainId || l.chainId === chainId)); if (hit) return hit; }
    return null;
  }
  function chartModal() {
    let el = document.getElementById("chart-modal");
    if (el) return el;
    el = document.createElement("div");
    el.id = "chart-modal"; el.className = "chart-modal"; el.hidden = true;
    el.innerHTML = '<div class="chart-backdrop" data-chart-close></div><div class="chart-card" role="dialog" aria-modal="true" aria-labelledby="chart-title" tabindex="-1"><div class="chart-head" data-chart-head></div><div class="chart-frame" data-chart-frame></div></div>';
    document.body.appendChild(el);
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-chart-close]")) { closeChart(); return; }
      const t = e.target.closest("[data-chart-tool]");
      if (t) { closeChart(); openTool(t.getAttribute("data-chart-tool"), t.getAttribute("data-addr")); }
    });
    return el;
  }
  let chartReturnFocus = null;
  function closeChart() {
    const el = document.getElementById("chart-modal");
    if (!el || el.hidden) return;
    el.hidden = true;
    el.querySelector("[data-chart-frame]").innerHTML = "";
    document.documentElement.classList.remove("chart-open");
    if (chartReturnFocus && chartReturnFocus.focus && document.contains(chartReturnFocus)) chartReturnFocus.focus({ preventScroll: true });
  }
  function chartHeadHtml(c) {
    const sol = c.chainId === "solana";
    return tokenImg(c.image, c.symbol || c.name, "tok-img-md") +
      '<div class="chart-id"><h2 id="chart-title">' + esc(c.symbol || shortAddr(c.address || "")) + ' <small class="muted">' + esc(c.name || "") + '</small>' + (c.chain ? ' <span class="tag">' + esc(c.chain) + '</span>' : '') + '</h2>' +
        '<div class="chart-stats"><span><em>Price</em><strong>' + (c.priceUsd != null ? usd(c.priceUsd) : "–") + '</strong></span><span><em>24h</em><strong class="' + pctClass(c.change24h) + '">' + (c.change24h != null ? pct(c.change24h) : "–") + '</strong></span><span><em>' + (c.liquidityUsd != null ? "Liquidity" : "Volume 24h") + '</em><strong>' + compact(c.liquidityUsd != null ? c.liquidityUsd : c.volume24h) + '</strong></span></div></div>' +
      '<div class="chart-actions">' +
        (c.address ? (sol ? '<button type="button" class="mini-btn" data-chart-tool="rugcheck" data-addr="' + esc(c.address) + '">Rugcheck</button>' : '') + '<button type="button" class="mini-btn mini-btn-accent" data-chart-tool="analyzer" data-addr="' + esc(c.address) + '">Analyze &amp; Vamp</button>' : '') +
        (c.ext ? '<a class="mini-btn hide-xs" href="' + esc(c.ext) + '" target="_blank" rel="noopener noreferrer">' + esc(c.extLabel || "Open") + ' ' + ICON.ext + '</a>' : '') +
        '<button type="button" class="chart-x" data-chart-close aria-label="Close chart">' + ICON.x + '</button></div>';
  }
  /** Open the live chart modal. c: { chainId, address, pairAddress, symbol } or { major: coingeckoId } */
  const CG_TV_OK = { BTC: 1, ORDI: 1, SATS: 1, STX: 1 };
  function needsCgChart(asset, symU) { return (asset && asset.chain === "Bitcoin" && !CG_TV_OK[symU]) || symU === "DOG"; }
  async function renderCgChart(box, id, symbol) {
    try {
      const cgUrl = "https://api.coingecko.com/api/v3/coins/" + encodeURIComponent(id) + "/market_chart?vs_currency=usd&days=7";
      let d;
      if (await Adapter.hasRelay()) { d = await (await fetch("/api/market?u=" + encodeURIComponent(cgUrl))).json(); if (d && d.__error) throw new Error(d.__error); }
      else { const res = await fetch(cgUrl); if (!res.ok) throw new Error("HTTP " + res.status); d = await res.json(); }
      const pts = (d.prices || []).filter((p) => p && p[1] > 0);
      if (pts.length < 2) throw new Error("no data");
      const W = 800, H = 340, P = 14;
      const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
      const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
      const x = (t) => P + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
      const y = (v) => P + (1 - (v - lo) / Math.max(1e-12, hi - lo)) * (H - 2 * P);
      const line = pts.map((p, i) => (i ? "L" : "M") + x(p[0]).toFixed(1) + " " + y(p[1]).toFixed(1)).join(" ");
      const area = line + " L" + x(t1).toFixed(1) + " " + (H - P) + " L" + x(t0).toFixed(1) + " " + (H - P) + " Z";
      const chg = ((pts[pts.length - 1][1] / pts[0][1]) - 1) * 100;
      const grid = [0.25, 0.5, 0.75].map((f) => '<line x1="0" x2="' + W + '" y1="' + (H * f).toFixed(0) + '" y2="' + (H * f).toFixed(0) + '" stroke="rgba(15,23,42,0.07)"/>').join("");
      box.innerHTML = '<div class="cg-chart"><div class="cg-chart-top"><strong>' + esc(symbol || "") + ' · 7 days</strong><span class="' + pctClass(chg) + '">' + pct(chg) + '</span><span class="muted small">High ' + usd(hi) + ' · Low ' + usd(lo) + '</span></div>' +
        '<svg class="cg-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="7 day price chart"><defs><linearGradient id="cgfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(109,40,217,0.22)"/><stop offset="1" stop-color="rgba(8,145,178,0)"/></linearGradient></defs>' + grid +
        '<path d="' + area + '" fill="url(#cgfill)"/><path d="' + line + '" fill="none" stroke="#6d28d9" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg></div>';
    } catch (e) {
      box.innerHTML = '<p class="field-hint" style="padding:24px;">Live chart unavailable right now. <a class="link" href="https://www.coingecko.com/en/coins/' + esc(id) + '" target="_blank" rel="noopener noreferrer">Open on CoinGecko</a></p>';
    }
  }
  function openChart(c) {
    const el = chartModal();
    let cgChartId = null;
    chartReturnFocus = document.activeElement;
    let info, src;
    if (c.major) {
      const bq = btcQuote(c.major);
      const asset = M.getAsset(c.major) || (bq ? { symbol: bq.symbol, name: bq.name, image: bq.image, chain: "Bitcoin" } : {});
      const q = M.getQuote(c.major) || bq || {};
      const symU = String(asset.symbol || "").toUpperCase();
      const dex = MAJOR_DEX[symU];
      info = { symbol: asset.symbol, name: asset.name, image: asset.image, chain: asset.chain, priceUsd: q.price, change24h: q.change24h, volume24h: q.volume24h, liquidityUsd: q.liquidity };
      if (needsCgChart(asset, symU)) { cgChartId = c.major; info.ext = "https://www.coingecko.com/en/coins/" + encodeURIComponent(c.major); info.extLabel = "CoinGecko"; }
      else if (dex) { info.chainId = dex[0]; info.address = dex[1]; src = "https://dexscreener.com/" + dex[0] + "/" + dex[1] + "?embed=1&theme=light&trades=0&info=0"; info.ext = "https://dexscreener.com/" + dex[0] + "/" + dex[1]; info.extLabel = "DexScreener"; }
      else {
        const tv = TV_EXCHANGE[symU] || ("BINANCE:" + symU + "USDT");
        src = "https://s.tradingview.com/widgetembed/?symbol=" + encodeURIComponent(tv) + "&interval=60&hidesidetoolbar=1&symboledit=0&saveimage=0&toolbarbg=ffffff&studies=%5B%5D&theme=light&style=1&timezone=Etc%2FUTC&withdateranges=1&locale=en";
        info.ext = "https://www.tradingview.com/symbols/" + tv.replace(":", "-") + "/"; info.extLabel = "TradingView";
      }
    } else {
      const row = findCoinRow(c.chainId, c.address) || {};
      info = Object.assign({ chainId: c.chainId, address: c.address, symbol: c.symbol, chain: Intel.chainLabel ? Intel.chainLabel(c.chainId) : c.chainId }, row);
      const target = c.pairAddress || row.pairAddress || c.address;
      src = "https://dexscreener.com/" + encodeURIComponent(c.chainId) + "/" + encodeURIComponent(target) + "?embed=1&theme=light&trades=0&info=0";
      info.ext = "https://dexscreener.com/" + encodeURIComponent(c.chainId) + "/" + encodeURIComponent(target); info.extLabel = "DexScreener";
      if (row.priceUsd == null && c.address) {
        Intel.lookupToken(c.address).then((t) => {
          if (!t || !t.found || el.hidden) return;
          Object.assign(info, { name: t.name, symbol: t.symbol || info.symbol, image: t.image, priceUsd: t.priceUsd, change24h: t.change24h, liquidityUsd: t.liquidityUsd, chain: t.chain });
          const head = el.querySelector("[data-chart-head]"); if (head) { head.innerHTML = chartHeadHtml(info); bindImgFallbacks(head); }
        }).catch(() => {});
      }
    }
    el.querySelector("[data-chart-head]").innerHTML = chartHeadHtml(info);
    bindImgFallbacks(el.querySelector("[data-chart-head]"));
    const frame = el.querySelector("[data-chart-frame]");
    if (cgChartId) { frame.innerHTML = '<p class="chart-loading scan-pulse">Loading live chart…</p>'; renderCgChart(frame, cgChartId, info.symbol); }
    else frame.innerHTML = '<p class="chart-loading scan-pulse">Loading live chart…</p><iframe title="Live chart: ' + esc(info.symbol || "coin") + '" src="' + esc(src) + '" loading="eager" allow="clipboard-write" allowfullscreen></iframe>';
    el.hidden = false;
    document.documentElement.classList.add("chart-open");
    el.querySelector(".chart-card").focus({ preventScroll: true });
  }
  document.addEventListener("click", (e) => {
    let b = e.target.closest && e.target.closest("[data-chart-open],[data-chart-major]");
    if (!b && e.target.closest) {
      const tr = e.target.closest(".market-table tbody tr");
      if (tr && !e.target.closest("button,a,input,select,label,summary") && tr.closest("[data-app-mount]")) b = tr.querySelector("[data-chart-open],[data-chart-major]");
    }
    if (!b) return;
    e.preventDefault();
    if (b.hasAttribute("data-chart-major")) { openChart({ major: b.getAttribute("data-chart-major") }); return; }
    const [chainId, address, pairAddress, symbol] = String(b.getAttribute("data-chart-open")).split("|");
    openChart({ chainId, address, pairAddress, symbol });
  });

  // ---------------------------------------------------------------- dashboard
  function starterCards() {
    return '<div class="starter-grid starter-grid--4">' + Object.entries(STARTERS).map(([k, s]) =>
      '<button type="button" class="starter-card starter-card--m" data-starter="' + k + '">' + mascotImg(s.mascot, 64, { cls: "starter-mascot", alt: "" }) + '<strong>' + esc(s.name) + ' <small class="starter-role">' + esc(s.role) + '</small></strong><span>' + esc(s.desc) + '</span><em>Create in one tap ' + ICON.right + '</em></button>').join("") +
      '<a class="starter-card starter-card--m starter-card--own" href="#create-own">' + '<span class="own-stack" aria-hidden="true">' + CUSTOM_MASCOTS.map((k) => mascotImg(k, 40, { cls: "own-mini", alt: "" })).join("") + '</span>' + '<strong>Make my own</strong><span>Name an agent and give it rules in plain words.</span><em>Start ' + ICON.right + '</em></a></div>';
  }
  function bindStarters() {
    appMount.querySelectorAll("[data-starter]").forEach((b) => b.addEventListener("click", async () => { await ensureSession(); createStarter(b.getAttribute("data-starter")); }));
  }

  function createAgentBase(name, kind) {
    const now = new Date().toISOString();
    return normalizeAgent({
      id: uid("ag"), name, kind, status: "active", createdAt: now,
      memories: [], activity: [], orders: [], trades: [], watchlist: [], alerts: [],
      risk: { maxPositionPct: 25, maxTradeUsd: 0, minLiquidityUsd: 0 }
    });
  }

  function createStarter(kind) {
    const s = STARTERS[kind];
    if (!s) return;
    const count = state.data.agents.filter((a) => a.kind === kind).length;
    const a = createAgentBase(count ? s.name + " " + (count + 1) : s.name, kind);
    a.mascot = s.mascot;
    if (kind === "meme") {
      a.watchlist = ["dogecoin", "pepe", "bonk", "dogwifcoin", "pudgy-penguins"];
      a.risk.minLiquidityUsd = 50000;
      a.risk.maxPositionPct = 20;
    } else if (kind === "launch") {
      a.launch.enabled = true;
      remember(a, "agent", "reply", "Launch Watcher is on. Tell me your rules, for example \"alert me on new tokens with >50 SOL liquidity\".");
    } else if (kind === "rebalance") {
      a.strategy.rebalance = { enabled: true, targets: { SOL: 50, USDC: 30, BONK: 20 }, driftPct: 5 };
      remember(a, "agent", "reply", "Rebalance targets: SOL 50%, USDC 30%, BONK 20%. When your real wallet drifts more than 5%, I prepare the swaps and you sign them.");
    } else if (kind === "analyst") {
      remember(a, "agent", "reply", "Paste any CA: I can Rugcheck it, analyze it, and copy it for a real launch. Try \"is <CA> safe?\".");
    }
    state.data.agents.unshift(a);
    remember(a, "agent", "reply", "Agent created. Tell me what to do and I'll remember it.");
    pushActivity(a.id, a.name, "Created", "Agent created and switched on.");
    saveWalletState();
    showToast('Created "' + a.name + '"');
    navigate("#agent/" + encodeURIComponent(a.id));
  }

  function marketStrip() {
    const ids = ["bitcoin", "ethereum", "solana", "dogecoin", "pepe", "bonk"];
    return '<div class="market-strip">' + ids.map((id) => {
      const q = M.getQuote(id);
      return '<a class="strip-item" href="#markets"><span>' + esc(sym(id)) + '</span><strong>' + (q ? usd(q.price) : "…") + '</strong><em class="' + pctClass(q && q.change24h) + '">' + (q ? pct(q.change24h) : "") + '</em></a>';
    }).join("") + '</div>';
  }

  function renderDashboard() {
    const agents = state.data.agents;
    const onCount = agents.filter((a) => a.status === "active").length;
    const totalMem = agents.reduce((s, a) => s + (a.history || []).length, 0);
    const totalRug = agents.reduce((s, a) => s + a.rugchecks.length, 0);
    const signals = agents.reduce((s, a) => s + a.signals.filter((x) => x.status === "ready").length, 0);

    const list = agents.length ? '<div class="agents-grid">' + agents.map((a) => {
      const on = a.status === "active";
      const alert = agentHasAlert(a);
      const st = memoryStats(a);
      const ready = a.signals.filter((x) => x.status === "ready").length;
      const last = a.history.length ? a.history[a.history.length - 1] : null;
      return '<article class="agent-card agent-card--m ' + (alert ? "has-alert" : "") + '" data-open-agent="' + esc(a.id) + '" tabindex="0" aria-label="Open ' + esc(a.name) + '">' +
        '<div class="agent-card-top"><div class="agent-card-id">' + mascotImg(mascotOf(a), 56, { cls: "agent-avatar", alt: "" }) + '<div><h3 class="agent-name">' + esc(a.name) + '</h3><span class="agent-role-badge">' + esc(roleOf(a)) + '</span></div></div>' +
        '<span class="status-pill">' + (alert ? '<span class="status-dot status-dot--alert" aria-hidden="true"></span>Alert' : '<span class="status-dot ' + (on ? "" : "status-dot--off") + '" aria-hidden="true"></span>' + (on ? "On" : "Paused")) + '</span></div>' +
        '<div class="agent-metrics agent-metrics--4">' +
          '<div class="agent-metric"><span>Rules</span><strong>' + st.rules + '</strong></div>' +
          '<div class="agent-metric"><span>CAs</span><strong>' + st.analyzed + '</strong></div>' +
          '<div class="agent-metric"><span>Rugchecks</span><strong>' + st.rugchecks + '</strong></div>' +
          '<div class="agent-metric"><span>Caught</span><strong>' + st.caught + '</strong></div>' +
        '</div>' +
        (ready ? '<div class="memory-status"><span class="tag tag-warn">' + ready + ' to sign</span></div>' : '') +
        (last ? '<p class="agent-last"><span class="muted">' + (last.who === "you" ? "You: " : "Agent: ") + '</span>' + esc(last.text.length > 110 ? last.text.slice(0, 110) + "…" : last.text) + '</p>' : "") +
        '<div class="agent-card-actions"><a class="btn btn-primary btn-sm" href="#agent/' + encodeURIComponent(a.id) + '">Open chat</a><a class="btn btn-secondary btn-sm" href="#agent/' + encodeURIComponent(a.id) + '/rugcheck">Rugcheck</a></div>' +
      '</article>';
    }).join("") + '</div>' : "";

    const actItems = state.data.activity.slice(0, 8);
    const actLi = (it) => '<li class="list-item"><div class="list-item-head"><span class="tag">' + esc(it.agentName || "You") + '</span><span class="time">' + esc(formatTime(it.time || it.timestamp)) + '</span></div><p>' + esc(it.summary) + '</p></li>';
    const actMore = actItems.length - 1;
    const activity = actItems.length
      ? '<ul class="list act-list">' + actLi(actItems[0]) + '</ul>' +
        (actMore > 0 ? '<div class="act-more" data-act-more id="act-more" aria-hidden="true"><div class="act-more-inner"><ul class="list act-list">' + actItems.slice(1).map(actLi).join("") + '</ul></div></div>' +
        '<button type="button" class="act-toggle" data-act-toggle aria-expanded="false" aria-controls="act-more"><span data-act-label>Show ' + actMore + ' more</span><svg class="act-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' : '')
      : '<p class="field-hint" style="margin:0;">Nothing yet. Create an agent to get started.</p>';

    const walletLine = isRealWallet() ? 'Signed in with ' + esc(state.wallet.label) + ' · <code>' + esc(Adapter.shortenAddress(state.wallet.address, 5, 5)) + '</code>' : 'Local session · no wallet connected';
    appMount.innerHTML =
      '<div class="app-header"><div><span class="cockpit-kicker">PERSISTENT AGENTS · DETERMINISTIC RULES</span><h1 class="app-title">My agents</h1><p class="app-subtitle memory-lead">Your agents listen to what you tell them, remember it, and act on it across launches, Rugchecks, coin analysis, trends and signed trading.</p><p class="app-subtitle">' + walletLine + ' · ' + onCount + ' on</p></div>' +
      '<div class="app-actions"><button type="button" class="btn btn-secondary" data-check-all>Run agents now</button><a class="btn btn-secondary" href="#markets">Markets</a>' + (agents.length ? '<a class="btn btn-primary" href="#create">+ Launch agent</a>' : "") + '</div></div>' +
      '<div class="stats-grid">' +
        '<div class="stat-card"><span class="stat-label">Agents</span><div class="stat-value">' + agents.length + '</div><span class="stat-meta">Saved in this browser</span></div>' +
        '<div class="stat-card"><span class="stat-label">Memory entries</span><div class="stat-value">' + totalMem + '</div><span class="stat-meta">' + totalRug + ' Rugchecks remembered</span></div>' +
        '<div class="stat-card"><span class="stat-label">' + (isRealWallet() ? "Wallet (on-chain)" : "Signals to sign") + '</span><div class="stat-value">' + (isRealWallet() ? (state.portfolio && state.portfolio.ok ? usd(walletTotal()) : state.portfolioLoading ? "…" : "–") : signals) + '</div><span class="stat-meta">' + (isRealWallet() ? signals + " signal" + (signals === 1 ? "" : "s") + " waiting for your signature" : "Connect a wallet to sign swaps") + '</span></div>' +
      '</div>' +
      (agents.length ? "" : '<div class="section-header" style="margin-bottom:14px;"><h2 class="panel-title">Launch your first agent</h2><p class="panel-help" style="margin:4px 0 0;">Pick a ready-made agent, or make your own. Every agent listens and remembers.</p></div>' + starterCards()) +
      list +
      (agents.length ? '<details class="starter-more"><summary>Launch another agent in one tap</summary>' + starterCards() + '</details>' : "") +
      '<div class="panel"><div class="panel-head"><h2 class="panel-title">Recent activity</h2></div>' + activity + '</div>';

    bindStarters();
    appMount.querySelector("[data-act-toggle]")?.addEventListener("click", (e) => {
      const btn = e.currentTarget; const box = appMount.querySelector("[data-act-more]"); if (!box) return;
      const open = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", String(open)); box.classList.toggle("is-open", open); box.setAttribute("aria-hidden", String(!open));
      btn.querySelector("[data-act-label]").textContent = open ? "Hide" : "Show " + (actItems.length - 1) + " more";
    });
    appMount.querySelectorAll("[data-open-agent]").forEach((c) => {
      const go = () => navigate("#agent/" + encodeURIComponent(c.getAttribute("data-open-agent")));
      c.addEventListener("click", (e) => { if (e.target.closest("a,button,input,select,summary")) return; go(); });
      c.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === c) { e.preventDefault(); go(); } });
    });
    appMount.querySelector("[data-check-all]")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await runAll();
      showToast("Agents checked");
      renderDashboard();
    });
    if (!state.marketsLoaded && !running) runAll({ announce: false }).then(() => { if (parseRoute(global.location.hash).view === "dashboard") renderDashboard(); });
    updateLogoState();
  }

  function kindLabel(a) {
    if (STARTERS[a.kind]) return STARTERS[a.kind].desc.split(".")[0];
    return "Custom agent";
  }

  // ---------------------------------------------------------------- create
  /** Make sure there is a session: the connected wallet, or a local session (no wallet, no money). */
  async function ensureSession() { if (!state.wallet) await connect("local", { silent: true }); }

  function renderCreate(starter, own) {
    if (starter && STARTERS[starter]) { ensureSession().then(() => createStarter(starter)); return; }
    appMount.innerHTML =
      '<a class="back-link" href="#dashboard">' + ICON.left + 'Back to my agents</a>' +
      (state.wallet ? '' : '<div class="session-note"><span>No wallet connected — your agent is saved in a local session. Rugcheck, analysis and launch watching need no money.</span><button type="button" class="mini-btn" data-create-connect>Connect Wallet</button></div>') +
      '<div class="app-header"><div><span class="cockpit-kicker">AGENT GENESIS</span><h1 class="app-title">Launch an agent</h1><p class="app-subtitle">Start with a ready-made agent, or make your own.</p></div></div>' +
      starterCards() +
      '<div class="app-two-col" style="margin-top:22px;">' +
        '<form class="panel form-stack" data-create-form>' +
          '<h2 class="panel-title">Make my own</h2>' +
          '<fieldset class="field mascot-pick"><legend>Choose your character</legend><div class="mascot-grid">' + CUSTOM_MASCOTS.map((k, i) => '<label class="mascot-opt"><input type="radio" name="mascot" value="' + k + '"' + (i === 0 ? " checked" : "") + '>' + mascotImg(k, 80, { alt: "" }) + '<span>' + esc(MASCOTS[k].name) + '</span></label>').join("") + '</div></fieldset>' +
          '<div class="field"><label for="agent-name">Name</label><input class="input" id="agent-name" name="name" type="text" required maxlength="40" placeholder="Nova, or any name you like"></div>' +
          '<div class="field"><label for="agent-rule">First rule (optional)</label><textarea class="textarea" id="agent-rule" name="rule" placeholder="e.g. alert me on new tokens with >50 SOL liquidity"></textarea>' +
          '<span class="field-hint">Plain words work: "track AI and cat memecoins", "rugcheck &lt;CA&gt;", or "Buy $50 of BONK if it drops below $0.00002".</span></div>' +
          '<div class="app-actions"><button type="submit" class="btn btn-primary">Launch agent</button><a class="btn btn-ghost" href="#dashboard">Cancel</a></div>' +
        '</form>' +
        '<aside class="panel"><div class="panel-head"><h2 class="panel-title">What happens next</h2></div>' +
          '<ol class="plain-steps" style="margin-bottom:0;"><li><strong>Persistent state:</strong> the agent gets its own memory, saved in this browser.</li>' +
          '<li><strong>Deterministic rules:</strong> tell it what to do in plain words; it confirms what it understood.</li>' +
          '<li><strong>Signed execution:</strong> Rugcheck, analysis and launch watching need no money. Trades only happen when your own wallet signs them.</li></ol></aside>' +
      '</div>';
    bindStarters();
    appMount.querySelector("[data-create-connect]")?.addEventListener("click", onConnectClick);
    const form = appMount.querySelector("[data-create-form]");
    form?.querySelectorAll('input[name="mascot"]').forEach((r) => r.addEventListener("change", () => { const n = form.querySelector("#agent-name"); if (!n) return; n.placeholder = MASCOTS[r.value].name + ", or any name you like"; if (!n.value || CUSTOM_MASCOTS.some((k) => MASCOTS[k].name === n.value)) n.value = MASCOTS[r.value].name; }));
    (function () { const n = form && form.querySelector("#agent-name"); if (n && !n.value) n.value = MASCOTS[CUSTOM_MASCOTS[0]].name; })();
    if (own && form) {
      form.classList.add("is-focus");
      requestAnimationFrame(() => { glideTo(anchorY(form)); const n = form.querySelector("#agent-name"); if (n && global.matchMedia("(pointer: fine)").matches) { try { n.focus({ preventScroll: true }); n.select(); } catch (_) {} } });
      setTimeout(() => form.classList.remove("is-focus"), 1600);
    }
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const name = String(fd.get("name") || "").trim();
      if (!name) return;
      await ensureSession();
      if (!state.wallet) return;
      const ruleText = String(fd.get("rule") || "").trim();
      const a = createAgentBase(name, "custom");
      a.mascot = CUSTOM_MASCOTS.includes(String(fd.get("mascot"))) ? String(fd.get("mascot")) : "nova";
      state.data.agents.unshift(a);
      pushActivity(a.id, a.name, "Created", "Agent created and switched on.");
      if (ruleText) tellAgent(a, ruleText);
      saveWalletState();
      showToast('Launched "' + name + '"');
      navigate("#agent/" + encodeURIComponent(a.id));
    });
  }

  // ---------------------------------------------------------------- agent cockpit
  // ---------------------------------------------------------------- HUD rings
  /** Deterministic fingerprint of the agent's memory (FNV-1a, 2×32-bit). Changes whenever memory changes. */
  function stateHash(a) {
    const s = JSON.stringify([a.memories.map((m) => m.text), (a.history || []).length, (a.history || []).slice(-1)[0] && a.history.slice(-1)[0].id]);
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ (c + i), 2246822519) >>> 0; }
    return "0x" + h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
  }

  const RING_COLORS = ["#6d28d9", "#0891b2", "#4f46e5", "#db2777", "#059669", "#d97706", "#2563eb", "#e11d48"];
  function ringSvg(slices, centerHtml, legendEmpty) {
    const sum = slices.reduce((s, x) => s + x.value, 0) || 1;
    const R = 84, C = 2 * Math.PI * R;
    let offset = 0;
    const colors = ["#6d28d9", "#0891b2", "#4f46e5", "#db2777", "#059669", "#d97706", "#2563eb", "#e11d48"];
    const arcs = slices.map((s, i) => {
      const len = (s.value / sum) * C;
      const el = '<circle cx="110" cy="110" r="' + R + '" fill="none" stroke="' + colors[i % colors.length] + '" stroke-width="10" stroke-dasharray="' + Math.max(0, len - 3) + ' ' + (C - Math.max(0, len - 3)) + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 110 110)" stroke-linecap="round"></circle>';
      offset += len;
      return el;
    }).join("");
    const legend = slices.map((s, i) => '<span><i style="background:' + colors[i % colors.length] + '"></i>' + esc(s.label) + " " + (s.show != null ? s.show : Math.round((s.value / sum) * 100) + "%") + "</span>").join("");
    return '<div class="hud-core"><div class="hud-dial">' +
      '<div class="hud-rings" aria-hidden="true"><svg viewBox="0 0 220 220" class="hud-svg">' +
        '<circle cx="110" cy="110" r="104" fill="none" stroke="rgba(109,40,217,0.35)" stroke-width="1" stroke-dasharray="2 6" class="spin-slow"></circle>' +
        '<circle cx="110" cy="110" r="96" fill="none" stroke="rgba(8,145,178,0.35)" stroke-width="1" stroke-dasharray="40 14" class="spin-rev"></circle>' +
        '<circle cx="110" cy="110" r="' + R + '" fill="none" stroke="rgba(15,23,42,0.07)" stroke-width="10"></circle>' + arcs +
        '<circle cx="110" cy="110" r="70" fill="none" stroke="rgba(79,70,229,0.35)" stroke-width="1"></circle>' +
        '<g class="spin-slow">' + Array.from({ length: 60 }, (_, i) => { const ang = (i / 60) * Math.PI * 2; const r1 = i % 5 === 0 ? 99 : 101; return '<line x1="' + (110 + Math.cos(ang) * r1).toFixed(2) + '" y1="' + (110 + Math.sin(ang) * r1).toFixed(2) + '" x2="' + (110 + Math.cos(ang) * 104).toFixed(2) + '" y2="' + (110 + Math.sin(ang) * 104).toFixed(2) + '" stroke="rgba(15,23,42,' + (i % 5 === 0 ? 0.45 : 0.18) + ')" stroke-width="1"></line>'; }).join("") + '</g>' +
        '<circle cx="110" cy="110" r="64" fill="none" stroke="rgba(109,40,217,0.5)" stroke-width="1.5" stroke-dasharray="6 10 2 10" class="spin-rev"></circle>' +
      '</svg></div>' +
      '<div class="hud-center">' + centerHtml + '</div></div>' +
      '<div class="hud-legend">' + (legend || (legendEmpty === "" ? "" : '<span class="muted">' + esc(legendEmpty || "Empty") + '</span>')) + '</div></div>';
  }

  /** Memory HUD: the agent's persistent state, front and center. */
  function hudCore(a) {
    const st = memoryStats(a);
    const slices = [
      { label: "Rules", value: st.rules, show: st.rules },
      { label: "CAs", value: st.analyzed, show: st.analyzed },
      { label: "Rugchecks", value: st.rugchecks, show: st.rugchecks },
      { label: "Launches", value: st.caught, show: st.caught },
      { label: "Trends", value: st.trends, show: st.trends }
    ].filter((x) => x.value > 0);
    return ringSvg(slices,
      '<span class="hud-label">Persistent state</span><strong class="hud-value">' + (a.history || []).length + '</strong><span class="hud-sub mono">' + esc(stateHash(a)) + '</span>',
      "Memory is empty — tell the agent something");
  }

  /** Wallet HUD for trading agents: same persistent-state dial as Overview & Memory, with REAL balances. */
  function walletHud() {
    const connected = state.wallet && state.wallet.provider !== "local";
    const items = connected ? walletItems().filter((x) => x.usdValue > 0.009).sort((x, y) => y.usdValue - x.usdValue) : [];
    const total = walletTotal();
    const center = !connected ? '<span class="hud-label">Wallet</span><strong class="hud-value hud-value-sm">Not connected</strong>'
      : state.portfolioLoading && !state.portfolio ? '<span class="hud-label">Wallet</span><strong class="hud-value hud-value-sm">Reading chain…</strong>'
      : state.portfolio && state.portfolio.ok ? '<span class="hud-label">On-chain value</span><strong class="hud-value">' + usd(total) + '</strong><span class="hud-sub mono">' + esc(shortAddr(state.wallet.address)) + '</span>'
      : '<span class="hud-label">Wallet</span><strong class="hud-value hud-value-sm">Balances unavailable</strong>';
    const top = items.slice(0, 5);
    const rest = items.slice(5).reduce((sum, x) => sum + x.usdValue, 0);
    const slices = top.map((x) => ({ label: x.symbol, value: x.usdValue, show: total > 0 ? ((x.usdValue / total) * 100).toFixed(0) + "%" : "" }));
    if (rest > 0) slices.push({ label: "Other", value: rest, show: total > 0 ? ((rest / total) * 100).toFixed(0) + "%" : "" });
    return ringSvg(slices, center, connected ? "No balances yet" : "") +
      (!connected ? '<div class="hud-empty hud-empty--slim"><p>Connect Phantom or Solflare to see real balances and sign swaps.</p><button type="button" class="btn btn-primary btn-sm" data-trading-connect>Connect wallet</button></div>' : "");
  }

  function newTokensPanel(a) {
    if (state.newTokens == null) return '<p class="field-hint">' + (state._newTried ? "Couldn't load new tokens right now." : "Loading new tokens…") + '</p>';
    if (!state.newTokens.length) return '<p class="field-hint">No new tokens found right now.</p>';
    const minLiq = Number(a.risk.minLiquidityUsd || 0);
    const rows = state.newTokens.slice(0, 8).map((t) => {
      const p = t.pair;
      const liq = Number((p.liquidity && p.liquidity.usd) || 0);
      const ageH = p.pairCreatedAt ? (Date.now() - p.pairCreatedAt) / 36e5 : null;
      const age = ageH == null ? "–" : ageH < 1 ? Math.round(ageH * 60) + " min" : ageH < 48 ? ageH.toFixed(1) + " h" : Math.round(ageH / 24) + " d";
      const low = minLiq > 0 && liq < minLiq;
      const watched = a.watchlist.includes(t.id);
      return '<tr><td><strong>' + esc(p.baseToken.symbol) + '</strong> <small class="muted">' + esc(p.baseToken.name) + '</small></td>' +
        '<td>' + esc(t.chain) + '</td><td class="num">' + usd(p.priceUsd) + '</td>' +
        '<td class="num ' + (liq < 10000 ? "is-down" : "") + '">' + compact(liq) + '</td>' +
        '<td class="num hide-sm">' + compact(p.volume && p.volume.h24) + '</td><td class="num hide-sm">' + age + '</td>' +
        '<td>' + (minLiq <= 0 ? '<span class="tag">No liquidity limit set</span>' : low ? '<span class="tag tag-warn">Below your liquidity limit</span>' : '<span class="tag">Passes liquidity limit</span>') + '</td>' +
        '<td class="num">' + (watched ? '' : '<button type="button" class="mini-btn" data-agent-watch="' + esc(t.id) + '">Watch</button> ') +
        '<button type="button" class="mini-btn" data-agent-trade="' + esc(t.id) + '">Trade</button></td></tr>';
    }).join("");
    return '<div class="table-wrap"><table class="market-table newtok-table"><thead><tr><th>New token</th><th>Chain</th><th class="num">Price</th><th class="num">Liquidity</th><th class="num hide-sm">Volume 24h</th><th class="num hide-sm">Age</th><th>Risk check</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
'';
  }

  function ordersList(a) {
    const open = a.orders.filter((o) => o.status === "open");
    const closed = a.orders.filter((o) => o.status !== "open").slice(0, 4);
    if (!open.length && !closed.length) return '<p class="field-hint">No orders yet. Add a limit order, take profit, stop loss or trailing stop.</p>';
    return '<ul class="list">' + open.map((o) => '<li class="list-item"><div class="list-item-head"><span class="tag">Open</span><button type="button" class="mini-btn" data-cancel-order="' + esc(o.id) + '">Cancel</button></div><p>' + esc(orderLabel(o)) + (o.kind === "trailing_stop" && o.peak ? ' <span class="muted">· high ' + usd(o.peak) + '</span>' : "") + '</p>' + (o.lastError ? '<p class="rule-understood is-muted">' + esc(o.lastError) + '</p>' : "") + '</li>').join("") +
      closed.map((o) => '<li class="list-item is-closed"><div class="list-item-head"><span class="tag">' + (o.status === "filled" || o.status === "triggered" ? "Triggered" : "Cancelled") + '</span><span class="time">' + esc(formatTime(o.filledAt || o.createdAt)) + '</span></div><p>' + esc(orderLabel(o)) + '</p></li>').join("") + '</ul>';
  }

  function watchHtml(a) {
    if (!a.watchlist.length) return '<p class="field-hint">Nothing watched yet. Add coins or memecoins, or use Watch on the Markets page.</p>';
    return '<div class="watch-grid">' + a.watchlist.map((id) => {
      const q = M.getQuote(id);
      const as = M.getAsset(id) || {};
      return '<div class="watch-item"><div><strong>' + esc(sym(id)) + '</strong><small>' + esc(as.chain || "") + '</small></div>' +
        '<div class="num"><strong>' + (q ? usd(q.price) : "…") + '</strong><span class="' + pctClass(q && q.change24h) + '">' + (q ? pct(q.change24h) : "") + '</span></div>' +
        '<button type="button" class="mini-btn" data-unwatch="' + esc(id) + '" aria-label="Remove ' + esc(sym(id)) + '">×</button></div>';
    }).join("") + '</div>';
  }

  function alertsHtml(a) {
    if (!a.alerts.length) return '<p class="field-hint">No alerts yet.</p>';
    return '<ul class="list">' + a.alerts.map((al) => {
      let label;
      const s = al.assetId ? sym(al.assetId) : "";
      if (al.metric === "price") label = s + " price " + al.cond + " " + usd(al.value);
      else if (al.metric === "change24h") label = al.cond === "above" ? s + " up more than " + al.value + "% in 24h" : s + " down more than " + Math.abs(al.value) + "% in 24h";
      else if (al.metric === "volume") label = s + " 24h volume above " + compact(al.value);
      else if (al.metric === "liquidity") label = s + " liquidity below " + compact(al.value);
      else label = "Agent cash below " + usd(al.value);
      return '<li class="list-item ' + (al.triggered ? "is-alert" : "") + '"><div class="list-item-head"><span class="tag">' + (al.triggered ? "Triggered" : "Watching") + '</span><button type="button" class="mini-btn" data-del-alert="' + esc(al.id) + '">Delete</button></div><p>' + esc(label) + (al.lastText ? ' <span class="muted">· now: ' + esc(al.lastText) + '</span>' : "") + (al.note ? ' <span class="muted">· ' + esc(al.note) + '</span>' : "") + '</p></li>';
    }).join("") + '</ul>';
  }

  function memoryHtml(a) {
    if (!a.memories.length) return '<p class="field-hint">Nothing saved yet. Try "Buy $50 of BONK if it drops below $0.00002".</p>';
    return '<ul class="list">' + a.memories.map((m) => '<li class="list-item"><div class="list-item-head"><span class="tag">' + (m.rule ? "Rule" : "Note") + '</span><span style="display:flex;gap:8px;align-items:center;"><span class="time">' + esc(formatTime(m.createdAt)) + '</span><button type="button" class="mini-btn" data-delete-memory="' + esc(m.id) + '">Delete</button></span></div>' +
      '<p>' + esc(m.text) + '</p>' + (m.rule ? '<p class="rule-understood">Understood: ' + esc(ruleSummary(m.rule)) + '</p>' : '<p class="rule-understood is-muted">Saved as a note. For trades, use the coin symbol in capitals, like "Sell half of WIF if it goes above $3".</p>') + '</li>').join("") + '</ul>';
  }

  function renderAgent(id) {
    const a = findAgent(id);
    if (!a) {
      appMount.innerHTML = '<div class="empty-state"><h2>Agent not found</h2><p>This agent isn\'t saved for this session.</p><a class="btn btn-primary" href="#dashboard">Back to my agents</a></div>';
      return;
    }
    const on = a.status === "active";
    const alert = agentHasAlert(a);
    ensureIntel(a);
    const tab = currentTab(a);
    a._tab = tab;
    const body = tab === "chat" ? chatTab(a) : tab === "overview" ? overviewTab(a) : tab === "launches" ? launchesTab(a) : tab === "analyzer" ? analyzerTab(a) : tab === "rugcheck" ? rugcheckTab(a) : tab === "trends" ? trendsTab(a) : tradingTab(a);

    const mk = mascotOf(a);
    appMount.innerHTML =
      '<div class="agent-ws' + (alert ? " has-alert" : "") + (tab === "chat" ? " is-chat" : "") + '" data-cockpit>' +
        '<header class="aw-head">' +
          '<a class="back-link aw-back" href="#dashboard">' + ICON.left + 'Back to My agents</a>' +
          '<div class="aw-row">' +
            '<div class="aw-id">' + mascotImg(mk, 72, { eager: true, cls: "aw-avatar" }) +
              '<div class="aw-text"><div class="aw-name-row"><h1 class="aw-name">' + esc(a.name) + '</h1><span class="aw-role">' + esc(roleOf(a)) + '</span></div>' +
              '<span class="aw-meta" data-agent-state>State ' + esc(stateHash(a).slice(0, 10)) + ' · ' + (a.history || []).length + ' memories</span></div></div>' +
            '<div class="aw-actions">' +
              '<button type="button" class="aw-toggle' + (on ? " is-on" : "") + '" data-toggle-status aria-pressed="' + on + '"><span class="aw-switch" aria-hidden="true"><i></i></span>' + (on ? "Active" : "Paused") + '</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-run-agent>Run now</button>' +
            '</div>' +
          '</div>' +
          '<nav class="aw-tabs cockpit-tabs" role="tablist" aria-label="Agent sections">' + COCKPIT_TABS.map(([k, label]) => '<button type="button" role="tab" class="cockpit-tab aw-tab ' + (tab === k ? "is-active" : "") + '" aria-selected="' + (tab === k) + '" data-cockpit-tab="' + k + '">' + label + '</button>').join("") + '</nav>' +
        '</header>' +
        '<div class="aw-body' + (tab === "chat" ? " aw-body--chat" : "") + '">' + body + '</div>' +
      '</div>';

    bindAgent(a);
    bindIntel(a);
    if (tab === "chat") bindChat(a);

    if (state.launches == null && !state._intelLoading) {
      state._intelLoading = true;
      scanIntel({ announce: false }).then(() => { state._intelLoading = false; if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
    }
    if (!state.marketsLoaded && !running) runAll({ announce: false }).then(() => { if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
    if (tab === "trading") {
      if (state.newTokens == null && !state._newLoading) {
        state._newLoading = true;
        M.newTokens(12).then((r) => { state._newLoading = false; state._newTried = true; state.newTokens = r || []; if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
      }
      if (isRealWallet() && !state.portfolio && !state.portfolioLoading) loadPortfolio().then(() => { if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
    }
    if ((tab === "trends" || (tab === "analyzer" && a._launchMode === "trend")) && !state.radar && !radarLoading) {
      loadRadar().then(() => { if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
    }
    updateLogoState();
  }

  function walletTableHtml() {
    if (!state.wallet || state.wallet.provider === "local") return '<p class="field-hint">Connect Phantom or Solflare to read your real on-chain balances. <button type="button" class="mini-btn" data-trading-connect>Connect Wallet</button></p>';
    const p = state.portfolio;
    if (!p) return '<p class="field-hint scan-pulse">Reading balances from the chain…</p>';
    const errs = (p.errors || []).length ? '<p class="field-hint">' + p.errors.map(esc).join(" ") + '</p>' : "";
    if (!p.items.length) return (p.ok ? '<p class="field-hint">This wallet holds no tokens right now.</p>' : "") + errs;
    return '<div class="table-wrap"><table class="market-table positions-table"><thead><tr><th>Token</th><th class="num">Amount</th><th class="num">Price</th><th class="num">Value</th><th class="num hide-sm">Share</th><th></th></tr></thead><tbody>' +
      p.items.slice(0, 25).map((x) => '<tr><td><div class="asset-cell">' + tokenImg(x.icon, x.symbol, "tok-img-sm") + '<span><strong>' + esc(x.symbol) + '</strong><small>' + esc(x.name) + '</small></span></div></td>' +
        '<td class="num">' + qty(x.amount) + '</td><td class="num">' + (x.usdPrice != null ? usd(x.usdPrice) : "–") + '</td><td class="num">' + (x.usdValue != null ? usd(x.usdValue) : "–") + '</td>' +
        '<td class="num hide-sm">' + (walletTotal() > 0 && x.usdValue ? ((x.usdValue / walletTotal()) * 100).toFixed(1) + "%" : "–") + '</td>' +
        '<td class="num">' + (p.chain === "solana" ? '<button type="button" class="mini-btn" data-swap-from="' + esc(x.mint) + '" data-swap-sym="' + esc(x.symbol) + '">Swap</button>' : "") + '</td></tr>').join("") +
      '</tbody></table></div>' + errs;
  }

  function signalsHtml(a) {
    const ready = a.signals.filter((s) => s.status === "ready");
    const done = a.signals.filter((s) => s.status !== "ready").slice(0, 4);
    if (!ready.length && !done.length) return '<p class="field-hint">No signals yet.</p>';
    return '<ul class="list">' + ready.map((s) => '<li class="list-item is-alert"><div class="list-item-head"><span class="tag tag-warn">Ready to sign</span><span class="time">' + esc(formatTime(s.time)) + '</span></div><p><strong>' + esc(signalLabel(s)) + '</strong></p><p class="trade-reason">' + esc(s.reason || "") + '</p>' +
      '<div class="row-actions"><button type="button" class="btn btn-primary btn-sm" data-review-signal="' + esc(s.id) + '">Review &amp; sign</button><button type="button" class="mini-btn" data-dismiss-signal="' + esc(s.id) + '">Dismiss</button></div></li>').join("") +
      done.map((s) => '<li class="list-item is-closed"><div class="list-item-head"><span class="tag">' + (s.status === "executed" ? "Signed" : "Dismissed") + '</span><span class="time">' + esc(formatTime(s.time)) + '</span></div><p>' + esc(signalLabel(s)) + '</p></li>').join("") + '</ul>';
  }

  function tradesList(a) {
    if (!a.trades.length) return '<p class="field-hint">No signed swaps yet.</p>';
    return '<ul class="list trade-log">' + a.trades.slice(0, 15).map((t) => '<li class="list-item"><div class="list-item-head"><span class="tag tag-buy">' + esc(t.status || "sent") + '</span><span class="time">' + esc(formatTime(t.time)) + '</span></div>' +
      '<p>' + qty(t.inAmount) + " " + esc(t.inSymbol) + ' <span class="flow-arrow">' + ICON.right + '</span> ~' + qty(t.outAmount) + " " + esc(t.outSymbol) + ' · <a class="link" href="' + esc(Adapter.explorerTx(t.signature)) + '" target="_blank" rel="noopener noreferrer">Solscan ' + ICON.ext + '</a></p>' +
      '<p class="trade-reason">' + esc(t.reason || "") + '</p></li>').join("") + '</ul>';
  }

  function swapCardHtml(a) {
    const s = a._swap || {};
    const opts = Adapter.KNOWN_TOKENS.map((t) => '<option value="' + esc(t.symbol) + '">' + esc(t.name) + '</option>').join("") + walletItems().filter((x) => x.mint && !Adapter.KNOWN_TOKENS.some((k) => k.mint === x.mint)).map((x) => '<option value="' + esc(x.mint) + '">' + esc(x.symbol) + '</option>').join("");
    return '<section class="holo"><div class="holo-head"><h2>Swap</h2></div>' +
      '<form class="form-stack compact-form" data-swap-form autocomplete="off">' +
        '<datalist id="swap-tokens">' + opts + '</datalist>' +
        '<div class="form-row"><div class="field"><label for="swap-from">From</label><input class="input" id="swap-from" name="from" list="swap-tokens" value="' + esc(s.from || "SOL") + '" placeholder="SOL, USDC or a mint"></div>' +
        '<div class="field"><label for="swap-to">To</label><input class="input" id="swap-to" name="to" list="swap-tokens" value="' + esc(s.to || "BONK") + '" placeholder="BONK, WIF or a mint"></div></div>' +
        '<div class="form-row"><div class="field"><label for="swap-amount">Amount</label><input class="input" id="swap-amount" name="amount" type="number" step="any" min="0" value="' + esc(s.amount != null ? s.amount : "") + '" placeholder="e.g. 0.1" required></div>' +
        '<div class="field"><label for="swap-slip">Max slippage</label><select class="select" id="swap-slip" name="slip"><option value="50">0.5%</option><option value="100" selected>1%</option><option value="200">2%</option><option value="500">5%</option></select></div></div>' +
        '<div class="quote-box" data-quote-box>' + (s.signalId ? '<p class="field-hint">Loaded from a signal. Get the live quote, then sign.</p>' : '') + '<p class="fee-line">Platform fee: ' + Adapter.feeLabel() + ' · Your wallet signs every swap. Mneme never holds keys or funds.</p></div>' +
        '<p class="modal-error" data-swap-error hidden></p>' +
        '<div class="vamp-actions"><button type="submit" class="btn btn-secondary" data-get-quote>Get live quote</button><button type="button" class="btn btn-primary" data-do-swap disabled>Swap with Wallet</button><a class="mini-btn" data-open-jup href="' + esc(Adapter.jupiterUrl()) + '" target="_blank" rel="noopener noreferrer">Open in Jupiter ' + ICON.ext + '</a></div>' +
      '</form></section>';
  }

  function tradingTab(a) {
    const rb = a.strategy.rebalance;
    const rbText = Object.entries(rb.targets || {}).map(([k, v]) => k + " " + v + "%").join(", ");
    const openOrders = a.orders.filter((o) => o.status === "open").length;
    const ready = a.signals.filter((s) => s.status === "ready").length;
    return '<div class="cockpit-grid">' +
      '<section class="holo holo-core">' + walletHud() +
        '<div class="hud-stats">' +
          '<div><span>Tokens</span><strong>' + walletItems().length + '</strong></div>' +
          '<div><span>To sign</span><strong>' + ready + '</strong></div>' +
          '<div><span>Open orders</span><strong>' + openOrders + '</strong></div>' +
          '<div><span>Signed swaps</span><strong>' + a.trades.length + '</strong></div>' +
        '</div>' +
        (isRealWallet() ? '<p class="field-hint cockpit-status"><button type="button" class="mini-btn" data-refresh-wallet>Refresh balances</button></p>' : '') +
      '</section>' +
      swapCardHtml(a) +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Waiting for your signature</h2><span class="tag">' + ready + ' ready</span></div>' + signalsHtml(a) + '</section>' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Wallet balances</h2></div>' + walletTableHtml() + '</section>' +
      '<details class="adv-tools holo-wide"' + (openOrders || rb.enabled || a.alerts.length ? " open" : "") + '><summary><span>More tools: orders, rebalance, limits &amp; alerts</span><span class="tag">' + openOrders + ' open orders · ' + a.watchlist.length + ' watched</span></summary><div class="cockpit-grid adv-grid">' +
      '<section class="holo"><div class="holo-head"><h2>Orders</h2><span class="tag">' + openOrders + ' open</span></div>' +
            '<form class="form-stack compact-form" data-order-form>' +
              '<div class="form-row"><div class="field"><label for="order-kind">Order type</label><select class="select" id="order-kind" name="kind">' +
                '<option value="limit_buy">Limit buy</option><option value="limit_sell">Limit sell</option><option value="take_profit">Take profit</option><option value="stop_loss">Stop loss</option><option value="trailing_stop">Trailing stop</option></select></div>' +
              '<div class="field"><label for="order-asset">Asset</label><select class="select" id="order-asset" name="asset">' + assetOptions("solana") + '</select></div></div>' +
              '<div class="form-row"><div class="field" data-order-price-field><label for="order-price">Price ($)</label><input class="input" id="order-price" name="price" type="number" step="any" min="0"></div>' +
              '<div class="field" data-order-trail-field hidden><label for="order-trail">Fall from high (%)</label><input class="input" id="order-trail" name="trail" type="number" step="any" min="0.1" value="10"></div>' +
              '<div class="field" data-order-usd-field><label for="order-usd">Amount (USDC)</label><input class="input" id="order-usd" name="usd" type="number" step="any" min="0" placeholder="e.g. 50"></div>' +
              '<div class="field" data-order-pct-field hidden><label for="order-pct">Sell (% of position)</label><input class="input" id="order-pct" name="pct" type="number" step="any" min="1" max="100" value="100"></div></div>' +
              '<p class="modal-error" data-order-error hidden></p>' +
              '<button type="submit" class="btn btn-secondary">Add order</button>' +
            '</form>' +
            '<div style="margin-top:14px;">' + ordersList(a) + '</div>' +
          '</section>' +
      '<section class="holo"><div class="holo-head"><h2>Rebalance</h2></div>' +
        '<div class="switch-row"><div><strong>Keep my wallet at targets</strong><p>' + (rbText ? "Targets: " + esc(rbText) + ". Prepares signed swaps when a share drifts more than " + esc(rb.driftPct) + "%." : "Set target percentages for your real wallet.") + '</p></div>' +
          '<label class="switch"><input type="checkbox" data-toggle-rb ' + (rb.enabled ? "checked" : "") + ' aria-label="Rebalance"><span class="track"></span></label></div>' +
        '<form class="inline-setting" data-rb-form ' + (rb.enabled ? "" : "hidden") + '><input class="input rb-input" name="targets" value="' + esc(rbText.replace(/%/g, "")) + '" placeholder="SOL 50, USDC 30, BONK 20" aria-label="Targets"><span>drift</span><input class="input input-xs" name="drift" type="number" min="1" step="any" value="' + esc(rb.driftPct) + '" aria-label="Drift %"><button class="mini-btn" type="submit">Save</button></form>' +
        '<p class="modal-error" data-rb-error hidden></p>' +
      '</section>' +
      '<section class="holo"><div class="holo-head"><h2>Risk limits</h2></div>' +
        '<form class="form-stack compact-form" data-risk-form>' +
          '<div class="form-row"><div class="field"><label for="risk-trade">Max trade ($, 0 = no limit)</label><input class="input" id="risk-trade" name="trade" type="number" min="0" step="any" value="' + esc(a.risk.maxTradeUsd) + '"></div>' +
          '<div class="field"><label for="risk-pos">Max position (% of wallet)</label><input class="input" id="risk-pos" name="pos" type="number" min="1" max="100" step="any" value="' + esc(a.risk.maxPositionPct) + '"></div></div>' +
          '<div class="field"><label for="risk-liq">Minimum liquidity for buys ($, 0 = off)</label><input class="input" id="risk-liq" name="liq" type="number" min="0" step="any" value="' + esc(a.risk.minLiquidityUsd) + '"></div>' +
          '<button type="submit" class="btn btn-secondary">Save risk limits</button>' +
        '</form>' +
      '</section>' +
      '<section class="holo"><div class="holo-head"><h2>Watchlist</h2><a class="mini-btn" href="#markets">Find coins</a></div>' +
            '<form class="inline-setting" data-watch-form><select class="select select-inline" name="asset" aria-label="Asset to watch">' + assetOptions("dogecoin") + '</select><button class="mini-btn" type="submit">Add</button></form>' +
            watchHtml(a) +
          '</section>' +
          '<section class="holo"><div class="holo-head"><h2>Alerts</h2></div>' +
            '<form class="form-stack compact-form" data-alert-form>' +
              '<div class="form-row"><div class="field"><label for="alert-asset">Asset</label><select class="select" id="alert-asset" name="asset">' + assetOptions("dogecoin") + '</select></div>' +
              '<div class="field"><label for="alert-metric">Alert when</label><select class="select" id="alert-metric" name="metric"><option value="price_above">Price goes above</option><option value="price_below">Price goes below</option><option value="change_up">Rises more than % in 24h</option><option value="change_down">Drops more than % in 24h</option><option value="volume">24h volume goes above $</option><option value="liquidity">Liquidity drops below $</option></select></div></div>' +
              '<div class="form-row"><div class="field"><label for="alert-value">Value</label><input class="input" id="alert-value" name="value" type="number" step="any" min="0" required></div><div class="field" style="justify-content:flex-end;"><button type="submit" class="btn btn-secondary">Add alert</button></div></div>' +
            '</form>' +
            '<div style="margin-top:12px;">' + alertsHtml(a) + '</div>' +
          '</section>' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>New tokens</h2></div>' + newTokensPanel(a) + '</section>' +
      '</div></details>' +
      '<section class="holo holo-wide"><div class="holo-head"><h2>Swap history</h2></div>' + tradesList(a) + '</section>' +
    '</div>';
  }

  function bindTrading(a) {
    const root = appMount;
    const form = root.querySelector("[data-swap-form]");
    root.querySelectorAll("[data-trading-connect]").forEach((b) => b.addEventListener("click", onConnectClick));
    root.querySelector("[data-refresh-wallet]")?.addEventListener("click", async (e) => { e.currentTarget.disabled = true; await loadPortfolio(); renderAgent(a.id); });
    root.querySelectorAll("[data-swap-from]").forEach((b) => b.addEventListener("click", () => {
      a._swap = { from: b.getAttribute("data-swap-sym") && Adapter.KNOWN_TOKENS.some((k) => k.symbol === b.getAttribute("data-swap-sym")) ? b.getAttribute("data-swap-sym") : b.getAttribute("data-swap-from"), to: "USDC", amount: "" };
      renderAgent(a.id);
      appMount.querySelector("#swap-amount")?.focus();
    }));
    root.querySelectorAll("[data-review-signal]").forEach((b) => b.addEventListener("click", async () => {
      const s = a.signals.find((x) => x.id === b.getAttribute("data-review-signal"));
      if (!s) return;
      const asset = M.getAsset(s.assetId);
      const tokenQ = asset && asset.address && /solana/i.test(asset.chain || "") ? asset.address : s.symbol;
      if (s.side === "buy") a._swap = { from: "USDC", to: tokenQ, amount: s.usd, signalId: s.id };
      else {
        const it = walletItem(s.symbol);
        a._swap = { from: tokenQ, to: "USDC", amount: it ? Number((it.amount * s.pct / 100).toPrecision(8)) : "", signalId: s.id };
      }
      renderAgent(a.id);
      const f = appMount.querySelector("[data-swap-form]");
      if (f) { f.scrollIntoView({ block: "center" }); if (a._swap.amount) f.requestSubmit(); }
    }));
    root.querySelectorAll("[data-dismiss-signal]").forEach((b) => b.addEventListener("click", () => {
      const s = a.signals.find((x) => x.id === b.getAttribute("data-dismiss-signal"));
      if (s) { s.status = "dismissed"; remember(a, "you", "instruction", "Dismissed signal: " + signalLabel(s)); }
      saveWalletState(); renderAgent(a.id);
    }));
    if (!form) return;
    const box = form.querySelector("[data-quote-box]");
    const err = form.querySelector("[data-swap-error]");
    const swapBtn = form.querySelector("[data-do-swap]");
    const jup = form.querySelector("[data-open-jup]");
    const showErr = (m) => { err.textContent = m; err.hidden = !m; };
    ["from", "to", "amount"].forEach((k) => form.querySelector('[name="' + k + '"]').addEventListener("input", (e) => { a._swap = Object.assign(a._swap || {}, { [k]: e.target.value }); a._quote = null; swapBtn.disabled = true; }));

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showErr("");
      swapBtn.disabled = true;
      const fd = new FormData(form);
      const amount = Number(fd.get("amount"));
      a._swap = Object.assign(a._swap || {}, { from: String(fd.get("from")).trim(), to: String(fd.get("to")).trim(), amount });
      box.innerHTML = '<p class="field-hint scan-pulse">Fetching live Jupiter route…</p>';
      try {
        const [from, to] = await Promise.all([Adapter.resolveToken(a._swap.from), Adapter.resolveToken(a._swap.to)]);
        if (!from) throw new Error("Unknown token: " + a._swap.from);
        if (!to) throw new Error("Unknown token: " + a._swap.to);
        if (from.mint === to.mint) throw new Error("Pick two different tokens.");
        jup.href = Adapter.jupiterUrl(from.mint, to.mint);
        const info = await Adapter.tokenInfo([from.mint, to.mint]);
        const fi = info.get(from.mint) || from, ti = info.get(to.mint) || to;
        const inUsd = fi.usdPrice != null ? amount * fi.usdPrice : null;
        if (a.risk.maxTradeUsd > 0 && inUsd != null && inUsd > a.risk.maxTradeUsd) throw new Error("Blocked by your risk limit: this swap is about " + usd(inUsd) + ", above your max trade of " + usd(a.risk.maxTradeUsd) + ".");
        if (a.risk.minLiquidityUsd > 0 && ti.liquidity != null && ti.liquidity < a.risk.minLiquidityUsd && to.symbol !== "USDC" && to.symbol !== "SOL") throw new Error("Blocked by your risk limit: " + to.symbol + " liquidity is " + compact(ti.liquidity) + ", below your minimum of " + compact(a.risk.minLiquidityUsd) + ".");
        const q = await Adapter.jupQuote({ inputMint: from.mint, outputMint: to.mint, amountUi: amount, inputDecimals: fi.decimals, slippageBps: Number(fd.get("slip")) });
        const outUi = Number(q.outAmount) / Math.pow(10, ti.decimals);
        const minUi = Number(q.otherAmountThreshold) / Math.pow(10, ti.decimals);
        const impact = Number(q.priceImpactPct) * 100;
        const route = (q.routePlan || []).map((r) => r.swapInfo && r.swapInfo.label).filter(Boolean);
        a._quote = { q, from: fi, to: ti, amount, outUi, at: new Date().toISOString() };
        box.innerHTML = '<div class="quote">' +
          '<div><span>You pay</span><strong>' + qty(amount) + ' ' + esc(fi.symbol) + '</strong>' + (inUsd != null ? '<small>approx. ' + usd(inUsd) + '</small>' : '') + '</div>' +
          '<div><span>You receive (expected)</span><strong>' + qty(outUi) + ' ' + esc(ti.symbol) + '</strong><small>min ' + qty(minUi) + ' after slippage</small></div>' +
          '<div><span>Price impact</span><strong class="' + (impact > 3 ? "is-down" : "") + '">' + (impact < 0.01 ? "<0.01" : impact.toFixed(2)) + '%</strong></div>' +
          '<div><span>Route</span><strong class="small">' + ([...new Set(route)].map(esc).join(' <span class="flow-arrow">' + ICON.right + '</span> ') || "Direct") + '</strong></div>' +
          '<div><span>Platform fee</span><strong>' + Adapter.feeLabel() + '</strong></div>' +
          '</div><p class="fee-line">Platform fee: ' + Adapter.feeLabel() + ' · live Jupiter quote · ' + esc(formatTime(a._quote.at)) + '</p>';
        swapBtn.disabled = false;
      } catch (ex) {
        box.innerHTML = "";
        showErr((ex && ex.message) || "Couldn't get a quote.");
      }
    });

    swapBtn.addEventListener("click", async () => {
      const qd = a._quote;
      if (!qd) return;
      showErr("");
      if (!Adapter.canSignSolana(state.wallet)) { showErr("Connect Phantom or Solflare to sign this swap — or use Open in Jupiter."); onConnectClick(); return; }
      swapBtn.disabled = true;
      const prev = swapBtn.textContent;
      swapBtn.textContent = "Building transaction…";
      try {
        const built = await Adapter.jupBuildSwapWithFee(qd.q, state.wallet.address);
        const tx = built.tx;
        a._lastFee = built.fee;
        swapBtn.textContent = "Approve in " + state.wallet.label + "…";
        const sig = await Adapter.signAndSendTransaction(state.wallet.provider, state.wallet.address, tx);
        const sigId = a._swap && a._swap.signalId;
        const reason = sigId ? (a.signals.find((x) => x.id === sigId) || {}).reason || "Signal" : "Manual swap from the cockpit";
        logTrade(a, { signature: sig, inSymbol: qd.from.symbol, outSymbol: qd.to.symbol, inAmount: qd.amount, outAmount: qd.outUi, inMint: qd.from.mint, outMint: qd.to.mint, status: "sent", reason });
        if (sigId) { const s = a.signals.find((x) => x.id === sigId); if (s) { s.status = "executed"; s.signature = sig; } }
        swapBtn.textContent = prev;
        a._quote = null; a._swap = { from: qd.from.symbol, to: qd.to.symbol, amount: "" };
        saveWalletState();
        box.innerHTML = '<p class="success-box">Sent! <a class="link" href="' + esc(Adapter.explorerTx(sig)) + '" target="_blank" rel="noopener noreferrer">View on Solscan ' + ICON.ext + '</a></p>';
        showToast("Swap sent — confirming on-chain…");
        Adapter.confirmSignature(sig).then((st) => {
          const t = a.trades.find((x) => x.signature === sig);
          if (t) t.status = st.status;
          saveWalletState();
          showToast(st.status === "failed" ? "Swap failed on-chain." : st.status === "pending" ? "Swap still pending — check Solscan." : "Swap confirmed on-chain.");
          loadPortfolio().then(() => { if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
        });
      } catch (ex) {
        swapBtn.disabled = false;
        swapBtn.textContent = prev;
        showErr((ex && ex.message) || "The swap didn't go through.");
      }
    });
  }

  function isTyping() {
    const el = document.activeElement;
    return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
  }

  function bindAgent(a) {
    const rerender = () => { saveWalletState(); renderAgent(a.id); updateLogoState(); };
    const root = appMount;
    bindTrading(a);
    root.querySelector("[data-toggle-status]")?.addEventListener("click", () => {
      a.status = a.status === "active" ? "idle" : "active";
      pushActivity(a.id, a.name, "Status", a.status === "active" ? "Switched on." : "Paused.");
      rerender();
    });
    root.querySelector("[data-run-agent]")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await refreshMarkets();
      const notes = runAgent(a, { announce: false });
      saveWalletState();
      showToast(a.status !== "active" ? "This agent is paused." : notes.length ? notes[0].text : "Checked. No rules fired.");
      renderAgent(a.id);
      updateLogoState();
    });

    root.querySelectorAll("[data-agent-watch]").forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-agent-watch");
      if (!a.watchlist.includes(id)) a.watchlist.push(id);
      showToast(sym(id) + " added to the watchlist");
      rerender();
    }));
    root.querySelectorAll("[data-agent-trade]").forEach((b) => b.addEventListener("click", () => {
      const id = b.getAttribute("data-agent-trade");
      const asset = M.getAsset(id);
      a._swap = { from: "SOL", to: asset && asset.address ? asset.address : sym(id), amount: "" };
      renderAgent(a.id);
      const sel = appMount.querySelector("#swap-amount");
      if (sel) { sel.scrollIntoView({ block: "center" }); sel.focus(); }
    }));

    // orders
    const orderForm = root.querySelector("[data-order-form]");
    if (orderForm) {
    const kindSel = orderForm.querySelector("#order-kind");
    function updateOrderUi() {
      const k = kindSel.value;
      orderForm.querySelector("[data-order-price-field]").hidden = k === "trailing_stop";
      orderForm.querySelector("[data-order-trail-field]").hidden = k !== "trailing_stop";
      orderForm.querySelector("[data-order-usd-field]").hidden = k !== "limit_buy";
      orderForm.querySelector("[data-order-pct-field]").hidden = k === "limit_buy";
    }
    kindSel.addEventListener("change", updateOrderUi);
    updateOrderUi();
    orderForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const err = orderForm.querySelector("[data-order-error]");
      err.hidden = true;
      const fd = new FormData(orderForm);
      const kind = String(fd.get("kind"));
      const assetId = String(fd.get("asset"));
      const p = Number(fd.get("price"));
      const usdAmt = Number(fd.get("usd"));
      const pctAmt = Number(fd.get("pct") || 100);
      const trail = Number(fd.get("trail"));
      if (kind !== "trailing_stop" && !(p > 0)) { err.textContent = "Enter a price."; err.hidden = false; return; }
      if (kind === "limit_buy" && !(usdAmt > 0)) { err.textContent = "Enter an amount in USDC."; err.hidden = false; return; }
      if (kind === "trailing_stop" && !(trail > 0)) { err.textContent = "Enter a percentage."; err.hidden = false; return; }
      addOrder(a, { kind, assetId, price: p || null, usd: usdAmt || null, pct: kind === "limit_buy" ? null : Math.min(100, pctAmt || 100), trailPct: trail || null });
      showToast("Order added");
      runAgent(a, { announce: false });
      rerender();
    });
    }
    root.querySelectorAll("[data-cancel-order]").forEach((b) => b.addEventListener("click", () => {
      const o = a.orders.find((x) => x.id === b.getAttribute("data-cancel-order"));
      if (o) { o.status = "cancelled"; pushActivity(a.id, a.name, "Order", "Order cancelled: " + orderLabel(o) + "."); }
      rerender();
    }));

    // strategies
    root.querySelector("[data-toggle-rb]")?.addEventListener("change", (e) => {
      a.strategy.rebalance.enabled = e.target.checked;
      pushActivity(a.id, a.name, "Strategy", "Rebalance " + (e.target.checked ? "turned on." : "turned off."));
      rerender();
    });
    root.querySelector("[data-rb-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const err = root.querySelector("[data-rb-error]");
      err.hidden = true;
      const targets = {};
      let total = 0;
      const parts = String(fd.get("targets") || "").split(",").map((s) => s.trim()).filter(Boolean);
      for (const part of parts) {
        const m = part.match(/^(\S+)\s+([0-9.]+)%?$/);
        if (!m) { err.textContent = 'Write targets like "SOL 50, USDC 30, BONK 20".'; err.hidden = false; return; }
        const key = m[1].toUpperCase() === "CASH" ? "USDC" : m[1].toUpperCase().replace(/[^A-Z0-9]/g, "");
        targets[key] = Number(m[2]);
        total += Number(m[2]);
      }
      if (Math.abs(total - 100) > 0.01) { err.textContent = "Targets must add up to 100%. They add up to " + total + "%."; err.hidden = false; return; }
      a.strategy.rebalance.targets = targets;
      const drift = Number(fd.get("drift"));
      if (drift > 0) a.strategy.rebalance.driftPct = drift;
      pushActivity(a.id, a.name, "Strategy", "Rebalance targets saved.");
      showToast("Targets saved");
      rerender();
    });

    // risk
    root.querySelector("[data-risk-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const n = (k, d) => { const v = Number(fd.get(k)); return Number.isFinite(v) && v >= 0 ? v : d; };
      a.risk.maxPositionPct = Math.min(100, n("pos", 25)) || 100;
      a.risk.maxTradeUsd = n("trade", 0);
      a.risk.minLiquidityUsd = n("liq", 0);
      pushActivity(a.id, a.name, "Risk", "Risk limits updated.");
      showToast("Risk limits saved");
      rerender();
    });

    // watchlist
    root.querySelector("[data-watch-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = String(new FormData(e.target).get("asset"));
      if (!a.watchlist.includes(id)) a.watchlist.push(id);
      rerender();
    });
    root.querySelectorAll("[data-unwatch]").forEach((b) => b.addEventListener("click", () => {
      a.watchlist = a.watchlist.filter((x) => x !== b.getAttribute("data-unwatch"));
      rerender();
    }));

    // alerts
    root.querySelector("[data-alert-form]")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const m = String(fd.get("metric"));
      const value = Number(fd.get("value"));
      if (!(value >= 0)) return;
      const assetId = String(fd.get("asset"));
      const map = { price_above: ["price", "above"], price_below: ["price", "below"], change_up: ["change24h", "above"], change_down: ["change24h", "below"], volume: ["volume", "above"], liquidity: ["liquidity", "below"] };
      const [metric, cond] = map[m];
      a.alerts.push({ id: uid("al"), assetId, metric, cond, value, triggered: false });
      rerender();
    });
    root.querySelectorAll("[data-del-alert]").forEach((b) => b.addEventListener("click", () => {
      a.alerts = a.alerts.filter((x) => x.id !== b.getAttribute("data-del-alert"));
      rerender();
    }));

    // memory
    const memForm = root.querySelector("[data-memory-form]");
    memForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = String(new FormData(memForm).get("text") || "").trim();
      if (!text) return;
      const res = tellAgent(a, text);
      a._lastReply = res.reply;
      showToast(res.reply);
      rerender();
    });
    root.querySelectorAll("[data-delete-memory]").forEach((b) => b.addEventListener("click", () => {
      const mid = b.getAttribute("data-delete-memory");
      const gone = a.memories.find((m) => m.id === mid);
      a.memories = a.memories.filter((m) => m.id !== mid);
      a.orders.forEach((o) => { if (o.ruleId === mid && o.status === "open") o.status = "cancelled"; });
      a.alerts = a.alerts.filter((al) => al.ruleId !== mid);
      if (gone) { undoIntents(a, gone); remember(a, "you", "instruction", 'Forget: "' + gone.text + '"'); }
      rerender();
    }));
  }


  function bindIntel(a) {
    const root = appMount;
    const refresh = () => { saveWalletState(); renderAgent(a.id); updateLogoState(); };

    root.querySelectorAll(".tok-img[data-letter]").forEach((img) => img.addEventListener("error", () => {
      const span = document.createElement("span");
      span.className = img.className.replace("tok-img ", "tok-img tok-fallback ") + " tok-fallback";
      span.textContent = img.getAttribute("data-letter");
      img.replaceWith(span);
    }));

    root.querySelectorAll("[data-cockpit-tab]").forEach((b) => b.addEventListener("click", () => goTab(a, b.getAttribute("data-cockpit-tab"))));

    root.querySelectorAll("[data-qa]").forEach((b) => b.addEventListener("click", async () => {
      const qa = b.getAttribute("data-qa");
      if (qa === "ca") {
        goTab(a, "analyzer");
        setTimeout(() => { const i = appMount.querySelector("#ca-input"); if (i) { i.focus(); i.select(); } }, 30);
      } else if (qa === "rule") {
        goTab(a, "overview");
        setTimeout(() => { const i = appMount.querySelector("#listen-text"); if (i) { i.focus(); i.scrollIntoView({ block: "center" }); } }, 30);
      } else if (qa === "rug") {
        goTab(a, "rugcheck");
        setTimeout(() => { const i = appMount.querySelector("#rug-input"); if (i) { i.focus(); i.select(); } }, 30);
      } else if (qa === "trend") {
        a._launchMode = "trend";
        goTab(a, "analyzer");
      } else if (qa === "scan") {
        b.disabled = true;
        const res = await scanIntel({ announce: false });
        const caught = Object.values(a.launches).filter((x) => x.status === "caught").length;
        showToast(!res || !res.ok ? "Couldn't load new tokens from DexScreener right now." : "Scanned " + res.launches.length + " new tokens. " + caught + " caught in memory.");
        goTab(a, "launches");
        renderAgent(a.id);
      }
    }));

    async function handleTell(text) {
      const res = tellAgent(a, text);
      a._lastReply = res.reply;
      saveWalletState();
      if (res.rugcheck) {
        await runRug(res.rugcheck);
        showToast(a._lastReply);
        return;
      }
      if (res.analyze) {
        a._analyzing = true; a._analysisError = null; a._caInput = res.analyze;
        goTab(a, "analyzer");
        const r = await analyzeCA(a, res.analyze);
        a._analyzing = false;
        if (!r.ok) a._analysisError = r.message; else a._analysis = r.entry;
        a._lastReply = r.ok ? "Analyzed " + r.entry.symbol + " and saved it to memory." : r.message;
      }
      showToast(a._lastReply);
      refresh();
      if (a.launch.enabled) scanIntel({ announce: false }).then(() => { if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
    }

    const listenForm = root.querySelector("[data-listen-form]");
    listenForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = String(new FormData(listenForm).get("text") || "").trim();
      if (text) handleTell(text);
    });
    root.querySelectorAll("[data-listen-example]").forEach((b) => b.addEventListener("click", () => {
      const i = root.querySelector("#listen-text");
      if (i) { i.value = b.getAttribute("data-listen-example"); i.focus(); }
    }));

    // launch watcher rules
    const lwForm = root.querySelector("[data-launch-form]");
    lwForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(lwForm);
      const l = a.launch;
      l.enabled = fd.get("enabled") === "on";
      const sol = String(fd.get("sol") || "").trim();
      const usdV = String(fd.get("usd") || "").trim();
      l.minLiqSol = sol === "" ? null : Number(sol);
      l.minLiqUsd = usdV === "" ? null : Number(usdV);
      l.requireTwitter = fd.get("twitter") === "on";
      l.requireTelegram = fd.get("telegram") === "on";
      l.chains = CHAIN_OPTIONS.some(([v]) => v === fd.get("chains")) ? String(fd.get("chains")) : "all";
      l.keywords = String(fd.get("keywords") || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
      const text = "Watcher rules set: " + launchRulesText(a) + ".";
      remember(a, "you", "instruction", text);
      pushActivity(a.id, a.name, "Launch", text);
      // re-evaluate remembered launches against new rules
      Object.values(a.launches).forEach((x) => { const ev = evaluateLaunch(a, x); x.status = ev.match ? "caught" : "skipped"; x.reason = ev.reason; });
      showToast("Watcher rules saved");
      refresh();
      scanIntel({ announce: false }).then(() => { if (parseRoute(global.location.hash).agentId === a.id && !isTyping()) renderAgent(a.id); });
    });
    root.querySelector("[data-add-deployer]")?.addEventListener("click", () => {
      const i = root.querySelector("#lw-deployer");
      const v = String(i && i.value || "").trim();
      if (!Intel.isAddress(v)) { showToast("That doesn't look like a wallet address."); return; }
      if (!a.launch.deployers.includes(v)) a.launch.deployers.push(v);
      a.launch.enabled = true;
      remember(a, "you", "instruction", "Watch deployer " + shortAddr(v));
      refresh();
    });
    root.querySelectorAll("[data-del-deployer]").forEach((b) => b.addEventListener("click", () => {
      a.launch.deployers = a.launch.deployers.filter((d) => d !== b.getAttribute("data-del-deployer"));
      refresh();
    }));
    root.querySelectorAll("[data-launch-filter]").forEach((b) => b.addEventListener("click", () => { a._launchFilter = b.getAttribute("data-launch-filter"); renderAgent(a.id); }));
    root.querySelector("[data-scan-launches]")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      const res = await scanIntel({ announce: false });
      showToast(!res || !res.ok ? "Couldn't load new tokens from DexScreener right now." : "Scanned " + res.launches.length + " new tokens.");
      refresh();
    });
    const mlForm = root.querySelector("[data-manual-launch]");
    mlForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(mlForm);
      const sol = price("solana");
      const liqSol = Number(fd.get("liq") || 0);
      const name = String(fd.get("name") || "").trim();
      const l = {
        key: "manual:" + Date.now().toString(36), chainId: "solana", chain: "Solana", address: "manual-" + name, symbol: name, name,
        description: "", image: null, liquidityUsd: sol != null ? liqSol * sol : null, volume24h: null, priceUsd: null,
        hasTwitter: fd.get("twitter") === "on", hasTelegram: fd.get("telegram") === "on", pairCreatedAt: Date.now(), url: null,
        deployer: String(fd.get("deployer") || "").trim() || null, manual: true
      };
      if (sol == null && liqSol) { showToast("SOL price not loaded, so SOL liquidity can't be checked."); return; }
      const ev = evaluateLaunch(a, l);
      a.launches[l.key] = Object.assign(snapshotLaunch(l), { status: ev.match ? "caught" : "skipped", reason: ev.reason, seenAt: new Date().toISOString() });
      remember(a, "agent", "launch", "Manual test launch " + name + " " + (ev.match ? "caught. " : "skipped. ") + ev.reason);
      a._launchFilter = ev.match ? "caught" : "skipped";
      showToast((ev.match ? "Caught: " : "Skipped: ") + ev.reason.replace(/^Skipped: /, ""));
      refresh();
    });

    root.querySelectorAll("[data-analyze-ca]").forEach((b) => b.addEventListener("click", () => runAnalyze(b.getAttribute("data-analyze-ca"))));
    root.querySelectorAll("[data-reopen-ca]").forEach((b) => b.addEventListener("click", () => {
      const addr = b.getAttribute("data-reopen-ca");
      a._analysis = a.analyzed.find((x) => x.address === addr) || null;
      if (a._analysis && (!a._vamp || a._vamp.address.toLowerCase() !== a._analysis.address.toLowerCase())) { a._vamp = copyOf(a._analysis); a._vampLaunch = null; }
      a._analysisError = null;
      renderAgent(a.id);
      appMount.querySelector(".analysis")?.scrollIntoView({ block: "start" });
    }));

    async function runAnalyze(addr) {
      a._analyzing = true; a._analysisError = null; a._caInput = addr;
      if (currentTab(a) !== "analyzer") goTab(a, "analyzer"); else renderAgent(a.id);
      const r = await analyzeCA(a, addr);
      a._analyzing = false;
      if (!r.ok) a._analysisError = r.message; else a._analysis = r.entry;
      refresh();
    }
    const caForm = root.querySelector("[data-ca-form]");
    caForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const addr = String(new FormData(caForm).get("ca") || "").trim();
      if (!addr) return;
      remember(a, "you", "instruction", "Analyze " + addr);
      runAnalyze(addr);
    });

    root.querySelector("[data-vamp]")?.addEventListener("click", () => {
      const t = a._analysis || a.analyzed[0];
      if (!t) return;
      a._vamp = { address: t.address, name: t.name, symbol: t.symbol, image: t.image, description: t.description || "", links: t.links || [], chain: t.chain, liquidityUsd: t.liquidityUsd };
      a._vampLaunch = null;
      remember(a, "agent", "vamp", "Copied " + t.symbol + " (" + t.name + "): picture, name, ticker, description and socials filled in.");
      refresh();
      setTimeout(() => appMount.querySelector("#vamp-card")?.scrollIntoView({ block: "start", behavior: "smooth" }), 30);
    });
    root.querySelectorAll("[data-vamp-field]").forEach((i) => i.addEventListener("input", () => { if (a._vamp) a._vamp[i.getAttribute("data-vamp-field")] = i.value; }));
    root.querySelector("[data-copy-vamp]")?.addEventListener("click", () => {
      const v = a._vamp; if (!v) return;
      copyText(Adapter.launchMetadataText(v), "Metadata copied");
    });

    // trends
    root.querySelectorAll("[data-pin-trend]").forEach((b) => b.addEventListener("click", () => {
      const k = b.getAttribute("data-pin-trend");
      if (a.pinnedTrends.includes(k)) { a.pinnedTrends = a.pinnedTrends.filter((x) => x !== k); remember(a, "you", "instruction", "Unpin trend " + themeLabel(k)); }
      else { a.pinnedTrends.push(k); remember(a, "you", "instruction", "Pin trend " + themeLabel(k)); }
      refresh();
    }));
    const intForm = root.querySelector("[data-interest-form]");
    intForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = String(new FormData(intForm).get("interest") || "").trim().toLowerCase();
      if (!v) return;
      addInterest(a, v, "you");
      remember(a, "you", "instruction", "Track " + v);
      refresh();
    });
    root.querySelectorAll("[data-del-interest]").forEach((b) => b.addEventListener("click", () => {
      const k = b.getAttribute("data-del-interest");
      a.interests = a.interests.filter((x) => x.key !== k);
      a.pinnedTrends = a.pinnedTrends.filter((x) => x !== k);
      remember(a, "you", "instruction", "Forget trend " + themeLabel(k));
      refresh();
    }));

    // ---- Rugcheck
    async function runRug(mint) {
      a._rugLoading = true; a._rugError = null; a._rugInput = mint;
      if (currentTab(a) !== "rugcheck") goTab(a, "rugcheck"); else renderAgent(a.id);
      const r = await rugcheckCA(a, mint);
      a._rugLoading = false;
      if (!r.ok) { a._rugError = r.message; a._rug = null; } else { a._rug = r.report; a._lastReply = "Rugcheck " + (r.report.symbol || shortAddr(mint)) + ": " + r.report.verdict.level + "."; }
      refresh();
    }
    const rugForm = root.querySelector("[data-rug-form]");
    rugForm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const mint = String(new FormData(rugForm).get("mint") || "").trim();
      if (!mint) return;
      remember(a, "you", "instruction", "Rugcheck " + mint);
      runRug(mint);
    });
    root.querySelectorAll("[data-reopen-rug]").forEach((b) => b.addEventListener("click", () => {
      a._rug = a.rugchecks.find((x) => x.mint === b.getAttribute("data-reopen-rug")) || null;
      a._rugError = null; a._rugInput = a._rug ? a._rug.mint : "";
      if (currentTab(a) !== "rugcheck") goTab(a, "rugcheck"); else renderAgent(a.id);
    }));
    root.querySelectorAll("[data-goto-rug]").forEach((b) => b.addEventListener("click", () => { const m = b.getAttribute("data-goto-rug"); remember(a, "you", "instruction", "Rugcheck " + m); runRug(m); }));

    // ---- launcher (A: paste CA · B: from an upcoming trend)
    root.querySelectorAll("[data-launch-mode]").forEach((b) => b.addEventListener("click", () => { a._launchMode = b.getAttribute("data-launch-mode"); renderAgent(a.id); }));
    root.querySelectorAll("[data-scan-radar]").forEach((b) => b.addEventListener("click", async () => { b.disabled = true; state.radar = null; renderAgent(a.id); await loadRadar(true); if (parseRoute(global.location.hash).agentId === a.id) renderAgent(a.id); }));
    root.querySelectorAll("[data-radar-filter]").forEach((b) => b.addEventListener("click", () => { state.radarFilter = b.getAttribute("data-radar-filter"); renderAgent(a.id); }));
    root.querySelectorAll("[data-make-coin]").forEach((b) => b.addEventListener("click", () => makeCoinFromTrend(a, Number(b.getAttribute("data-make-coin")))));
    root.querySelector("[data-vamp-upload]")?.addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f || !a._vamp) return;
      if (f.size > 4 * 1024 * 1024) { showToast("Pick an image under 4 MB."); return; }
      const rd = new FileReader();
      rd.onload = () => { a._vamp.image = String(rd.result); a._vamp.uploaded = true; refresh(); };
      rd.readAsDataURL(f);
    });
    const logoName = () => String((a._vamp && a._vamp.symbol) || "coin").toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-logo.png";
    root.querySelector("[data-download-logo]")?.addEventListener("click", async () => {
      const v = a._vamp; if (!v || !v.image) { showToast("No logo yet — upload one."); return; }
      const ok = await Adapter.downloadImage(v.image, logoName());
      showToast(ok ? "Logo downloaded" : "Logo opened in a new tab — save it from there.");
    });
    root.querySelectorAll("[data-vamp-link]").forEach((i) => i.addEventListener("input", () => {
      if (!a._vamp) return;
      const kind = i.getAttribute("data-vamp-link");
      a._vamp.links = (a._vamp.links || []).filter((x) => x.kind !== kind);
      if (i.value.trim()) a._vamp.links.push({ kind, url: i.value.trim(), label: kind });
    }));
    const pf = root.querySelector("[data-pinata-form]");
    pf?.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = String(new FormData(pf).get("jwt") || "").trim();
      if (!v || /^•+$/.test(v)) { showToast("Paste your Pinata JWT first."); return; }
      Adapter.setPinataJwt(v); showToast("IPFS key saved in this browser"); refresh();
    });
    root.querySelector("[data-pinata-clear]")?.addEventListener("click", () => { Adapter.setPinataJwt(""); showToast("IPFS key removed"); refresh(); });
    root.querySelector("[data-launch-onsite]")?.addEventListener("click", async () => {
      const v = a._vamp; if (!v) return;
      const name = String(v.name || "").trim(), symbol = cleanTicker(v.symbol || "");
      if (!name || !symbol) { showToast("Add a name and a ticker first."); return; }
      if (!v.image) { showToast("Add a logo first: upload your own picture."); return; }
      const devBuy = Math.max(0, Number(v.devBuy || 0) || 0);
      if (!Adapter.canSignSolana(state.wallet)) { a._launchState = { step: "approve", error: "Connect Phantom or Solflare to sign the launch." }; refresh(); onConnectClick(); return; }
      const paint = () => { const box = appMount.querySelector("[data-launch-status]"); if (box) box.innerHTML = launchStatusHtml(a._launchState); const btn = appMount.querySelector("[data-launch-onsite]"); if (btn) { const busy = a._launchState && !a._launchState.error && a._launchState.step !== "live"; btn.disabled = busy; btn.textContent = busy ? "Launching…" : "Launch Token on Solana (Pump.fun)"; } };
      a._launchState = { step: "upload" }; paint();
      try {
        const res = await Adapter.pumpLaunch({
          wallet: state.wallet, name, symbol, description: v.description || "", image: v.image, devBuySol: devBuy,
          twitter: linkOf(v, "twitter"), telegram: linkOf(v, "telegram"), website: linkOf(v, "website"),
          onStep: (k, extra) => { a._launchState = Object.assign({}, a._launchState, extra || {}, { step: k }); paint(); }
        });
        a._launchState = { step: "live", mint: res.mint, signature: res.signature };
        a.launchesMade.unshift({ id: uid("ln"), name, symbol, pad: "pumpfun", padName: "Pump.fun", source: v.source || "ca", copiedFrom: v.address || null, trend: v.trendTopic || null, time: new Date().toISOString(), mint: res.mint, signature: res.signature, devBuy });
        if (a.launchesMade.length > 30) a.launchesMade.length = 30;
        remember(a, "agent", "launch_handoff", "Launched " + name + " ($" + symbol + ") on Pump.fun from Mneme. Mint " + res.mint + ", signed by " + state.wallet.label + (devBuy ? ", dev buy " + devBuy + " SOL" : "") + ".");
        pushActivity(a.id, a.name, "Launch", "Launched $" + symbol + " on Pump.fun");
        showToast("$" + symbol + " is live on Pump.fun");
        saveWalletState();
        refresh();
      } catch (ex) {
        a._launchState = Object.assign({}, a._launchState, { error: (ex && ex.message) || "The launch didn't go through." });
        if (ex && ex.code === "NEED_PINATA") { const d = appMount.querySelector(".ipfs-key"); if (d) { d.open = true; d.scrollIntoView({ block: "center" }); } }
        paint();
      }
    });
    root.querySelectorAll("[data-launch-token]").forEach((b) => b.addEventListener("click", async () => {
      const v = a._vamp; if (!v) return;
      if (!String(v.name || "").trim() || !String(v.symbol || "").trim()) { showToast("Add a name and a ticker first."); return; }
      const pad = b.getAttribute("data-launch-token");
      const padName = Adapter.config.launchpads[pad].name;
      // copy synchronously while this page still has focus, then open the launchpad in the same click
      let copied = copySync(Adapter.launchMetadataText(v));
      const win = global.open(Adapter.launchUrl(pad), "_blank");
      if (win) { try { win.opener = null; } catch {} }
      if (!copied) { try { await navigator.clipboard.writeText(Adapter.launchMetadataText(v)); copied = true; } catch {} }
      let dl = false;
      if (v.image) dl = await Adapter.downloadImage(v.image, logoName());
      a._vampLaunch = { pad, padName, time: new Date().toISOString() };
      a.launchesMade.unshift({ id: uid("ln"), name: v.name, symbol: v.symbol, pad, padName, source: v.source || "ca", copiedFrom: v.address || null, trend: v.trendTopic || null, time: a._vampLaunch.time, mint: null });
      if (a.launchesMade.length > 30) a.launchesMade.length = 30;
      remember(a, "agent", "launch_handoff", "Launch hand-off for " + v.name + " ($" + v.symbol + ") opened on " + padName + (v.source === "trend" ? " (from trend \"" + v.trendTopic + "\")" : " (copied from " + shortAddr(v.address) + ")") + ". Metadata copied" + (dl ? ", logo downloaded" : "") + ". Your wallet signs the real launch there.");
      pushActivity(a.id, a.name, "Launch", "Launch hand-off: " + v.symbol + " on " + padName);
      const extras = (copied ? " · metadata copied" : " · use Copy metadata") + (dl ? " · logo downloaded" : "");
      showToast(win === null ? "Allow pop-ups to open " + padName + extras : padName + " opened" + extras);
      refresh();
    }));
    const nm = root.querySelector("[data-new-mint]");
    nm?.addEventListener("submit", (e) => {
      e.preventDefault();
      const mint = String(new FormData(nm).get("mint") || "").trim();
      if (!global.MnemeRugcheck.isSolanaMint(mint)) { showToast("That doesn't look like a Solana mint address."); return; }
      const last = a.launchesMade[0];
      if (last) last.mint = mint;
      remember(a, "you", "instruction", "My launched token is " + mint);
      runRug(mint);
    });

    // ---- bubble map interaction
    root.querySelectorAll("[data-bubblemap]").forEach((map) => {
      const detail = map.querySelector("[data-bm-detail]");
      const pick = (g) => {
        map.querySelectorAll(".bub.is-on").forEach((x) => x.classList.remove("is-on"));
        g.classList.add("is-on");
        detail.innerHTML = bubbleDetail(g.getAttribute("data-addr"), g.getAttribute("data-pct"), g.getAttribute("data-cls"));
      };
      map.querySelectorAll("[data-bubble]").forEach((g) => {
        g.addEventListener("mouseenter", () => pick(g));
        g.addEventListener("focus", () => pick(g));
        g.addEventListener("click", () => pick(g));
        g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(g); } });
      });
      map.addEventListener("click", (e) => { const b = e.target.closest("[data-copy-addr]"); if (b) copyText(b.getAttribute("data-copy-addr"), "Address copied"); });
    });

    // ---- pending tools opened from Markets
    if (a._pendingRug) { const m = a._pendingRug; a._pendingRug = null; setTimeout(() => runRug(m), 0); }
    else if (a._pendingAnalyze) { const m = a._pendingAnalyze; a._pendingAnalyze = null; setTimeout(() => runAnalyze(m), 0); }
  }

  // ---------------------------------------------------------------- chrome
  function initChrome() {
    const mind = document.querySelector("[data-mind3d]");
    if (mind && typeof global.initMind3D === "function") global.initMind3D(mind);
    updateLogoState();

    const reduced = global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced && "IntersectionObserver" in global) {
      document.documentElement.classList.add("js-enabled");
      const io = new IntersectionObserver((entries, obs) => {
        entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("is-visible"); obs.unobserve(en.target); } });
      }, { threshold: 0.01, rootMargin: "0px 0px -10px 0px" });
      document.querySelectorAll("[data-reveal]").forEach((el) => io.observe(el));
    }

    const toggle = document.querySelector("[data-menu-toggle]");
    const menu = document.querySelector("[data-mobile-menu]");
    if (toggle && menu) {
      const setOpen = (open) => {
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
        menu.hidden = !open;
      };
      toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
      menu.querySelectorAll("a").forEach((l) => l.addEventListener("click", () => setOpen(false)));
      global.addEventListener("resize", () => { if (global.innerWidth > 860) setOpen(false); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") setOpen(false); });
    }
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (walletModal && !walletModal.hidden) closeModal();
      closeChart();
      closeWalletMenu();
    });
  }

  // v12: one-tap "Meet your agents" buttons open the existing agent, or create it
  document.addEventListener("click", async (e) => {
    const b = e.target.closest && e.target.closest("[data-meet]");
    if (!b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const kind = b.getAttribute("data-meet");
    await ensureSession();
    if (!state.wallet) return;
    const ex = state.data.agents.find((x) => x.kind === kind);
    if (ex) { navigate("#agent/" + encodeURIComponent(ex.id)); return; }
    createStarter(kind);
  }, true);
  restoreSession();
  updateWalletHeader();
  initChrome();
  refreshDetected();
  if (state.wallet && state.wallet.provider !== "local") {
    const prov = state.wallet.provider;
    Adapter.waitForWallet(prov, 2500).then(() => Adapter.reconnectTrusted(prov)).then((addr) => {
      if (!state.wallet || state.wallet.provider !== prov) return;
      if (addr && addr !== state.wallet.address) applySwitchedAccount(addr);
      startAccountWatch();
    }).catch(() => startAccountWatch());
  }

  const onHistory = () => { if (global.location.hash !== renderedHash) { closeOverlays(); renderRoute(); } };
  global.addEventListener("hashchange", onHistory);
  global.addEventListener("popstate", onHistory);
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  renderRoute();
  runAll({ announce: false }).then(softRender);
  scanIntel({ announce: false }).then(softRender);
  // Prefetch Markets (Trending, New Pairs, Majors) and Upcoming Trends after first paint,
  // so opening them later paints instantly from memory.
  const idle = global.requestIdleCallback ? (fn) => global.requestIdleCallback(fn, { timeout: 1200 }) : (fn) => setTimeout(fn, 150);
  idle(() => { prefetchMarkets(false); setTimeout(() => loadRadar().then(() => { const r = parseRoute(global.location.hash); if (r.view === "agent") softRender(); }), 400); });

  setInterval(async () => {
    if (document.hidden) return;
    await runAll();
    await scanIntel();
    prefetchMarkets(false);
    softRender();
  }, CHECK_EVERY_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) runAll().then(softRender); });

  // exposed for testing
  global.MnemeApp = { parseRule, listen, state, openTool, loadRadar, loadPortfolio };
})(window);
