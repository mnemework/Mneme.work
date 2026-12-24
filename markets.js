/**
 * Mneme market data (markets.js)
 * ---------------------------------------------------------------------------
 * Real public market data from CoinGecko and DexScreener (both allow browser
 * requests). Nothing here is invented: if a price cannot be loaded, the app
 * says so instead of guessing.
 *
 * Assets are keyed by CoinGecko id (e.g. "bitcoin", "dogwifcoin"). Tokens found
 * on DexScreener are keyed "dex:<chain>:<token address>".
 */

(function (global) {
  "use strict";

  // Built-in list of well-known coins and memecoins, with the chain they are best known for.
  const ASSETS = [
    { id: "bitcoin", symbol: "BTC", name: "Bitcoin", chain: "Bitcoin", meme: false },
    { id: "ethereum", symbol: "ETH", name: "Ethereum", chain: "Ethereum", meme: false },
    { id: "solana", symbol: "SOL", name: "Solana", chain: "Solana", meme: false },
    { id: "binancecoin", symbol: "BNB", name: "BNB", chain: "BNB Chain", meme: false },
    { id: "ripple", symbol: "XRP", name: "XRP", chain: "XRP Ledger", meme: false },
    { id: "usd-coin", symbol: "USDC", name: "USD Coin", chain: "Multi-chain", meme: false, stable: true },
    { id: "tron", symbol: "TRX", name: "TRON", chain: "TRON", meme: false },
    { id: "hyperliquid", symbol: "HYPE", name: "Hyperliquid", chain: "Hyperliquid", meme: false },
    { id: "cardano", symbol: "ADA", name: "Cardano", chain: "Cardano", meme: false },
    { id: "chainlink", symbol: "LINK", name: "Chainlink", chain: "Ethereum", meme: false },
    { id: "avalanche-2", symbol: "AVAX", name: "Avalanche", chain: "Avalanche", meme: false },
    { id: "sui", symbol: "SUI", name: "Sui", chain: "Sui", meme: false },
    { id: "the-open-network", symbol: "TON", name: "Toncoin", chain: "TON", meme: false },
    { id: "polkadot", symbol: "DOT", name: "Polkadot", chain: "Polkadot", meme: false },
    { id: "litecoin", symbol: "LTC", name: "Litecoin", chain: "Litecoin", meme: false },
    { id: "near", symbol: "NEAR", name: "NEAR", chain: "NEAR", meme: false },
    { id: "aptos", symbol: "APT", name: "Aptos", chain: "Aptos", meme: false },
    { id: "arbitrum", symbol: "ARB", name: "Arbitrum", chain: "Arbitrum", meme: false },
    { id: "uniswap", symbol: "UNI", name: "Uniswap", chain: "Ethereum", meme: false },
    { id: "aave", symbol: "AAVE", name: "Aave", chain: "Ethereum", meme: false },
    { id: "dogecoin", symbol: "DOGE", name: "Dogecoin", chain: "Dogecoin", meme: true },
    { id: "shiba-inu", symbol: "SHIB", name: "Shiba Inu", chain: "Ethereum", meme: true },
    { id: "pepe", symbol: "PEPE", name: "Pepe", chain: "Ethereum", meme: true },
    { id: "bonk", symbol: "BONK", name: "Bonk", chain: "Solana", meme: true },
    { id: "dogwifcoin", symbol: "WIF", name: "dogwifhat", chain: "Solana", meme: true },
    { id: "floki", symbol: "FLOKI", name: "Floki", chain: "Multi-chain", meme: true },
    { id: "official-trump", symbol: "TRUMP", name: "Official Trump", chain: "Solana", meme: true },
    { id: "pudgy-penguins", symbol: "PENGU", name: "Pudgy Penguins", chain: "Solana", meme: true },
    { id: "fartcoin", symbol: "FARTCOIN", name: "Fartcoin", chain: "Solana", meme: true },
    { id: "popcat", symbol: "POPCAT", name: "Popcat", chain: "Solana", meme: true },
    { id: "book-of-meme", symbol: "BOME", name: "Book of Meme", chain: "Solana", meme: true },
    { id: "cat-in-a-dogs-world", symbol: "MEW", name: "cat in a dogs world", chain: "Solana", meme: true },
    { id: "moo-deng", symbol: "MOODENG", name: "Moo Deng", chain: "Solana", meme: true },
    { id: "spx6900", symbol: "SPX", name: "SPX6900", chain: "Ethereum", meme: true },
    { id: "brett", symbol: "BRETT", name: "Brett", chain: "Base", meme: true },
    { id: "mog-coin", symbol: "MOG", name: "Mog Coin", chain: "Ethereum", meme: true },
    { id: "turbo", symbol: "TURBO", name: "Turbo", chain: "Ethereum", meme: true },
    { id: "based-brett", symbol: "BRETT", name: "Brett", chain: "Base", meme: true },
    { id: "pancakeswap-token", symbol: "CAKE", name: "PancakeSwap", chain: "BNB Chain", meme: false },
    { id: "baby-doge-coin", symbol: "BABYDOGE", name: "Baby Doge Coin", chain: "BNB Chain", meme: true },
    { id: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter", chain: "Solana", meme: false },
    { id: "raydium", symbol: "RAY", name: "Raydium", chain: "Solana", meme: false },
    { id: "ordinals", symbol: "ORDI", name: "ORDI", chain: "Bitcoin", meme: false },
    { id: "blockstack", symbol: "STX", name: "Stacks", chain: "Bitcoin", meme: false },
    { id: "sats-ordinals", symbol: "SATS", name: "SATS (Ordinals)", chain: "Bitcoin", meme: true },
    { id: "dog-go-to-the-moon-rune", symbol: "DOG", name: "Dog (Bitcoin)", chain: "Bitcoin", meme: true }
  ];
  // remove accidental duplicate symbol entries (keep first)
  const seenSym = new Set();
  const BUILTIN = ASSETS.filter((a) => { const k = a.symbol; if (seenSym.has(k)) return false; seenSym.add(k); return true; });

  const byId = new Map(BUILTIN.map((a) => [a.id, { ...a }]));
  const quotes = new Map(); // id -> quote
  const listeners = new Set();
  const EXTRA_KEY = "mneme_extra_assets_v1";

  try {
    const extra = JSON.parse(global.localStorage.getItem(EXTRA_KEY) || "[]");
    if (Array.isArray(extra)) extra.forEach((a) => { if (a && a.id && !byId.has(a.id)) byId.set(a.id, a); });
  } catch {}

  // quote cache: instant paint from the last session, refreshed live in the background
  const QUOTES_KEY = "mneme_quotes_v9";
  let quotesAt = 0;
  try {
    const qc = JSON.parse(global.localStorage.getItem(QUOTES_KEY) || "null");
    if (qc && Array.isArray(qc.q) && Date.now() - qc.t < 6 * 60 * 60 * 1000) { qc.q.forEach(([k, v]) => quotes.set(k, v)); quotesAt = qc.t; }
  } catch {}
  function saveQuotes() {
    try { quotesAt = Date.now(); global.localStorage.setItem(QUOTES_KEY, JSON.stringify({ t: quotesAt, q: [...quotes.entries()].slice(-300) })); } catch {}
  }
  function quotesAge() { return quotesAt ? Date.now() - quotesAt : Infinity; }

  function saveExtras() {
    try {
      const extra = [...byId.values()].filter((a) => !BUILTIN.some((b) => b.id === a.id));
      global.localStorage.setItem(EXTRA_KEY, JSON.stringify(extra.slice(-200)));
    } catch {}
  }

  // Market reads go through the local relay (server.py) when it's running: cached, no CORS or rate-limit noise.
  async function viaRelay(url) {
    try {
      if (!/^https:\/\/api\.(geckoterminal|coingecko)\.com\//.test(url)) return null;
      const A = global.MnemeSolanaAdapter;
      if (!A || !A.hasRelay || !(await A.hasRelay())) return null;
      const res = await fetch("/api/market?u=" + encodeURIComponent(url), { headers: { Accept: "application/json" } });
      const j = await res.json();
      if (j && j.__error) { const e = new Error("Upstream: " + j.__error); e.relay = true; throw e; }
      return { data: j };
    } catch (e) { if (e && e.relay) throw e; return null; }
  }
  async function fetchJson(url, timeoutMs = 9000) {
    const rel = await viaRelay(url);
    if (rel) return rel.data;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function chainLabel(chainId) {
    const map = { solana: "Solana", ethereum: "Ethereum", base: "Base", bsc: "BNB Chain", arbitrum: "Arbitrum", polygon: "Polygon", avalanche: "Avalanche", sui: "Sui", ton: "TON", tron: "TRON", optimism: "Optimism", robinhood: "Robinhood Chain", hyperliquid: "Hyperliquid" };
    return map[chainId] || (chainId ? chainId.charAt(0).toUpperCase() + chainId.slice(1) : "Unknown chain");
  }

  function registerAsset(a) {
    if (!a || !a.id) return null;
    if (!byId.has(a.id)) { byId.set(a.id, a); saveExtras(); }
    return byId.get(a.id);
  }

  function getAsset(id) { return byId.get(id) || null; }
  function symbolOf(id) { const a = byId.get(id); return a ? a.symbol : id; }
  function listAssets() { return [...byId.values()]; }

  function findBySymbol(sym) {
    const s = String(sym || "").replace(/^\$/, "").toUpperCase();
    return BUILTIN.find((a) => a.symbol === s) || [...byId.values()].find((a) => a.symbol.toUpperCase() === s) || null;
  }

  /** Load quotes for CoinGecko ids. Returns true if the request worked. */
  // CoinGecko's free API rate-limits hard (a 429 arrives without CORS headers and shows up as a
  // console error), so batch requests: reuse quotes younger than 50 s and back off 2 min after a failure.
  let cgLastAt = 0, cgBackoffUntil = 0;
  async function loadCoingecko(ids) {
    const cg = [...new Set(ids.filter((id) => id && !id.startsWith("dex:")))];
    if (!cg.length) return true;
    const now0 = Date.now();
    const missing = cg.filter((id) => !quotes.has(id));
    if (now0 < cgBackoffUntil) return missing.length === 0;
    if (!missing.length && now0 - cgLastAt < 50000) return true;
    cgLastAt = now0;
    let ok = true;
    for (let i = 0; i < cg.length; i += 100) {
      const chunk = cg.slice(i, i + 100);
      try {
        const rows = await fetchJson("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&price_change_percentage=1h,24h,7d&per_page=250&ids=" + encodeURIComponent(chunk.join(",")));
        const now = new Date().toISOString();
        rows.forEach((r) => {
          quotes.set(r.id, {
            id: r.id, price: Number(r.current_price), change1h: num(r.price_change_percentage_1h_in_currency),
            change24h: num(r.price_change_percentage_24h_in_currency ?? r.price_change_percentage_24h),
            change7d: num(r.price_change_percentage_7d_in_currency), volume24h: num(r.total_volume),
            marketCap: num(r.market_cap), high24h: num(r.high_24h), low24h: num(r.low_24h),
            rank: r.market_cap_rank || null, image: r.image || null, source: "CoinGecko", at: now
          });
          const a = byId.get(r.id);
          if (a && !a.image && r.image) a.image = r.image;
        });
      } catch { ok = false; cgBackoffUntil = Date.now() + 120000; break; }
    }
    return ok;
  }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

  function bestPair(pairs) {
    return (pairs || []).slice().sort((a, b) => Number((b.liquidity && b.liquidity.usd) || 0) - Number((a.liquidity && a.liquidity.usd) || 0))[0] || null;
  }

  function quoteFromPair(id, p) {
    return {
      id, price: Number(p.priceUsd), change1h: num(p.priceChange && p.priceChange.h1), change24h: num(p.priceChange && p.priceChange.h24),
      change6h: num(p.priceChange && p.priceChange.h6), change5m: num(p.priceChange && p.priceChange.m5), change7d: null,
      volume24h: num(p.volume && p.volume.h24), volume1h: num(p.volume && p.volume.h1), liquidity: num(p.liquidity && p.liquidity.usd),
      marketCap: num(p.marketCap || p.fdv), pairCreatedAt: p.pairCreatedAt || null, txns24h: p.txns && p.txns.h24 ? (p.txns.h24.buys || 0) + (p.txns.h24.sells || 0) : null,
      url: p.url || null, source: "DexScreener", at: new Date().toISOString()
    };
  }

  async function loadDex(ids) {
    const dex = [...new Set(ids.filter((id) => id && id.startsWith("dex:")))];
    if (!dex.length) return true;
    let ok = true;
    const groups = {};
    dex.forEach((id) => { const [, chain, addr] = id.split(":"); (groups[chain] = groups[chain] || []).push({ id, addr }); });
    for (const chain of Object.keys(groups)) {
      const list = groups[chain];
      for (let i = 0; i < list.length; i += 30) {
        const chunk = list.slice(i, i + 30);
        try {
          const d = await fetchJson("https://api.dexscreener.com/tokens/v1/" + encodeURIComponent(chain) + "/" + chunk.map((c) => c.addr).join(","));
          const pairs = Array.isArray(d) ? d : (d.pairs || []);
          chunk.forEach((c) => {
            const mine = pairs.filter((p) => p.baseToken && p.baseToken.address && p.baseToken.address.toLowerCase() === c.addr.toLowerCase());
            const best = bestPair(mine);
            if (best) quotes.set(c.id, quoteFromPair(c.id, best));
          });
        } catch { ok = false; }
      }
    }
    return ok;
  }

  /** Refresh quotes for the given ids. Notifies listeners. */
  async function refresh(ids) {
    const [a, b] = await Promise.all([loadCoingecko(ids), loadDex(ids)]);
    if (a || b) saveQuotes();
    listeners.forEach((fn) => { try { fn(); } catch {} });
    return a && b;
  }

  function getQuote(id) { return quotes.get(id) || null; }
  function priceOf(id) {
    if (id === "usd-coin") { const q = quotes.get(id); return q && q.price > 0 ? q.price : 1; }
    const q = quotes.get(id);
    return q && q.price > 0 ? q.price : null;
  }
  function onUpdate(fn) { listeners.add(fn); return () => listeners.delete(fn); }

  /** Search CoinGecko and DexScreener. Returns asset descriptors. */
  async function search(query) {
    const q = String(query || "").trim();
    if (!q) return [];
    const out = [];
    const seen = new Set();
    try {
      const d = await fetchJson("https://api.coingecko.com/api/v3/search?query=" + encodeURIComponent(q));
      (d.coins || []).slice(0, 12).forEach((c) => {
        if (seen.has(c.id)) return;
        seen.add(c.id);
        const known = byId.get(c.id);
        out.push(registerAsset(known || { id: c.id, symbol: String(c.symbol || "").toUpperCase(), name: c.name, chain: "", meme: false, image: c.thumb, rank: c.market_cap_rank }));
        if (known && c.thumb && !known.image) known.image = c.thumb;
      });
    } catch {}
    try {
      const d = await fetchJson("https://api.dexscreener.com/latest/dex/search?q=" + encodeURIComponent(q));
      const pairs = (d.pairs || []).filter((p) => p.baseToken && p.priceUsd);
      const grouped = new Map();
      pairs.forEach((p) => {
        const key = p.chainId + ":" + p.baseToken.address.toLowerCase();
        const prev = grouped.get(key);
        if (!prev || Number((p.liquidity && p.liquidity.usd) || 0) > Number((prev.liquidity && prev.liquidity.usd) || 0)) grouped.set(key, p);
      });
      [...grouped.values()]
        .sort((a, b) => Number((b.liquidity && b.liquidity.usd) || 0) - Number((a.liquidity && a.liquidity.usd) || 0))
        .slice(0, 10)
        .forEach((p) => {
          const id = "dex:" + p.chainId + ":" + p.baseToken.address;
          // skip if this symbol is already a well-known built-in asset with the same name
          const asset = registerAsset({ id, symbol: String(p.baseToken.symbol || "").toUpperCase(), name: p.baseToken.name, chain: chainLabel(p.chainId), meme: true, dex: true, address: p.baseToken.address, image: p.info && p.info.imageUrl });
          quotes.set(id, quoteFromPair(id, p));
          if (!out.includes(asset)) out.push(asset);
        });
    } catch {}
    // Load prices for CoinGecko results that have no quote yet.
    const missing = out.filter((a) => !a.id.startsWith("dex:") && !quotes.has(a.id)).map((a) => a.id);
    if (missing.length) await loadCoingecko(missing);
    return out;
  }

  /** Top memecoins by market cap (CoinGecko meme-token category). */
  let memesCache = null, memesAt = 0;
  async function topMemes(limit = 40) {
    const t0 = Date.now();
    if (memesCache && t0 - memesAt < 60000) return memesCache;
    if (t0 < cgBackoffUntil) return memesCache;
    try {
      const rows = await fetchJson("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=meme-token&order=market_cap_desc&per_page=" + limit + "&page=1&price_change_percentage=1h,24h,7d");
      const now = new Date().toISOString();
      const out = rows.map((r) => {
        quotes.set(r.id, {
          id: r.id, price: Number(r.current_price), change1h: num(r.price_change_percentage_1h_in_currency),
          change24h: num(r.price_change_percentage_24h_in_currency ?? r.price_change_percentage_24h),
          change7d: num(r.price_change_percentage_7d_in_currency), volume24h: num(r.total_volume),
          marketCap: num(r.market_cap), high24h: num(r.high_24h), low24h: num(r.low_24h), rank: r.market_cap_rank || null, image: r.image || null, source: "CoinGecko", at: now
        });
        return registerAsset(byId.get(r.id) || { id: r.id, symbol: String(r.symbol).toUpperCase(), name: r.name, chain: "", meme: true, image: r.image });
      });
      memesCache = out; memesAt = Date.now();
      return out;
    } catch { cgBackoffUntil = Date.now() + 120000; return memesCache; }
  }

  /** Newly listed token profiles from DexScreener, with pair data (liquidity, age). */
  async function newTokens(limit = 12) {
    try {
      const profiles = await fetchJson("https://api.dexscreener.com/token-profiles/latest/v1");
      const list = (Array.isArray(profiles) ? profiles : []).slice(0, limit);
      const groups = {};
      list.forEach((p) => { (groups[p.chainId] = groups[p.chainId] || []).push(p.tokenAddress); });
      const pairsByToken = new Map();
      await Promise.all(Object.keys(groups).map(async (chain) => {
        try {
          const d = await fetchJson("https://api.dexscreener.com/tokens/v1/" + encodeURIComponent(chain) + "/" + groups[chain].join(","));
          const pairs = Array.isArray(d) ? d : (d.pairs || []);
          groups[chain].forEach((addr) => {
            const best = bestPair(pairs.filter((p) => p.baseToken && p.baseToken.address.toLowerCase() === addr.toLowerCase()));
            if (best) pairsByToken.set(chain + ":" + addr.toLowerCase(), best);
          });
        } catch {}
      }));
      return list.map((p) => {
        const pair = pairsByToken.get(p.chainId + ":" + p.tokenAddress.toLowerCase());
        const id = "dex:" + p.chainId + ":" + p.tokenAddress;
        if (pair) {
          registerAsset({ id, symbol: String(pair.baseToken.symbol || "").toUpperCase(), name: pair.baseToken.name, chain: chainLabel(p.chainId), meme: true, dex: true, address: p.tokenAddress, image: p.icon });
          quotes.set(id, quoteFromPair(id, pair));
        }
        return { id, chain: chainLabel(p.chainId), chainId: p.chainId, address: p.tokenAddress, pair, icon: p.icon, url: p.url };
      }).filter((x) => x.pair);
    } catch { return null; }
  }

  global.MnemeMarkets = {
    BUILTIN, getAsset, symbolOf, listAssets, findBySymbol, registerAsset, refresh, getQuote, priceOf, onUpdate,
    search, topMemes, newTokens, chainLabel, quotesAge
  };
})(window);
