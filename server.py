#!/usr/bin/env python3
"""
Mneme local server (server.py)
-------------------------------------------------------------------------------
Serves the Mneme site on http://localhost:8080 and adds a few small API relay
routes so live features never get blocked by browser CORS rules.

Uses only the Python 3 standard library. Nothing to install.

    python3 server.py            # http://localhost:8080
    python3 server.py 8092       # another port

Routes
    GET  /api/health          -> {"ok": true}
    GET  /api/viral-trends    -> live viral memes, breaking news, pop culture,
                                 tech drama and speculation (Reddit, Google News,
                                 Hacker News). Established crypto is filtered out.
    POST /api/ipfs            -> takes a multipart form (file, name, symbol,
                                 description, twitter, telegram, website, showName),
                                 pins the logo + metadata JSON on IPFS and returns
                                 {"metadataUri": ...}. Pump.fun retired its own
                                 pump.fun/api/ipfs upload, so this uses Pinata
                                 (free account): paste your Pinata JWT in the
                                 launcher, or set MNEME_PINATA_JWT. The legacy
                                 pump.fun endpoint is still tried first.
    POST /api/pump-local      -> relays JSON to https://pumpportal.fun/api/trade-local
                                 and returns the serialized Solana transaction
                                 (application/octet-stream). Your wallet signs it.
    POST /api/rpc             -> Solana JSON-RPC relay. Uses the URL in the
                                 X-Mneme-RPC header (your Helius / QuickNode URL)
                                 or falls back to public mainnet endpoints.

The server only listens on 127.0.0.1 (your own computer). It never sees keys:
transactions are signed inside your wallet.
"""
import email
import email.policy
import json
import os
import uuid
import re
import sys
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else int(os.environ.get("MNEME_PORT", "8080"))
HOST = os.environ.get("MNEME_HOST", "127.0.0.1")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 Mneme/10"
REDDIT_UA = "macos:work.mneme.trends:v10 (local trend radar)"

IPFS_UPSTREAM = os.environ.get("MNEME_IPFS_UPSTREAM", "https://pump.fun/api/ipfs")
PINATA_UPLOAD = os.environ.get("MNEME_PINATA_UPLOAD", "https://uploads.pinata.cloud/v3/files")
PINATA_JWT = os.environ.get("MNEME_PINATA_JWT", "")
IPFS_GATEWAY = "https://ipfs.io/ipfs/"
PUMP_UPSTREAM = os.environ.get("MNEME_PUMP_UPSTREAM", "https://pumpportal.fun/api/trade-local")
PUBLIC_RPCS = [
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com",
    "https://solana.publicnode.com",
]
MAX_BODY = 8 * 1024 * 1024

# ----------------------------------------------------------------------------- helpers

def http(url, data=None, headers=None, method=None, timeout=15):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, data=data, headers=h, method=method or ("POST" if data is not None else "GET"))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.headers.get("Content-Type", ""), r.read()


def get_json(url, headers=None, timeout=12):
    _, _, body = http(url, headers=headers, timeout=timeout)
    return json.loads(body.decode("utf-8", "replace"))


# Established coins are not "upcoming". Anything mainly about them is dropped.
CRYPTO_BLUECHIPS = re.compile(
    r"\b(bitcoin|btc|ethereum|ether|eth|solana|sol|tether|usdt|usdc|xrp|ripple|bnb|binance coin|cardano|ada|dogecoin|doge|"
    r"tron|trx|toncoin|polkadot|litecoin|ltc|avalanche|avax|chainlink|shiba inu|shib|stablecoins?|crypto ?currenc(y|ies)|"
    r"crypto|cryptos|coinbase|binance|blockchain|altcoins?|memecoins?|etf inflows?|defi|nft|web3)\b",
    re.I,
)
SPECULATION = re.compile(
    r"\b(rumou?rs?|rumou?red|reportedly|could be|may be|might|expected to|set to|considering|in talks|leak(ed|s)?|speculat\w*|"
    r"allegedly|denies|fired|firing|resign\w*|step down|ousted|on the verge|insiders? say|sources say|tipped|teas(e|es|ed|ing)|"
    r"hints?|planning to|weighs?|eyes|about to|could face|faces? calls|will .* \?|why is|what happened)\b",
    re.I,
)
DULL = re.compile(r"\b(weather|forecast|snow ?fall|snow totals|blizzard|rain records?|winter storm|box scores?|play-by-play|lottery results|stock futures)\b", re.I)
NSFW = re.compile(r"\b(nsfw|porn|nude|onlyfans|sex|rape|murder(ed)?|kill(s|ed|ing)?|dies|died|dead|death|deaths|suicide|shooting|massacre|bomb(s|ing)?|terror\w*|hostages?|stabb\w*|funeral|obituary|crash victims)\b", re.I)


