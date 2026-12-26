/**
 * Mneme rewards service (rewards-worker.mjs)
 * ---------------------------------------------------------------------------
 * Runs the Protocol Rewards accounting for mneme.work:
 *   - every 15 minutes, allocates newly received SOL in the Rewards Pool wallet
 *     (public address 7Z4JRAyDy7E1MXjRUrAGjU2zanTiXQxjbGnUmkJBRMhE)
 *   - optional 50% transfer to the Protocol Treasury wallet
 *   - real Jupiter buyback (SOL -> TOKEN_MINT), signed by the pool keypair
 *   - Top 10 snapshot scored by Token Balance x Persistence Multiplier (1x-4x),
 *     credited as claimable SOL in state.json
 *   - HTTP API: GET /api/treasury, POST /api/claim (signMessage challenge)
 *
 * The pool private key lives only in .env on the server. Never commit it.
 */
import "dotenv/config";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL, VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import bs58 from "bs58";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, "state.json");

const env = process.env;
const RPC_URL = env.RPC_URL || "https://api.mainnet-beta.solana.com";
const TOKEN_MINT = (env.TOKEN_MINT || "").trim();
const TREASURY_WALLET = (env.TREASURY_WALLET || "9Uh3BkhHgDycY4KF4PehkFtSCMbDd9dBx3fzjejqoeXT").trim();
const POOL_PUBLIC_EXPECTED = "7Z4JRAyDy7E1MXjRUrAGjU2zanTiXQxjbGnUmkJBRMhE";
const MIN_PAYOUT_SOL = Number(env.MIN_PAYOUT_SOL || 0.2);
const RENT_RESERVE_LAMPORTS = Math.round(Number(env.RENT_RESERVE_SOL || 0.02) * LAMPORTS_PER_SOL);
const PORT = Number(env.PORT || 8787);
const CORS_ORIGIN = env.CORS_ORIGIN || "https://mneme.work";
const ENABLE_BUYBACKS = String(env.ENABLE_BUYBACKS || "false").toLowerCase() === "true";
const DRY_RUN = String(env.REWARDS_DRY_RUN || "false").toLowerCase() === "true"; // local tests only: never sends SOL
const SPLIT_INCOMING_TO_TREASURY = String(env.SPLIT_INCOMING_TO_TREASURY || "false").toLowerCase() === "true";
const CYCLE_MS = 15 * 60 * 1000;
const HOLD_MS = 24 * 60 * 60 * 1000;
const CLAIM_MAX_AGE_MS = 5 * 60 * 1000;
const TX_FEE_LAMPORTS = 10000;
const JUP_QUOTE = env.JUPITER_QUOTE_URL || "https://lite-api.jup.ag/swap/v1/quote";
const JUP_SWAP = env.JUPITER_SWAP_URL || "https://lite-api.jup.ag/swap/v1/swap";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const BURN_ADDRESSES = ["1nc1nerator11111111111111111111111111111111", "11111111111111111111111111111111"];
const PUMP_PROGRAMS = ["6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA"];

const EXCLUDED = new Set(
  [TREASURY_WALLET, POOL_PUBLIC_EXPECTED, ...BURN_ADDRESSES, ...PUMP_PROGRAMS]
    .concat(String(env.EXCLUDED_WALLETS || "").split(",").map((s) => s.trim()).filter(Boolean))
);

const connection = new Connection(RPC_URL, "confirmed");

function loadPoolKeypair() {
  const raw = (env.POOL_PRIVATE_KEY || "").trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
    return Keypair.fromSecretKey(bs58.decode(raw));
  } catch (e) {
    console.error("POOL_PRIVATE_KEY could not be parsed:", e.message);
    return null;
  }
}
const poolKeypair = loadPoolKeypair();
const poolPublicKey = poolKeypair ? poolKeypair.publicKey : new PublicKey(POOL_PUBLIC_EXPECTED);
if (poolKeypair && poolKeypair.publicKey.toBase58() !== POOL_PUBLIC_EXPECTED) {
  console.warn("Warning: POOL_PRIVATE_KEY does not match the public Rewards Pool wallet shown on mneme.work.");
}

