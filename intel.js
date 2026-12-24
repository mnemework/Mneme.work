/**
 * Mneme memecoin intelligence data (intel.js)
 * ---------------------------------------------------------------------------
 * Live public data from DexScreener (allows browser requests):
 *   - latest token profiles (new tokens, with description and social links)
 *   - latest boosted tokens
 *   - token lookup by contract address: /latest/dex/tokens/{address}
 * Nothing here invents data. If a request fails, callers get null and the page
 * says the data could not be loaded. DexScreener's public data does not include
 * the deployer / creator address or holder distribution, so those are reported
 * as "not available".
 */
(function (global) {
  "use strict";

  const M = global.MnemeMarkets;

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
  async function fetchJson(url, timeoutMs = 10000) {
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

  function chainLabel(id) { return M && M.chainLabel ? M.chainLabel(id) : id; }
  const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

  function linkKind(l) {
    const t = String((l && (l.type || l.label)) || "").toLowerCase();
    const u = String((l && l.url) || "").toLowerCase();
    if (t.includes("twitter") || t === "x" || u.includes("twitter.com") || u.includes("x.com/")) return "twitter";
    if (t.includes("telegram") || u.includes("t.me/")) return "telegram";
    if (t.includes("discord") || u.includes("discord")) return "discord";
    if (t.includes("tiktok") || u.includes("tiktok")) return "tiktok";
    if (t.includes("instagram") || u.includes("instagram")) return "instagram";
    if (t.includes("docs")) return "docs";
    return "website";
  }

  function collectLinks(profileLinks, info) {
    const out = [];
    const seen = new Set();
    const add = (kind, url, label) => {
      if (!url || seen.has(url.toLowerCase())) return;
      seen.add(url.toLowerCase());
      out.push({ kind, url, label: label || kind });
    };
    (profileLinks || []).forEach((l) => add(linkKind(l), l.url, l.label || l.type));
    if (info) {
      (info.websites || []).forEach((w) => add("website", w.url, w.label || "Website"));
      (info.socials || []).forEach((s) => add(linkKind(s), s.url, s.type));
    }
    return out;
  }

  function bestPair(pairs) {
    return pairs.slice().sort((a, b) => Number((b.liquidity && b.liquidity.usd) || 0) - Number((a.liquidity && a.liquidity.usd) || 0))[0] || null;
  }

  function pairsOf(d) { return Array.isArray(d) ? d : (d && Array.isArray(d.pairs) ? d.pairs : []); }

  /** Look up pairs for a list of {chainId, tokenAddress}. Returns Map "chain:addr" -> best pair. */
  async function pairsFor(list) {
    const groups = {};
    list.forEach((p) => { (groups[p.chainId] = groups[p.chainId] || []).push(p.tokenAddress); });
    const map = new Map();
    await Promise.all(Object.keys(groups).map(async (chain) => {
      const addrs = [...new Set(groups[chain])];
      for (let i = 0; i < addrs.length; i += 30) {
        try {
          const d = await fetchJson("https://api.dexscreener.com/tokens/v1/" + encodeURIComponent(chain) + "/" + addrs.slice(i, i + 30).join(","));
          pairsOf(d).forEach((pair) => {
            const addr = pair.baseToken && pair.baseToken.address;
            if (!addr) return;
            const key = chain + ":" + addr.toLowerCase();
            const cur = map.get(key);
            if (!cur || Number((pair.liquidity && pair.liquidity.usd) || 0) > Number((cur.liquidity && cur.liquidity.usd) || 0)) map.set(key, pair);
          });
        } catch {}
      }
    }));
    return map;
  }

  function launchFrom(profile, pair, source) {
    const base = pair && pair.baseToken ? pair.baseToken : {};
    const info = pair && pair.info ? pair.info : null;
    const links = collectLinks(profile.links, info);
    return {
      key: profile.chainId + ":" + String(profile.tokenAddress).toLowerCase(),
      chainId: profile.chainId,
      chain: chainLabel(profile.chainId),
      address: profile.tokenAddress,
      symbol: base.symbol || "",
      name: base.name || "",
      description: profile.description || "",
      image: (info && info.imageUrl) || profile.icon || null,
      links,
      hasTwitter: links.some((l) => l.kind === "twitter"),
      hasTelegram: links.some((l) => l.kind === "telegram"),
      hasWebsite: links.some((l) => l.kind === "website"),
      priceUsd: pair ? num(pair.priceUsd) : null,
      liquidityUsd: pair && pair.liquidity ? num(pair.liquidity.usd) : null,
      volume24h: pair && pair.volume ? num(pair.volume.h24) : null,
      change24h: pair && pair.priceChange ? num(pair.priceChange.h24) : null,
      change1h: pair && pair.priceChange ? num(pair.priceChange.h1) : null,
      marketCap: pair ? num(pair.marketCap) : null,
      fdv: pair ? num(pair.fdv) : null,
      dex: pair ? pair.dexId : null,
      pairAddress: pair ? pair.pairAddress : null,
      pairCreatedAt: pair ? num(pair.pairCreatedAt) : null,
      deployer: null, // not provided by DexScreener's public API
      source,
      url: profile.url || (pair && pair.url) || null,
      hasPair: !!pair
    };
  }

  /**
   * Latest new tokens (profiles + boosts), joined with pair data.
   * Returns { launches, ok } where ok is false if nothing could be loaded.
   */
  async function latestLaunches() {
    const [profiles, boosts] = await Promise.all([
      fetchJson("https://api.dexscreener.com/token-profiles/latest/v1").catch(() => null),
      fetchJson("https://api.dexscreener.com/token-boosts/latest/v1").catch(() => null)
    ]);
    if (!Array.isArray(profiles) && !Array.isArray(boosts)) return { launches: [], ok: false };
    const items = [];
    const seen = new Set();
    const push = (p, source) => {
      if (!p || !p.chainId || !p.tokenAddress) return;
      const key = p.chainId + ":" + String(p.tokenAddress).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ p, source });
    };
    (Array.isArray(profiles) ? profiles : []).forEach((p) => push(p, "New profile"));
    (Array.isArray(boosts) ? boosts : []).forEach((p) => push(p, "Boosted"));
    const pairs = await pairsFor(items.map((x) => x.p));
    const launches = items.map(({ p, source }) => launchFrom(p, pairs.get(p.chainId + ":" + String(p.tokenAddress).toLowerCase()) || null, source));
    return { launches, ok: true };
  }

  function isAddress(text) {
    const t = String(text || "").trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(t)) return "evm";
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) return "solana";
    return null;
  }

  /** Full lookup of one contract address. Returns { found, ... } or null on network error. */
  async function lookupToken(address) {
    const addr = String(address || "").trim();
    let d;
    try { d = await fetchJson("https://api.dexscreener.com/latest/dex/tokens/" + encodeURIComponent(addr)); }
    catch { return null; }
    const pairs = pairsOf(d).filter((p) => p.baseToken && String(p.baseToken.address).toLowerCase() === addr.toLowerCase());
    const all = pairs.length ? pairs : pairsOf(d);
    if (!all.length) return { found: false, address: addr };
    const pair = bestPair(all);
    const info = all.map((p) => p.info).find(Boolean) || null;
    const links = collectLinks([], info);
    // description is only in token profiles; try to find it there
    let description = "";
    let profileIcon = null;
    try {
      const profiles = await fetchJson("https://api.dexscreener.com/token-profiles/latest/v1");
      const hit = (Array.isArray(profiles) ? profiles : []).find((p) => String(p.tokenAddress).toLowerCase() === addr.toLowerCase());
      if (hit) { description = hit.description || ""; profileIcon = hit.icon || null; }
    } catch {}
    const liq = all.reduce((s, p) => s + Number((p.liquidity && p.liquidity.usd) || 0), 0);
    const vol = all.reduce((s, p) => s + Number((p.volume && p.volume.h24) || 0), 0);
    const created = all.map((p) => num(p.pairCreatedAt)).filter((x) => x != null);
    return {
      found: true,
      address: addr,
      chainId: pair.chainId,
      chain: chainLabel(pair.chainId),
      name: pair.baseToken.name || "",
      symbol: pair.baseToken.symbol || "",
      description,
      image: (info && info.imageUrl) || profileIcon || null,
      links,
      hasTwitter: links.some((l) => l.kind === "twitter"),
      hasTelegram: links.some((l) => l.kind === "telegram"),
      hasWebsite: links.some((l) => l.kind === "website"),
      priceUsd: num(pair.priceUsd),
      priceNative: num(pair.priceNative),
      quoteSymbol: pair.quoteToken ? pair.quoteToken.symbol : "",
      liquidityUsd: liq || (pair.liquidity ? num(pair.liquidity.usd) : null),
      volume24h: vol || null,
      change1h: pair.priceChange ? num(pair.priceChange.h1) : null,
      change24h: pair.priceChange ? num(pair.priceChange.h24) : null,
      fdv: num(pair.fdv),
      marketCap: num(pair.marketCap),
      dex: [...new Set(all.map((p) => p.dexId))].join(", "),
      pairCount: all.length,
      pairCreatedAt: created.length ? Math.min(...created) : null,
      txns24h: pair.txns && pair.txns.h24 ? pair.txns.h24 : null,
      pairAddress: pair.pairAddress || null,
      url: pair.url || null
    };
  }


  // ---------------------------------------------------------------- multi-chain markets
  // Solana, Ethereum and BNB Chain pairs come from DexScreener + GeckoTerminal; Bitcoin
  // (BTC, BRC-20 and Runes) comes from CoinGecko, since Bitcoin has no DEX pairs.
  const MARKET_CHAINS = ["solana", "ethereum", "bsc", "bitcoin"];
  const GT_NET = { solana: "solana", ethereum: "eth", bsc: "bsc" };
  function onMarketChain(id) { return id === "solana" || id === "ethereum" || id === "bsc"; }

  async function geckoPools(chainId, kind) {
    const d = await fetchJson("https://api.geckoterminal.com/api/v2/networks/" + GT_NET[chainId] + "/" + kind + "?include=base_token&page=1", 9000);
    const toks = new Map(((d && d.included) || []).filter((x) => x.type === "token").map((x) => [x.id, x.attributes || {}]));
    return ((d && d.data) || []).map((p) => {
      const a = p.attributes || {};
      const bid = p.relationships && p.relationships.base_token && p.relationships.base_token.data && p.relationships.base_token.data.id;
      const t = toks.get(bid) || {};
      const address = t.address || String(bid || "").split("_").slice(1).join("_");
      const sym = t.symbol || String(a.name || "").split(" / ")[0];
      const img = t.image_url && !/missing/.test(t.image_url) ? t.image_url : null;
      return {
        key: chainId + ":" + String(address).toLowerCase(), chainId, chain: chainLabel(chainId), address,
        symbol: sym, name: t.name || a.name || sym, description: "", image: img, links: [],
        hasTwitter: false, hasTelegram: false, hasWebsite: false,
        priceUsd: num(a.base_token_price_usd), liquidityUsd: num(a.reserve_in_usd),
        volume24h: num(a.volume_usd && a.volume_usd.h24), change24h: num(a.price_change_percentage && a.price_change_percentage.h24),
        change1h: num(a.price_change_percentage && a.price_change_percentage.h1),
        marketCap: num(a.market_cap_usd) || num(a.fdv_usd), fdv: num(a.fdv_usd),
        dex: p.relationships && p.relationships.dex && p.relationships.dex.data ? p.relationships.dex.data.id : null,
        pairAddress: a.address || null, pairCreatedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
        deployer: null, source: "GeckoTerminal", url: "https://dexscreener.com/" + chainId + "/" + (a.address || address), hasPair: true
      };
    }).filter((r) => r.address && !/^(WETH|WBNB|USDT|USDC|SOL|WSOL|BUSD|DAI)$/i.test(r.symbol));
  }

  // Bitcoin ecosystem (BTC, BRC-20, Runes) from CoinGecko. Cached 2 min, backs off after a 429.
  let btcCache = { t: 0, rows: null }, btcBackoff = 0;
  const BTC_FALLBACK = [
    { id: "bitcoin", symbol: "BTC", name: "Bitcoin", kind: "Layer 1" },
    { id: "ordinals", symbol: "ORDI", name: "ORDI", kind: "BRC-20" },
    { id: "sats-ordinals", symbol: "SATS", name: "SATS (Ordinals)", kind: "BRC-20" },
    { id: "rats", symbol: "RATS", name: "Rats (Ordinals)", kind: "BRC-20" },
    { id: "dog-go-to-the-moon-rune", symbol: "DOG", name: "Dog (Bitcoin)", kind: "Rune" },
    { id: "rune-pups", symbol: "PUPS", name: "Pups (Bitcoin)", kind: "Rune" },
    { id: "magic-internet-money-runes", symbol: "MIM", name: "Magic Internet Money", kind: "Rune" }
  ];
  function btcRow(c, kind) {
    return {
      key: "bitcoin:" + c.id, chainId: "bitcoin", chain: "Bitcoin", address: c.id, cgId: c.id,
      symbol: String(c.symbol || "").toUpperCase(), name: c.name || c.symbol, description: "", image: c.image || null, links: [],
      hasTwitter: false, hasTelegram: false, hasWebsite: false,
      priceUsd: num(c.current_price), liquidityUsd: null, volume24h: num(c.total_volume),
      change24h: num(c.price_change_percentage_24h_in_currency != null ? c.price_change_percentage_24h_in_currency : c.price_change_percentage_24h),
      marketCap: num(c.market_cap), pairAddress: null, pairCreatedAt: null, source: "CoinGecko", btcKind: kind || "",
      url: "https://www.coingecko.com/en/coins/" + c.id, hasPair: true
    };
  }
  let btcInflight = null;
  function bitcoinEcosystem() {
    if (btcInflight) return btcInflight;
    btcInflight = bitcoinEcosystemLoad().finally(() => { btcInflight = null; });
    return btcInflight;
  }
  async function bitcoinEcosystemLoad() {
    if (btcCache.rows && Date.now() - btcCache.t < 120000) return btcCache.rows;
    if (Date.now() < btcBackoff) return btcCache.rows || BTC_FALLBACK.map((c) => btcRow(c, c.kind));
    const url = (cat) => "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=" + cat + "&order=volume_desc&per_page=15&price_change_percentage=24h";
    try {
      const [eco, runes] = await Promise.all([fetchJson(url("bitcoin-ecosystem")), fetchJson(url("runes")).catch(() => [])]);
      const seen = new Set(); const rows = [];
      const runeIds = new Set((Array.isArray(runes) ? runes : []).map((r) => r.id));
      (Array.isArray(eco) ? eco : []).concat(Array.isArray(runes) ? runes : []).forEach((c) => {
        if (!c || !c.id || seen.has(c.id) || !(Number(c.total_volume) > 500 || c.id === "bitcoin")) return;
        seen.add(c.id);
        rows.push(btcRow(c, c.id === "bitcoin" ? "Layer 1" : runeIds.has(c.id) ? "Rune" : "BRC-20"));
      });
      if (!rows.length) throw new Error("empty");
      btcCache = { t: Date.now(), rows };
      return rows;
    } catch {
      btcBackoff = Date.now() + 120000;
      return btcCache.rows || BTC_FALLBACK.map((c) => btcRow(c, c.kind));
    }
  }

  // Interleave rows by chain so "All" shows every ecosystem near the top.
  function interleave(groups) {
    const out = []; const seen = new Set();
    const lists = groups.map((g) => g.slice());
    let more = true;
    while (more) {
      more = false;
      for (const l of lists) {
        const r = l.shift();
        if (r) { more = true; if (!seen.has(r.key)) { seen.add(r.key); out.push(r); } }
      }
    }
    return out;
  }

  /** Trending across Solana, Ethereum, BNB Chain and Bitcoin. */
  async function trending(limit = 30) {
    const [boosts, gEth, gBsc, gSol, btc] = await Promise.all([
      fetchJson("https://api.dexscreener.com/token-boosts/top/v1").catch(() => null),
      geckoPools("ethereum", "trending_pools").catch(() => []),
      geckoPools("bsc", "trending_pools").catch(() => []),
      geckoPools("solana", "trending_pools").catch(() => []),
      bitcoinEcosystem().catch(() => [])
    ]);
    const seen = new Set();
    const list = (Array.isArray(boosts) ? boosts : []).filter((b) => { if (!onMarketChain(b.chainId)) return false; const k = b.chainId + ":" + String(b.tokenAddress).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
    const pairs = list.length ? await pairsFor(list) : new Map();
    const dsRows = list.map((b) => Object.assign(launchFrom(b, pairs.get(b.chainId + ":" + String(b.tokenAddress).toLowerCase()) || null, "Trending"), { boost: Number(b.totalAmount || b.amount || 0) })).filter((x) => x.hasPair);
    const byChain = { solana: [], ethereum: [], bsc: [] };
    dsRows.forEach((r) => byChain[r.chainId] && byChain[r.chainId].push(r));
    const sol = byChain.solana.concat(gSol.filter((r) => !byChain.solana.some((x) => x.key === r.key))).slice(0, 15);
    const eth = byChain.ethereum.concat(gEth).slice(0, 12);
    const bsc = byChain.bsc.concat(gBsc).slice(0, 12);
    const btcRows = btc.slice(0, 10);
    const rows = interleave([sol, eth, bsc, btcRows]);
    return { ok: rows.length > 0, rows, counts: { solana: sol.length, ethereum: eth.length, bsc: bsc.length, bitcoin: btcRows.length } };
  }

  /** New pairs across Solana, Ethereum and BNB Chain (newest first), plus Bitcoin Runes. */
  async function newPairs(limit = 30) {
    const [profiles, nEth, nBsc, nSol, btc] = await Promise.all([
      fetchJson("https://api.dexscreener.com/token-profiles/latest/v1").catch(() => null),
      geckoPools("ethereum", "new_pools").catch(() => []),
      geckoPools("bsc", "new_pools").catch(() => []),
      geckoPools("solana", "new_pools").catch(() => []),
      bitcoinEcosystem().catch(() => [])
    ]);
    const seen = new Set();
    const list = (Array.isArray(profiles) ? profiles : []).filter((p) => { if (!onMarketChain(p.chainId)) return false; const k = p.chainId + ":" + String(p.tokenAddress).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
    const pairs = list.length ? await pairsFor(list) : new Map();
    const dsRows = list.map((p) => launchFrom(p, pairs.get(p.chainId + ":" + String(p.tokenAddress).toLowerCase()) || null, "New pair")).filter((x) => x.hasPair);
    const newest = (a, b) => (b.pairCreatedAt || 0) - (a.pairCreatedAt || 0);
    const pick = (chain, extra, n) => dsRows.filter((r) => r.chainId === chain).concat(extra.filter((r) => !dsRows.some((x) => x.key === r.key))).sort(newest).slice(0, n);
    const sol = pick("solana", nSol, 15), eth = pick("ethereum", nEth, 12), bsc = pick("bsc", nBsc, 12);
    const btcRows = btc.filter((r) => r.btcKind === "Rune" || r.btcKind === "BRC-20").slice(0, 8);
    const rows = interleave([sol, eth, bsc]).sort(newest).concat(btcRows);
    return { ok: rows.length > 0, rows, counts: { solana: sol.length, ethereum: eth.length, bsc: bsc.length, bitcoin: btcRows.length } };
  }

  global.MnemeIntel = { latestLaunches, lookupToken, isAddress, chainLabel, trending, newPairs, bitcoinEcosystem, geckoPools, MARKET_CHAINS };
})(window);