def clean_title(t):
    t = unescape(re.sub(r"\s+", " ", str(t or ""))).strip()
    t = re.sub(r"\s+-\s+[^-]{2,40}$", "", t)  # Google News " - Publisher"
    return t[:180]


def reddit(sub, listing, kind, limit=14):
    out = []
    for host in ("https://www.reddit.com", "https://old.reddit.com"):
        try:
            j = get_json(f"{host}/r/{sub}/{listing}.json?limit={limit}&raw_json=1", headers={"User-Agent": REDDIT_UA, "Accept": "application/json"})
            for c in j.get("data", {}).get("children", []):
                d = c.get("data", {})
                if d.get("over_18") or d.get("stickied"):
                    continue
                title = clean_title(d.get("title"))
                if not title:
                    continue
                img = d.get("thumbnail") if str(d.get("thumbnail", "")).startswith("http") else None
                ups = int(d.get("ups") or 0)
                age_h = max(0.25, (time.time() - float(d.get("created_utc") or time.time())) / 3600)
                out.append({
                    "source": "Reddit r/" + sub, "kind": kind, "topic": title,
                    "url": "https://www.reddit.com" + d.get("permalink", ""),
                    "metric": f"{ups:,} upvotes · {int(d.get('num_comments') or 0):,} comments · {age_h:.0f}h old",
                    "heat": ups / age_h, "velocity": round(ups / age_h, 1), "image": img,
                })
            if out:
                return out
        except Exception:
            continue
    return out


def google_news():
    out = []
    try:
        _, _, body = http("https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en", timeout=12)
        root = ET.fromstring(body)
        for i, item in enumerate(root.iter("item")):
            title = clean_title(item.findtext("title"))
            if not title:
                continue
            out.append({"source": "Google News", "kind": "news", "topic": title, "url": item.findtext("link") or "",
                        "metric": "Top story #" + str(i + 1), "heat": 4000 - i * 120, "velocity": None, "image": None})
            if len(out) >= 14:
                break
    except Exception:
        pass
    return out


def _age_hours(pub):
    try:
        from email.utils import parsedate_to_datetime
        return max(0.25, (time.time() - parsedate_to_datetime(pub).timestamp()) / 3600)
    except Exception:
        return None


def know_your_meme():
    """Know Your Meme newsfeed: memes going viral right now."""
    out = []
    try:
        _, _, body = http("https://knowyourmeme.com/newsfeed.rss", timeout=12)
        root = ET.fromstring(body)
        for i, item in enumerate(root.iter("item")):
            title = clean_title(item.findtext("title"))
            age = _age_hours(item.findtext("pubDate") or "")
            if not title or (age is not None and age > 24 * 10):
                continue
            img = None
            m = re.search(r'<img[^>]+src="([^"]+)"', item.findtext("description") or "")
            if m:
                img = m.group(1)
            out.append({"source": "Know Your Meme", "kind": "meme", "topic": title, "url": item.findtext("link") or "",
                        "metric": "Viral now" + (f" · {age:.0f}h ago" if age is not None else ""),
                        "heat": 3600 - i * 90 + (200 if age is not None and age < 48 else 0), "velocity": None, "image": img})
            if len(out) >= 14:
                break
    except Exception:
        pass
    return out


def google_trends():
    """Google Trends 'trending now' (search spikes, not all-time volume)."""
    out = []
    ns = {"ht": "https://trends.google.com/trending/rss"}
    try:
        _, _, body = http("https://trends.google.com/trending/rss?geo=US", timeout=12)
        root = ET.fromstring(body)
        for i, item in enumerate(root.iter("item")):
            term = clean_title(item.findtext("title"))
            traffic = (item.findtext("ht:approx_traffic", namespaces=ns) or "").strip()
            news = item.find("ht:news_item", ns)
            headline = clean_title(news.findtext("ht:news_item_title", namespaces=ns)) if news is not None else ""
            url = (news.findtext("ht:news_item_url", namespaces=ns) if news is not None else "") or ("https://trends.google.com/trends/explore?geo=US&q=" + urllib.request.quote(term))
            if not term:
                continue
            n = int(re.sub(r"[^0-9]", "", traffic) or 0)
            out.append({"source": "Google Trends", "kind": "pop", "topic": term[:1].upper() + term[1:], "context": headline, "url": url,
                        "metric": f"Search spike · {traffic or 'rising'} searches", "heat": 2500 + min(n, 200000) / 100 - i * 40,
                        "velocity": None, "image": item.findtext("ht:picture", namespaces=ns)})
            if len(out) >= 16:
                break
    except Exception:
        pass
    return out


