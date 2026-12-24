# Mneme — mneme.work (v10)

Site for **Mneme**: persistent AI agents (assistants) that remember your rules and act on them. Mneme works with Rugchecks, live markets with charts, new launches, upcoming trends, an on-site Pump.fun launcher, a Portfolio page, and trades that **your own wallet signs**. Everything shown comes from live public data. No balances are made up and nothing is pretend.

## Run it

Double-click **Start Mneme.command** on a Mac. It starts the small local server (`server.py`, Python standard library only) on http://localhost:8080 and opens your browser. Or run:

    python3 server.py 8080

Open it in Chrome or Brave, where Phantom or Solflare is installed. Wallet extensions don't run on `file://` pages.

The site still works from any static host (for example `python3 -m http.server`). Without `server.py`, trends fall back to browser-friendly feeds and the on-site launcher asks you to start Mneme with the server.

## server.py routes

- `GET /api/health`: lets the site detect the server.
- `GET /api/viral-trends`: viral memes, breaking news, pop culture, tech drama and speculation from Know Your Meme, Google Trends, Google News, Reddit (r/memes, worldnews, popculturechat, OutOfTheLoop, technology) and Hacker News. Crypto blue chips are filtered out. Cached for 5 minutes.
- `POST /api/ipfs`: pins the token logo and metadata to IPFS for Pump.fun. Pump.fun retired its public upload endpoint, so this uses your own free **Pinata** key (paste the JWT once in the launcher; it stays in your browser).
- `POST /api/pump-local`: relays to PumpPortal `trade-local`, which builds the unsigned create transaction.
- `POST /api/rpc`: Solana JSON-RPC relay (uses your Custom RPC URL when set).

## On-site Pump.fun launch

CA Analyzer & Coin Launcher -> fill in name, ticker, description, socials, logo and an optional **Initial dev buy (SOL)** -> **Launch Token on Solana (Pump.fun)**. Steps: Uploading metadata -> Building transaction -> Approve in wallet -> Live on Pump.fun (with pump.fun/coin/<mint> and Solscan links). A fresh mint key is created in your browser; your Phantom/Solflare wallet approves and pays the network fee (about 0.02 SOL plus any dev buy). Mneme never holds your keys.

## Files

- `index.html`: landing page, header (Home · How it works · Markets · Portfolio · My agents · **+ Launch agent** · CA box · wallet), and the app shell.
- `styles.css`: white scientific theme (#ffffff / #f7f8fc, #0b0d14 text, purple #6d28d9 and cyan #0891b2 accents).
- `server.py` / `Start Mneme.command`: local server and launcher.
- `solana-adapter.js`: wallet connection (Phantom, Solflare, MetaMask/EVM, local session), real SOL/SPL balances with DexScreener prices, Custom RPC, Jupiter quote -> swap -> `signAndSendTransaction`, and the Pump.fun launch flow.
- `markets.js`, `intel.js`: live prices, DexScreener launches, Trending and New Pairs.
- `signals.js`: **MnemeRugcheck** (strict Mneme score = max(RugCheck score, concentration and bundle score); top 10 excluding pools; insider networks; look-alike wallet clusters), **MnemeTrends** (viral trend radar with memecoin concepts) and **MnemeEmblem**.
- `mind3d.js`: 3D Mneme logo on the landing page. `vault3d.js`: 3D vault in the Trading & Risk wallet HUD.
- `app.js`: routes, agents, memory, Rugcheck with bubble map, CA Analyzer & launcher, Trends radar, Markets with chart modal, Portfolio, Trading & Risk.

## What works

- **Rugcheck**: strict score (red / orange / green), bundled-token alarm, top 10 excluding LP, insiders and bundles, mint/freeze authority, LP locked, liquidity, "Why this score", and an interactive holder bubble map (LP cyan, insider/bundle red, whale orange, holder purple) with copyable addresses and a link to Bubblemaps.
- **Agents understand topics**: "look out for tech coins", "watch for AI and robotics coins", "alert me on viral political coins". The agent saves the categories to its Launch Watcher keywords and trend interests and applies them right away.
- **Launch Watcher** on 16 chains: All chains, Solana, Base, Ethereum, BNB Chain, Arbitrum, Polygon, Avalanche, Optimism, Sui, TON, Tron, PulseChain, Abstract, Sonic, Berachain.
- **Markets**: every row has a Chart button (and clicking the row opens it): DexScreener chart, or TradingView for majors, with Rugcheck and Analyze & Vamp.
- **Portfolio**: real wallet funds and every SPL token you hold, with Chart / Rugcheck / Swap, an optional Custom RPC URL, and your agents.
- **Rules never move money by themselves.** Triggered orders queue a signal that you review and sign.

Not financial advice. Mneme never holds your keys or funds.


## v12: 3D mascots and chat-first agents

- Eight 3D mascots in assets/mascots/ with true transparent backgrounds: starters Scout (Launch Hunter, hover-drone), Aegis (CA & Rugcheck Analyst, shield sentinel), Volt (Memecoin Trader, cyber-fox glider), Atlas (Portfolio Rebalancer, floating obelisk), plus Nova, Koda, Lyra and Vex, used only for Make my own. Each comes as 512px plus 320px and 160px.
- Opening any agent lands on its Chat tab. Paste a Solana CA for an inline Rugcheck card, ask for viral trends, tell it what to watch, scan launches, or ask for a swap quote ("swap 0.1 SOL to USDC"). Chat history is saved per agent in this browser.
- Quick tabs at the top: Chat, Rugcheck, Launcher, Launches, Trends, Trading, Memory.
- Make my own has a Choose mascot picker. The landing page has a "Meet your agents" strip.

## v14: fixes and new promo video

- Make my own (My agents > Launch agent > Make my own) now opens the custom agent builder instead of the home page. The #create-own route was missing from the router. Submitting the builder opens the new agent's Chat.
- In-page links such as the skip link never leave app pages. Browser Back and Forward close any open chart or dialog.
- The hero logo animation keeps its size after the window is resized on another page.
- Toasts no longer block taps and sit above the sticky chat input.
- New 16.5 second 1920x1080 promo video (assets/mneme-promo.mp4) showing Scout, Aegis, Volt and Atlas, the chat-first agent screen, multi-chain markets and live swaps, with an ambient soundtrack mastered to -14 LUFS.
