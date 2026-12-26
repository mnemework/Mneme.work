/**
 * Mneme Treasury (treasury.js)
 * ---------------------------------------------------------------------------
 * Renders the public #treasury view:
 *   - live on-chain SOL balance of the public Rewards Pool wallet (Solana RPC via the adapter)
 *   - the 50 / 35 / 15 protocol split and the 1x-4x persistence multiplier
 *   - connect-wallet claim box (signMessage challenge, verified by the rewards service)
 *   - Top 10 leaderboard and recent payouts / buybacks (rewards service), or the pool
 *     wallet's real recent SOL transfers read straight from Solana RPC when no service is set.
 * Nothing here is simulated: unknown values are shown as pending, never invented.
 */
(function (global) {
  "use strict";

  const POOL_DEFAULT = "7Z4JRAyDy7E1MXjRUrAGjU2zanTiXQxjbGnUmkJBRMhE";
  const SESSION_KEY = "mneme_connected_wallet_v1";
  const CYCLE_MS = 15 * 60 * 1000;
  const MIN_PAYOUT_SOL = 0.2;

  let mount = null;
  let timer = null;
  let refreshTimer = null;
  let busy = false;
  let lastData = null;
  let claimResult = null;
  let walletWatch = null;
  let lastWalletKey = "";

  const cfg = () => global.MNEME_CONFIG || {};
  const adapter = () => global.MnemeSolanaAdapter;
  const pool = () => cfg().rewardsPoolWallet || POOL_DEFAULT;
  const apiBase = () => String(cfg().rewardsApiUrl || "").trim().replace(/\/+$/, "");
  const mint = () => String(cfg().tokenMint || "").trim();

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function short(a, n) { a = String(a || ""); n = n || 4; return a.length > n * 2 + 1 ? a.slice(0, n) + "\u2026" + a.slice(-n) : a; }
  function fmtSol(v, d) { if (v == null || !isFinite(v)) return "\u2014"; return Number(v).toLocaleString("en-US", { minimumFractionDigits: d == null ? 4 : d, maximumFractionDigits: d == null ? 4 : d }); }
  function fmtUsd(v) { if (v == null || !isFinite(v)) return ""; return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fmtNum(v) { if (v == null || !isFinite(v)) return "\u2014"; return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 }); }
  function fmtTime(ts) { if (!ts) return ""; const d = new Date(ts < 1e12 ? ts * 1000 : ts); return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); }
  function solscanAccount(a) { return "https://solscan.io/account/" + a; }
  function solscanTx(s) { return "https://solscan.io/tx/" + s; }

  function connectedWallet() {
    try {
      const w = JSON.parse(global.localStorage.getItem(SESSION_KEY) || "null");
      if (w && typeof w.address === "string" && w.address.length >= 32) return w;
    } catch (_) {}
    return null;
  }

  async function fetchJson(url, opts, timeoutMs) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs || 9000);
    try {
      const r = await fetch(url, Object.assign({ signal: ctrl.signal }, opts || {}));
      const text = await r.text();
      let j = null; try { j = JSON.parse(text); } catch (_) {}
      if (!r.ok) { const e = new Error((j && (j.error || j.message)) || ("HTTP " + r.status)); e.status = r.status; e.body = j; throw e; }
      return j;
    } finally { clearTimeout(t); }
  }

  async function poolBalanceSol() {
    const A = adapter();
    if (A && A.getSolBalance) return A.getSolBalance(pool());
    throw new Error("Solana adapter unavailable");
  }

  async function solUsd() {
    try {
      const c = cfg();
      const j = await fetchJson(c.jupiter.price + "?ids=" + A_SOL(), {}, 6000);
      const p = j && (j[A_SOL()] || (j.data && j.data[A_SOL()]));
      return Number(p && (p.usdPrice || p.price)) || null;
    } catch (_) { return null; }
  }
  function A_SOL() { return "So11111111111111111111111111111111111111112"; }

  async function tokenBalance(owner) {
    const m = mint();
    if (!m || !owner) return null;
    const A = adapter();
    let total = 0;
    for (const programId of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]) {
      try {
        const r = await A.rpc("getTokenAccountsByOwner", [owner, { mint: m, programId }, { encoding: "jsonParsed", commitment: "confirmed" }]);
        ((r && r.value) || []).forEach((acc) => {
          const info = acc.account && acc.account.data && acc.account.data.parsed && acc.account.data.parsed.info;
          const amt = info && info.tokenAmount;
          if (amt) total += Number(amt.uiAmountString != null ? amt.uiAmountString : amt.uiAmount) || 0;
        });
      } catch (_) {}
    }
    return total;
  }

  /** Recent real SOL movements of the pool wallet, straight from Solana RPC. */
  async function poolActivity() {
    const A = adapter();
    const sigs = await A.rpc("getSignaturesForAddress", [pool(), { limit: 15, commitment: "confirmed" }]);
    const list = (sigs || []).filter((s) => !s.err).slice(0, 10);
    const out = [];
    for (const s of list) {
      try {
        const tx = await A.rpc("getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
        if (!tx || !tx.meta) continue;
        const keys = (tx.transaction.message.accountKeys || []).map((k) => (typeof k === "string" ? k : k.pubkey));
        const i = keys.indexOf(pool());
        if (i < 0) continue;
        const delta = (Number(tx.meta.postBalances[i]) - Number(tx.meta.preBalances[i])) / 1e9;
        if (!delta) continue;
        let counterparty = "";
        keys.forEach((k, j) => {
          if (j === i || counterparty) return;
          const d = Number(tx.meta.postBalances[j]) - Number(tx.meta.preBalances[j]);
          if ((delta > 0 && d < 0) || (delta < 0 && d > 0)) counterparty = k;
        });
        out.push({ signature: s.signature, time: tx.blockTime || s.blockTime, amountSol: Math.abs(delta), direction: delta > 0 ? "in" : "out", counterparty });
      } catch (_) {}
    }
    return out;
  }

  async function loadApi(wallet) {
    const base = apiBase();
    if (!base) return null;
    try {
      return await fetchJson(base + "/api/treasury" + (wallet ? "?wallet=" + encodeURIComponent(wallet) : ""), {}, 9000);
    } catch (e) { return { error: (e && e.message) || "unreachable" }; }
  }

  // ---------------------------------------------------------------- rendering
  function nextCycle(api) {
    if (api && api.nextCycleAt) return Number(api.nextCycleAt);
    return Math.ceil((Date.now() + 1) / CYCLE_MS) * CYCLE_MS;
  }
  function countdownText(target) {
    const ms = Math.max(0, target - Date.now());
    const s = Math.floor(ms / 1000);
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }

  function poolCard(d) {
    const bal = d.poolSol;
    const usd = bal != null && d.solUsd ? bal * d.solUsd : null;
    const status = bal == null ? "Reading Solana mainnet\u2026" : (d.poolError ? "Could not read the pool balance right now." : "Live from Solana mainnet");
    return '<article class="panel tr-card tr-pool" aria-labelledby="tr-pool-title">' +
      '<div class="tr-card-head"><span class="cockpit-kicker">REWARDS POOL \u00b7 ON-CHAIN</span><span class="tr-live"><span class="tr-live-dot" aria-hidden="true"></span>' + esc(status) + '</span></div>' +
      '<h2 id="tr-pool-title" class="tr-card-title">Rewards Pool</h2>' +
      '<div class="tr-balance"><strong data-tr-balance>' + (bal == null ? "\u2014" : fmtSol(bal, 4)) + '</strong><span>SOL</span>' + (usd != null ? '<em data-tr-usd>' + esc(fmtUsd(usd)) + '</em>' : '') + '</div>' +
      '<dl class="tr-meta">' +
        '<div><dt>Next accounting cycle</dt><dd><span class="tr-mono" data-tr-countdown>' + countdownText(nextCycle(d.api)) + '</span> <span class="tr-muted">every 15 minutes</span></dd></div>' +
      '</dl>' +
      '<a class="btn btn-secondary btn-sm tr-solscan" href="' + solscanAccount(pool()) + '" target="_blank" rel="noopener noreferrer">View pool on Solscan</a>' +
    '</article>';
  }

  function splitCard() {
    return '<article class="panel tr-card" aria-labelledby="tr-split-title">' +
      '<span class="cockpit-kicker">PROTOCOL SPLIT</span>' +
      '<h2 id="tr-split-title" class="tr-card-title">Where protocol fees go</h2>' +
      '<div class="tr-split" role="img" aria-label="50 percent Protocol Treasury, 35 percent Rewards Pool, 15 percent Automated Token Buybacks">' +
        '<span class="tr-split-a" style="width:50%"></span><span class="tr-split-b" style="width:35%"></span><span class="tr-split-c" style="width:15%"></span>' +
      '</div>' +
      '<ul class="tr-split-list">' +
        '<li><span class="tr-swatch tr-split-a"></span><strong>50%</strong><span>Protocol Treasury</span></li>' +
        '<li><span class="tr-swatch tr-split-b"></span><strong>35%</strong><span>Rewards Pool</span></li>' +
        '<li><span class="tr-swatch tr-split-c"></span><strong>15%</strong><span>Automated Token Buybacks</span></li>' +
      '</ul>' +
      '<h3 class="tr-sub">Persistence multiplier</h3>' +
      '<table class="tr-table tr-mult"><tbody>' +
        '<tr><th scope="row">1\u00d7</th><td>Holds the Mneme token</td></tr>' +
        '<tr><th scope="row">2\u00d7</th><td>Held 24h+ without selling</td></tr>' +
        '<tr><th scope="row">3\u00d7</th><td>Active on mneme.work (confirmed swap or coin launch through Mneme)</td></tr>' +
        '<tr><th scope="row">4\u00d7</th><td>Held 24h+ without selling and active on mneme.work</td></tr>' +
      '</tbody></table>' +
    '</article>';
  }

  function claimBox(d) {
    const w = d.wallet;
    const api = d.api;
    const apiLive = !!(api && !api.error);
    let body = "";
    if (!w) {
      body = '<p class="tr-muted">Connect Phantom or Solflare to see your Mneme token balance, multiplier, Top 10 rank and claimable SOL.</p>' +
        '<button type="button" class="btn btn-primary" data-tr-connect>Connect wallet to check eligibility &amp; claim</button>';
    } else {
      const sol = w.provider === "phantom" || w.provider === "solflare";
      const me = apiLive && api.wallet && api.wallet.address === w.address ? api.wallet : null;
      const bal = d.tokenBalance;
      const mult = me && me.multiplier ? me.multiplier + "\u00d7" : (mint() ? (apiLive ? "\u2014" : "Pending") : "Pending launch");
      const rank = me && me.rank ? "#" + me.rank : (apiLive && mint() ? "Not in Top 10" : "Pending");
      const eligible = !!(me && Number(me.claimableSol) > 0 && me.eligible !== false);
      const claimable = me && me.claimableSol != null ? Number(me.claimableSol) : null;
      body = '<dl class="tr-meta tr-claim-meta">' +
        '<div><dt>Connected wallet</dt><dd class="tr-mono">' + esc(w.address) + (sol ? "" : ' <span class="tr-muted">(Solana wallet required)</span>') + '</dd></div>' +
        '<div><dt>Mneme token balance</dt><dd>' + (mint() ? (bal == null ? "\u2014" : fmtNum(bal)) : "Pending launch") + '</dd></div>' +
        '<div><dt>Persistence multiplier</dt><dd>' + esc(mult) + (me && me.heldHours != null ? ' <span class="tr-muted">held ' + Math.floor(me.heldHours) + 'h</span>' : '') + '</dd></div>' +
        '<div><dt>Top 10 rank</dt><dd>' + esc(rank) + '</dd></div>' +
        '<div><dt>Claimable SOL</dt><dd><strong>' + (claimable != null ? fmtSol(claimable, 4) + " SOL" : "\u2014") + '</strong></dd></div>' +
      '</dl>';
      const canClaim = sol && apiLive && claimable > 0 && eligible;
      body += '<button type="button" class="btn btn-primary" data-tr-claim' + (canClaim && !busy ? "" : " disabled") + '>' + (busy ? "Claiming\u2026" : "Claim SOL") + '</button>';
      if (!mint() || !apiBase()) {
        body += '<p class="tr-status">Rewards pool wallet is live on-chain. Claiming activates as soon as the token CA and rewards service go live.</p>';
      } else if (!apiLive) {
        body += '<p class="tr-status">The rewards service is not reachable right now. Your claimable SOL is unchanged and can be claimed once it responds.</p>';
      } else if (!(claimable > 0)) {
        body += '<p class="tr-status">' + (me && me.rank ? "In the Top 10. " : "Not in Top 10. ") + 'Nothing to claim yet. Only Top 10 wallets credited at a 15-minute cycle can claim.</p>';
      } else {
        body += '<p class="tr-status">Eligible to claim ' + fmtSol(claimable, 4) + ' SOL. Signing the claim costs no gas.</p>';
      }
    }
    if (claimResult) {
      body += claimResult.ok
        ? '<p class="tr-status tr-ok">Claimed ' + esc(fmtSol(claimResult.amountSol, 4)) + ' SOL. <a href="' + solscanTx(claimResult.signature) + '" target="_blank" rel="noopener noreferrer">View payout on Solscan</a></p>'
        : '<p class="tr-status tr-err">' + esc(claimResult.error) + '</p>';
    }
    return '<article class="panel tr-card tr-claim" aria-labelledby="tr-claim-title">' +
      '<span class="cockpit-kicker">CLAIM</span>' +
      '<h2 id="tr-claim-title" class="tr-card-title">Claim your SOL rewards</h2>' + body + '</article>';
  }

  function leaderboard(d) {
    const api = d.api;
    const rows = api && !api.error && Array.isArray(api.leaderboard) ? api.leaderboard : null;
    let inner;
    if (rows && rows.length) {
      inner = '<table class="tr-table"><thead><tr><th>Rank</th><th>Wallet</th><th>Balance</th><th>Multiplier</th><th>Score</th></tr></thead><tbody>' +
        rows.slice(0, 10).map((r, i) => '<tr><td>' + (r.rank || i + 1) + '</td><td><a class="tr-mono" href="' + solscanAccount(r.wallet) + '" target="_blank" rel="noopener noreferrer">' + esc(short(r.wallet, 5)) + '</a></td><td>' + fmtNum(r.balance) + '</td><td>' + esc(r.multiplier) + '\u00d7</td><td>' + fmtNum(r.score) + '</td></tr>').join("") +
        '</tbody></table>';
    } else if (rows) {
      inner = '<p class="tr-muted">No ranked wallets yet. The first Top 10 snapshot is taken at the next accounting cycle after launch.</p>';
    } else {
      inner = '<p class="tr-muted">' + (!mint() ? "The Top 10 leaderboard starts once the Mneme token CA is live and the rewards service takes its first snapshot." : (!apiBase() ? "The Top 10 leaderboard appears once the rewards service is connected." : "The rewards service is not reachable right now.")) + '</p>';
    }
    return '<article class="panel tr-card" aria-labelledby="tr-top-title"><span class="cockpit-kicker">LEADERBOARD</span><h2 id="tr-top-title" class="tr-card-title">Top 10 wallets</h2>' + inner + '</article>';
  }

  function feed(d) {
    const api = d.api;
    let inner = "";
    const items = [];
    if (api && !api.error) {
      (api.payouts || []).forEach((p) => items.push({ kind: "Payout", signature: p.signature, time: p.time, amountSol: p.amountSol, who: p.wallet }));
      (api.buybacks || []).forEach((b) => items.push({ kind: "Buyback", signature: b.signature, time: b.time, amountSol: b.amountSol }));
      items.sort((a, b) => (b.time || 0) - (a.time || 0));
    }
    if (items.length) {
      inner = '<ul class="tr-feed">' + items.slice(0, 20).map((it) => '<li><span class="tr-tag">' + it.kind + '</span><span>' + fmtSol(it.amountSol, 4) + ' SOL' + (it.who ? ' <span class="tr-muted tr-mono">' + esc(short(it.who, 4)) + '</span>' : '') + '</span><span class="tr-muted">' + esc(fmtTime(it.time)) + '</span><a href="' + solscanTx(it.signature) + '" target="_blank" rel="noopener noreferrer">Solscan</a></li>').join("") + '</ul>';
    } else if (d.activity && d.activity.length) {
      inner = '<ul class="tr-feed">' + d.activity.map((it) => '<li><span class="tr-tag">' + (it.direction === "in" ? "Received" : "Sent") + '</span><span>' + (it.direction === "in" ? "+" : "\u2212") + fmtSol(it.amountSol, 4) + ' SOL' + (it.counterparty ? ' <span class="tr-muted tr-mono">' + esc(short(it.counterparty, 4)) + '</span>' : '') + '</span><span class="tr-muted">' + esc(fmtTime(it.time)) + '</span><a href="' + solscanTx(it.signature) + '" target="_blank" rel="noopener noreferrer">Solscan</a></li>').join("") + '</ul>';
    } else if (d.activityError) {
      inner = '<p class="tr-muted">Could not read recent pool transactions right now. <a href="' + solscanAccount(pool()) + '" target="_blank" rel="noopener noreferrer">View the pool on Solscan</a>.</p>';
    } else if (d.activity) {
      inner = '<p class="tr-muted">No payouts or buybacks yet. <a href="' + solscanAccount(pool()) + '" target="_blank" rel="noopener noreferrer">View the pool on Solscan</a>.</p>';
    } else {
      inner = '<p class="tr-muted">Reading recent pool transactions from Solana\u2026</p>';
    }
        return '<article class="panel tr-card" aria-labelledby="tr-feed-title"><span class="cockpit-kicker">ACTIVITY</span><h2 id="tr-feed-title" class="tr-card-title">Recent payouts &amp; buybacks</h2>' + inner + '</article>';
  }

  function render(d) {
    if (!mount) return;
    mount.innerHTML = '<div class="treasury" data-treasury>' +
      '<div class="app-header"><div><span class="cockpit-kicker">PROTOCOL REWARDS \u00b7 TREASURY</span><h1 class="app-title">Treasury</h1>' +
      '<p class="app-subtitle">Protocol fees fund an on-chain Rewards Pool for the Top 10 active users and persistent holders, plus automated token buybacks. Every movement is verifiable on Solscan.</p></div>' +
      '<div class="app-actions"><button type="button" class="btn btn-secondary" data-tr-refresh>Refresh</button></div></div>' +
      '<div class="tr-grid">' + poolCard(d) + splitCard() + '</div>' +
      claimBox(d) +
      '<div class="tr-grid">' + leaderboard(d) + feed(d) + '</div>' +
      '</div>';
  }

  async function load() {
    if (!mount || busy && false) return;
    const w = connectedWallet();
    lastWalletKey = w ? w.address : "";
    const d = lastData && lastData.walletKey === lastWalletKey ? Object.assign({}, lastData) : { poolSol: lastData ? lastData.poolSol : null, solUsd: lastData ? lastData.solUsd : null, activity: lastData ? lastData.activity : null };
    d.wallet = w; d.walletKey = lastWalletKey;
    render(d);
    const [bal, usd, api, tok] = await Promise.all([
      poolBalanceSol().then((v) => ({ v }), (e) => ({ e })),
      solUsd(),
      loadApi(w && w.address),
      Promise.resolve(null)
    ]);
    if (bal.e) { d.poolError = true; if (d.poolSol == null) d.poolSol = null; } else { d.poolSol = bal.v; d.poolError = false; }
    d.solUsd = usd;
    d.api = api;
    if (!w) d.tokenBalance = null;
    else if (d.tokenBalance == null && lastData && lastData.walletKey === lastWalletKey) d.tokenBalance = lastData.tokenBalance;
    if (!(api && !api.error && ((api.payouts && api.payouts.length) || (api.buybacks && api.buybacks.length)))) {
      try { d.activity = await poolActivity(); d.activityError = false; } catch (_) { d.activity = d.activity || null; d.activityError = !d.activity; }
    }
    lastData = d;
    if (mount && mount.querySelector("[data-treasury]")) render(d);
    if (w && mint()) {
      Promise.race([tokenBalance(w.address).catch(() => null), new Promise((res) => setTimeout(() => res(null), 8000))]).then((tb) => {
        if (tb == null || !lastData || lastData.walletKey !== w.address) return;
        lastData.tokenBalance = tb;
        if (mount && mount.querySelector("[data-treasury]")) render(lastData);
      });
    }
  }

  // ---------------------------------------------------------------- claiming
  function b58encode(bytes) {
    const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    const digits = [0];
    for (let i = 0; i < bytes.length; i++) {
      let carry = bytes[i];
      for (let j = 0; j < digits.length; j++) { carry = (carry << 8) + digits[j]; digits[j] = carry % 58; carry = (carry / 58) | 0; }
      while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    let out = "";
    for (let k = 0; k < bytes.length && bytes[k] === 0; k++) out += "1";
    for (let q = digits.length - 1; q >= 0; q--) out += A[digits[q]];
    return out;
  }

  async function signMessage(w, message) {
    const bytes = new TextEncoder().encode(message);
    const name = w.provider;
    const std = (adapter() && adapter().standardWallet) ? adapter().standardWallet(name) : null;
    if (std && std.features && std.features["solana:signMessage"]) {
      const account = (std.accounts || []).find((a) => a.address === w.address);
      if (account) {
        const out = await std.features["solana:signMessage"].signMessage({ account, message: bytes });
        const res = Array.isArray(out) ? out[0] : out;
        if (res && res.signature) return b58encode(res.signature);
      }
    }
    const injected = name === "solflare" ? global.solflare : ((global.phantom && global.phantom.solana) || global.solana);
    if (injected && typeof injected.signMessage === "function") {
      const res = await injected.signMessage(bytes, "utf8");
      const sig = res && res.signature ? res.signature : res;
      if (sig) return typeof sig === "string" ? sig : b58encode(sig instanceof Uint8Array ? sig : Uint8Array.from(sig));
    }
    throw new Error("This wallet cannot sign messages. Use Phantom or Solflare.");
  }

  async function claim() {
    const w = connectedWallet();
    if (!w || !apiBase() || busy) return;
    busy = true; claimResult = null;
    if (lastData) render(lastData);
    try {
      const nonceBytes = new Uint8Array(16); global.crypto.getRandomValues(nonceBytes);
      const nonce = Array.from(nonceBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
      const message = "Mneme rewards claim\nwallet: " + w.address + "\ntimestamp: " + Date.now() + "\nnonce: " + nonce;
      const signature = await signMessage(w, message);
      const res = await fetchJson(apiBase() + "/api/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet: w.address, message, signature }) }, 60000);
      if (res && res.ok) claimResult = { ok: true, amountSol: res.amountSol, signature: res.signature };
      else claimResult = { ok: false, error: (res && res.error) || "Claim failed." };
    } catch (e) {
      const msg = (e && e.message) || "Claim failed.";
      claimResult = { ok: false, error: /reject|denied|cancel/i.test(msg) ? "You declined the signature request." : msg };
    }
    busy = false;
    await load();
  }

  function onClick(e) {
    const t = e.target.closest && e.target.closest("[data-tr-connect],[data-tr-claim],[data-tr-refresh]");
    if (!t || !mount || !mount.contains(t)) return;
    if (t.hasAttribute("data-tr-connect")) {
      const btn = document.querySelector("[data-wallet-btn]");
      if (btn && !btn.hidden) btn.click();
      else { const m = document.querySelector("[data-wallet-menu]"); if (m) m.click(); }
    } else if (t.hasAttribute("data-tr-claim")) claim();
    else if (t.hasAttribute("data-tr-refresh")) load();
  }

  function tick() {
    if (!mount) return;
    const el = mount.querySelector("[data-tr-countdown]");
    if (el) el.textContent = countdownText(nextCycle(lastData && lastData.api));
    const w = connectedWallet();
    if ((w ? w.address : "") !== lastWalletKey) load();
  }

  function show(target) {
    mount = target;
    claimResult = null;
    document.title = "Treasury \u00b7 Mneme";
    load();
    clearInterval(timer); timer = setInterval(tick, 1000);
    clearInterval(refreshTimer); refreshTimer = setInterval(() => { if (mount && document.contains(mount) && mount.querySelector("[data-treasury]")) load(); }, 60000);
    if (!walletWatch) {
      walletWatch = new MutationObserver(() => tick());
      const hdr = document.querySelector(".header-actions");
      if (hdr) walletWatch.observe(hdr, { childList: true, subtree: true, attributes: true, characterData: true });
    }
  }

  document.addEventListener("click", onClick);
  global.MnemeTreasury = { show };
})(window);