def hacker_news():
    out = []
    try:
        j = get_json("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=12")
        for h in j.get("hits", []):
            title = clean_title(h.get("title"))
            if not title:
                continue
            pts = int(h.get("points") or 0)
            age_h = max(0.25, (time.time() - int(h.get("created_at_i") or time.time())) / 3600)
            out.append({"source": "Hacker News", "kind": "tech", "topic": title,
                        "url": h.get("url") or ("https://news.ycombinator.com/item?id=" + str(h.get("objectID"))),
                        "metric": f"{pts} points · {int(h.get('num_comments') or 0)} comments · {age_h:.0f}h old",
                        "heat": pts / age_h * 3, "velocity": round(pts / age_h, 1), "image": None})
    except Exception:
        pass
    return out


SOURCES = [
    lambda: reddit("memes", "rising", "meme"),
    lambda: reddit("worldnews", "hot", "news"),
    lambda: reddit("popculturechat", "hot", "pop"),
    lambda: reddit("OutOfTheLoop", "hot", "speculation"),
    lambda: reddit("technology", "hot", "tech"),
    know_your_meme,
    google_trends,
    google_news,
    hacker_news,
]
LABELS = {"meme": "Viral Meme", "news": "Breaking News", "pop": "Pop Culture", "speculation": "Speculation", "tech": "Tech Drama"}

# ---------------------------------------------------------------- market data relay
# GeckoTerminal / CoinGecko / DexScreener reads for the multi-chain Markets page.
# Cached per URL (60 s), with stale data served if the upstream rate-limits, so the
# browser never sees CORS-less 429 errors and the APIs are called far less often.
MARKET_HOSTS = ("api.geckoterminal.com", "api.coingecko.com", "api.dexscreener.com")
_market_cache = {}
_market_lock = threading.Lock()


def market_get(url):
    from urllib.parse import urlparse
    u = urlparse(url)
    if u.scheme != "https" or u.hostname not in MARKET_HOSTS:
        return {"__error": "host not allowed"}
    now = time.time()
    with _market_lock:
        hit = _market_cache.get(url)
    if hit and now - hit[0] < 60:
        return hit[1]
    try:
        data = get_json(url, headers={"Accept": "application/json"}, timeout=12)
        with _market_lock:
            _market_cache[url] = (now, data)
            if len(_market_cache) > 300:
                for k in sorted(_market_cache, key=lambda k: _market_cache[k][0])[:100]:
                    _market_cache.pop(k, None)
        return data
    except Exception as e:
        if hit:
            return hit[1]
        return {"__error": str(e)[:200]}


_trend_cache = {"at": 0, "data": None}
_trend_lock = threading.Lock()


def viral_trends(force=False):
    with _trend_lock:
        if not force and _trend_cache["data"] and time.time() - _trend_cache["at"] < 300:
            return _trend_cache["data"]
    with ThreadPoolExecutor(max_workers=len(SOURCES)) as ex:
        results = list(ex.map(lambda f: f(), SOURCES))
    items, seen, counts = [], set(), {}
    for group in results:
        for it in group:
            t = it["topic"]
            key = re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()[:70]
            if not key or key in seen:
                continue
            if CRYPTO_BLUECHIPS.search(t) or NSFW.search(t) or DULL.search(t) or DULL.search(it.get("context") or ""):
                continue
            if re.search(r"[^\x00-\u024F\u2000-\u206F]", t):  # keep Latin-script topics
                continue
            seen.add(key)
            if it["kind"] != "meme" and SPECULATION.search(t):
                it["kind"] = "speculation"
            it["label"] = LABELS.get(it["kind"], "Breaking News")
            items.append(it)
            counts[it["source"]] = counts.get(it["source"], 0) + 1
    # rank: newer/faster first, and interleave sources so one feed never floods the radar
    by_src = {}
    for it in sorted(items, key=lambda x: -(x.get("heat") or 0)):
        by_src.setdefault(it["source"], []).append(it)
    order = ["Know Your Meme", "Reddit r/memes", "Google Trends", "Reddit r/OutOfTheLoop", "Google News", "Reddit r/popculturechat", "Reddit r/worldnews", "Hacker News", "Reddit r/technology"]
    mixed = []
    while any(by_src.values()):
        for src in order + [k for k in by_src if k not in order]:
            if by_src.get(src):
                mixed.append(by_src[src].pop(0))
    items = mixed
    data = {"ok": bool(items), "items": items, "sources": counts, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "filtered": "established crypto removed"}
    with _trend_lock:
        if items:
            _trend_cache.update(at=time.time(), data=data)
    return data


