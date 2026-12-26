/**
 * Mneme Solana Adapter (solana-adapter.js) — v8
 * ---------------------------------------------------------------------------
 * One place for everything that touches a wallet or the chain:
 *   1. Wallet discovery: Phantom + Solflare (injected + Wallet Standard), MetaMask (EIP-6963)
 *   2. Connect / disconnect (only to read your public address — no keys are ever stored)
 *   3. Real balances: SOL + SPL tokens (Jupiter holdings API, then public Solana RPCs
 *      with fallback), ETH via eth_getBalance for MetaMask
 *   4. Real swaps: live Jupiter quote + swap transaction, signed by YOUR wallet
 *      (signAndSendTransaction popup). Mneme never holds funds or keys.
 *   5. Launch hand-off: download the copied logo, copy metadata, open Pump.fun /
 *      Raydium LaunchLab where your connected wallet signs the real launch.
 *
 * Configure endpoints in MNEME_CONFIG below (add your own RPC, e.g. Helius, first in the list).
 */
(function (global) {
  "use strict";

  const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";


  const MNEME_CONFIG = {
    network: "mainnet-beta",
    // Tried in order. Put a private RPC (Helius, Triton, QuickNode…) first if you have one.
    rpcEndpoints: [
      "https://api.mainnet-beta.solana.com",
      "https://solana-rpc.publicnode.com",
      "https://solana.publicnode.com"
    ],
    jupiter: {
      quote: "https://lite-api.jup.ag/swap/v1/quote",
      swap: "https://lite-api.jup.ag/swap/v1/swap",
      tokens: "https://lite-api.jup.ag/tokens/v2/search",
      price: "https://lite-api.jup.ag/price/v3",
      holdings: "https://lite-api.jup.ag/ultra/v1/holdings/",
      app: "https://jup.ag/swap/"
    },
    launchpads: {
      pumpfun: { name: "Pump.fun", url: "https://pump.fun/create" },
      raydium: { name: "Raydium LaunchLab", url: "https://raydium.io/launchpad/create/" }
    },
    explorerTx: "https://solscan.io/tx/",
    explorerToken: "https://solscan.io/token/",
    web3Cdn: "https://esm.sh/@solana/web3.js@1.98.0",
    defaultSlippageBps: 100,
    // Platform fee on swaps and dev buys made through Mneme: 25 bps = 0.25%.
    // Collected straight to this wallet inside the same transaction the user signs.
    platformFeeBps: 25,
    feeWallet: "9Uh3BkhHgDycY4KF4PehkFtSCMbDd9dBx3fzjejqoeXT",
    // Protocol fee split. Each SOL platform fee is split in the same transaction:
    // 50% to feeWallet, 50% to the public Rewards Pool wallet (which funds the 35% Top 10
    // SOL rewards and the 15% automated buybacks, allocated by the rewards service).
    rewardsPoolWallet: "7Z4JRAyDy7E1MXjRUrAGjU2zanTiXQxjbGnUmkJBRMhE",
    treasurySplitBps: 5000,
    rewardsPoolSplitBps: 3500,
    buybackSplitBps: 1500,
    // Paste the Mneme token contract address (CA) here at launch.
    tokenMint: "",
    // URL of the deployed rewards service (rewards/rewards-worker.mjs), e.g. https://rewards.mneme.work
    rewardsApiUrl: "https://mneme-rewards-production.up.railway.app"
  };

  const SOL_MINT = "So11111111111111111111111111111111111111112";
  const KNOWN_TOKENS = [
    { symbol: "SOL", name: "Solana", mint: SOL_MINT, decimals: 9 },
    { symbol: "USDC", name: "USD Coin", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 },
    { symbol: "USDT", name: "Tether", mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6 },
    { symbol: "BONK", name: "Bonk", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", decimals: 5 },
    { symbol: "WIF", name: "dogwifhat", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", decimals: 6 },
    { symbol: "JUP", name: "Jupiter", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6 },
    { symbol: "POPCAT", name: "Popcat", mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", decimals: 9 },
    { symbol: "PENGU", name: "Pudgy Penguins", mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv", decimals: 6 },
    { symbol: "TRUMP", name: "OFFICIAL TRUMP", mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", decimals: 6 },
    { symbol: "FARTCOIN", name: "Fartcoin", mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", decimals: 6 }
  ];

  // ------------------------------------------------------------ Wallet Standard
  // Wallets announce themselves through the Wallet Standard events. We keep our
  // own small registry so no library is needed.
  const standardWallets = [];
  const standardListeners = new Set();

  function registerStandard(...wallets) {
    let changed = false;
    for (const w of wallets) {
      if (w && !standardWallets.includes(w)) { standardWallets.push(w); changed = true; }
    }
    if (changed) standardListeners.forEach((fn) => { try { fn(); } catch {} });
    return () => {};
  }

  const standardApi = Object.freeze({ register: registerStandard });

  function startStandardDiscovery() {
    if (typeof global.addEventListener !== "function") return;
    try {
      global.addEventListener("wallet-standard:register-wallet", (event) => {
        try {
          if (typeof event.detail === "function") event.detail(standardApi);
        } catch {}
      });
      // Tell wallets that are already loaded that an app is ready.
      global.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: standardApi }));
    } catch {}
  }
  startStandardDiscovery();

  function isSolanaStandardWallet(w, name) {
    if (!w || typeof w.name !== "string") return false;
    if (w.name.toLowerCase() !== name) return false;
    const chains = Array.isArray(w.chains) ? w.chains : [];
    const features = w.features || {};
    return chains.some((c) => String(c).startsWith("solana:")) || Boolean(features["solana:signTransaction"] || features["standard:connect"]);
  }

  function findStandard(name) {
    return standardWallets.find((w) => isSolanaStandardWallet(w, name) && w.features && w.features["standard:connect"]) || null;
  }

  // ------------------------------------------------------------ injected providers
  function phantomInjected() {
    const p = global.phantom && global.phantom.solana;
    if (p && (p.isPhantom || typeof p.connect === "function")) return p;
    const s = global.solana;
    if (s && s.isPhantom && typeof s.connect === "function") return s;
    // Some browsers expose Phantom only as window.solana without the flag.
    if (s && !s.isSolflare && typeof s.connect === "function" && (s.isPhantom !== false) && !global.solflare) {
      if (s.isPhantom) return s;
    }
    return null;
  }

  function solflareInjected() {
    const f = global.solflare;
    if (f && (f.isSolflare || typeof f.connect === "function")) return f;
    const s = global.solana;
    if (s && s.isSolflare && typeof s.connect === "function") return s;
    return null;
  }

  // ------------------------------------------------------------ EVM wallets (EIP-6963 + window.ethereum)
  const evmProviders = []; // { info: { name, rdns, uuid }, provider }
  function startEvmDiscovery() {
    if (typeof global.addEventListener !== "function") return;
    global.addEventListener("eip6963:announceProvider", (event) => {
      const d = event.detail;
      if (!d || !d.provider) return;
      if (!evmProviders.some((x) => x.provider === d.provider)) {
        evmProviders.push({ info: d.info || {}, provider: d.provider });
        standardListeners.forEach((fn) => { try { fn(); } catch {} });
      }
    });
    try { global.dispatchEvent(new Event("eip6963:requestProvider")); } catch {}
  }
  startEvmDiscovery();

  function metamaskProvider() {
    const announced = evmProviders.find((x) => /metamask/i.test(x.info.rdns || "") || /metamask/i.test(x.info.name || ""));
    if (announced) return announced.provider;
    const eth = global.ethereum;
    if (!eth) return null;
    if (Array.isArray(eth.providers)) {
      const mm = eth.providers.find((p) => p && p.isMetaMask);
      if (mm) return mm;
    }
    if (eth.isMetaMask) return eth;
    return null;
  }

  function otherEvmProvider() {
    if (metamaskProvider()) return null;
    if (evmProviders.length) return evmProviders[0];
    if (global.ethereum && typeof global.ethereum.request === "function") return { info: { name: "Browser wallet" }, provider: global.ethereum };
    return null;
  }

  function detectWallets() {
    const mm = metamaskProvider();
    const other = otherEvmProvider();
    const phantom = phantomInjected();
    const solflare = solflareInjected();
    const phantomStd = phantom ? null : findStandard("phantom");
    const solflareStd = solflare ? null : findStandard("solflare");
    return {
      phantom: Boolean(phantom || phantomStd),
      solflare: Boolean(solflare || solflareStd),
      metamask: Boolean(mm),
      evm: Boolean(other),
      providers: { phantom, solflare, metamask: mm, evm: other ? other.provider : null },
      evmName: other ? (other.info.name || "Browser wallet") : null,
      standard: { phantom: phantomStd, solflare: solflareStd },
      via: {
        phantom: phantom ? "injected" : phantomStd ? "standard" : null,
        solflare: solflare ? "injected" : solflareStd ? "standard" : null
      }
    };
  }

  /** Wait until the named wallet shows up, or until timeoutMs passes. */
  function waitForWallet(name, timeoutMs = 1500) {
    return new Promise((resolve) => {
      const started = Date.now();
      let done = false;
      const check = () => {
        if (done) return;
        const d = detectWallets();
        if (d[name] || Date.now() - started >= timeoutMs) {
          done = true;
          standardListeners.delete(check);
          resolve(d);
          return;
        }
        setTimeout(check, 100);
      };
      standardListeners.add(check);
      check();
    });
  }

  function onWalletsChanged(fn) {
    standardListeners.add(fn);
    const onFocus = () => fn();
    global.addEventListener?.("focus", onFocus);
    global.addEventListener?.("phantom#initialized", onFocus);
    global.addEventListener?.("solflare#initialized", onFocus);
    return () => standardListeners.delete(fn);
  }

  /**
   * Live account switching. Phantom and Solflare emit "accountChanged" when the user picks another
   * account inside the extension; Wallet Standard wallets emit standard:events "change"; MetaMask
   * emits "accountsChanged". cb(newAddress | null). Returns an unsubscribe function.
   */
  function watchAccount(providerName, cb) {
    const offs = [];
    const emit = (addr) => { try { cb(addr ? String(addr) : null); } catch {} };
    if (providerName === "phantom" || providerName === "solflare") {
      const injected = providerName === "phantom" ? phantomInjected() : solflareInjected();
      if (injected && typeof injected.on === "function") {
        const h = async (pk) => {
          if (pk) { emit(pk.toString()); return; }
          // Switched to an account that isn't connected to this site yet: ask the wallet for it.
          try { const r = await injected.connect(); const k = (r && r.publicKey) || injected.publicKey; emit(k ? k.toString() : null); }
          catch { emit(null); }
        };
        injected.on("accountChanged", h);
        offs.push(() => { try { (injected.off || injected.removeListener || function () {}).call(injected, "accountChanged", h); } catch {} });
      }
      const std = anyStandard(providerName);
      if (std && std.features && std.features["standard:events"]) {
        try {
          const un = std.features["standard:events"].on("change", (props) => {
            if (!props || !props.accounts) return;
            const acc = props.accounts.find((a) => (a.chains || []).some((c) => String(c).startsWith("solana:"))) || props.accounts[0];
            emit(acc ? acc.address : null);
          });
          if (typeof un === "function") offs.push(un);
        } catch {}
      }
    } else if (providerName === "metamask" || providerName === "evm") {
      const d = detectWallets();
      const eth = d.providers[providerName];
      if (eth && typeof eth.on === "function") {
        const h = (accs) => emit(Array.isArray(accs) && accs[0] ? accs[0] : null);
        eth.on("accountsChanged", h);
        offs.push(() => { try { (eth.removeListener || eth.off || function () {}).call(eth, "accountsChanged", h); } catch {} });
      }
    }
    return () => offs.splice(0).forEach((f) => { try { f(); } catch {} });
  }

  /** Silently re-attach to an already-trusted wallet after a page load. Returns the live address or null. */
  async function reconnectTrusted(providerName) {
    try {
      if (providerName === "phantom" || providerName === "solflare") {
        const injected = providerName === "phantom" ? phantomInjected() : solflareInjected();
        if (injected && typeof injected.connect === "function") {
          const r = await injected.connect({ onlyIfTrusted: true });
          const k = (r && r.publicKey) || injected.publicKey;
          return k ? k.toString() : null;
        }
        const std = anyStandard(providerName);
        if (std && std.features["standard:connect"]) {
          const r = await std.features["standard:connect"].connect({ silent: true });
          const acc = ((r && r.accounts) || std.accounts || [])[0];
          return acc ? acc.address : null;
        }
      }
      if (providerName === "metamask" || providerName === "evm") {
        const eth = detectWallets().providers[providerName];
        if (eth) { const a = await eth.request({ method: "eth_accounts" }); return (a && a[0]) || null; }
      }
    } catch {}
    return null;
  }

  function pageContext() {
    const proto = global.location ? global.location.protocol : "";
    const ua = (global.navigator && global.navigator.userAgent) || "";
    const isSafari = /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Brave/.test(ua);
    const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && global.navigator && global.navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(ua);
    return {
      isFile: proto === "file:",
      isSafari,
      isMobile: isIOS || isAndroid,
      isSecure: proto === "https:" || (global.location && /^(localhost|127\.0\.0\.1)$/.test(global.location.hostname))
    };
  }

  async function connectStandard(wallet, label) {
    const result = await wallet.features["standard:connect"].connect();
    const accounts = (result && result.accounts) || wallet.accounts || [];
    const acc = accounts.find((a) => (a.chains || []).some((c) => String(c).startsWith("solana:"))) || accounts[0];
    if (!acc || !acc.address) throw new Error(label + " did not return an address.");
    return acc.address;
  }

  function isRejection(err) {
    const code = err && err.code;
    const msg = String((err && err.message) || "").toLowerCase();
    return code === 4001 || msg.includes("reject") || msg.includes("declined") || msg.includes("cancel");
  }


  // ------------------------------------------------------------ base58 / base64
  function b58encode(bytes) {
    const digits = [0];
    for (let i = 0; i < bytes.length; i++) {
      let carry = bytes[i];
      for (let j = 0; j < digits.length; j++) { carry += digits[j] << 8; digits[j] = carry % 58; carry = (carry / 58) | 0; }
      while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    let out = "";
    for (let k = 0; k < bytes.length && bytes[k] === 0; k++) out += "1";
    for (let q = digits.length - 1; q >= 0; q--) out += BASE58_ALPHABET[digits[q]];
    return out;
  }
  function b64ToBytes(b64) {
    const bin = global.atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return global.btoa(s);
  }

  // ------------------------------------------------------------ network utilities
  async function fetchJson(url, opts = {}, timeoutMs = 9000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, Object.assign({ signal: controller.signal }, opts));
      if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  // ------------------------------------------------------------ local relay (server.py) + custom RPC
  const RPC_KEY = "mneme_custom_rpc_v1";
  let relayPromise = null;
  /** Is the local Mneme server (server.py) running? Resolves true/false once per page load. */
  let relayInfo = {};
  function hasRelay() {
    if (!relayPromise) {
      relayPromise = (global.location && /^https?:$/.test(global.location.protocol))
        ? fetchJson("/api/health", {}, 2500).then((j) => { relayInfo = j || {}; return Boolean(j && j.ok && j.server === "mneme"); }).catch(() => false)
        : Promise.resolve(false);
    }
    return relayPromise;
  }
  const PINATA_KEY = "mneme_pinata_jwt_v1";
  function getPinataJwt() { try { return String(global.localStorage.getItem(PINATA_KEY) || ""); } catch { return ""; } }
  function setPinataJwt(v) { const t = String(v || "").trim(); try { if (t) global.localStorage.setItem(PINATA_KEY, t); else global.localStorage.removeItem(PINATA_KEY); } catch {} return t; }
  function getCustomRpc() { try { return String(global.localStorage.getItem(RPC_KEY) || ""); } catch { return ""; } }
  function setCustomRpc(url) {
    const u = String(url || "").trim();
    if (u && !/^https:\/\/[^\s]+$/.test(u)) throw new Error("The RPC URL must start with https://");
    try { if (u) global.localStorage.setItem(RPC_KEY, u); else global.localStorage.removeItem(RPC_KEY); } catch {}
    goodRpc = null;
    return u;
  }

  let goodRpc = null;
  /** JSON-RPC call: local relay first (no CORS limits), then your custom RPC, then public endpoints. Read-only. */
  async function rpc(method, params) {
    const custom = getCustomRpc();
    const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    if (await hasRelay()) {
      try {
        const j = await fetchJson("/api/rpc", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, custom ? { "X-Mneme-RPC": custom } : {}), body: payload }, 15000);
        if (j && !j.error) return j.result;
        if (j && j.error && !/No Solana RPC answered/i.test(j.error.message || "")) throw new Error(j.error.message || "RPC error");
      } catch (e) { if (e && e.message && !/HTTP|abort|fetch/i.test(e.message)) throw e; }
    }
    const base = (custom ? [custom] : []).concat(MNEME_CONFIG.rpcEndpoints.filter((u) => u !== custom));
    const list = goodRpc && base.includes(goodRpc) ? [goodRpc].concat(base.filter((u) => u !== goodRpc)) : base;
    let lastErr = null;
    for (const url of list) {
      try {
        const j = await fetchJson(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload }, 7000);
        if (j && j.error) { lastErr = new Error(j.error.message || "RPC error"); continue; }
        goodRpc = url;
        return j.result;
      } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error("No Solana RPC endpoint answered.");
  }

  // ------------------------------------------------------------ tokens & prices
  const tokenCache = new Map(); // mint -> { mint, symbol, name, icon, decimals, usdPrice, priceChange24h, liquidity, verified }
  KNOWN_TOKENS.forEach((t) => tokenCache.set(t.mint, Object.assign({}, t)));

  function fromJupToken(x) {
    return {
      mint: x.id, symbol: x.symbol || "", name: x.name || "", icon: x.icon || null, decimals: Number(x.decimals),
      usdPrice: x.usdPrice != null ? Number(x.usdPrice) : null,
      priceChange24h: x.stats24h && x.stats24h.priceChange != null ? Number(x.stats24h.priceChange) : null,
      liquidity: x.liquidity != null ? Number(x.liquidity) : null,
      verified: Boolean(x.isVerified)
    };
  }

  /** Look up token metadata (+ live USD price) for up to 100 mints via Jupiter. */
  async function tokenInfo(mints) {
    const want = [...new Set(mints.filter(Boolean))];
    const out = new Map();
    for (let i = 0; i < want.length; i += 50) {
      const chunk = want.slice(i, i + 50);
      try {
        const rows = await fetchJson(MNEME_CONFIG.jupiter.tokens + "?query=" + chunk.join(","));
        (Array.isArray(rows) ? rows : []).forEach((x) => { if (x && x.id && chunk.includes(x.id)) { const t = fromJupToken(x); tokenCache.set(t.mint, Object.assign(tokenCache.get(t.mint) || {}, t)); } });
      } catch {}
    }
    want.forEach((m) => { if (tokenCache.has(m)) out.set(m, tokenCache.get(m)); });
    return out;
  }

  /** Find a token by symbol, name or mint (Jupiter search). */
  async function resolveToken(query) {
    const q = String(query || "").trim();
    if (!q) return null;
    const known = KNOWN_TOKENS.find((t) => t.symbol.toLowerCase() === q.toLowerCase() || t.mint === q);
    if (known) return tokenCache.get(known.mint);
    try {
      const rows = await fetchJson(MNEME_CONFIG.jupiter.tokens + "?query=" + encodeURIComponent(q));
      const list = (Array.isArray(rows) ? rows : []).map(fromJupToken);
      list.forEach((t) => tokenCache.set(t.mint, Object.assign(tokenCache.get(t.mint) || {}, t)));
      const exact = list.find((t) => t.mint === q) || list.find((t) => t.symbol.toLowerCase() === q.toLowerCase() && t.verified) || list.find((t) => t.symbol.toLowerCase() === q.toLowerCase()) || list[0];
      return exact || null;
    } catch { return null; }
  }

  // ------------------------------------------------------------ balances (real, read-only)
  async function getSolBalance(address) {
    const r = await rpc("getBalance", [address, { commitment: "confirmed" }]);
    const lamports = r && typeof r === "object" ? r.value : r;
    return Number(lamports) / 1e9;
  }

  /** SPL token balances: Jupiter holdings first, then RPC getTokenAccountsByOwner (both token programs). */
  async function getTokenBalances(address) {
    try {
      const h = await fetchJson(MNEME_CONFIG.jupiter.holdings + encodeURIComponent(address), {}, 8000);
      if (h && typeof h === "object") {
        const tokens = [];
        Object.entries(h.tokens || {}).forEach(([mint, accs]) => {
          const ui = (Array.isArray(accs) ? accs : []).reduce((s, a) => s + Number(a.uiAmount || 0), 0);
          const dec = Array.isArray(accs) && accs[0] ? Number(accs[0].decimals) : null;
          if (ui > 0) tokens.push({ mint, amount: ui, decimals: dec });
        });
        const sol = h.uiAmount != null ? Number(h.uiAmount) : null;
        return { source: "Jupiter holdings", sol, tokens };
      }
    } catch {}
    const programs = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
    const byMint = new Map();
    let ok = false;
    for (const programId of programs) {
      try {
        const r = await rpc("getTokenAccountsByOwner", [address, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }]);
        ok = true;
        ((r && r.value) || []).forEach((acc) => {
          const info = acc.account && acc.account.data && acc.account.data.parsed && acc.account.data.parsed.info;
          if (!info) return;
          const amt = Number(info.tokenAmount && info.tokenAmount.uiAmount);
          if (!(amt > 0)) return;
          const cur = byMint.get(info.mint) || { mint: info.mint, amount: 0, decimals: info.tokenAmount.decimals };
          cur.amount += amt;
          byMint.set(info.mint, cur);
        });
      } catch {}
    }
    if (!ok) throw new Error("Token balances couldn't be read: the public RPCs are busy. Paste a free Helius or QuickNode URL under Custom RPC URL in Portfolio.");
    return { source: "Solana RPC", sol: null, tokens: [...byMint.values()] };
  }

  /**
   * Full real portfolio for the connected wallet.
   * Returns { ok, chain, items: [{symbol,name,mint,amount,usdPrice,usdValue,icon}], totalUsd, errors: [] }
   */
  async function getPortfolio(wallet) {
    const errors = [];
    if (!wallet || !wallet.address || wallet.provider === "local") return { ok: false, chain: null, items: [], totalUsd: 0, errors: ["No wallet connected."] };
    if (wallet.chain === "evm") {
      let eth = null, price = null;
      try {
        const d = detectWallets();
        const p = d.providers[wallet.provider] || d.providers.metamask || d.providers.evm;
        if (p) { const bal = await p.request({ method: "eth_getBalance", params: [wallet.address, "latest"] }); eth = parseInt(bal, 16) / 1e18; }
      } catch (e) { errors.push("ETH balance unavailable: " + (e.message || e)); }
      try { const j = await fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd"); price = Number(j.ethereum.usd); } catch {}
      const items = eth == null ? [] : [{ symbol: "ETH", name: "Ether", mint: null, amount: eth, usdPrice: price, usdValue: price != null ? eth * price : null, icon: null }];
      return { ok: eth != null, chain: "evm", items, totalUsd: items.reduce((s, x) => s + (x.usdValue || 0), 0), errors, source: "eth_getBalance" };
    }
    let sol = null, tokens = [], source = "";
    const [solRes, tokRes] = await Promise.allSettled([getSolBalance(wallet.address), getTokenBalances(wallet.address)]);
    if (tokRes.status === "fulfilled") { tokens = tokRes.value.tokens; source = tokRes.value.source; if (tokRes.value.sol != null) sol = tokRes.value.sol; }
    else errors.push(tokRes.reason && tokRes.reason.message ? tokRes.reason.message : "Token balances unavailable.");
    if (solRes.status === "fulfilled") sol = solRes.value;
    else if (sol == null) errors.push("SOL balance unavailable: public RPCs didn't answer.");
    const info = await tokenInfo([SOL_MINT].concat(tokens.map((t) => t.mint)));
    const items = [];
    if (sol != null) { const t = info.get(SOL_MINT) || {}; items.push({ symbol: "SOL", name: "Solana", mint: SOL_MINT, amount: sol, usdPrice: t.usdPrice ?? null, usdValue: t.usdPrice != null ? sol * t.usdPrice : null, icon: t.icon || null }); }
    tokens.forEach((x) => {
      const t = info.get(x.mint) || {};
      items.push({ symbol: t.symbol || (x.mint.slice(0, 4) + "…"), name: t.name || "Unknown token", mint: x.mint, amount: x.amount, decimals: x.decimals, usdPrice: t.usdPrice ?? null, usdValue: t.usdPrice != null ? x.amount * t.usdPrice : null, icon: t.icon || null });
    });
    const missing = items.filter((x) => x.mint !== SOL_MINT && (x.usdPrice == null || !x.icon)).map((x) => x.mint).slice(0, 60);
    for (let i = 0; i < missing.length; i += 30) {
      try {
        const pairs = await fetchJson("https://api.dexscreener.com/tokens/v1/solana/" + missing.slice(i, i + 30).join(","), {}, 8000);
        const best = new Map();
        (Array.isArray(pairs) ? pairs : []).forEach((pr) => { const m = pr.baseToken && pr.baseToken.address; if (!m) return; const cur = best.get(m); if (!cur || Number((pr.liquidity && pr.liquidity.usd) || 0) > Number((cur.liquidity && cur.liquidity.usd) || 0)) best.set(m, pr); });
        items.forEach((x) => {
          const pr = best.get(x.mint); if (!pr) return;
          if (x.usdPrice == null && pr.priceUsd != null) { x.usdPrice = Number(pr.priceUsd); x.usdValue = x.amount * x.usdPrice; x.priceSource = "DexScreener"; }
          if (!x.icon && pr.info && pr.info.imageUrl) x.icon = pr.info.imageUrl;
          if (/…$/.test(x.symbol) && pr.baseToken.symbol) { x.symbol = pr.baseToken.symbol; x.name = pr.baseToken.name || x.name; }
          x.pairAddress = pr.pairAddress; x.liquidityUsd = pr.liquidity ? Number(pr.liquidity.usd) : null; x.change24h = pr.priceChange ? Number(pr.priceChange.h24) : null;
        });
      } catch {}
    }
    items.sort((a, b) => (b.usdValue || 0) - (a.usdValue || 0));
    return { ok: sol != null || tokens.length > 0, chain: "solana", items, totalUsd: items.reduce((s, x) => s + (x.usdValue || 0), 0), errors, source: source || "Solana RPC" };
  }

  // ------------------------------------------------------------ platform fee (0.25%)
  // Route 1: Jupiter's native platform fee (platformFeeBps on the quote + feeAccount on the swap)
  //          when the fee wallet already owns a token account for the input or output mint.
  // Route 2: otherwise a plain SystemProgram transfer of 0.25% (in SOL) to the fee wallet,
  //          appended to the same transaction. If anything about the fee can't be built safely,
  //          the swap goes through without it. A fee never breaks a swap.
  const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
  const RENT_EXEMPT_MIN = 890880; // lamports a brand-new system account must receive in its first transfer
  const MAX_TX_BYTES = 1232;
  const feeCache = new Map();
  const feePlans = new WeakMap();
  let lastFee = null;
  function feeEnabled() { return Number(MNEME_CONFIG.platformFeeBps) > 0 && typeof MNEME_CONFIG.feeWallet === "string" && MNEME_CONFIG.feeWallet.length >= 32; }
  function feeLabel() { return (Number(MNEME_CONFIG.platformFeeBps) / 100).toFixed(2).replace(/0$/, "") + "%"; }
  async function cachedFee(key, ttl, fn) {
    const hit = feeCache.get(key);
    if (hit && Date.now() - hit.t < ttl) return hit.v;
    const v = await fn();
    feeCache.set(key, { t: Date.now(), v });
    return v;
  }
  async function feeAtaFor(mint) {
    if (!feeEnabled() || !mint) return null;
    return cachedFee("ata:" + MNEME_CONFIG.feeWallet + ":" + mint, 5 * 60 * 1000, async () => {
      const web3 = await loadWeb3();
      const P = web3.PublicKey;
      const ata = P.findProgramAddressSync([new P(MNEME_CONFIG.feeWallet).toBytes(), new P(TOKEN_PROGRAM).toBytes(), new P(mint).toBytes()], new P(ATA_PROGRAM))[0].toBase58();
      const info = await rpc("getAccountInfo", [ata, { encoding: "base64", commitment: "confirmed" }]);
      return info && info.value ? ata : null;
    });
  }
  async function feeWalletLamports() {
    return cachedFee("bal:" + MNEME_CONFIG.feeWallet, 60 * 1000, async () => {
      const r = await rpc("getBalance", [MNEME_CONFIG.feeWallet, { commitment: "confirmed" }]);
      return Number((r && r.value) || 0);
    });
  }
  async function solUsdPrice() {
    return cachedFee("solusd", 60 * 1000, async () => {
      const j = await fetchJson(MNEME_CONFIG.jupiter.price + "?ids=" + SOL_MINT, {}, 6000);
      const p = j && (j[SOL_MINT] || (j.data && j.data[SOL_MINT]));
      return Number(p && (p.usdPrice || p.price)) || null;
    });
  }
  /** Decide how the 0.25% is collected for a swap between these two mints. */
  async function planFee(inputMint, outputMint) {
    if (!feeEnabled()) return { mode: "none", reason: "disabled" };
    let ataOut = null, ataIn = null;
    try { [ataOut, ataIn] = await Promise.all([feeAtaFor(outputMint).catch(() => null), feeAtaFor(inputMint).catch(() => null)]); } catch {}
    if (ataOut) return { mode: "jupiter", feeAccount: ataOut, feeMint: outputMint };
    if (ataIn) return { mode: "jupiter", feeAccount: ataIn, feeMint: inputMint };
    if (inputMint === SOL_MINT) return { mode: "native", side: "input" };
    if (outputMint === SOL_MINT) return { mode: "native", side: "output" };
    return { mode: "native", side: "usd" };
  }
  async function loadLookupTables(web3, message) {
    const lookups = message.addressTableLookups || [];
    const out = [];
    for (const l of lookups) {
      const key = l.accountKey.toBase58();
      const info = await rpc("getAccountInfo", [key, { encoding: "base64", commitment: "confirmed" }]);
      if (!info || !info.value) throw new Error("Lookup table " + key + " not found");
      out.push(new web3.AddressLookupTableAccount({ key: new web3.PublicKey(key), state: web3.AddressLookupTableAccount.deserialize(b64ToBytes(info.value.data[0])) }));
    }
    return out;
  }
  /** Destinations for a SOL platform fee: 50% feeWallet + 50% rewards pool when both halves can land, else a safe single transfer. */
  async function feeSplitPlan(lamports) {
    lamports = Math.floor(lamports);
    const treasury = MNEME_CONFIG.feeWallet;
    const pool = MNEME_CONFIG.rewardsPoolWallet;
    const readBal = async (addr) => {
      try { const r = await rpc("getBalance", [addr, { commitment: "confirmed" }]); return { known: true, bal: Number((r && r.value) || 0) }; }
      catch { return { known: false, bal: 0 }; }
    };
    // A transfer is safe if it meets the rent minimum, or the recipient already holds a rent-exempt balance.
    const canReceive = (b, amount) => amount >= 1 && (amount >= RENT_EXEMPT_MIN || (b.known && b.bal >= RENT_EXEMPT_MIN) || (b.known && b.bal > 0 && b.bal + amount >= RENT_EXEMPT_MIN));
    const tBal = await readBal(treasury);
    const splitBps = Number(MNEME_CONFIG.treasurySplitBps) > 0 ? Number(MNEME_CONFIG.treasurySplitBps) : 5000;
    if (pool && pool !== treasury && pool.length >= 32) {
      const half = Math.floor(lamports * splitBps / 10000);
      const rest = lamports - half;
      const pBal = await readBal(pool);
      if (half >= 1 && rest >= 1 && canReceive(tBal, half) && canReceive(pBal, rest)) {
        return [{ to: treasury, lamports: half }, { to: pool, lamports: rest }];
      }
    }
    if (canReceive(tBal, lamports)) return [{ to: treasury, lamports }];
    if (pool && pool !== treasury && pool.length >= 32) {
      const pBal = await readBal(pool);
      if (canReceive(pBal, lamports)) return [{ to: pool, lamports }];
    }
    return [];
  }
  async function appendTransfers(bytes, from, transfers) {
    const web3 = await loadWeb3();
    const tx = web3.VersionedTransaction.deserialize(bytes);
    const alts = tx.version === "legacy" ? [] : await loadLookupTables(web3, tx.message);
    const msg = web3.TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: alts });
    transfers.forEach((t) => msg.instructions.push(web3.SystemProgram.transfer({ fromPubkey: new web3.PublicKey(from), toPubkey: new web3.PublicKey(t.to), lamports: Math.floor(t.lamports) })));
    const compiled = tx.version === "legacy" ? msg.compileToLegacyMessage() : msg.compileToV0Message(alts);
    const out = new web3.VersionedTransaction(compiled).serialize();
    if (out.length > MAX_TX_BYTES) { const e = new Error("Transaction too large with the fee (" + out.length + " bytes)"); e.tooLarge = true; throw e; }
    return out;
  }
  /**
   * Append the SOL platform fee to an unsigned (or not-yet-user-signed) versioned tx.
   * Splits 50% to feeWallet and 50% to rewardsPoolWallet in the same atomic transaction when
   * each half passes the rent rules; otherwise falls back to one transfer, and throws only if
   * no safe transfer exists (callers then send the original transaction without a fee).
   */
  async function appendFeeTransfer(bytes, from, lamports) {
    const plan = await feeSplitPlan(lamports);
    if (!plan.length) throw new Error("fee skipped: below rent minimum for unfunded fee wallets");
    try { return await appendTransfers(bytes, from, plan); }
    catch (e) {
      if (e && e.tooLarge && plan.length > 1) {
        const full = Math.floor(lamports);
        try { return await appendTransfers(bytes, from, [{ to: MNEME_CONFIG.feeWallet, lamports: full }]); } catch {}
      }
      throw e;
    }
  }
  /** Shared guard: true when the fee can be attached safely (split or single transfer). */
  async function feeLamportsAllowed(lamports) {
    if (!(lamports >= 1)) return { ok: false, reason: "amount too small" };
    let plan = [];
    try { plan = await feeSplitPlan(lamports); } catch { return { ok: false, reason: "fee wallet balance unknown" }; }
    if (!plan.length) return { ok: false, reason: "below rent minimum for an unfunded fee wallet" };
    return { ok: true, split: plan.length > 1 };
  }

  // ------------------------------------------------------------ Jupiter swaps (real)
  /** Live Jupiter quote. amountUi is in whole tokens of the input mint. */
  async function jupQuote({ inputMint, outputMint, amountUi, inputDecimals, slippageBps }) {
    const dec = Number.isFinite(inputDecimals) ? inputDecimals : (tokenCache.get(inputMint) || {}).decimals;
    if (!Number.isFinite(dec)) throw new Error("Unknown decimals for the input token.");
    const raw = Math.floor(Number(amountUi) * Math.pow(10, dec));
    if (!(raw > 0)) throw new Error("Enter an amount above zero.");
    let plan = { mode: "none" };
    try { plan = await planFee(inputMint, outputMint); } catch {}
    const url = MNEME_CONFIG.jupiter.quote + "?inputMint=" + inputMint + "&outputMint=" + outputMint + "&amount=" + raw + "&slippageBps=" + (slippageBps || MNEME_CONFIG.defaultSlippageBps) + "&restrictIntermediateTokens=true" +
      (plan.mode === "jupiter" ? "&platformFeeBps=" + Number(MNEME_CONFIG.platformFeeBps) : "") + (plan.mode === "native" ? "&maxAccounts=56" : "");
    let q;
    try { q = await fetchJson(url); }
    catch (e) { const err = new Error(e.status === 400 ? "Jupiter found no route for this pair." : "Couldn't reach Jupiter (" + (e.message || "network") + ")."); err.code = "QUOTE_FAILED"; throw err; }
    if (!q || !q.outAmount) throw new Error("Jupiter returned no route.");
    feePlans.set(q, plan);
    return q;
  }

  /**
   * Ask Jupiter to build the versioned swap transaction for this quote, with the 0.25% platform fee.
   * Returns { tx: base64, fee: { mode, applied, lamports?, feeAccount?, reason? } }.
   */
  async function jupBuildSwapWithFee(quote, userPublicKey) {
    let plan = feePlans.get(quote);
    if (!plan) { try { plan = await planFee(quote.inputMint, quote.outputMint); } catch { plan = { mode: "none" }; } }
    const jupFee = plan.mode === "jupiter" && quote.platformFee && Number(quote.platformFee.feeBps) > 0;
    const body = { quoteResponse: quote, userPublicKey, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: "auto" };
    if (jupFee) body.feeAccount = plan.feeAccount;
    const j = await fetchJson(MNEME_CONFIG.jupiter.swap, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 12000);
    if (!j || !j.swapTransaction) throw new Error((j && j.error) || "Jupiter didn't return a transaction.");
    let tx = j.swapTransaction;
    let fee = { mode: plan.mode, applied: false, bps: Number(MNEME_CONFIG.platformFeeBps) };
    if (jupFee) fee = Object.assign(fee, { applied: true, feeAccount: plan.feeAccount, feeMint: plan.feeMint, amount: quote.platformFee.amount });
    else if (plan.mode === "native") {
      try {
        const bps = Number(MNEME_CONFIG.platformFeeBps);
        let lamports = 0;
        if (plan.side === "input") lamports = Math.floor(Number(quote.inAmount) * bps / 10000);
        else if (plan.side === "output") lamports = Math.floor(Number(quote.otherAmountThreshold) * bps / 10000);
        else { const px = await solUsdPrice(); const usdV = Number(quote.swapUsdValue); if (px > 0 && usdV > 0) lamports = Math.floor((usdV * bps / 10000) / px * 1e9); }
        const allowed = await feeLamportsAllowed(lamports);
        if (!allowed.ok) fee.reason = allowed.reason;
        else {
          tx = bytesToB64(await appendFeeTransfer(b64ToBytes(tx), userPublicKey, lamports));
          fee = Object.assign(fee, { applied: true, lamports, side: plan.side });
        }
      } catch (e) { fee.reason = (e && e.message) || "fee skipped"; tx = j.swapTransaction; }
    }
    lastFee = fee;
    return { tx, fee };
  }
  /** Back-compat: returns only the base64 transaction (fee included when possible). */
  async function jupBuildSwap(quote, userPublicKey) { return (await jupBuildSwapWithFee(quote, userPublicKey)).tx; }

  function anyStandard(name) {
    return standardWallets.find((w) => w && typeof w.name === "string" && w.name.toLowerCase() === name && w.features) || null;
  }

  let web3Promise = null;
  function loadWeb3() {
    if (!web3Promise) {
      // web3.js prints a harmless "bigint: Failed to load bindings" notice in browsers; keep the console clean.
      const warn = console.warn;
      console.warn = function () { if (typeof arguments[0] === "string" && arguments[0].indexOf("bigint: Failed to load bindings") === 0) return; return warn.apply(console, arguments); };
      web3Promise = import(MNEME_CONFIG.web3Cdn);
      web3Promise.then(() => { console.warn = warn; }, () => { console.warn = warn; });
    }
    return web3Promise;
  }

  function rejected(err, label) {
    if (isRejection(err)) { const e = new Error("You declined the transaction in " + label + "."); e.code = 4001; return e; }
    return null;
  }

  /**
   * Sign AND send a base64 versioned transaction with the connected wallet.
   * The wallet shows its own approval popup — nothing is sent without your click.
   * Returns the transaction signature (base58).
   */
  async function signAndSendTransaction(providerName, address, txBase64) {
    const label = providerName === "solflare" ? "Solflare" : "Phantom";
    const bytes = b64ToBytes(txBase64);
    const errors = [];
    // 1) Wallet Standard: raw bytes, no library needed
    const std = anyStandard(providerName);
    if (std && std.features["solana:signAndSendTransaction"]) {
      try {
        let account = (std.accounts || []).find((a) => a.address === address);
        if (!account && std.features["standard:connect"]) {
          const r = await std.features["standard:connect"].connect();
          account = ((r && r.accounts) || std.accounts || []).find((a) => a.address === address) || ((r && r.accounts) || [])[0];
        }
        if (account) {
          const out = await std.features["solana:signAndSendTransaction"].signAndSendTransaction({ account, transaction: bytes, chain: "solana:mainnet" });
          const res = Array.isArray(out) ? out[0] : out;
          if (res && res.signature) return typeof res.signature === "string" ? res.signature : b58encode(res.signature);
        }
      } catch (err) { const r = rejected(err, label); if (r) throw r; errors.push(err.message || String(err)); }
    }
    const injected = providerName === "solflare" ? solflareInjected() : phantomInjected();
    // 2) Phantom's request API with a base58 message
    if (injected && providerName === "phantom" && typeof injected.request === "function") {
      try {
        const res = await injected.request({ method: "signAndSendTransaction", params: { message: b58encode(bytes) } });
        if (res && res.signature) return res.signature;
      } catch (err) { const r = rejected(err, label); if (r) throw r; errors.push(err.message || String(err)); }
    }
    // 3) Injected provider with a real VersionedTransaction object (web3.js from CDN)
    if (injected && typeof injected.signAndSendTransaction === "function") {
      try {
        const web3 = await loadWeb3();
        const tx = web3.VersionedTransaction.deserialize(bytes);
        const res = await injected.signAndSendTransaction(tx);
        const sig = res && (res.signature || res);
        if (sig) return typeof sig === "string" ? sig : b58encode(sig);
      } catch (err) { const r = rejected(err, label); if (r) throw r; errors.push(err.message || String(err)); }
    }
    // 4) Sign only, then broadcast through RPC
    if (injected && typeof injected.signTransaction === "function") {
      try {
        const web3 = await loadWeb3();
        const signed = await injected.signTransaction(web3.VersionedTransaction.deserialize(bytes));
        const sig = await rpc("sendTransaction", [bytesToB64(signed.serialize()), { encoding: "base64", skipPreflight: false, maxRetries: 3 }]);
        if (sig) return sig;
      } catch (err) { const r = rejected(err, label); if (r) throw r; errors.push(err.message || String(err)); }
    }
    const e = new Error("Your wallet couldn't sign here (" + (errors[0] || label + " not available") + "). Use “Open in Jupiter” instead.");
    e.code = "SIGN_UNAVAILABLE";
    throw e;
  }

  async function confirmSignature(sig, timeoutMs = 45000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const r = await rpc("getSignatureStatuses", [[sig], { searchTransactionHistory: false }]);
        const s = r && r.value && r.value[0];
        if (s && s.err) return { status: "failed", err: s.err };
        if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return { status: s.confirmationStatus };
      } catch {}
      await new Promise((res) => setTimeout(res, 2500));
    }
    return { status: "pending" };
  }

  // ------------------------------------------------------------ launch hand-off (real)
  /** Download an image (copied coin logo or generated emblem). Falls back to opening it. */
  async function downloadImage(src, filename) {
    if (!src) return false;
    try {
      let blobUrl = src;
      if (!/^data:|^blob:/.test(src)) {
        // Most token CDNs don't send CORS headers, so fetch through a public CORS-enabled image proxy
        // (also normalises any format to PNG). Fall back to a direct fetch.
        let blob = null;
        try {
          const prox = "https://wsrv.nl/?output=png&url=" + encodeURIComponent(src.replace(/^https?:\/\//, ""));
          const r1 = await fetch(prox, { mode: "cors" });
          if (r1.ok && /^image\//.test(r1.headers.get("content-type") || "")) blob = await r1.blob();
        } catch (_) {}
        if (!blob) {
          const res = await fetch(src, { mode: "cors" });
          if (!res.ok) throw new Error("HTTP " + res.status);
          blob = await res.blob();
        }
        blobUrl = URL.createObjectURL(blob);
      }
      const a = document.createElement("a");
      a.href = blobUrl; a.download = filename || "mneme-coin.png";
      document.body.appendChild(a); a.click(); a.remove();
      if (blobUrl !== src) setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
      return true;
    } catch {
      global.open(src, "_blank", "noopener");
      return false;
    }
  }

  function launchMetadataText({ name, symbol, description, links }) {
    return [
      "Name: " + (name || ""),
      "Ticker: " + (symbol || ""),
      "Description: " + (description || ""),
      (links || []).length ? "Links: " + links.map((l) => l.url || l).join("  ") : ""
    ].filter(Boolean).join("\n");
  }

  // ------------------------------------------------------------ on-site Pump.fun launch (real, signed by your wallet)
  async function imageToBlob(src) {
    if (!src) return null;
    if (/^data:/.test(src)) { const r = await fetch(src); return await r.blob(); }
    try { const r = await fetch(src, { mode: "cors", referrerPolicy: "no-referrer" }); if (r.ok) return await r.blob(); } catch {}
    // last resort: draw through a CORS-enabled <img> onto a canvas
    return await new Promise((resolve) => {
      const im = new Image(); im.crossOrigin = "anonymous"; im.referrerPolicy = "no-referrer";
      im.onload = () => { try { const c = document.createElement("canvas"); c.width = im.naturalWidth || 512; c.height = im.naturalHeight || 512; c.getContext("2d").drawImage(im, 0, 0); c.toBlob((b) => resolve(b), "image/png"); } catch { resolve(null); } };
      im.onerror = () => resolve(null); im.src = src;
    });
  }

  /** Upload logo + metadata to IPFS through the local relay (pump.fun/api/ipfs). Returns { metadataUri, metadata }. */
  async function pumpUploadMetadata({ name, symbol, description, twitter, telegram, website, image }) {
    if (!(await hasRelay())) { const e = new Error("On-site launching needs the Mneme local server. Start Mneme with Start Mneme.command (it runs server.py), then try again."); e.code = "NO_RELAY"; throw e; }
    const blob = await imageToBlob(image);
    if (!blob) throw new Error("Couldn't read the logo image. Upload your own picture and try again.");
    const fd = new FormData();
    fd.append("file", blob, (String(symbol || "coin").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coin") + ".png");
    fd.append("name", String(name || "").slice(0, 32));
    fd.append("symbol", String(symbol || "").slice(0, 10));
    fd.append("description", String(description || "").slice(0, 1000));
    fd.append("twitter", twitter || "");
    fd.append("telegram", telegram || "");
    fd.append("website", website || "");
    fd.append("showName", "true");
    const jwt = getPinataJwt();
    if (!jwt && !relayInfo.pinata) { const e = new Error("Pump.fun no longer hosts token metadata. Add a free Pinata JWT (app.pinata.cloud > API Keys) in the launcher so Mneme can pin your logo and metadata on IPFS."); e.code = "NEED_PINATA"; throw e; }
    const res = await fetch("/api/ipfs", { method: "POST", body: fd, headers: jwt ? { "X-Pinata-JWT": jwt } : {} });
    const j = await res.json().catch(() => null);
    if (res.status === 428 || (j && j.code === "NEED_PINATA")) { const e = new Error((j && j.error) || "Add a free Pinata JWT to pin your token metadata on IPFS."); e.code = "NEED_PINATA"; throw e; }
    if (!res.ok || !j || !j.metadataUri) throw new Error("IPFS upload failed" + (j && (j.error || j.detail) ? ": " + String(j.error || j.detail).slice(0, 160) : " (HTTP " + res.status + ")."));
    return j;
  }

  /** Ask PumpPortal (via the local relay) to build the create transaction. Returns raw tx bytes. */
  async function pumpBuildCreate({ publicKey, mint, name, symbol, uri, devBuySol }) {
    const body = { publicKey, action: "create", tokenMetadata: { name, symbol, uri }, mint, denominatedInSol: "true", amount: Number(devBuySol) || 0, slippage: 10, priorityFee: 0.0005, pool: "pump" };
    const res = await fetch("/api/pump-local", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) { let msg = "HTTP " + res.status; try { const j = await res.json(); msg = j.detail || j.error || msg; } catch {} throw new Error("Couldn't build the launch transaction (" + String(msg).slice(0, 160) + ")."); }
    const ct = res.headers.get("Content-Type") || "";
    if (/json/.test(ct)) { const j = await res.json(); const b64 = j.transaction || j.tx || j.data; if (!b64) throw new Error("PumpPortal returned no transaction."); return b64ToBytes(b64); }
    return new Uint8Array(await res.arrayBuffer());
  }

  /**
   * Launch a token on Pump.fun right from Mneme.
   * 1) logo + metadata -> IPFS, 2) fresh mint keypair in the browser, 3) PumpPortal builds the create tx,
   * 4) the mint keypair signs, 5) your Phantom/Solflare approves and sends it. Returns { mint, signature, uri }.
   */
  async function pumpLaunch({ wallet, name, symbol, description, twitter, telegram, website, image, devBuySol, onStep }) {
    const step = (k, extra) => { try { onStep && onStep(k, extra); } catch {} };
    if (!wallet || !(wallet.provider === "phantom" || wallet.provider === "solflare")) { const e = new Error("Connect Phantom or Solflare to launch on Solana."); e.code = "NO_WALLET"; throw e; }
    step("upload");
    const meta = await pumpUploadMetadata({ name, symbol, description, twitter, telegram, website, image });
    step("build", { uri: meta.metadataUri });
    const web3 = await loadWeb3();
    const mintKeypair = web3.Keypair.generate();
    const mint = mintKeypair.publicKey.toBase58();
    let bytes = await pumpBuildCreate({ publicKey: wallet.address, mint, name, symbol, uri: meta.metadataUri, devBuySol });
    const devLamports = Math.floor((Number(devBuySol) || 0) * 1e9 * Number(MNEME_CONFIG.platformFeeBps) / 10000);
    if (feeEnabled() && devLamports > 0) {
      try { const ok = await feeLamportsAllowed(devLamports); if (ok.ok) bytes = await appendFeeTransfer(bytes, wallet.address, devLamports); } catch {}
    }
    const tx = web3.VersionedTransaction.deserialize(bytes);
    tx.sign([mintKeypair]);
    step("approve", { mint });
    const signature = await signAndSendTransaction(wallet.provider, wallet.address, bytesToB64(tx.serialize()));
    step("live", { mint, signature });
    return { mint, signature, uri: meta.metadataUri, url: "https://pump.fun/coin/" + mint };
  }

  /** Self-test used by QA: load web3.js and deserialize a base64 versioned transaction. */
  async function inspectTransaction(b64) {
    const web3 = await loadWeb3();
    const tx = web3.VersionedTransaction.deserialize(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
    const feeTransfers = [];
    tx.message.compiledInstructions.forEach((ix) => {
      const prog = keys[ix.programIdIndex];
      const d = ix.data;
      if (prog === "11111111111111111111111111111111" && d.length === 12 && d[0] === 2 && d[1] === 0 && d[2] === 0 && d[3] === 0) {
        let lam = 0n; for (let i = 11; i >= 4; i--) lam = (lam << 8n) + BigInt(d[i]);
        feeTransfers.push({ from: keys[ix.accountKeyIndexes[0]], to: keys[ix.accountKeyIndexes[1]], lamports: Number(lam) });
      }
    });
    return { version: tx.version, bytes: tx.serialize().length, signatures: tx.signatures.length, instructions: tx.message.compiledInstructions.length, feePayer: keys[0], accounts: keys.length, lookups: (tx.message.addressTableLookups || []).length, includesFeeWallet: keys.includes(MNEME_CONFIG.feeWallet), feeTransfers };
  }

  function launchUrl(pad) { return (MNEME_CONFIG.launchpads[pad] || MNEME_CONFIG.launchpads.pumpfun).url; }

  // ------------------------------------------------------------ exported API
  const MnemeSolanaAdapter = {
    config: MNEME_CONFIG,
    SOL_MINT,
    KNOWN_TOKENS,
    detectWallets,
    waitForWallet,
    onWalletsChanged,
    pageContext,
    rpc,
    getSolBalance,
    getTokenBalances,
    getPortfolio,
    tokenInfo,
    resolveToken,
    jupQuote,
    jupBuildSwap,
    jupBuildSwapWithFee,
    planFee,
    feeAtaFor,
    feeWalletLamports,
    appendFeeTransfer,
    feeEnabled,
    feeLabel,
    lastFee() { return lastFee; },
    watchAccount,
    reconnectTrusted,
    signAndSendTransaction,
    confirmSignature,
    downloadImage,
    launchMetadataText,
    launchUrl,
    hasRelay,
    getCustomRpc,
    setCustomRpc,
    getPinataJwt,
    setPinataJwt,
    loadWeb3,
    pumpUploadMetadata,
    pumpBuildCreate,
    pumpLaunch,
    inspectTransaction,
    explorerTx(sig) { return MNEME_CONFIG.explorerTx + sig; },
    jupiterUrl(inMint, outMint) { return MNEME_CONFIG.jupiter.app + (inMint || SOL_MINT) + "-" + (outMint || KNOWN_TOKENS[1].mint); },
    canSignSolana(wallet) { return Boolean(wallet && (wallet.provider === "phantom" || wallet.provider === "solflare")); },

    /** Connect Phantom, Solflare or MetaMask. Only your public address is read. */
    async connectWallet(walletType) {
      if (walletType === "phantom" || walletType === "solflare") {
        const label = walletType === "phantom" ? "Phantom" : "Solflare";
        let d = detectWallets();
        if (!d[walletType]) d = await waitForWallet(walletType, 1500);
        let address = null;
        try {
          const injected = d.providers[walletType];
          if (injected) {
            const resp = await injected.connect();
            const pk = (resp && resp.publicKey) || injected.publicKey;
            if (!pk) throw new Error(label + " did not return a public key.");
            address = pk.toString();
          } else if (d.standard[walletType]) {
            address = await connectStandard(d.standard[walletType], label);
          } else {
            const err = new Error(label + " was not found in this browser.");
            err.code = "NOT_FOUND";
            throw err;
          }
        } catch (err) {
          if (isRejection(err) && err.code !== "NOT_FOUND") { const e = new Error("You closed " + label + " before approving."); e.code = 4001; throw e; }
          throw err;
        }
        return { provider: walletType, label, address, chain: "solana" };
      }
      if (walletType === "metamask" || walletType === "evm") {
        let d = detectWallets();
        if (!d[walletType]) d = await waitForWallet(walletType, 1500);
        const label = walletType === "metamask" ? "MetaMask" : (d.evmName || "Browser wallet");
        const eth = d.providers[walletType];
        if (!eth) { const err = new Error(label + " was not found in this browser."); err.code = "NOT_FOUND"; throw err; }
        let accounts;
        try { accounts = await eth.request({ method: "eth_requestAccounts" }); }
        catch (err) { if (isRejection(err)) { const e = new Error("You closed " + label + " before approving."); e.code = 4001; throw e; } throw err; }
        const address = Array.isArray(accounts) && accounts[0];
        if (!address) throw new Error(label + " did not return an address.");
        let chainId = null;
        try { chainId = await eth.request({ method: "eth_chainId" }); } catch {}
        return { provider: walletType, label, address, chain: "evm", chainId };
      }
      if (walletType === "local") {
        // No wallet: agents, memory, Rugcheck and analysis work; balances/swaps need a wallet.
        return { provider: "local", label: "Local session (no wallet)", address: "local-session", chain: null };
      }
      throw new Error("Unsupported wallet provider: " + walletType);
    },

    /** Fully disconnect: Wallet Standard disconnect AND the injected provider's disconnect (Phantom + Solflare). */
    async disconnectWallet(providerName) {
      const d = detectWallets();
      const names = providerName === "phantom" || providerName === "solflare" ? [providerName] : [];
      for (const n of names) {
        const std = anyStandard(n);
        try { if (std && std.features && std.features["standard:disconnect"]) await std.features["standard:disconnect"].disconnect(); } catch {}
      }
      try { if (providerName === "phantom" && global.phantom && global.phantom.solana && global.phantom.solana.disconnect) await global.phantom.solana.disconnect(); } catch {}
      try { if (providerName === "phantom" && global.solana && global.solana.isPhantom && global.solana.disconnect) await global.solana.disconnect(); } catch {}
      try { if (providerName === "solflare" && global.solflare && global.solflare.disconnect) await global.solflare.disconnect(); } catch {}
      try {
        const p = d.providers[providerName];
        if (p && p.disconnect && providerName !== "phantom" && providerName !== "solflare") await p.disconnect();
      } catch {}
    },

    shortenAddress(address, head = 4, tail = 4) {
      if (!address || address.length <= head + tail + 3) return address || "";
      return address.slice(0, head) + "…" + address.slice(-tail);
    }
  };

  global.MNEME_CONFIG = MNEME_CONFIG;
  global.MnemeSolanaAdapter = MnemeSolanaAdapter;
})(window);
