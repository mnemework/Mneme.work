/**
 * Mneme signals (signals.js) — v10
 * ---------------------------------------------------------------------------
 *  MnemeRugcheck  Live Solana safety scan: RugCheck public API + DexScreener metadata.
 *                 Never invents numbers: anything the API doesn't return is null
 *                 and the UI shows "Not reported".
 *  MnemeTrends    Upcoming Trends: viral memes, breaking news, pop culture, tech drama and
 *                 speculation (local relay /api/viral-trends, with a browser fallback).
 *                 Established crypto (BTC, ETH, SOL, ...) is filtered out.
 *  MnemeEmblem    Generates a clean coin emblem PNG (canvas) for a trend-based coin.
 */
(function (global) {
  "use strict";

  async function fetchJson(url, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

  // ================================================================ RUGCHECK
  const RUGCHECK = "https://api.rugcheck.xyz/v1/tokens/";
  const BURN = new Set(["1nc1nerator11111111111111111111111111111111", "11111111111111111111111111111111"]);
  // Well-known exchange (CEX) hot wallets: shown as "Exchange", not counted as concentration.
  const CEX = {
    "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9": "Binance", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM": "Binance",
    "H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS": "Coinbase", "GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE": "Coinbase",
    "5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD": "OKX", "AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2": "Bybit",
    "FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5": "Kraken"
  };

  function isSolanaMint(t) { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(t || "").trim()); }

  /** Color class for every stat: good / warn / bad (null = not reported). */
  const grade = {
    score: (v) => v == null ? null : v >= 65 ? "bad" : v >= 30 ? "warn" : "good",
    top10: (v) => v == null ? null : v > 50 ? "bad" : v >= 25 ? "warn" : "good",
    lp: (v) => v == null ? null : v >= 80 ? "good" : v >= 30 ? "warn" : "bad",
    liq: (v) => v == null ? null : v >= 50000 ? "good" : v >= 10000 ? "warn" : "bad",
    auth: (active, val) => val === undefined ? null : active ? "bad" : "good"
  };

  /** Largest group of 3+ non-LP holders whose balances are within 5% of each other (classic bundle signature). */
  function similarCluster(list) {
    const xs = list.filter((h) => h.pct != null && h.pct >= 0.5).slice().sort((a, b) => b.pct - a.pct);
    let best = [];
    for (let i = 0; i < xs.length; i++) {
      const grp = [xs[i]];
      for (let j = i + 1; j < xs.length; j++) { if (xs[i].pct / xs[j].pct <= 1.05) grp.push(xs[j]); else break; }
      const sum = grp.reduce((s, h) => s + h.pct, 0);
      if (grp.length >= 3 && sum > best.reduce((s, h) => s + h.pct, 0)) best = grp;
    }
    return best;
  }

  /**
   * Strict Mneme risk model. RugCheck's own score misses bundles because its per-holder
   * "insider" flag is rarely set, and pools / bonding curves sit inside the raw top 10.
   * We exclude LP / pool / burn / exchange accounts, read insider networks, and look for
   * concentration and identical-balance clusters. Final score = max(RugCheck, concentration).
   */
  function mnemeRisk(rep) {
    const flags = [];
    const pen = [];
    const add = (score, level, text) => { pen.push(score); flags.push({ level, text, score }); };
    const nonLp = rep.nonLpTop10Pct;
    if (nonLp != null) {
      if (nonLp > 90) add(96, "bad", "Top 10 wallets (excluding pools) hold " + nonLp.toFixed(1) + "% — critical concentration");
      else if (nonLp > 75) add(86, "bad", "Top 10 wallets (excluding pools) hold " + nonLp.toFixed(1) + "% — severe concentration");
      else if (nonLp > 50) add(66, "bad", "Top 10 wallets (excluding pools) hold " + nonLp.toFixed(1) + "%");
      else if (nonLp >= 25) add(30, "warn", "Top 10 wallets (excluding pools) hold " + nonLp.toFixed(1) + "%");
    }
    const big = rep.maxWalletPct;
    if (big != null) {
      if (big > 20) add(82, "bad", "One wallet holds " + big.toFixed(1) + "% of supply");
      else if (big > 10) add(50, "warn", "One wallet holds " + big.toFixed(1) + "% of supply");
    }
    const ins = rep.insiderPct;
    if (ins != null) {
      if (ins > 50) add(97, "bad", "Insider networks hold " + ins.toFixed(1) + "% of supply");
      else if (ins > 25) add(88, "bad", "Insider networks hold " + ins.toFixed(1) + "% of supply");
      else if (ins > 10) add(72, "bad", "Insider networks hold " + ins.toFixed(1) + "% of supply");
      else if (ins > 3) add(45, "warn", "Insider networks hold " + ins.toFixed(1) + "% of supply");
    }
    if ((rep.graphInsiders || 0) > 0 && (ins == null || ins <= 3)) add(32, "warn", rep.graphInsiders + " linked insider wallets in " + (rep.insiderNetworks || 0) + " network" + (rep.insiderNetworks === 1 ? "" : "s"));
    const cl = rep.cluster;
    if (cl && cl.count >= 3) {
      if (cl.pct >= 50) add(96, "bad", "Likely bundled: " + cl.count + " wallets with near-identical balances hold " + cl.pct.toFixed(1) + "%");
      else if (cl.pct >= 25) add(87, "bad", "Likely bundled: " + cl.count + " wallets with near-identical balances hold " + cl.pct.toFixed(1) + "%");
      else if (cl.pct >= 10) add(70, "bad", "Possible bundle: " + cl.count + " wallets with near-identical balances hold " + cl.pct.toFixed(1) + "%");
      else if (cl.pct >= 4) add(36, "warn", "Minor cluster: " + cl.count + " wallets with similar balances hold " + cl.pct.toFixed(1) + "%");
    }
    if (rep.mintAuthorityActive) add(78, "bad", "Mint authority is active: more tokens can be printed");
    if (rep.freezeAuthorityActive) add(78, "bad", "Freeze authority is active: wallets can be frozen");
    if (rep.risks.some((r) => r.level === "danger")) add(60, "bad", "RugCheck danger flag: " + rep.risks.filter((r) => r.level === "danger").map((r) => r.name).join(", "));
    if (rep.rugged) add(100, "bad", "Marked as rugged");
    // Mature, deeply traded tokens: whale and insider-network size alone shouldn't call them unsafe.
    const mature = (rep.totalHolders || 0) > 50000 && (rep.totalLiquidityUsd || 0) > 1000000;
    let conc = 0;
    pen.forEach((p, i) => {
      const f = flags[i];
      const severe = /bundled|Mint authority|Freeze authority|rugged|critical/i.test(f.text) || (/Insider networks/.test(f.text) && ins > 25);
      const v = mature && !severe ? Math.min(p, 29) : p;
      if (mature && !severe && v < p) f.level = "warn";
      f.score = v;
      conc = Math.max(conc, v);
    });
    const strong = flags.filter((f) => f.score >= 60).length;
    if (strong > 1) conc = Math.min(100, conc + (strong - 1) * 2);
    const rc = rep.scoreNormalised != null ? Math.max(0, Math.min(100, rep.scoreNormalised)) : null;
    const score = Math.round(Math.max(rc || 0, conc));
    const bundled = Boolean((cl && cl.count >= 3 && cl.pct >= 25) || (ins != null && ins > 25) || (nonLp != null && nonLp > 90));
    flags.sort((a, b) => b.score - a.score);
    return { score, concentrationScore: Math.round(conc), rugcheckScore: rc, flags, bundled, mature };
  }

  function verdictOf(score) {
    if (score >= 65) return { level: "High Risk", key: "high" };
    if (score >= 30) return { level: "Caution", key: "caution" };
    return { level: "Safe", key: "safe" };
  }

  /** Full RugCheck scan of a Solana mint. Returns { ok, report } or { ok:false, message }. */
  async function scan(mint) {
    const m = String(mint || "").trim();
    if (!isSolanaMint(m)) return { ok: false, message: "Rugcheck works on Solana token addresses (mints). Paste a Solana CA." };
    const [full, summary, dex] = await Promise.allSettled([
      fetchJson(RUGCHECK + m + "/report", 25000),
      fetchJson(RUGCHECK + m + "/report/summary", 15000),
      fetchJson("https://api.dexscreener.com/tokens/v1/solana/" + m, 10000)
    ]);
    if (full.status !== "fulfilled" && summary.status !== "fulfilled") {
      const st = full.reason && full.reason.status;
      return { ok: false, message: st === 400 || st === 404 ? "RugCheck has no report for this address. Check the mint." : "Couldn't reach RugCheck right now (" + ((full.reason && full.reason.message) || "network") + "). Try again in a moment." };
    }
    const j = full.status === "fulfilled" ? full.value : {};
    const s = summary.status === "fulfilled" ? summary.value : {};
    const pairs = dex.status === "fulfilled" ? (Array.isArray(dex.value) ? dex.value : (dex.value && dex.value.pairs) || []) : [];
    const pair = pairs.slice().sort((a, b) => Number((b.liquidity && b.liquidity.usd) || 0) - Number((a.liquidity && a.liquidity.usd) || 0))[0] || null;
    const known = j.knownAccounts || {};
    // every account that belongs to a pool, bonding curve or LP vault
    const poolSet = new Set();
    (Array.isArray(j.markets) ? j.markets : []).forEach((mk) => {
      [mk.pubkey, mk.liquidityA, mk.liquidityB, mk.liquidityAAccount && mk.liquidityAAccount.owner, mk.liquidityBAccount && mk.liquidityBAccount.owner].forEach((x) => { if (x) poolSet.add(x); });
    });
    Object.entries(known).forEach(([addr, k]) => { if (/amm|pool|locker|lp|vault|curve/i.test((k.type || "") + " " + (k.name || ""))) poolSet.add(addr); });
    const raw = Array.isArray(j.topHolders) ? j.topHolders : null;
    const holders = raw ? raw.map((h) => {
      const owner = h.owner || h.address;
      const k = known[h.owner] || known[h.address] || null;
      const lp = poolSet.has(h.owner) || poolSet.has(h.address);
      const burn = BURN.has(h.owner) || BURN.has(h.address);
      const cex = CEX[h.owner] || CEX[h.address] || null;
      const creator = Boolean(k && /creator|dev/i.test(k.type || "")) || (j.creator && (h.owner === j.creator || h.address === j.creator));
      return { address: owner, tokenAccount: h.address, pct: num(h.pct), insider: h.insider === true, lp, burn, cex, creator: Boolean(creator),
        label: lp ? (k && k.name) || "LP / pool" : burn ? "Burn" : cex ? cex + " (exchange)" : creator ? "Creator" : (k && k.name) || null };
    }) : null;
    const top = holders ? holders.slice(0, 10) : null;
    const top10Pct = top ? top.reduce((acc, h) => acc + (h.pct || 0), 0) : null;
    const counted = holders ? holders.filter((h) => !h.lp && !h.burn && !h.cex) : null;
    const nonLpTop10Pct = counted ? counted.slice(0, 10).reduce((acc, h) => acc + (h.pct || 0), 0) : null;
    const maxWalletPct = counted && counted.length ? Math.max(...counted.map((h) => h.pct || 0)) : (counted ? 0 : null);
    const clusterList = counted ? similarCluster(counted) : [];
    const clusterSet = new Set(clusterList.map((h) => h.address));
    const cluster = { count: clusterList.length, pct: clusterList.reduce((acc, h) => acc + h.pct, 0) };
    // small look-alike groups (under 8% together) are typical of exchanges and market makers, so they stay neutral in the map
    if (holders) holders.forEach((h) => { h.bundle = clusterSet.has(h.address) && cluster.pct >= 8; h.similar = clusterSet.has(h.address); });
    // insider networks: currentHolding is in raw token units
    const tok = j.token || {};
    const supply = num(tok.supply);
    const networks = Array.isArray(j.insiderNetworks) ? j.insiderNetworks : null;
    // Huge transfer graphs (hundreds of wallets, or holdings above total supply) are exchange flows, not insiders.
    const realNets = networks ? networks.filter((n) => Number(n.size || n.activeAccounts || 0) <= 300 && (!supply || Number(n.currentHolding || 0) <= supply)) : null;
    let insiderPct = null;
    if (realNets && supply) insiderPct = Math.min(100, realNets.reduce((acc, n) => acc + Number(n.currentHolding || 0), 0) / supply * 100);
    else if (full.status === "fulfilled") insiderPct = 0;
    const flagged = holders ? holders.filter((h) => h.insider) : [];
    if (flagged.length) insiderPct = Math.max(insiderPct || 0, flagged.reduce((acc, h) => acc + (h.pct || 0), 0));
    const graphInsiders = realNets ? realNets.reduce((acc, n) => acc + Number(n.size || n.activeAccounts || 0), 0) : num(j.graphInsidersDetected);
    const hasTokenField = Object.prototype.hasOwnProperty.call(j, "mintAuthority") || Object.prototype.hasOwnProperty.call(tok, "mintAuthority");
    const mintAuth = hasTokenField ? (j.mintAuthority ?? tok.mintAuthority ?? null) : undefined;
    const freezeAuth = hasTokenField ? (j.freezeAuthority ?? tok.freezeAuthority ?? null) : undefined;
    const meta = j.tokenMeta || {};
    const file = j.fileMeta || {};
    const info = pair && pair.info ? pair.info : {};
    const report = {
      mint: m,
      name: meta.name || file.name || (pair && pair.baseToken && pair.baseToken.name) || "",
      symbol: meta.symbol || file.symbol || (pair && pair.baseToken && pair.baseToken.symbol) || "",
      image: info.imageUrl || file.image || null,
      priceUsd: pair ? num(pair.priceUsd) : num(j.price),
      change24h: pair && pair.priceChange ? num(pair.priceChange.h24) : null,
      marketCap: pair ? num(pair.marketCap || pair.fdv) : null,
      dexUrl: pair ? pair.url : null,
      pairAddress: pair ? pair.pairAddress : null,
      score: num(j.score ?? s.score),
      scoreNormalised: num(j.score_normalised ?? s.score_normalised),
      rugged: j.rugged === true,
      risks: (Array.isArray(j.risks) ? j.risks : Array.isArray(s.risks) ? s.risks : []).map((r) => ({ name: r.name, level: r.level, description: r.description, value: r.value })),
      top10Pct,
      nonLpTop10Pct,
      maxWalletPct,
      topHolders: holders ? holders.slice(0, 20) : null,
      cluster,
      totalHolders: num(j.totalHolders),
      insiderCount: graphInsiders != null ? Math.max(graphInsiders, flagged.length) : (flagged.length || (raw ? 0 : null)),
      insiderPct,
      graphInsiders,
      insiderNetworks: realNets ? realNets.length : (Object.prototype.hasOwnProperty.call(j, "insiderNetworks") ? 0 : null),
      mintAuthority: mintAuth,
      freezeAuthority: freezeAuth,
      mintAuthorityActive: mintAuth != null && mintAuth !== undefined,
      freezeAuthorityActive: freezeAuth != null && freezeAuth !== undefined,
      lpLockedPct: num(s.lpLockedPct),
      totalLiquidityUsd: num(j.totalMarketLiquidity) ?? (pair && pair.liquidity ? num(pair.liquidity.usd) : null),
      lpProviders: num(j.totalLPProviders),
      creator: j.creator || null,
      launchpad: j.launchpad ? (j.launchpad.name || j.launchpad.platform || String(j.deployPlatform || "")) : (j.deployPlatform && j.deployPlatform !== "unknown" ? j.deployPlatform : null),
      bondingCurve: Array.isArray(j.markets) && j.markets.some((mk) => /pump_fun$|launchlab|bonk|curve/i.test(mk.marketType || "")),
      mutableMetadata: meta.mutable === true,
      transferFeePct: j.transferFee ? num(j.transferFee.pct) : null,
      checkedAt: new Date().toISOString(),
      source: full.status === "fulfilled" ? "RugCheck full report" : "RugCheck summary",
      model: "mneme-v10"
    };
    if (report.lpLockedPct == null && Array.isArray(j.markets) && j.markets.length) {
      let locked = 0, total = 0;
      j.markets.forEach((mk) => { const lp = mk.lp || {}; const usd = Number(lp.quoteUSD || 0) + Number(lp.baseUSD || 0); if (usd > 0 && lp.lpLockedPct != null) { total += usd; locked += usd * Number(lp.lpLockedPct) / 100; } });
      if (total > 0) report.lpLockedPct = (locked / total) * 100;
    }
    const risk = mnemeRisk(report);
    report.mnemeScore = risk.score;
    report.concentrationScore = risk.concentrationScore;
    report.riskFlags = risk.flags;
    report.bundled = risk.bundled;
    report.mature = risk.mature;
    report.verdict = verdictOf(risk.score);
    report.bundleLevel = risk.bundled || (report.insiderPct != null && report.insiderPct > 10) || (cluster.count >= 3 && cluster.pct >= 10) ? "bad"
      : ((report.graphInsiders || 0) > 0 || (cluster.count >= 3 && cluster.pct >= 4) || (report.insiderPct || 0) > 3) ? "warn" : "good";
    return { ok: true, report };
  }

  global.MnemeRugcheck = { scan, isSolanaMint, grade, mnemeRisk, verdictOf, similarCluster };

  // ================================================================ UPCOMING TRENDS
  // Established coins are not "upcoming": drop anything mainly about them.
  const BLUECHIP = /\b(bitcoin|btc|ethereum|ether|eth|solana|sol|tether|usdt|usdc|xrp|ripple|bnb|cardano|ada|dogecoin|doge|tron|trx|toncoin|polkadot|litecoin|ltc|avalanche|avax|chainlink|shiba inu|shib|stablecoins?|crypto|cryptos|cryptocurrenc(?:y|ies)|coinbase|binance|blockchain|altcoins?|memecoins?|defi|nft|web3)\b/i;
  const GRIM = /\b(nsfw|porn|nude|onlyfans|sex|rape|murder(?:ed)?|kill(?:s|ed|ing)?|dies|died|dead|death|deaths|suicide|shooting|massacre|bomb(?:s|ing)?|terror\w*|hostages?|stabb\w*|funeral|obituary)\b/i;
  const DULL = /\b(weather|forecast|snow ?fall|snow totals|blizzard|rain records?|winter storm|box scores?|play-by-play|lottery results|stock futures)\b/i;
  const SPEC = /\b(rumou?rs?|rumou?red|reportedly|could be|may be|might|expected to|set to|considering|in talks|leak(?:ed|s)?|speculat\w*|allegedly|denies|fired|firing|resign\w*|step down|ousted|on the verge|sources say|tipped|teas(?:e|es|ed|ing)|hints?|planning to|weighs?|about to|could face|why is|what happened)\b/i;
  const LABELS = { meme: "Viral Meme", news: "Breaking News", pop: "Pop Culture", speculation: "Speculation", tech: "Tech Drama" };
  const SKIP_WIKI = /^(Main_Page|Special:|Wikipedia:|Portal:|File:|Help:|Category:|Template:|Talk:|User:|Deaths_in_|List_of_|XXX|Pornhub|Xvideos|Bible|Google|YouTube|Facebook|Instagram|ChatGPT|Wiki)/i;
  const STOP = new Set("the a an and or of in on for to with from by at as is are was be been this that it its how why what when who whom new your you my our we i show hn ask launch after before over into about than then just more most says say said will would could should may might can do does did not no yes vs via amid despite here heres latest know need wants want gets got make makes made making take takes everyone everybody people all some any one two three first last next top best worst week day today tonight year years us uk explained meme memes viral trend trending going online internet reacts reaction react sparks wave fun".split(" "));

  function words(text) {
    return String(text || "").replace(/[_()\-–—:,.!?"“”‘’|[\]]/g, " ").replace(/'s\b/g, "").replace(/'/g, "").split(/\s+/).filter((w) => w && !STOP.has(w.toLowerCase()) && /[a-z0-9]/i.test(w));
  }

  function ymd(daysAgo) {
    const d = new Date(Date.now() - daysAgo * 864e5);
    return d.getUTCFullYear() + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + String(d.getUTCDate()).padStart(2, "0");
  }

  function compactNum(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "–";
    if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(Math.round(n));
  }

  // ---- browser fallbacks (used only when the local relay isn't running)
  async function wikiTrends() {
    for (const back of [1, 2]) {
      try {
        const [today, before] = await Promise.all([
          fetchJson("https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/" + ymd(back), 12000),
          fetchJson("https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/" + ymd(back + 3), 12000).catch(() => null)
        ]);
        const arts = (today.items && today.items[0] && today.items[0].articles) || [];
        const prev = new Map(((before && before.items && before.items[0] && before.items[0].articles) || []).map((a) => [a.article, a.views]));
        return arts.filter((a) => !SKIP_WIKI.test(a.article)).map((a) => {
          const was = prev.get(a.article) || 0;
          return { a, rise: was ? a.views / was : 10 };
        }).filter((x) => x.rise >= 1.6).sort((x, y) => y.rise - x.rise).slice(0, 10).map(({ a, rise }) => ({
          source: "Wikipedia", kind: "pop", topic: a.article.replace(/_/g, " "),
          metric: compactNum(a.views) + " views · " + (rise >= 10 ? "new this week" : "×" + rise.toFixed(1) + " vs 3 days ago"),
          heat: Math.min(4000, rise * 300), url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(a.article)
        }));
      } catch {}
    }
    return [];
  }

  async function hnTrends() {
    try {
      const j = await fetchJson("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20", 10000);
      return (j.hits || []).map((h) => {
        const ageH = Math.max(0.25, (Date.now() / 1000 - (h.created_at_i || Date.now() / 1000)) / 3600);
        return { source: "Hacker News", kind: "tech", topic: h.title, metric: (h.points || 0) + " points · " + (h.num_comments || 0) + " comments · " + Math.round(ageH) + "h old",
          heat: (h.points || 0) / ageH * 3, url: h.url || ("https://news.ycombinator.com/item?id=" + h.objectID) };
      }).sort((a, b) => b.heat - a.heat).slice(0, 8);
    } catch { return []; }
  }

  async function redditTrends(sub, listing, kind) {
    try {
      const j = await fetchJson("https://www.reddit.com/r/" + sub + "/" + listing + ".json?limit=12&raw_json=1", 9000);
      return ((j.data && j.data.children) || []).map((c) => c.data).filter((d) => d && !d.over_18 && !d.stickied).map((d) => {
        const ageH = Math.max(0.25, (Date.now() / 1000 - (d.created_utc || Date.now() / 1000)) / 3600);
        return { source: "Reddit r/" + sub, kind, topic: d.title, metric: compactNum(d.ups) + " upvotes · " + compactNum(d.num_comments) + " comments · " + Math.round(ageH) + "h old",
          heat: (d.ups || 0) / ageH, url: "https://www.reddit.com" + d.permalink, image: /^https?:/.test(d.thumbnail || "") ? d.thumbnail : null };
      });
    } catch { return []; }
  }

  async function relayTrends() {
    try {
      const A = global.MnemeSolanaAdapter;
      if (A && A.hasRelay && !(await A.hasRelay())) return null;
      const j = await fetchJson("/api/viral-trends", 25000);
      if (j && j.ok && Array.isArray(j.items) && j.items.length) return j.items;
    } catch {}
    return null;
  }

  function classify(it) {
    const t = it.topic || "";
    let kind = it.kind || "news";
    if (kind !== "meme" && SPEC.test(t)) kind = "speculation";
    return Object.assign(it, { kind, label: LABELS[kind] || "Breaking News" });
  }

  /** Live Upcoming Trends. Returns { items, sources: {name: count}, at, via }. */
  async function upcoming() {
    let items = await relayTrends();
    let via = "relay";
    if (!items) {
      via = "browser";
      const res = await Promise.all([wikiTrends(), hnTrends()]); // Reddit blocks direct browser requests (CORS); it comes via the server relay
      items = [].concat(...res);
    }
    const seen = new Set();
    items = items.filter((it) => {
      const k = String(it.topic || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 70);
      if (!k || seen.has(k) || BLUECHIP.test(it.topic) || GRIM.test(it.topic) || DULL.test(it.topic) || DULL.test(it.context || "")) return false;
      if (/[^\x00-\u024F\u2000-\u206F]/.test(it.topic)) return false; // keep Latin-script topics
      seen.add(k);
      return true;
    }).map(classify);
    // cross-source boost: shared meaningful words across different sources
    items.forEach((it) => { it.terms = [...new Set(words(it.topic + " " + (it.context || "")).map((w) => w.toLowerCase()).filter((w) => w.length > 3))]; });
    const bySource = {};
    items.forEach((it, i) => {
      const hits = items.filter((o) => o !== it && o.source !== it.source && o.terms.some((t) => it.terms.includes(t)));
      it.cross = [...new Set(hits.map((o) => o.source))];
      it.rank = i;
      bySource[it.source] = (bySource[it.source] || 0) + 1;
    });
    if (via === "browser") items.sort((a, b) => (Math.log10(Math.max(10, b.heat || 10)) + b.cross.length * 1.5) - (Math.log10(Math.max(10, a.heat || 10)) + a.cross.length * 1.5));
    else items.sort((a, b) => (a.rank - a.cross.length * 3) - (b.rank - b.cross.length * 3));
    items.forEach((it) => { it.concept = coinFromTrend(it); });
    return { items: items.slice(0, 36), sources: bySource, at: new Date().toISOString(), via };
  }

  // ---- memecoin concept generator
  function titleCase(w) { return w.length <= 3 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }
  function keyPhrase(t) {
    const topic = String(t.topic || "");
    const q = topic.match(/['‘“"]([^'’”"]{3,40})['’”"]/);
    if (q) return words(q[1]).slice(0, 3);
    const w = words(topic);
    // prefer proper nouns (capitalized words that aren't the first word)
    const caps = w.filter((x, i) => /^[A-Z][a-zA-Z0-9]+$/.test(x) && (i > 0 || w.length < 3) && x.length > 2);
    const pick = caps.length >= 1 ? caps : w;
    return pick.slice(0, 3);
  }
  function makeTicker(core) {
    const up = core.map((x) => x.toUpperCase().replace(/[^A-Z0-9]/g, "")).filter(Boolean);
    if (!up.length) return "TREND";
    if (up.length === 1) return up[0].slice(0, 6);
    const last = up[up.length - 1];
    if (last.length <= 4) return (up.slice(0, -1).map((x) => x[0]).join("") + last).slice(0, 6);
    if (up[0].length <= 4) return (up[0] + last[0]).slice(0, 6);
    return (up[0].slice(0, 3) + last.slice(0, 3)).slice(0, 6);
  }
  const HOOKS = {
    meme: (n, T) => "The internet can't stop posting " + n + ". $" + T + " turns the joke into a coin before the timeline moves on.",
    speculation: (n, T) => "Everyone is guessing about " + n + ". $" + T + " is the rumor coin: if the speculation lands, the meme already has a ticker.",
    news: (n, T) => n + " is the headline everyone is talking about. $" + T + " is the people's ticker for the story.",
    pop: (n, T) => n + " is all over the feeds. $" + T + " lets fans hold a piece of the moment.",
    tech: (n, T) => "Tech Twitter is arguing about " + n + ". $" + T + " is the ticker for the drama."
  };
  const ANGLES = { meme: "Meme coin", speculation: "Rumor coin", news: "Headline coin", pop: "Culture coin", tech: "Tech-drama coin" };

  /** Suggest a memecoin concept (name, ticker, narrative hook) from a live trend. */
  function coinFromTrend(t) {
    const core = keyPhrase(t);
    const name = (core.length ? core.map(titleCase).join(" ") : "Trend Coin").slice(0, 28);
    let ticker = makeTicker(core);
    if (ticker.length < 3) ticker = (ticker + "COIN").slice(0, 4);
    const kind = t.kind || "news";
    const hook = (HOOKS[kind] || HOOKS.news)(name, ticker);
    const date = new Date().toISOString().slice(0, 10);
    const description = hook + " Born from a live " + (LABELS[kind] || "trend").toLowerCase() + " signal: \"" + String(t.topic).slice(0, 120) + "\" (" + t.source + ", " + date + ").";
    return { name, symbol: ticker, hook, angle: ANGLES[kind] || "Trend coin", description, links: t.url ? [{ kind: "website", url: t.url, label: "Trend source" }] : [] };
  }

  global.MnemeTrends = { upcoming, coinFromTrend, BLUECHIP };

  // ================================================================ EMBLEM
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  /** Render a 512×512 coin emblem PNG (data URL) for a name + ticker. */
  function render({ name, symbol }) {
    const clean = (v) => String(v == null ? "" : v).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, "").trim();
    name = clean(name); symbol = clean(symbol);
    const S = 512;
    const c = document.createElement("canvas");
    c.width = S; c.height = S;
    const g = c.getContext("2d");
    const h = hash(String(name) + String(symbol));
    const hueA = 262 + (h % 30) - 15, hueB = 188 + ((h >> 5) % 24) - 12;
    // coin body
    const bg = g.createRadialGradient(S * 0.38, S * 0.32, 20, S / 2, S / 2, S * 0.52);
    bg.addColorStop(0, "#1b1440"); bg.addColorStop(1, "#05060d");
    g.fillStyle = bg; g.beginPath(); g.arc(S / 2, S / 2, S * 0.48, 0, Math.PI * 2); g.fill();
    // rim
    const rim = g.createLinearGradient(0, 0, S, S);
    rim.addColorStop(0, "hsl(" + hueA + ",85%,62%)"); rim.addColorStop(1, "hsl(" + hueB + ",90%,55%)");
    g.lineWidth = 14; g.strokeStyle = rim; g.beginPath(); g.arc(S / 2, S / 2, S * 0.455, 0, Math.PI * 2); g.stroke();
    // orbital rings
    g.save(); g.translate(S / 2, S / 2);
    for (let i = 0; i < 3; i++) {
      g.save(); g.rotate(((h >> (i * 3)) % 180) * Math.PI / 180);
      g.strokeStyle = i % 2 ? "hsla(" + hueB + ",95%,62%,0.55)" : "hsla(" + hueA + ",90%,68%,0.55)";
      g.lineWidth = 3; g.beginPath(); g.ellipse(0, 0, S * (0.38 - i * 0.04), S * (0.16 + i * 0.05), 0, 0, Math.PI * 2); g.stroke();
      const ang = ((h >> (i * 4)) % 360) * Math.PI / 180;
      g.fillStyle = "#e0f7ff"; g.shadowColor = "hsl(" + hueB + ",95%,60%)"; g.shadowBlur = 18;
      g.beginPath(); g.arc(Math.cos(ang) * S * (0.38 - i * 0.04), Math.sin(ang) * S * (0.16 + i * 0.05), 7, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    g.restore();
    // ticker
    const t = String(symbol || "MNM").toUpperCase().slice(0, 6);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = "800 " + (t.length > 4 ? 92 : 118) + "px Inter, Arial, sans-serif";
    const tg = g.createLinearGradient(S * 0.2, 0, S * 0.8, 0);
    tg.addColorStop(0, "hsl(" + hueA + ",95%,78%)"); tg.addColorStop(1, "hsl(" + hueB + ",95%,72%)");
    g.shadowColor = "rgba(120,80,255,0.6)"; g.shadowBlur = 24;
    g.fillStyle = tg; g.fillText("$" + t, S / 2, S / 2 - 8);
    g.shadowBlur = 0;
    g.font = "600 30px Inter, Arial, sans-serif"; g.fillStyle = "rgba(230,236,255,0.85)";
    g.fillText(String(name || "").slice(0, 22), S / 2, S / 2 + 74);
    return c.toDataURL("image/png");
  }

  global.MnemeEmblem = { render };
})(window);