# ----------------------------------------------------------------------------- IPFS (token metadata)

def parse_multipart(body, ctype):
    """Parse multipart/form-data with the stdlib email parser. Returns {name: (filename, ctype, bytes)}."""
    msg = email.message_from_bytes(b"Content-Type: " + ctype.encode() + b"\r\nMIME-Version: 1.0\r\n\r\n" + body, policy=email.policy.HTTP)
    out = {}
    if not msg.is_multipart():
        return out
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if not name:
            continue
        out[name] = (part.get_filename(), part.get_content_type(), part.get_payload(decode=True) or b"")
    return out


def encode_multipart(fields, files):
    boundary = "----mneme" + uuid.uuid4().hex
    chunks = []
    for k, v in fields.items():
        chunks.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, (fname, ctype, data) in files.items():
        chunks.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{fname}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), "multipart/form-data; boundary=" + boundary


def pinata_pin(jwt, fname, ctype, data):
    body, bctype = encode_multipart({"network": "public", "name": fname}, {"file": (fname, ctype, data)})
    _, _, resp = http(PINATA_UPLOAD, data=body, headers={"Content-Type": bctype, "Authorization": "Bearer " + jwt}, timeout=60)
    j = json.loads(resp.decode() or "{}")
    cid = (j.get("data") or {}).get("cid") or j.get("IpfsHash")
    if not cid:
        raise RuntimeError("Pinata returned no CID")
    return cid


def ipfs_upload(body, ctype, jwt):
    form = parse_multipart(body, ctype)
    if "file" not in form or not form["file"][2]:
        return 400, {"ok": False, "error": "Missing logo file"}
    val = lambda k: (form.get(k, (None, None, b""))[2] or b"").decode("utf-8", "replace").strip()
    name, symbol = val("name")[:32], val("symbol")[:10]
    if not name or not symbol:
        return 400, {"ok": False, "error": "Name and ticker are required"}
    # 1) legacy pump.fun endpoint (retired, but try in case it comes back)
    try:
        status, rtype, data = http(IPFS_UPSTREAM, data=body, headers={"Content-Type": ctype, "Accept": "application/json", "Origin": "https://pump.fun", "Referer": "https://pump.fun/create"}, timeout=30)
        j = json.loads(data.decode() or "{}")
        if j.get("metadataUri"):
            j["via"] = "pump.fun"
            return 200, j
    except Exception:
        pass
    # 2) Pinata (free account JWT)
    if not jwt:
        return 428, {"ok": False, "code": "NEED_PINATA", "error": "Pump.fun no longer hosts token metadata. Add a free Pinata JWT (app.pinata.cloud > API Keys) in the launcher so Mneme can pin your logo and metadata on IPFS."}
    try:
        fname, ftype, fdata = form["file"]
        img_cid = pinata_pin(jwt, fname or (symbol.lower() + ".png"), ftype or "image/png", fdata)
        image = IPFS_GATEWAY + img_cid
        meta = {"name": name, "symbol": symbol, "description": val("description")[:1000], "image": image, "showName": val("showName") != "false", "createdOn": "https://mneme.work"}
        for k in ("twitter", "telegram", "website"):
            if val(k):
                meta[k] = val(k)
        meta_cid = pinata_pin(jwt, symbol.lower() + "-metadata.json", "application/json", json.dumps(meta).encode())
        return 200, {"ok": True, "metadataUri": IPFS_GATEWAY + meta_cid, "metadata": meta, "via": "pinata"}
    except urllib.error.HTTPError as e:
        return 502, {"ok": False, "error": f"Pinata upload failed (HTTP {e.code}). Check your Pinata JWT.", "detail": e.read()[:300].decode("utf-8", "replace")}
    except Exception as e:
        return 502, {"ok": False, "error": "IPFS upload failed: " + str(e)}


# ----------------------------------------------------------------------------- handler