// ------------------------------------------------------------------ state
function emptyState() {
  return {
    claims: {},            // wallet -> reserved lamports not yet claimed
    credited: {},          // wallet -> true once credited by a Top 10 snapshot
    pendingBuybackLamports: 0,
    pendingRewardsLamports: 0,
    holds: {},             // wallet -> { since, balance, lastSeen }
    active: {},            // wallet -> last time seen paying a Mneme fee
    activityCursor: {},    // address -> newest scanned signature
    usedNonces: {},        // nonce -> timestamp
    payouts: [],           // { wallet, amountSol, signature, time }
    buybacks: [],          // { amountSol, signature, time }
    cycles: [],            // accounting history
    leaderboard: [],
    lastCycleAt: 0
  };
}
function loadState() {
  try { return Object.assign(emptyState(), JSON.parse(fs.readFileSync(STATE_FILE, "utf8"))); }
  catch { return emptyState(); }
}
let state = loadState();
// Credits written before eligibility tracking existed came only from Top 10 snapshots.
if (!state.credited) { state.credited = {}; Object.keys(state.claims).forEach((w) => { if (state.claims[w] > 0) state.credited[w] = true; }); }
function saveState() {
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}
const reservedClaims = () => Object.values(state.claims).reduce((s, v) => s + Number(v || 0), 0);

// ------------------------------------------------------------------ holders & activity
async function tokenHolders() {
  if (!TOKEN_MINT) return [];
  const mint = new PublicKey(TOKEN_MINT);
  const largest = await connection.getTokenLargestAccounts(mint);
  const accounts = (largest && largest.value) || [];
  if (!accounts.length) return [];
  const infos = await connection.getMultipleParsedAccounts(accounts.map((a) => a.address));
  const owners = new Map();
  infos.value.forEach((info, i) => {
    const parsed = info && info.data && info.data.parsed && info.data.parsed.info;
    if (!parsed || !parsed.owner) return;
    const ui = Number(parsed.tokenAmount && (parsed.tokenAmount.uiAmountString || parsed.tokenAmount.uiAmount)) || 0;
    owners.set(parsed.owner, (owners.get(parsed.owner) || 0) + ui);
  });
  const ownerList = [...owners.keys()];
  const ownerInfos = ownerList.length ? await connection.getMultipleAccountsInfo(ownerList.map((o) => new PublicKey(o))) : [];
  const out = [];
  ownerList.forEach((owner, i) => {
    if (EXCLUDED.has(owner)) return;
    const oi = ownerInfos[i];
    // Program-owned accounts (bonding curves, LP vaults, AMM pools) are not community wallets.
    if (oi && (oi.executable || oi.owner.toBase58() !== "11111111111111111111111111111111")) return;
    const bal = owners.get(owner) || 0;
    if (bal > 0) out.push({ wallet: owner, balance: bal });
  });
  return out;
}

function updateHolds(holders, now) {
  const seen = new Set();
  holders.forEach((h) => {
    seen.add(h.wallet);
    const prev = state.holds[h.wallet];
    if (!prev) state.holds[h.wallet] = { since: now, balance: h.balance, lastSeen: now };
    else {
      // Any reduction in balance counts as selling and restarts the 24h streak.
      if (h.balance < prev.balance * 0.999999) prev.since = now;
      prev.balance = h.balance;
      prev.lastSeen = now;
    }
  });
  Object.keys(state.holds).forEach((w) => { if (!seen.has(w)) delete state.holds[w]; });
}

