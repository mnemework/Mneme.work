# Mneme rewards service

Backend for the Treasury tab on mneme.work. It accounts the public Rewards Pool wallet
`7Z4JRAyDy7E1MXjRUrAGjU2zanTiXQxjbGnUmkJBRMhE` every 15 minutes, credits the Top 10 wallets,
runs Jupiter buybacks, and pays claims signed by the holder's own wallet.

## Setup (3 steps)

1. `npm install`
2. Copy `.env.example` to `.env` and fill in `POOL_PRIVATE_KEY`, `RPC_URL`, and `TOKEN_MINT` once the token is live.
3. `npm start`

Then set `rewardsApiUrl` (and `tokenMint`) in `MNEME_CONFIG` inside `solana-adapter.js` to the public URL of this service.

## Split modes

- `SPLIT_INCOMING_TO_TREASURY=false` (default): mneme.work sends 50% of each SOL platform fee to the Protocol Treasury
  and 50% to the Rewards Pool in the same transaction. The pool therefore holds the community half, and each cycle
  allocates 70% of new distributable SOL to Top 10 claims (35% of total fees) and 30% to buybacks (15% of total fees).
- `SPLIT_INCOMING_TO_TREASURY=true`: use this when full fees, such as Pump.fun creator fees, are swept into the pool wallet.
  Each cycle first sends 50% to `TREASURY_WALLET`, then splits the rest 70 / 30.

A cycle distributes only when new distributable SOL (pool balance minus unclaimed credits, reserved buybacks and a
0.02 SOL reserve) is at least `MIN_PAYOUT_SOL` (0.2). Otherwise it rolls over.

## Automatic Pump.fun creator-fee claim (optional)

Launch the Mneme coin from your separate creator wallet, not from the Rewards Pool wallet. Then the public pool
`7Z4JRAyDy7E1MXjRUrAGjU2zanTiXQxjbGnUmkJBRMhE` only receives SOL and only sends it out for Top 10 claims and buybacks.

Set on the server (Railway Variables):

- `AUTO_CLAIM_CREATOR_FEES=true`
- `CREATOR_PRIVATE_KEY=` the private key of the creator wallet (base58 or JSON byte array). Server only.
- `CREATOR_CLAIM_PRIORITY_FEE=0.0001` (optional, SOL)

At the start of every 15-minute cycle, before the pool balance is read, the service:

1. Asks PumpPortal's local transaction API (`https://pumpportal.fun/api/trade-local`) for a `collectCreatorFee`
   transaction for the creator wallet. That one transaction claims both the bonding-curve creator vault and the
   PumpSwap creator vault, so no `pool` or `mint` is needed.
2. Records the creator wallet balance, signs the transaction locally with the creator key, and confirms it.
3. Measures how much SOL the claim actually added. If nothing was claimed, the amount is 0.001 SOL or less, or
   PumpPortal / the simulation reports nothing to claim, it logs a note and continues the cycle.
4. Sends exactly 50% of that newly claimed amount from the creator wallet into the Rewards Pool wallet.
   SOL that was already in the creator wallet is never included, and the creator wallet always keeps at least 0.02 SOL.
   If the forward cannot be sent, that 50% share stays pending and is retried next cycle, still capped the same way.

With `SPLIT_INCOMING_TO_TREASURY=false`, the forwarded half is then split in the same cycle: 70% to Top 10 claims
(35% of total fees) and 30% to buybacks (15% of total fees). Example: 2 SOL of creator fees claimed leaves 1 SOL in the
creator wallet and forwards 1 SOL to the pool, which becomes 0.70 SOL for Top 10 claims and 0.30 SOL for buybacks.

The creator wallet address and both private keys are never returned by `/api/treasury`. The creator wallet is excluded
from the Top 10.

## Scoring

Top 10 community wallets ranked by `Token Balance x Multiplier`:

- 1x holds the Mneme token
- 2x held 24h+ without selling (a balance decrease restarts the streak)
- 3x active on mneme.work (signed a transaction that paid a Mneme platform fee)
- 4x held 24h+ without selling and active on mneme.work

LP pools, program-owned accounts, Pump.fun programs, the burn address, the pool, the treasury and `EXCLUDED_WALLETS` are excluded.

## API

- `GET /api/treasury` or `GET /api/treasury?wallet=<pubkey>`
- `POST /api/claim` with `{ wallet, message, signature }`. The message is
  `Mneme rewards claim\nwallet: <pubkey>\ntimestamp: <ms>\nnonce: <hex>`, signed with `signMessage`.
  The timestamp must be within 5 minutes and each nonce is accepted once.

`state.json` stores credits, hold streaks and payout history. Back it up with the server. Keep `.env` private.

## Enable buybacks

1. Set `TOKEN_MINT` to the Mneme token CA.
2. Set `POOL_PRIVATE_KEY` to the private key of the Rewards Pool wallet.
3. Set `ENABLE_BUYBACKS=true`.
4. Restart the service (`npm start`).

Each 15-minute cycle then swaps the 15% buyback share of new pool SOL into the Mneme token through the Jupiter Quote and Swap API,
and records the confirmed transaction signature, which the Treasury tab links to Solscan. If a buyback fails, the share stays
reserved and is retried next cycle. While `ENABLE_BUYBACKS` is false, that share is held in the pool and never paid out elsewhere.

## Who can claim

Only wallets credited by a Top 10 snapshot, with claimable SOL above zero. Excluded wallets, other wallets, forged signatures,
expired messages and replayed claims are rejected and receive 0 SOL. Simultaneous claims for the same wallet pay out once.