class Handler(SimpleHTTPRequestHandler):
    server_version = "MnemeLocal/11"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):  # quieter terminal
        if "/api/" in (self.path or "") or (args and str(args[1]) not in ("200", "304")):
            sys.stderr.write("  %s %s\n" % (self.command, fmt % args))

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
            if self.path.split("?")[0].endswith(".mp4"):
                self.send_header("Accept-Ranges", "bytes")
        super().end_headers()

    def _send(self, status, body, ctype="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("Request too large (max 8 MB)")
        return self.rfile.read(n) if n > 0 else b""

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/health":
            return self._send(200, {"ok": True, "server": "mneme", "version": 11, "pinata": bool(os.environ.get("MNEME_PINATA_JWT"))})
        if path == "/api/market":
            from urllib.parse import urlparse, parse_qs
            target = (parse_qs(urlparse(self.path).query).get("u") or [""])[0]
            return self._send(200, market_get(target))
        if path == "/api/viral-trends":
            try:
                return self._send(200, viral_trends(force="force=1" in self.path))
            except Exception as e:
                return self._send(502, {"ok": False, "error": str(e)})
        if path.startswith("/api/"):
            return self._send(404, {"ok": False, "error": "Unknown route"})
        if self.headers.get("Range") and self._send_range(path):
            return None
        return super().do_GET()

    def _send_range(self, path):
        """Byte-range responses (HTTP 206) so the promo video streams and seeks smoothly."""
        m = re.match(r"bytes=(\d*)-(\d*)$", (self.headers.get("Range") or "").strip())
        if not m:
            return False
        fpath = self.translate_path(path)
        if not os.path.isfile(fpath):
            return False
        size = os.path.getsize(fpath)
        start_s, end_s = m.groups()
        if start_s == "" and end_s == "":
            return False
        if start_s == "":
            start = max(0, size - int(end_s)); end = size - 1
        else:
            start = int(start_s); end = int(end_s) if end_s else size - 1
        end = min(end, size - 1)
        if start > end or start >= size:
            self.send_response(416)
            self.send_header("Content-Range", "bytes */%d" % size)
            self.end_headers()
            return True
        length = end - start + 1
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(fpath))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.send_header("Content-Length", str(length))
        self.end_headers()
        with open(fpath, "rb") as fh:
            fh.seek(start)
            left = length
            while left > 0:
                chunk = fh.read(min(65536, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break
                left -= len(chunk)
        return True

    def do_POST(self):
        path = self.path.split("?")[0]
        try:
            body = self._body()
        except ValueError as e:
            return self._send(413, {"ok": False, "error": str(e)})
        if path == "/api/ipfs":
            status, out = ipfs_upload(body, self.headers.get("Content-Type", ""), (self.headers.get("X-Pinata-JWT") or "").strip() or PINATA_JWT)
            return self._send(status, out)
        if path == "/api/pump-local":
            try:
                json.loads(body.decode() or "{}")
            except Exception:
                return self._send(400, {"ok": False, "error": "Body must be JSON"})
            return self._relay(PUMP_UPSTREAM, body, "application/json", timeout=30)
        if path == "/api/rpc":
            return self._rpc(body)
        return self._send(404, {"ok": False, "error": "Unknown route"})

    def _relay(self, url, body, ctype, timeout=30, accept="*/*"):
        try:
            status, rtype, data = http(url, data=body, headers={"Content-Type": ctype, "Accept": accept, "Origin": "https://pump.fun", "Referer": "https://pump.fun/"}, timeout=timeout)
            return self._send(status, data, rtype or "application/octet-stream")
        except urllib.error.HTTPError as e:
            detail = e.read()[:600].decode("utf-8", "replace")
            return self._send(e.code, {"ok": False, "error": f"Upstream HTTP {e.code}", "detail": detail})
        except Exception as e:
            return self._send(502, {"ok": False, "error": "Upstream unreachable: " + str(e)})

    def _rpc(self, body):
        custom = (self.headers.get("X-Mneme-RPC") or "").strip()
        urls = []
        if custom:
            if not custom.startswith("https://"):
                return self._send(400, {"ok": False, "error": "Custom RPC URL must start with https://"})
            urls.append(custom)
        urls += PUBLIC_RPCS
        last = None
        for u in urls:
            try:
                status, rtype, data = http(u, data=body, headers={"Content-Type": "application/json"}, timeout=12)
                j = json.loads(data.decode() or "{}")
                if isinstance(j, dict) and j.get("error") and u != urls[-1]:
                    last = j.get("error")
                    continue
                return self._send(200, data, "application/json")
            except Exception as e:
                last = str(e)
        return self._send(502, {"jsonrpc": "2.0", "id": 1, "error": {"code": -32000, "message": "No Solana RPC answered: " + str(last)}})


def main():
    try:
        srv = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError:
        print(f"Port {PORT} is already in use. Mneme may already be running: open http://localhost:{PORT}")
        print("Or start it on another port:  python3 server.py 8081")
        sys.exit(1)
    srv.daemon_threads = True
    print(f"Mneme is running at http://localhost:{PORT}")
    print("Open that address in Chrome or Brave (where Phantom or Solflare is installed).")
    print("Leave this window open while you use Mneme. Press Ctrl+C or close it to stop.")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