/** Scan fee destinations for transactions signed by users (swaps / launches through Mneme). */
async function scanActivity() {
  const targets = [...new Set([poolPublicKey.toBase58(), TREASURY_WALLET])];
  for (const target of targets) {
    try {
      const opts = { limit: 100 };
      const sigs = await connection.getSignaturesForAddress(new PublicKey(target), opts);
      const cursor = state.activityCursor[target];
      const fresh = [];
      for (const s of sigs) { if (s.signature === cursor) break; if (!s.err) fresh.push(s); }
      for (const s of fresh.slice(0, 60)) {
        const tx = await connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
        if (!tx || !tx.transaction) continue;
        const keys = tx.transaction.message.accountKeys || [];
        keys.forEach((k) => { if (k.signer) { const a = k.pubkey.toBase58(); if (!EXCLUDED.has(a)) state.active[a] = (s.blockTime || Date.now() / 1000) * 1000; } });
      }
      if (sigs[0]) state.activityCursor[target] = sigs[0].signature;
    } catch (e) { console.error("activity scan failed for", target, e.message); }
  }
}

function multiplierFor(wallet, now) {
  const h = state.holds[wallet];
  const held = !!(h && now - h.since >= HOLD_MS);
  const active = !!state.active[wallet];
  if (held && active) return 4;
  if (active) return 3;
  if (held) return 2;
  return 1;
}

async function snapshotTop10(now) {
  const holders = await tokenHolders();
  updateHolds(holders, now);
  await scanActivity();
  const ranked = holders.map((h) => {
    const m = multiplierFor(h.wallet, now);
    const hold = state.holds[h.wallet];
    return { wallet: h.wallet, balance: h.balance, multiplier: m, score: h.balance * m, heldHours: hold ? (now - hold.since) / 3600000 : 0, active: !!state.active[h.wallet] };
  }).sort((a, b) => b.score - a.score).slice(0, 10).map((r, i) => Object.assign(r, { rank: i + 1 }));
  state.leaderboard = ranked;
  return ranked;
}

// ------------------------------------------------------------------ transfers
async function sendSol(to, lamports) {
  if (DRY_RUN) { await new Promise((r) => setTimeout(r, 150)); return "dryrun-" + Date.now() + "-" + Math.random().toString(16).slice(2); }
  if (!poolKeypair) throw new Error("POOL_PRIVATE_KEY is not configured");
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: poolKeypair.publicKey, toPubkey: new PublicKey(to), lamports }));
  const sig = await connection.sendTransaction(tx, [poolKeypair]);
  const bh = await connection.getLatestBlockhash("confirmed");
  await connection.confirmTransaction({ signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
  return sig;
}

async function jupiterBuyback(lamports) {
  if (!ENABLE_BUYBACKS) throw new Error("ENABLE_BUYBACKS is not true");
  if (!poolKeypair) throw new Error("POOL_PRIVATE_KEY is not configured");
  if (!TOKEN_MINT) throw new Error("TOKEN_MINT is not configured");
  const qUrl = JUP_QUOTE + "?inputMint=" + SOL_MINT + "&outputMint=" + TOKEN_MINT + "&amount=" + Math.floor(lamports) + "&slippageBps=150";
  const qRes = await fetch(qUrl);
  const quote = await qRes.json().catch(() => null);
  if (!qRes.ok || !quote || !quote.outAmount) throw new Error("Jupiter returned no buyback route" + (quote && quote.error ? ": " + quote.error : ""));
  const swapRes = await fetch(JUP_SWAP, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quoteResponse: quote, userPublicKey: poolKeypair.publicKey.toBase58(), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: "auto" }) });
  const swap = await swapRes.json();
  if (!swapRes.ok || !swap || !swap.swapTransaction) throw new Error((swap && swap.error) || "Jupiter did not return a swap transaction");
  if (swap.simulationError) throw new Error("Jupiter buyback simulation failed");
  const tx = VersionedTransaction.deserialize(Buffer.from(swap.swapTransaction, "base64"));
  tx.sign([poolKeypair]);
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
  const bh = await connection.getLatestBlockhash("confirmed");
  const conf = await connection.confirmTransaction({ signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
  if (conf.value && conf.value.err) throw new Error("Buyback transaction failed on-chain");
  return { signature: sig, outAmount: quote.outAmount };
}

// ------------------------------------------------------------------ 15-minute cycle
let cycleRunning = false;
async function runCycle() {
  if (cycleRunning) return;
  cycleRunning = true;
  const now = Date.now();
  const record = { time: now, actions: [] };
  try {
    let ranked = [];
    try { ranked = await snapshotTop10(now); } catch (e) { record.actions.push("snapshot failed: " + e.message); }

    const balance = await connection.getBalance(poolPublicKey, "confirmed");
    const distributable = balance - reservedClaims() - state.pendingBuybackLamports - state.pendingRewardsLamports - RENT_RESERVE_LAMPORTS;
    record.balanceSol = balance / LAMPORTS_PER_SOL;
    record.distributableSol = Math.max(0, distributable) / LAMPORTS_PER_SOL;

    if (distributable >= MIN_PAYOUT_SOL * LAMPORTS_PER_SOL) {
      let community = distributable;
      if (SPLIT_INCOMING_TO_TREASURY) {
        const treasuryCut = Math.floor(distributable * 0.5);
        if (poolKeypair && treasuryCut > TX_FEE_LAMPORTS) {
          try {
            const sig = await sendSol(TREASURY_WALLET, treasuryCut - TX_FEE_LAMPORTS);
            record.actions.push({ treasuryTransferSol: (treasuryCut - TX_FEE_LAMPORTS) / LAMPORTS_PER_SOL, signature: sig });
            community = distributable - treasuryCut;
          } catch (e) { record.actions.push("treasury transfer failed: " + e.message); community = 0; }
        } else { record.actions.push("treasury transfer skipped: pool key missing"); community = 0; }
      }
      if (community > 0) {
        const rewardsPart = Math.floor(community * 0.7);          // 35% of total fees
        const buybackPart = community - rewardsPart + state.pendingBuybackLamports; // 15% of total fees
        state.pendingBuybackLamports = 0;

        if (!ENABLE_BUYBACKS) {
          state.pendingBuybackLamports = buybackPart;
          record.actions.push("buybacks disabled (ENABLE_BUYBACKS is not true); buyback share held in the pool");
        } else if (buybackPart > 2 * TX_FEE_LAMPORTS) {
          try {
            const r = await jupiterBuyback(buybackPart - TX_FEE_LAMPORTS);
            state.buybacks.unshift({ amountSol: (buybackPart - TX_FEE_LAMPORTS) / LAMPORTS_PER_SOL, signature: r.signature, time: Date.now() });
            state.buybacks = state.buybacks.slice(0, 50);
            record.actions.push({ buybackSol: (buybackPart - TX_FEE_LAMPORTS) / LAMPORTS_PER_SOL, signature: r.signature });
          } catch (e) {
            state.pendingBuybackLamports = buybackPart;
            record.actions.push("buyback deferred: " + e.message);
          }
        } else state.pendingBuybackLamports = buybackPart;

        const rewardsToCredit = rewardsPart + state.pendingRewardsLamports;
        state.pendingRewardsLamports = 0;
        if (rewardsToCredit > 0 && ranked.length) {
          const totalScore = ranked.reduce((s, r) => s + r.score, 0);
          if (totalScore > 0) {
            let allocated = 0;
            ranked.forEach((r, i) => {
              const share = i === ranked.length - 1 ? rewardsToCredit - allocated : Math.floor(rewardsToCredit * r.score / totalScore);
              allocated += share;
              state.claims[r.wallet] = (state.claims[r.wallet] || 0) + share;
              if (share > 0) { if (!state.credited) state.credited = {}; state.credited[r.wallet] = true; }
            });
            record.actions.push({ creditedRewardsSol: rewardsToCredit / LAMPORTS_PER_SOL, wallets: ranked.length });
          }
        } else if (rewardsToCredit > 0) {
          state.pendingRewardsLamports = rewardsToCredit;
          record.actions.push("no eligible Top 10 wallets yet; rewards stay reserved in the pool for a later cycle");
        }
      }
    } else {
      record.actions.push("below " + MIN_PAYOUT_SOL + " SOL minimum; rolled over");
    }
    state.lastCycleAt = now;
  } catch (e) {
    record.actions.push("cycle error: " + e.message);
  } finally {
    state.cycles.unshift(record);
    state.cycles = state.cycles.slice(0, 100);
    saveState();
    cycleRunning = false;
    console.log("[cycle]", JSON.stringify(record));
  }
}

function nextCycleAt() { return Math.ceil((Date.now() + 1) / CYCLE_MS) * CYCLE_MS; }
function schedule() {
  const wait = nextCycleAt() - Date.now();
  setTimeout(async () => { await runCycle(); schedule(); }, wait + 5000);
}

// ------------------------------------------------------------------ claims
const claimLocks = new Set();
function parseClaimMessage(message) {
  const lines = String(message || "").split("\n");
  if (lines[0] !== "Mneme rewards claim") return null;
  const get = (k) => { const l = lines.find((x) => x.startsWith(k + ": ")); return l ? l.slice(k.length + 2).trim() : ""; };
  return { wallet: get("wallet"), timestamp: Number(get("timestamp")), nonce: get("nonce") };
}

async function handleClaim(body) {
  const wallet = String(body.wallet || "");
  const message = String(body.message || "");
  const signature = String(body.signature || "");
  let pk;
  try { pk = new PublicKey(wallet); } catch { return { status: 400, body: { ok: false, error: "Invalid wallet address." } }; }
  const parsed = parseClaimMessage(message);
  if (!parsed || parsed.wallet !== wallet || !parsed.nonce) return { status: 400, body: { ok: false, error: "Invalid claim message." } };
  const now = Date.now();
  if (!parsed.timestamp || Math.abs(now - parsed.timestamp) > CLAIM_MAX_AGE_MS) return { status: 400, body: { ok: false, error: "Claim message expired. Try again." } };
  Object.keys(state.usedNonces).forEach((n) => { if (now - state.usedNonces[n] > CLAIM_MAX_AGE_MS * 2) delete state.usedNonces[n]; });
  if (state.usedNonces[parsed.nonce]) return { status: 409, body: { ok: false, error: "This claim was already submitted." } };
  let sigOk = false;
  try { sigOk = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(signature), pk.toBytes()); } catch { sigOk = false; }
  if (!sigOk) return { status: 401, body: { ok: false, error: "Signature verification failed." } };

  // Only wallets credited by a Top 10 snapshot, with a positive claimable balance, and never excluded wallets.
  if (EXCLUDED.has(wallet)) return { status: 403, body: { ok: false, error: "This wallet is excluded from rewards." } };
  const credited = !!(state.credited && state.credited[wallet]);
  const amount = Math.floor(state.claims[wallet] || 0);
  if (!credited || !(amount > 0)) return { status: 403, body: { ok: false, error: "Not eligible. Only Top 10 wallets credited at an accounting cycle can claim." } };
  if (!poolKeypair && !DRY_RUN) return { status: 503, body: { ok: false, error: "Payouts are not enabled on the rewards service yet." } };

  // Atomic in-flight lock: taken synchronously before the first await, so simultaneous requests cannot both pay.
  if (claimLocks.has(wallet)) return { status: 409, body: { ok: false, error: "A claim for this wallet is already in progress." } };
  claimLocks.add(wallet);
  state.usedNonces[parsed.nonce] = now;
  state.claims[wallet] = 0; // lock the balance while the transfer is sent
  saveState();
  try {
    if (!DRY_RUN) {
      const balance = await connection.getBalance(poolPublicKey, "confirmed");
      if (balance - amount < RENT_RESERVE_LAMPORTS / 2) throw new Error("Pool balance too low for this payout right now.");
    }
    const sig = await sendSol(wallet, amount);
    delete state.claims[wallet];
    state.payouts.unshift({ wallet, amountSol: amount / LAMPORTS_PER_SOL, signature: sig, time: Date.now() });
    state.payouts = state.payouts.slice(0, 100);
    saveState();
    return { status: 200, body: { ok: true, amountSol: amount / LAMPORTS_PER_SOL, signature: sig } };
  } catch (e) {
    state.claims[wallet] = (state.claims[wallet] || 0) + amount; // restore on failure
    saveState();
    return { status: 502, body: { ok: false, error: "Payout failed: " + e.message } };
  } finally { claimLocks.delete(wallet); }
}

// ------------------------------------------------------------------ HTTP API
function cors(res, origin) {
  const allowed = CORS_ORIGIN.split(",").map((s) => s.trim());
  res.setHeader("Access-Control-Allow-Origin", allowed.includes("*") ? "*" : (allowed.includes(origin) ? origin : allowed[0]));
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}
function json(res, status, body) { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); }

async function treasuryPayload(wallet) {
  const balance = await connection.getBalance(poolPublicKey, "confirmed").catch(() => null);
  const now = Date.now();
  const out = {
    poolWallet: poolPublicKey.toBase58(),
    poolBalanceSol: balance == null ? null : balance / LAMPORTS_PER_SOL,
    reservedClaimsSol: reservedClaims() / LAMPORTS_PER_SOL,
    nextCycleAt: nextCycleAt(),
    minPayoutSol: MIN_PAYOUT_SOL,
    split: { treasuryPct: 50, rewardsPoolPct: 35, buybackPct: 15 },
    tokenMint: TOKEN_MINT || null,
    leaderboard: state.leaderboard.map((r) => ({ rank: r.rank, wallet: r.wallet, balance: r.balance, multiplier: r.multiplier, score: r.score })),
    payouts: state.payouts.slice(0, 20),
    buybacks: state.buybacks.slice(0, 20),
    lastCycleAt: state.lastCycleAt || null
  };
  if (wallet) {
    try {
      new PublicKey(wallet);
      const idx = state.leaderboard.findIndex((r) => r.wallet === wallet);
      const row = idx >= 0 ? state.leaderboard[idx] : null;
      const hold = state.holds[wallet];
      out.wallet = {
        address: wallet,
        rank: row ? row.rank : null,
        balance: row ? row.balance : null,
        multiplier: multiplierFor(wallet, now),
        heldHours: hold ? (now - hold.since) / 3600000 : 0,
        active: !!state.active[wallet],
        claimableSol: (state.claims[wallet] || 0) / LAMPORTS_PER_SOL,
        eligible: !EXCLUDED.has(wallet) && !!(state.credited && state.credited[wallet]) && (state.claims[wallet] || 0) > 0
      };
    } catch { out.wallet = null; }
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  cors(res, req.headers.origin || "");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/api/treasury") return json(res, 200, await treasuryPayload(url.searchParams.get("wallet")));
    if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true });
    if (req.method === "POST" && url.pathname === "/api/claim") {
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (raw.length > 10000) break; }
      let body = {};
      try { body = JSON.parse(raw || "{}"); } catch { return json(res, 400, { ok: false, error: "Invalid JSON." }); }
      const r = await handleClaim(body);
      return json(res, r.status, r.body);
    }
    return json(res, 404, { ok: false, error: "Not found" });
  } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
});

server.listen(PORT, () => {
  console.log("Mneme rewards service listening on port " + PORT);
  console.log("Pool wallet: " + poolPublicKey.toBase58() + (poolKeypair ? "" : " (read-only: POOL_PRIVATE_KEY not set)"));
  console.log("Split incoming to treasury: " + SPLIT_INCOMING_TO_TREASURY);
  console.log("Buybacks enabled: " + ENABLE_BUYBACKS + (TOKEN_MINT ? "" : " (TOKEN_MINT not set)"));
  schedule();
});
