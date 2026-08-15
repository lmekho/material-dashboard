from fastapi import FastAPI, APIRouter, HTTPException, Depends, Header, Request, WebSocket, WebSocketDisconnect, UploadFile, File, Query, Response
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os, time, uuid, logging, asyncio, json, requests
from pathlib import Path
from pydantic import BaseModel, Field, EmailStr
from typing import List, Optional, Literal, Dict, Any
from datetime import datetime, timezone, timedelta
import bcrypt, jwt
import hashlib

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
JWT_SECRET = os.environ.get("JWT_SECRET", "dev_secret")
JWT_ALGO = "HS256"
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@gomeet.local")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "Admin@123")
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
STRIPE_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")

# LLM chat wrapper (used for real-time translation)
try:
    from emergentintegrations.llm.chat import LlmChat, UserMessage
    LLM_AVAILABLE = True
except Exception:
    LLM_AVAILABLE = False

CALL_RATE_PER_MIN = 120
SIGNUP_BONUS = 0  # New users start with 0 coins (they must top up to call)
MODEL_SHARE = 0.5  # 50/50 split
COINS_PER_USD = 200  # 200 coins = $1 for payouts
MIN_PAYOUT_COINS = 10000  # $50 minimum
LIVE_ENTRY_PRICE_DEFAULT = 100  # coins to enter a live broadcast
APP_NAME = "gomeet"

client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]

# ---------- Object Storage ----------
STORAGE_URL = "https://integrations.emergentagent.com/objstore/api/v1/storage"
_storage_key: Optional[str] = None

def init_storage() -> Optional[str]:
    global _storage_key
    if _storage_key:
        return _storage_key
    if not EMERGENT_LLM_KEY:
        return None
    try:
        r = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": EMERGENT_LLM_KEY}, timeout=30)
        r.raise_for_status()
        _storage_key = r.json()["storage_key"]
        return _storage_key
    except Exception as e:
        logging.error(f"Storage init failed: {e}")
        return None

def put_object(path: str, data: bytes, content_type: str) -> dict:
    key = init_storage()
    if not key:
        raise HTTPException(500, "Object storage not initialized")
    r = requests.put(
        f"{STORAGE_URL}/objects/{path}",
        headers={"X-Storage-Key": key, "Content-Type": content_type},
        data=data, timeout=120,
    )
    r.raise_for_status()
    return r.json()

def get_object(path: str) -> tuple:
    key = init_storage()
    if not key:
        raise HTTPException(500, "Object storage not initialized")
    r = requests.get(
        f"{STORAGE_URL}/objects/{path}",
        headers={"X-Storage-Key": key}, timeout=60,
    )
    r.raise_for_status()
    return r.content, r.headers.get("Content-Type", "application/octet-stream")

# ---------- WebSocket Manager (multi-replica via MongoDB change-stream fan-out) ----------
#
# In a multi-replica deployment, each replica keeps its own set of open WebSocket
# connections in memory. To deliver real-time events across replicas we push every
# outbound event into a capped `ws_events` collection and each replica tails that
# collection via a MongoDB change stream (with a polling fallback for standalone
# Mongo dev environments). On the origin replica we ALSO dispatch locally
# immediately so single-node deployments and dev without change streams keep
# working with zero latency.
#
# Presence (is_user_online / is_model_ws_connected) is likewise tracked in a
# `ws_presence` collection with per-replica reference counting so any replica can
# answer the online-status question authoritatively.
class ConnectionManager:
    def __init__(self):
        self.model_conns: Dict[str, List[WebSocket]] = {}
        self.user_conns: Dict[str, List[WebSocket]] = {}
        self.replica_id = f"rep-{uuid.uuid4().hex[:12]}"
        self._cs_task: Optional[asyncio.Task] = None
        self._poll_task: Optional[asyncio.Task] = None
        self._last_poll_ts: Optional[datetime] = None
        self._db = None  # set by start()

    # ---- lifecycle ----
    async def start(self, database):
        self._db = database
        # Best-effort: convert ws_events to a capped collection so we don't grow unbounded
        try:
            await database.create_collection("ws_events", capped=True, size=16 * 1024 * 1024, max=200000)
        except Exception:
            # already exists or another replica created it — that's fine
            pass
        try:
            await database.ws_events.create_index("ts")
        except Exception:
            pass
        try:
            await database.ws_presence.create_index([("kind", 1), ("ident", 1), ("replica", 1)], unique=True)
        except Exception:
            pass
        self._last_poll_ts = datetime.now(timezone.utc)
        self._cs_task = asyncio.create_task(self._change_stream_loop())

    async def stop(self):
        for t in (self._cs_task, self._poll_task):
            if t:
                t.cancel()
        # Clear this replica's presence rows so we don't leave stale online users
        try:
            if self._db is not None:
                await self._db.ws_presence.delete_many({"replica": self.replica_id})
        except Exception:
            pass

    # ---- change-stream tailer + polling fallback ----
    async def _change_stream_loop(self):
        assert self._db is not None
        while True:
            try:
                pipeline = [{"$match": {"operationType": "insert"}}]
                async with self._db.ws_events.watch(pipeline) as cs:
                    logger.info(f"[ws] change-stream tailer started ({self.replica_id})")
                    async for change in cs:
                        doc = change.get("fullDocument") or {}
                        if doc.get("source") == self.replica_id:
                            continue  # publisher already dispatched locally
                        try:
                            await self._dispatch_local(doc)
                        except Exception:
                            logger.exception("[ws] dispatch failed")
            except asyncio.CancelledError:
                return
            except Exception as e:
                msg = str(e)
                if "replica sets" in msg or "40573" in msg:
                    logger.warning(f"[ws] change streams unavailable — falling back to polling ({e})")
                    if not self._poll_task:
                        self._poll_task = asyncio.create_task(self._poll_loop())
                    return
                logger.exception("[ws] change-stream error, retrying in 3s")
                await asyncio.sleep(3)

    async def _poll_loop(self):
        assert self._db is not None
        logger.info(f"[ws] polling fan-out tailer started ({self.replica_id})")
        while True:
            try:
                await asyncio.sleep(0.3)
                query = {"source": {"$ne": self.replica_id}}
                if self._last_poll_ts is not None:
                    query["ts"] = {"$gt": self._last_poll_ts}
                cursor = self._db.ws_events.find(query).sort("ts", 1).limit(500)
                docs = await cursor.to_list(500)
                for doc in docs:
                    self._last_poll_ts = doc.get("ts") or self._last_poll_ts
                    try:
                        await self._dispatch_local(doc)
                    except Exception:
                        logger.exception("[ws] poll-dispatch failed")
            except asyncio.CancelledError:
                return
            except Exception:
                logger.exception("[ws] poll loop error")
                await asyncio.sleep(1)

    # ---- local delivery ----
    async def _dispatch_local(self, doc: dict):
        t = doc.get("target")
        tid = doc.get("target_id")
        ev = doc.get("event") or {}
        close_after = bool(doc.get("close_after"))
        close_code = int(doc.get("close_code") or 1000)

        async def _send_and_maybe_close(ws: WebSocket):
            try:
                await ws.send_json(ev)
            except Exception:
                pass
            if close_after:
                try:
                    await ws.close(code=close_code)
                except Exception:
                    pass

        if t == "user":
            for ws in list(self.user_conns.get(tid, [])):
                await _send_and_maybe_close(ws)
        elif t == "model":
            for ws in list(self.model_conns.get(tid, [])):
                await _send_and_maybe_close(ws)
        elif t == "users":
            for _uid, conns in list(self.user_conns.items()):
                for ws in list(conns):
                    await _send_and_maybe_close(ws)
        elif t == "models":
            for _mid, conns in list(self.model_conns.items()):
                for ws in list(conns):
                    await _send_and_maybe_close(ws)

    # ---- publish (cross-replica fan-out) ----
    async def _publish(self, target: str, target_id: Optional[str], event: dict, *, close_after: bool = False, close_code: int = 1000):
        doc = {
            "target": target,
            "target_id": target_id,
            "event": event,
            "source": self.replica_id,
            "ts": datetime.now(timezone.utc),
            "close_after": close_after,
            "close_code": close_code,
        }
        # Local dispatch first (works even before ws_events collection exists,
        # or when change streams aren't available)
        try:
            await self._dispatch_local(doc)
        except Exception:
            logger.exception("[ws] local dispatch failed")
        # Cross-replica broadcast (best-effort)
        if self._db is not None:
            try:
                await self._db.ws_events.insert_one(doc)
            except Exception:
                logger.exception("[ws] ws_events insert failed")

    # ---- connect / disconnect + presence ----
    async def connect(self, ws: WebSocket, kind: str, ident: str):
        await ws.accept()
        bucket = self.model_conns if kind == "model" else self.user_conns
        first_local_conn = not bucket.get(ident)
        bucket.setdefault(ident, []).append(ws)
        # Presence: increment this replica's ref count for (kind, ident)
        was_globally_offline = False
        if self._db is not None:
            try:
                # Determine if this is the FIRST connection cluster-wide (so we can announce)
                if kind == "user":
                    was_globally_offline = not (await self._db.ws_presence.find_one({"kind": "user", "ident": ident}))
                await self._db.ws_presence.update_one(
                    {"kind": kind, "ident": ident, "replica": self.replica_id},
                    {"$inc": {"count": 1}, "$set": {"updated_at": datetime.now(timezone.utc)}},
                    upsert=True,
                )
            except Exception:
                logger.exception("[ws] presence upsert failed")
        # Announce user_presence=True to all models the first time this user comes online cluster-wide.
        if kind == "user" and (was_globally_offline or first_local_conn):
            await self.broadcast_models({"type": "user_presence", "user_id": ident, "is_online": True})

    def disconnect(self, ws: WebSocket, kind: str, ident: str):
        bucket = self.model_conns if kind == "model" else self.user_conns
        conns = bucket.get(ident, [])
        if ws in conns:
            conns.remove(ws)
        if not conns and ident in bucket:
            del bucket[ident]
        # Presence dec + global-offline broadcast
        asyncio.create_task(self._presence_dec(kind, ident, local_gone=(not conns)))

    async def _presence_dec(self, kind: str, ident: str, local_gone: bool):
        if self._db is None:
            return
        try:
            await self._db.ws_presence.update_one(
                {"kind": kind, "ident": ident, "replica": self.replica_id},
                {"$inc": {"count": -1}, "$set": {"updated_at": datetime.now(timezone.utc)}},
            )
            # Delete zeroed / negative rows so cluster-wide presence lookup is fast
            await self._db.ws_presence.delete_many({"kind": kind, "ident": ident, "replica": self.replica_id, "count": {"$lte": 0}})
            # If nothing left cluster-wide, fire user_presence=False
            if kind == "user" and local_gone:
                remaining = await self._db.ws_presence.find_one({"kind": "user", "ident": ident})
                if not remaining:
                    await self.broadcast_models({"type": "user_presence", "user_id": ident, "is_online": False})
        except Exception:
            logger.exception("[ws] presence dec failed")

    # ---- public API (unchanged signatures — now cross-replica) ----
    async def send_to_model(self, model_id: str, event: dict):
        await self._publish("model", model_id, event)

    async def send_to_user(self, user_id: str, event: dict):
        await self._publish("user", user_id, event)

    async def broadcast_users(self, event: dict):
        """Fan-out to every connected user cluster-wide."""
        await self._publish("users", None, event)

    async def broadcast_models(self, event: dict):
        """Fan-out to every connected model cluster-wide."""
        await self._publish("models", None, event)

    async def broadcast_all(self, event: dict):
        """Fan-out to every connected user AND model."""
        await self._publish("users", None, event)
        await self._publish("models", None, event)

    async def kill_user_sessions(self, user_id: str, reason: str):
        """Notify + force-close every WS owned by this user on every replica."""
        await self._publish(
            "user", user_id,
            {"type": "session_killed", "reason": reason},
            close_after=True, close_code=4403,
        )

    # ---- presence queries (cluster-wide) ----
    async def is_user_online(self, user_id: str) -> bool:
        if self.user_conns.get(user_id):
            return True
        if self._db is None:
            return False
        try:
            return bool(await self._db.ws_presence.find_one({"kind": "user", "ident": user_id}))
        except Exception:
            return False

    async def is_model_ws_connected(self, model_id: str) -> bool:
        if self.model_conns.get(model_id):
            return True
        if self._db is None:
            return False
        try:
            return bool(await self._db.ws_presence.find_one({"kind": "model", "ident": model_id}))
        except Exception:
            return False

manager = ConnectionManager()

app = FastAPI()
api = APIRouter(prefix="/api")

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("gomeet")

# ---------- Helpers ----------
def hash_pw(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()

def verify_pw(pw: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode(), h.encode())
    except Exception:
        return False

def sign_token(payload: dict, hours: int = 24 * 7) -> str:
    payload = {**payload, "exp": int(time.time()) + hours * 3600}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)

def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
    except Exception as e:
        raise HTTPException(401, f"Invalid token: {e}")

async def current_user(request: Request, authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    data = decode_token(authorization.split(" ", 1)[1])
    user = await db.users.find_one({"id": data["sub"]}, {"_id": 0})
    if not user:
        raise HTTPException(401, "User not found")
    # Re-check IP blacklist on every request so an admin block kicks live sessions
    ip = client_ip(request)
    if ip and ip != user.get("last_ip"):
        # New IP → refresh last_ip and check
        geo = geolocate_ip(ip)
        block = await is_ip_blocked(ip, geo.get("asn"))
        if block:
            # Tear down every WS this user has on any replica so they lose real-time
            await manager.kill_user_sessions(user["id"], "IP blocked")
            raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
        await db.users.update_one({"id": user["id"]}, {"$set": {"last_ip": ip, "last_seen_at": now_iso()}})
    elif ip:
        # Same IP as last time — still check the blacklist (in case it was added since login)
        block = await is_ip_blocked(ip, user.get("last_asn"))
        if block:
            await manager.kill_user_sessions(user["id"], "IP blocked")
            raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
    return user

async def require_admin(user=Depends(current_user)):
    if user.get("role") != "admin":
        raise HTTPException(403, "Admin only")
    return user

async def current_model(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    data = decode_token(authorization.split(" ", 1)[1])
    if data.get("role") != "model":
        raise HTTPException(403, "Model token required")
    model = await db.models.find_one({"id": data["sub"]}, {"_id": 0})
    if not model:
        raise HTTPException(401, "Model not found")
    return model

def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

async def _is_blocked(model_id: str, user_id: str) -> bool:
    b = await db.blocks.find_one({"model_id": model_id, "user_id": user_id})
    return bool(b)

async def _set_model_busy(model_id: str, busy: bool):
    """Mark a model as in-a-call (or free again). Broadcast so cards refresh."""
    await db.models.update_one({"id": model_id}, {"$set": {"is_busy": busy}})
    payload = {"type": "busy_state", "model_id": model_id, "is_busy": busy}
    await manager.send_to_model(model_id, payload)
    # Fan-out to all users so open chat headers refresh live
    await manager.broadcast_users(payload)

async def _ensure_user_active(user: dict):
    if user.get("is_disabled"):
        raise HTTPException(403, user.get("disabled_reason") or "Account disabled. Contact support.")

async def _ensure_model_active(m: dict):
    if m.get("is_disabled"):
        raise HTTPException(403, m.get("disabled_reason") or "Account disabled. Contact support.")

# ---------- Presence helpers ----------
async def is_user_online(user_id: str) -> bool:
    """Cluster-wide: user is online if ANY replica has a WebSocket for them."""
    return await manager.is_user_online(user_id)

async def is_model_ws_connected(model_id: str) -> bool:
    return await manager.is_model_ws_connected(model_id)

# ---------- Translation (Gemini 3 Flash via Emergent Universal Key) ----------
LANG_NAMES = {
    "en": "English", "es": "Spanish", "pt": "Portuguese", "fr": "French",
    "de": "German", "it": "Italian", "ru": "Russian", "tr": "Turkish",
    "ar": "Arabic", "hi": "Hindi", "id": "Indonesian", "zh": "Chinese",
    "ja": "Japanese", "ko": "Korean", "nl": "Dutch", "pl": "Polish",
    "uk": "Ukrainian", "vi": "Vietnamese", "th": "Thai", "fa": "Persian",
    "he": "Hebrew", "sv": "Swedish", "no": "Norwegian", "da": "Danish",
    "fi": "Finnish", "ro": "Romanian", "el": "Greek", "cs": "Czech",
    "hu": "Hungarian", "bg": "Bulgarian",
}

def _norm_lang(code: Optional[str]) -> str:
    if not code:
        return "en"
    c = code.strip().lower()
    if "-" in c:
        c = c.split("-")[0]
    return c if c in LANG_NAMES else "en"

def _model_primary_lang(m: dict) -> str:
    """Guess the model's primary language code from her languages array (English fallback)."""
    langs = m.get("languages") or []
    if not langs:
        return "en"
    name = langs[0].strip().lower()
    for code, n in LANG_NAMES.items():
        if n.lower() == name:
            return code
    return "en"

async def translate_text(text: str, source_lang: str, target_lang: str) -> dict:
    """Return {translated, source, target}. If source == target or LLM unavailable, echo back."""
    src = _norm_lang(source_lang)
    tgt = _norm_lang(target_lang)
    if not text or not text.strip() or src == tgt:
        return {"translated": text or "", "source": src, "target": tgt}
    if not (LLM_AVAILABLE and EMERGENT_LLM_KEY):
        return {"translated": text, "source": src, "target": tgt}
    src_name = LANG_NAMES.get(src, "the source language")
    tgt_name = LANG_NAMES.get(tgt, "English")
    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"translate-{uuid.uuid4().hex[:8]}",
            system_message=(
                f"You are a real-time chat translator. Translate the user's short message from "
                f"{src_name} into {tgt_name}. Return ONLY the translation. Preserve emojis, "
                "casing, punctuation, and slang. No commentary."
            ),
        ).with_model("gemini", "gemini-3-flash-preview")
        # Non-streaming — short single-message translation
        reply = await chat.send_message(UserMessage(text=text))
        translated = (reply or "").strip()
        # Strip surrounding quotes some models add
        if len(translated) >= 2 and translated[0] in "\"'" and translated[-1] == translated[0]:
            translated = translated[1:-1]
        return {"translated": translated or text, "source": src, "target": tgt}
    except Exception as e:
        logger.warning(f"Translation failed src={src} tgt={tgt}: {e}")
        return {"translated": text, "source": src, "target": tgt}

# ---------- IP Geolocation ----------
_geo_cache: Dict[str, dict] = {}

def geolocate_ip(ip: str) -> dict:
    """Best-effort IP → country + ASN lookup. Returns {country, country_code, city, asn, isp, proxy, hosting, ip}."""
    if not ip or ip.startswith("127.") or ip.startswith("10.") or ip.startswith("192.168.") or ip == "::1":
        return {"ip": ip, "country": None, "country_code": None, "city": None, "asn": None, "isp": None, "proxy": False, "hosting": False}
    if ip in _geo_cache:
        return _geo_cache[ip]
    try:
        r = requests.get(
            f"http://ip-api.com/json/{ip}?fields=status,country,countryCode,city,isp,as,proxy,hosting",
            timeout=3,
        )
        d = r.json()
        if d.get("status") == "success":
            asn_raw = d.get("as") or ""  # ex: "AS15169 Google LLC"
            asn = asn_raw.split(" ")[0] if asn_raw.startswith("AS") else None
            info = {
                "ip": ip,
                "country": d.get("country"),
                "country_code": (d.get("countryCode") or "").lower(),
                "city": d.get("city"),
                "asn": asn,
                "isp": d.get("isp"),
                "proxy": bool(d.get("proxy")),
                "hosting": bool(d.get("hosting")),
            }
            _geo_cache[ip] = info
            return info
    except Exception as e:
        logging.warning(f"Geolocate {ip} failed: {e}")
    return {"ip": ip, "country": None, "country_code": None, "city": None, "asn": None, "isp": None, "proxy": False, "hosting": False}

def client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else ""

def _ip_to_subnet24(ip: str) -> Optional[str]:
    """Return the /24 subnet string 'a.b.c.0/24' for an IPv4, else None for IPv6/invalid."""
    try:
        parts = ip.split(".")
        if len(parts) != 4:
            return None
        return f"{parts[0]}.{parts[1]}.{parts[2]}.0/24"
    except Exception:
        return None

async def is_ip_blocked(ip: str, asn: Optional[str] = None) -> Optional[dict]:
    """Return the matching block entry (or None) if the IP/subnet/ASN is blacklisted.
    Uses a 60-second TTL cache so hot paths (current_user runs on every authenticated
    request) don't hammer mongo. Cache is invalidated when create_ip_block runs.
    """
    if not ip:
        return None
    cache_key = f"{ip}|{asn or ''}"
    now = time.time()
    cached = _ip_block_cache.get(cache_key)
    if cached and cached[1] > now:
        return cached[0]
    # Direct IP hit
    b = await db.ip_blocks.find_one({"kind": "ip", "value": ip}, {"_id": 0})
    if not b:
        # /24 subnet hit
        subnet = _ip_to_subnet24(ip)
        if subnet:
            b = await db.ip_blocks.find_one({"kind": "subnet", "value": subnet}, {"_id": 0})
        # ASN hit
        if not b and asn:
            b = await db.ip_blocks.find_one({"kind": "asn", "value": asn}, {"_id": 0})
    _ip_block_cache[cache_key] = (b, now + 60)  # cache for 60s (both hits AND misses)
    return b

def _invalidate_ip_block_cache():
    _ip_block_cache.clear()

_ip_block_cache: Dict[str, tuple] = {}

async def guard_ip(request: Request):
    """FastAPI dependency: rejects requests from blacklisted IPs / subnets / ASNs."""
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")

# ---------- Push notifications ----------
_firebase_app = None

def init_firebase():
    global _firebase_app
    if _firebase_app is not None:
        return _firebase_app
    creds_path = os.environ.get("FIREBASE_CREDENTIALS_PATH", "")
    if not creds_path or not Path(creds_path).exists():
        return None
    try:
        import firebase_admin
        from firebase_admin import credentials as fbcreds
        cred = fbcreds.Certificate(creds_path)
        _firebase_app = firebase_admin.initialize_app(cred)
        logging.info("Firebase Admin initialized")
        return _firebase_app
    except Exception as e:
        logging.error(f"Firebase init failed: {e}")
        return None

async def send_push_to_user(user_id: str, title: str, body: str, data: dict = None):
    """Send FCM push to all registered tokens for a user or model.
    Falls back to a no-op log line when Firebase isn't configured yet."""
    tokens = await db.push_tokens.find(
        {"$or": [{"user_id": user_id}, {"model_id": user_id}]},
        {"_id": 0, "token": 1},
    ).to_list(50)
    tokens = [t["token"] for t in tokens if t.get("token")]
    if not tokens:
        return {"sent": 0, "reason": "no_tokens"}
    app = init_firebase()
    if not app:
        logging.info(f"[fcm stub] to={user_id} title={title!r} body={body!r} tokens={len(tokens)}")
        return {"sent": 0, "reason": "firebase_not_configured"}
    try:
        from firebase_admin import messaging
        msg = messaging.MulticastMessage(
            tokens=tokens,
            notification=messaging.Notification(title=title, body=body),
            data={k: str(v) for k, v in (data or {}).items()},
        )
        resp = messaging.send_each_for_multicast(msg)
        return {"sent": resp.success_count, "failed": resp.failure_count}
    except Exception as e:
        logging.error(f"FCM send error: {e}")
        return {"sent": 0, "error": str(e)}

# ---------- Stripe Connect ----------
def stripe_client():
    import stripe
    stripe.api_key = STRIPE_KEY
    return stripe

# ---------- Schemas ----------
class RegisterIn(BaseModel):
    email: EmailStr
    password: str
    display_name: Optional[str] = None

class LoginIn(BaseModel):
    email: EmailStr
    password: str

class GoogleIn(BaseModel):
    id_token: Optional[str] = None
    email: Optional[EmailStr] = None
    name: Optional[str] = None
    picture: Optional[str] = None

class AdminLoginIn(BaseModel):
    email: EmailStr
    password: str

class ModelCreateIn(BaseModel):
    name: str
    country: str
    country_code: str
    bio: Optional[str] = ""
    photo_url: str
    gallery: List[str] = []
    languages: List[str] = ["English"]
    private_price_per_min: int = 240
    is_online: bool = True
    tags: List[str] = []
    login_email: Optional[EmailStr] = None
    login_password: Optional[str] = None

class ModelLoginIn(BaseModel):
    email: EmailStr
    password: str

class ModelUpdateIn(BaseModel):
    name: Optional[str] = None
    bio: Optional[str] = None
    languages: Optional[List[str]] = None
    private_price_per_min: Optional[int] = None
    take_private_fee: Optional[int] = None  # flat coin cost for a viewer to pull the model out of a live into private
    live_title: Optional[str] = None  # what the model calls this live session (shown on Live-tab card)
    photo_url: Optional[str] = None
    tags: Optional[List[str]] = None
    is_online: Optional[bool] = None
    is_live: Optional[bool] = None
    live_entry_price: Optional[int] = None

class SendMessageIn(BaseModel):
    text: Optional[str] = None
    gift_id: Optional[str] = None
    call_id: Optional[str] = None  # if present, message is in-call — hidden from everyday thread
    image_url: Optional[str] = None  # picture the user attached to the DM

class LiveJoinIn(BaseModel):
    pass

class LiveMessageIn(BaseModel):
    text: Optional[str] = None
    gift_id: Optional[str] = None

class LanguageIn(BaseModel):
    language: str

class GiftIn(BaseModel):
    gift_id: str
    call_id: Optional[str] = None

class CallStartIn(BaseModel):
    model_id: str
    kind: Literal["standard", "private"] = "standard"

class TopupIn(BaseModel):
    package_id: str

class LikeIn(BaseModel):
    target_model_id: str
    liked: bool

class AdjustCoinsIn(BaseModel):
    delta: int
    reason: Optional[str] = None

class TicketIn(BaseModel):
    subject: str
    body: str
    category: Optional[str] = "general"  # general | billing | technical | model_report | abuse

class TicketReplyIn(BaseModel):
    message: str

class FCMTokenIn(BaseModel):
    token: str
    platform: Literal["web", "ios", "android"] = "web"

class KYCIn(BaseModel):
    legal_name: str
    dob: str  # ISO date
    country: str
    address: str
    id_doc_url: str  # storage path
    selfie_url: str  # storage path
    additional_photos: List[str] = []

class PayoutMethodIn(BaseModel):
    kind: Literal["bank", "crypto"]
    # bank
    bank_name: Optional[str] = None
    account_holder: Optional[str] = None
    account_number: Optional[str] = None
    routing_or_iban: Optional[str] = None
    # crypto
    crypto_network: Optional[str] = None  # e.g. "USDT-TRC20"
    crypto_address: Optional[str] = None

class PayoutRequestIn(BaseModel):
    coins: int

class ReportIn(BaseModel):
    target_kind: Literal["model", "user"]
    target_id: str
    reason: str
    details: Optional[str] = ""

class AdminMessageIn(BaseModel):
    text: str
    warning: bool = False  # If True, sent as a "warning" system notice

class AdminUserActionIn(BaseModel):
    action: Literal["disable", "enable", "warn", "delete"]
    message: Optional[str] = None

# ---------- Static data ----------
GIFTS = [
    # Common tier
    {"id": "rose", "name": "Rose", "cost": 10, "emoji": "🌹"},
    {"id": "heart", "name": "Heart", "cost": 15, "emoji": "❤️"},
    {"id": "kiss", "name": "Kiss", "cost": 25, "emoji": "💋"},
    {"id": "champagne", "name": "Champagne", "cost": 50, "emoji": "🍾"},
    {"id": "sparkle", "name": "Sparkle Shower", "cost": 60, "emoji": "✨"},
    # Rare
    {"id": "diamond", "name": "Diamond", "cost": 100, "emoji": "💎"},
    {"id": "wings", "name": "Guardian Wings", "cost": 200, "emoji": "🕊️"},
    {"id": "birthday", "name": "Happy Birthday", "cost": 250, "emoji": "🎂"},
    {"id": "money_rain", "name": "Throw Money", "cost": 300, "emoji": "💸"},
    # Epic
    {"id": "crown", "name": "Crown", "cost": 500, "emoji": "👑"},
    {"id": "firework", "name": "Firework Show", "cost": 600, "emoji": "🎆"},
    {"id": "tiger", "name": "Regal Tiger", "cost": 1000, "emoji": "🐅"},
    {"id": "panther", "name": "Black Panther", "cost": 1000, "emoji": "🐆"},
    {"id": "rocket", "name": "Rocket", "cost": 1000, "emoji": "🚀"},
    {"id": "sports_car", "name": "Sports Car", "cost": 2000, "emoji": "🏎️"},
    # Legendary
    {"id": "castle", "name": "Castle", "cost": 5000, "emoji": "🏰"},
    {"id": "yacht", "name": "Luxury Yacht", "cost": 8000, "emoji": "🛥️"},
    {"id": "unicorn", "name": "Rainbow Unicorn", "cost": 12000, "emoji": "🦄"},
]

COIN_PACKAGES = [
    {"id": "starter", "coins": 500, "price_usd": 4.99, "bonus": 0},
    {"id": "popular", "coins": 1500, "price_usd": 12.99, "bonus": 100},
    {"id": "pro", "coins": 5000, "price_usd": 39.99, "bonus": 500},
    {"id": "whale", "coins": 15000, "price_usd": 99.99, "bonus": 2500},
]

SEED_MODELS = [
    {"name": "Işıl", "slug": "isil", "country": "Turkey", "country_code": "tr", "photo_url": "https://images.pexels.com/photos/6835861/pexels-photo-6835861.jpeg", "languages": ["Turkish", "English"], "tags": ["new"]},
    {"name": "Mally", "slug": "mally", "country": "Philippines", "country_code": "ph", "photo_url": "https://images.pexels.com/photos/19727017/pexels-photo-19727017.jpeg", "languages": ["English"], "tags": ["popular"]},
    {"name": "Bebel", "slug": "bebel", "country": "Brazil", "country_code": "br", "photo_url": "https://images.unsplash.com/photo-1603775020644-eb8decd79994", "languages": ["Portuguese", "English"], "tags": []},
    {"name": "Aline T'attoo", "slug": "aline", "country": "Brazil", "country_code": "br", "photo_url": "https://images.unsplash.com/photo-1616639943825-e0fbad20a3d3", "languages": ["Portuguese"], "tags": ["live"]},
    {"name": "Angela", "slug": "angela", "country": "USA", "country_code": "us", "photo_url": "https://images.unsplash.com/photo-1494790108377-be9c29b29330", "languages": ["English"], "tags": ["popular"]},
    {"name": "Nurse Karen", "slug": "karen", "country": "USA", "country_code": "us", "photo_url": "https://images.unsplash.com/photo-1544005313-94ddf0286df2", "languages": ["English"], "tags": ["new"]},
    {"name": "Milina", "slug": "milina", "country": "Russia", "country_code": "ru", "photo_url": "https://images.unsplash.com/photo-1524504388940-b1c1722653e1", "languages": ["Russian", "English"], "tags": []},
    {"name": "Lilit", "slug": "lilit", "country": "Armenia", "country_code": "am", "photo_url": "https://images.unsplash.com/photo-1517841905240-472988babdf9", "languages": ["English"], "tags": []},
    {"name": "Layla", "slug": "layla", "country": "UAE", "country_code": "ae", "photo_url": "https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91", "languages": ["Arabic", "English"], "tags": ["arabic"]},
    {"name": "Putu", "slug": "putu", "country": "Indonesia", "country_code": "id", "photo_url": "https://images.unsplash.com/photo-1531123897727-8f129e1688ce", "languages": ["English"], "tags": []},
]

# ---------- Startup: seed ----------
@app.on_event("startup")
async def startup():
    await db.users.create_index("email", unique=True)
    await db.users.create_index("id", unique=True)
    await db.models.create_index("id", unique=True)
    try:
        init_storage()
        logger.info("Object storage initialized")
    except Exception as e:
        logger.warning(f"Object storage init skipped: {e}")
    if init_firebase():
        logger.info("Firebase Cloud Messaging ready")
    else:
        logger.info("Firebase not configured — mobile push disabled (drop serviceAccountKey.json + set FIREBASE_CREDENTIALS_PATH to enable)")

    # Seed admin
    admin = await db.users.find_one({"email": ADMIN_EMAIL})
    if not admin:
        await db.users.insert_one({
            "id": str(uuid.uuid4()),
            "email": ADMIN_EMAIL,
            "password_hash": hash_pw(ADMIN_PASSWORD),
            "role": "admin",
            "display_name": "Admin",
            "coins": 0,
            "created_at": now_iso(),
        })
        logger.info(f"Seeded admin {ADMIN_EMAIL}")

    # Seed demo user
    demo = await db.users.find_one({"email": "demo@gomeet.com"})
    if not demo:
        await db.users.insert_one({
            "id": str(uuid.uuid4()),
            "email": "demo@gomeet.com",
            "password_hash": hash_pw("Demo@123"),
            "role": "user",
            "display_name": "Demo User",
            "avatar_url": "https://images.unsplash.com/photo-1500648767791-00dcc994a43e",
            "coins": SIGNUP_BONUS + 2000,  # give demo more
            "created_at": now_iso(),
        })

    # Seed models
    if await db.models.count_documents({}) == 0:
        for i, m in enumerate(SEED_MODELS):
            doc = {
                "id": str(uuid.uuid4()),
                "name": m["name"],
                "country": m["country"],
                "country_code": m["country_code"],
                "photo_url": m["photo_url"],
                "gallery": [m["photo_url"]],
                "bio": f"Hi, I'm {m['name']}. Let's have fun together! 💕",
                "languages": m["languages"],
                "tags": m["tags"],
                "is_online": True,
                "is_live": "live" in m["tags"],
                "private_price_per_min": 240,
                "rate_per_min": CALL_RATE_PER_MIN,
                "total_earnings_coins": 0,
                "rating": 4.7,
                "kyc_status": "approved",  # seed models are pre-verified
                "created_at": now_iso(),
            }
            # First 3 models get login credentials for demo purposes
            if i < 3:
                doc["login_email"] = f"{m['slug']}@gomeet.com"
                doc["password_hash"] = hash_pw("Model@123")
            await db.models.insert_one(doc)
        logger.info(f"Seeded {len(SEED_MODELS)} models (first 3 have login credentials)")

    # Ensure existing seeded models have credentials + kyc_approved (for previous DBs)
    for i, seed in enumerate(SEED_MODELS[:3]):
        email = f"{seed['slug']}@gomeet.com"
        existing = await db.models.find_one({"name": seed["name"]})
        if existing:
            updates = {}
            if not existing.get("password_hash"):
                updates["login_email"] = email
                updates["password_hash"] = hash_pw("Model@123")
            if not existing.get("kyc_status"):
                updates["kyc_status"] = "approved"
            if updates:
                await db.models.update_one({"id": existing["id"]}, {"$set": updates})
                logger.info(f"Backfilled model {seed['name']} with {list(updates.keys())}")
    # All models with no kyc_status get 'approved' (seed set) for smooth demo
    await db.models.update_many({"kyc_status": {"$exists": False}}, {"$set": {"kyc_status": "approved"}})

# ---------- Auth ----------
@api.post("/auth/register")
async def register(body: RegisterIn, request: Request):
    if await db.users.find_one({"email": body.email}):
        raise HTTPException(400, "Email already registered")
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    # IP blacklist gate — same rules as login
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
    user = {
        "id": str(uuid.uuid4()),
        "email": body.email,
        "password_hash": hash_pw(body.password),
        "role": "user",
        "display_name": body.display_name or body.email.split("@")[0],
        "avatar_url": f"https://api.dicebear.com/7.x/avataaars/svg?seed={body.email}",
        "coins": SIGNUP_BONUS,
        "provider": "email",
        "signup_ip": geo["ip"],
        "last_ip": geo["ip"],
        "last_seen_at": now_iso(),
        "country": geo["country"],
        "country_code": geo["country_code"],
        "city": geo["city"],
        "signup_asn": geo.get("asn"),
        "signup_isp": geo.get("isp"),
        "created_at": now_iso(),
    }
    await db.users.insert_one(user)
    token = sign_token({"sub": user["id"], "role": "user"})
    user.pop("_id", None); user.pop("password_hash", None)
    return {"token": token, "user": user}

@api.post("/auth/login")
async def login(body: LoginIn, request: Request):
    # IP blacklist gate
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
    user = await db.users.find_one({"email": (body.email or "").strip().lower()})
    if not user or not verify_pw(body.password, user.get("password_hash", "")):
        raise HTTPException(401, "Invalid credentials")
    if user.get("role") == "admin":
        raise HTTPException(403, "Use admin login")
    if user.get("is_disabled"):
        raise HTTPException(403, user.get("disabled_reason") or "Your account has been disabled. Please contact support.")
    # Reuse the geo we already fetched at the top
    updates = {"last_ip": geo["ip"], "last_seen_at": now_iso()}
    if geo["country_code"] and not user.get("country_code"):
        updates.update({"country": geo["country"], "country_code": geo["country_code"], "city": geo["city"]})
    await db.users.update_one({"id": user["id"]}, {"$set": updates})
    token = sign_token({"sub": user["id"], "role": user.get("role", "user")})
    user.pop("password_hash", None); user.pop("_id", None)
    user.update(updates)
    return {"token": token, "user": user}

@api.post("/auth/google")
async def google_login(body: GoogleIn, request: Request):
    # For MVP: trust supplied email/profile from frontend Google Sign-in.
    # If GOOGLE_CLIENT_ID env is set, verify id_token via google-auth library.
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
    email = body.email
    name = body.name
    picture = body.picture
    if body.id_token:
        # Native Google Identity Services (client-side) flow — the id_token is
        # a signed JWT from Google. Verify server-side so we trust the identity
        # instead of the client-declared body fields.
        if not GOOGLE_CLIENT_ID:
            raise HTTPException(500, "Google Sign-In not configured on this server. Please contact support.")
        try:
            from google.oauth2 import id_token as gid
            from google.auth.transport import requests as greq
            info = gid.verify_oauth2_token(body.id_token, greq.Request(), GOOGLE_CLIENT_ID)
            email = info.get("email") or email
            name = info.get("name") or name
            picture = info.get("picture") or picture
        except Exception as e:
            logger.warning(f"[auth/google] id_token verify failed: {e}")
            raise HTTPException(401, "Google sign-in failed — the token was invalid or expired. Please try again.")
    if not email:
        raise HTTPException(400, "Google sign-in did not return an email. Please try a different Google account.")
    user = await db.users.find_one({"email": email})
    if not user:
        user = {
            "id": str(uuid.uuid4()),
            "email": email,
            "role": "user",
            "display_name": name or email.split("@")[0],
            "avatar_url": picture or f"https://api.dicebear.com/7.x/avataaars/svg?seed={email}",
            "coins": SIGNUP_BONUS,
            "provider": "google",
            "signup_ip": geo["ip"],
            "last_ip": geo["ip"],
            "last_seen_at": now_iso(),
            "country": geo["country"],
            "country_code": geo["country_code"],
            "city": geo["city"],
            "signup_asn": geo.get("asn"),
            "signup_isp": geo.get("isp"),
            "created_at": now_iso(),
        }
        await db.users.insert_one(user)
    else:
        # Refresh IP + country on subsequent Google logins (backfill missing country_code)
        updates = {"last_ip": geo["ip"], "last_seen_at": now_iso()}
        if geo["country_code"] and not user.get("country_code"):
            updates.update({"country": geo["country"], "country_code": geo["country_code"], "city": geo["city"]})
        await db.users.update_one({"id": user["id"]}, {"$set": updates})
        user.update(updates)
    if user.get("is_disabled"):
        raise HTTPException(403, user.get("disabled_reason") or "Your account has been disabled. Please contact support.")
    token = sign_token({"sub": user["id"], "role": user.get("role", "user")})
    user.pop("password_hash", None); user.pop("_id", None)
    return {"token": token, "user": user}


class EmergentSessionIn(BaseModel):
    session_id: str


@api.post("/auth/emergent/session")
async def emergent_google_session(body: EmergentSessionIn, request: Request):
    """Emergent-managed Google Auth callback exchange.

    Frontend sends the `session_id` it received in the URL fragment after the
    Google flow (`.../app/auth/callback#session_id=<uuid>`). This handler calls
    the Emergent auth service server-to-server to resolve the session into a
    verified email / name / picture, then upserts our own user + returns a JWT
    that plugs into the existing auth pipeline. If the user already exists by
    email (e.g. they originally signed up via password), we link the accounts
    instead of creating a duplicate row.
    """
    if not body.session_id or len(body.session_id) < 8:
        raise HTTPException(400, "Missing session_id")
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")

    import httpx
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                "https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data",
                headers={"X-Session-ID": body.session_id},
            )
        if resp.status_code != 200:
            logger.warning(f"[emergent-auth] resolve failed status={resp.status_code} body={resp.text[:200]}")
            raise HTTPException(401, "Google sign-in failed. Please try again.")
        data = resp.json()
    except HTTPException:
        raise
    except Exception as e:
        logger.warning(f"[emergent-auth] resolve exception: {e}")
        raise HTTPException(502, "Auth provider is unreachable. Please try again shortly.")

    email = (data.get("email") or "").strip().lower()
    name = data.get("name") or (email.split("@")[0] if email else "New User")
    picture = data.get("picture") or f"https://api.dicebear.com/7.x/avataaars/svg?seed={email}"
    if not email:
        raise HTTPException(401, "Google did not return an email — please retry.")

    user = await db.users.find_one({"email": email})
    if not user:
        user = {
            "id": str(uuid.uuid4()),
            "email": email,
            "role": "user",
            "display_name": name,
            "avatar_url": picture,
            "coins": SIGNUP_BONUS,
            "provider": "google",
            "signup_ip": geo["ip"],
            "last_ip": geo["ip"],
            "last_seen_at": now_iso(),
            "country": geo["country"],
            "country_code": geo["country_code"],
            "city": geo["city"],
            "signup_asn": geo.get("asn"),
            "signup_isp": geo.get("isp"),
            "created_at": now_iso(),
        }
        await db.users.insert_one(user)
    else:
        # Existing account — link Google as an additional provider and refresh
        # location fingerprint (parity with /auth/google).
        updates = {"last_ip": geo["ip"], "last_seen_at": now_iso()}
        if geo["country_code"] and not user.get("country_code"):
            updates.update({"country": geo["country"], "country_code": geo["country_code"], "city": geo["city"]})
        if not user.get("avatar_url"):
            updates["avatar_url"] = picture
        if picture and picture != user.get("avatar_url") and user.get("provider") == "google":
            # Refresh avatar if user's still Google-only
            updates["avatar_url"] = picture
        await db.users.update_one({"id": user["id"]}, {"$set": updates})
        user.update(updates)

    if user.get("is_disabled"):
        raise HTTPException(403, user.get("disabled_reason") or "Your account has been disabled. Please contact support.")

    token = sign_token({"sub": user["id"], "role": user.get("role", "user")})
    user.pop("password_hash", None)
    user.pop("_id", None)
    return {"token": token, "user": user}


@api.post("/auth/admin/login")
async def admin_login(body: AdminLoginIn, request: Request):
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
    user = await db.users.find_one({"email": (body.email or "").strip().lower(), "role": "admin"})
    if not user or not verify_pw(body.password, user.get("password_hash", "")):
        raise HTTPException(401, "Invalid admin credentials")
    token = sign_token({"sub": user["id"], "role": "admin"})
    user.pop("password_hash", None); user.pop("_id", None)
    return {"token": token, "user": user}

@api.patch("/auth/me")
async def update_me(body: dict, user=Depends(current_user)):
    """Update the user's own profile (avatar_url, display_name, language)."""
    allowed = {}
    if "avatar_url" in body and isinstance(body["avatar_url"], str):
        allowed["avatar_url"] = body["avatar_url"]
    if "display_name" in body and isinstance(body["display_name"], str):
        dn = body["display_name"].strip()
        if 0 < len(dn) <= 40:
            allowed["display_name"] = dn
    if "language" in body:
        allowed["language"] = _norm_lang(body["language"])
    if not allowed:
        raise HTTPException(400, "No valid fields to update")
    await db.users.update_one({"id": user["id"]}, {"$set": allowed})
    fresh = await db.users.find_one({"id": user["id"]}, {"_id": 0, "password_hash": 0})
    return fresh

@api.get("/auth/me")
async def me(user=Depends(current_user)):
    user.pop("password_hash", None); user.pop("_id", None)
    # Attach active cosmetics so the UI can render equipped frame + effect
    try:
        user["active_cosmetics"] = await _get_active_cosmetics(user["id"])
    except Exception:
        user["active_cosmetics"] = {"frame": None, "entry_effect": None}
    return user

@api.patch("/auth/me/language")
async def update_my_language(body: LanguageIn, user=Depends(current_user)):
    """Set the user's preferred chat language (used for auto-translation)."""
    code = _norm_lang(body.language)
    await db.users.update_one({"id": user["id"]}, {"$set": {"language": code}})
    return {"language": code, "language_name": LANG_NAMES.get(code, code)}

@api.patch("/model/me/language")
async def update_model_primary_language(body: LanguageIn, m=Depends(current_model)):
    """Model can override her primary language for translation."""
    code = _norm_lang(body.language)
    await db.models.update_one({"id": m["id"]}, {"$set": {"primary_language": code}})
    return {"language": code, "language_name": LANG_NAMES.get(code, code)}


# ---------- Password reset (works for user + model) ----------
import secrets as _secrets
try:
    import resend as _resend
except Exception:
    _resend = None

RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
RESEND_SENDER = os.environ.get("RESEND_SENDER", "onboarding@resend.dev")
if RESEND_API_KEY and _resend is not None:
    _resend.api_key = RESEND_API_KEY

async def _send_reset_email(email: str, display_name: str, reset_url: str):
    """
    Best-effort transactional email via Resend.
    If RESEND_API_KEY isn't set OR resend isn't installed we degrade gracefully
    and log the reset link so it's discoverable in the backend logs (useful for
    dev / preview / staging).
    """
    subject = "Reset your GoMeet password"
    html = f"""
    <div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#0b0b12;color:#f5f5f7;border-radius:16px">
      <h2 style="color:#FF2A9D;margin:0 0 12px">Reset your password</h2>
      <p style="color:#c9c9d1;line-height:1.5">Hi {display_name},</p>
      <p style="color:#c9c9d1;line-height:1.5">Tap the button below to choose a new password. This link expires in 2 hours and can only be used once.</p>
      <p style="text-align:center;margin:28px 0">
        <a href="{reset_url}" style="background:#FF2A9D;color:#fff;padding:12px 32px;border-radius:999px;text-decoration:none;font-weight:800">Reset password</a>
      </p>
      <p style="color:#8b8b95;font-size:12px;line-height:1.5">If you didn't request this, you can safely ignore this email. Your password will remain unchanged.</p>
      <p style="color:#8b8b95;font-size:12px">— GoMeet</p>
    </div>
    """
    if not RESEND_API_KEY or _resend is None:
        logger.warning(f"[password-reset] no RESEND_API_KEY — link for {email}: {reset_url}")
        return {"delivered": False, "reason": "resend_unconfigured", "reset_url_for_logs": reset_url}
    try:
        params = {"from": RESEND_SENDER, "to": [email], "subject": subject, "html": html}
        result = await asyncio.to_thread(_resend.Emails.send, params)
        return {"delivered": True, "id": result.get("id") if isinstance(result, dict) else None}
    except Exception as e:
        logger.exception(f"[password-reset] resend send failed: {e}")
        return {"delivered": False, "reason": str(e), "reset_url_for_logs": reset_url}


class ForgotPasswordIn(BaseModel):
    email: EmailStr
    role: Literal["user", "model"] = "user"

class ResetPasswordIn(BaseModel):
    token: str
    new_password: str

@api.post("/auth/forgot")
async def forgot_password(body: ForgotPasswordIn, request: Request):
    """
    Kick off a password reset. Always returns 200 to avoid leaking whether an
    email exists in the system (email enumeration). If we can find an account
    with the given email we insert a `password_resets` row + fire an email.
    """
    email = body.email.strip().lower()
    if body.role == "model":
        acct = await db.models.find_one({"login_email": email})
        display_name = (acct or {}).get("display_name") or "there"
    else:
        acct = await db.users.find_one({"email": email})
        display_name = (acct or {}).get("display_name") or "there"

    if acct:
        token = _secrets.token_urlsafe(32)
        exp = datetime.now(timezone.utc) + timedelta(hours=2)
        # Invalidate any older active tokens
        await db.password_resets.update_many(
            {"email": email, "role": body.role, "used": False},
            {"$set": {"used": True, "invalidated_at": now_iso(), "invalidated_reason": "superseded"}},
        )
        await db.password_resets.insert_one({
            "id": str(uuid.uuid4()),
            "email": email,
            "role": body.role,
            "token": token,
            "expires_at": exp.isoformat(),
            "used": False,
            "created_at": now_iso(),
        })
        # Frontend base URL — prefer the referring origin so the reset link
        # always points back to the same environment the user is on.
        origin = request.headers.get("origin") or request.headers.get("referer", "").rsplit("/", 1)[0]
        if not origin:
            origin = os.environ.get("FRONTEND_URL", "")
        reset_url = f"{origin}/reset-password?token={token}&role={body.role}"
        await _send_reset_email(email, display_name, reset_url)

    # NB: always OK, even if account wasn't found.
    return {"ok": True}


@api.post("/auth/reset")
async def reset_password(body: ResetPasswordIn):
    if len(body.new_password) < 6:
        raise HTTPException(400, "Password must be at least 6 characters")
    rec = await db.password_resets.find_one({"token": body.token, "used": False})
    if not rec:
        raise HTTPException(400, "Invalid or expired reset link")
    try:
        exp = datetime.fromisoformat(rec["expires_at"])
    except Exception:
        raise HTTPException(400, "Reset link malformed")
    if exp < datetime.now(timezone.utc):
        raise HTTPException(400, "Reset link expired")

    pw_hash = bcrypt.hashpw(body.new_password.encode(), bcrypt.gensalt()).decode()
    if rec["role"] == "model":
        result = await db.models.update_one({"login_email": rec["email"]}, {"$set": {"password_hash": pw_hash}})
    else:
        result = await db.users.update_one({"email": rec["email"]}, {"$set": {"password_hash": pw_hash}})
    if result.matched_count == 0:
        raise HTTPException(404, "Account not found")

    await db.password_resets.update_one({"id": rec["id"]}, {"$set": {"used": True, "used_at": now_iso()}})
    return {"ok": True}


# ---------- Delete my account ----------
@api.delete("/auth/me")
async def delete_my_account(user=Depends(current_user)):
    uid = user["id"]
    # Kick every open WebSocket for this account first so they lose real-time
    try:
        await manager.kill_user_sessions(uid, "Account deleted")
    except Exception:
        pass
    await db.users.delete_one({"id": uid})
    await db.messages.delete_many({"user_id": uid})
    await db.calls.update_many({"user_id": uid}, {"$set": {"user_deleted": True}})
    await db.transactions.delete_many({"user_id": uid})
    await db.gift_transactions.delete_many({"user_id": uid})
    await db.user_blocks.delete_many({"user_id": uid})
    await db.friends.delete_many({"user_id": uid})
    await db.fcm_tokens.delete_many({"owner_id": uid})
    await db.password_resets.delete_many({"email": user.get("email", "").lower()})
    return {"ok": True}


# ---------- User -> block a model ----------
@api.post("/me/block/{model_id}")
async def user_block_model(model_id: str, user=Depends(current_user)):
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    await db.user_blocks.update_one(
        {"user_id": user["id"], "model_id": model_id},
        {"$set": {"user_id": user["id"], "model_id": model_id, "blocked_at": now_iso()}},
        upsert=True,
    )
    return {"ok": True}

@api.delete("/me/block/{model_id}")
async def user_unblock_model(model_id: str, user=Depends(current_user)):
    await db.user_blocks.delete_one({"user_id": user["id"], "model_id": model_id})
    return {"ok": True}

@api.get("/me/blocks")
async def user_blocks_list(user=Depends(current_user)):
    out = []
    async for b in db.user_blocks.find({"user_id": user["id"]}).sort("blocked_at", -1):
        m = await db.models.find_one({"id": b["model_id"]}, {"_id": 0, "password_hash": 0})
        if m:
            out.append({
                "model_id": b["model_id"],
                "blocked_at": b.get("blocked_at"),
                "model": {"id": m.get("id"), "display_name": m.get("display_name"), "photo_url": m.get("photo_url")},
            })
    return out


# ---------- Coin-based mini games ----------
# Bets are clamped to the trio {50, 100, 150} across every game (dice, slots,
# coin-flip) to keep the economy predictable — see `GAMES_ALLOWED_BETS` below.
GAMES_MIN_BET = 50
GAMES_MAX_BET = 150
GAMES_ALLOWED_BETS = {50, 100, 150}
GAMES_COINFLIP_PAYOUT = 1.9        # 2× minus 5% house edge (RTP 95%)
GAMES_DICE_EXACT_PAYOUT = 5.5      # Exact roll (RTP 91.7%)
GAMES_SLOTS_TRIPLE = 2             # Any three-of-a-kind pays 2×
GAMES_SLOTS_TRIPLE_SEVEN = 2       # Triple 7s also 2× (parity with other triples)
GAMES_SLOTS_ANY_SEVEN = 1          # A single 7️⃣ returns the wager (1×)
GAMES_SLOT_SYMBOLS = ["🍒", "🍋", "🍇", "🔔", "⭐", "7️⃣"]
GAMES_SLOT_WEIGHTS = [26, 22, 18, 15, 12, 7]

import random as _rand


async def _games_debit(user_id: str, amount: int) -> int:
    doc = await db.users.find_one_and_update(
        {"id": user_id, "coins": {"$gte": amount}},
        {"$inc": {"coins": -amount}},
        return_document=True,
    )
    if not doc:
        raise HTTPException(402, "Insufficient coins")
    return int(doc.get("coins", 0))


async def _games_credit(user_id: str, amount: int) -> int:
    if amount <= 0:
        u = await db.users.find_one({"id": user_id}, {"_id": 0, "coins": 1})
        return int((u or {}).get("coins", 0))
    doc = await db.users.find_one_and_update(
        {"id": user_id},
        {"$inc": {"coins": amount}},
        return_document=True,
    )
    return int(doc.get("coins", 0))


async def _games_log(user_id: str, game: str, bet: int, payout: int, outcome: dict):
    await db.game_rounds.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "game": game,
        "bet": int(bet),
        "payout": int(payout),
        "net": int(payout - bet),
        "outcome": outcome,
        "created_at": now_iso(),
    })


class GameCoinFlipIn(BaseModel):
    bet: int = Field(..., ge=GAMES_MIN_BET, le=GAMES_MAX_BET)
    side: Literal["heads", "tails"]

class GameDiceIn(BaseModel):
    # `mode` is fixed to `exact` (Hi/Lo removed) so callers only pass a guess.
    bet: int = Field(..., ge=GAMES_MIN_BET, le=GAMES_MAX_BET)
    mode: Literal["exact"] = "exact"
    guess: int = Field(..., ge=1, le=6)

class GameSlotsIn(BaseModel):
    bet: int = Field(..., ge=GAMES_MIN_BET, le=GAMES_MAX_BET)


def _enforce_allowed_bet(amount: int):
    if int(amount) not in GAMES_ALLOWED_BETS:
        raise HTTPException(400, f"Bet must be one of {sorted(GAMES_ALLOWED_BETS)}")


@api.post("/games/flip")
async def game_flip(body: GameCoinFlipIn, user=Depends(current_user)):
    _enforce_allowed_bet(body.bet)
    balance = await _games_debit(user["id"], body.bet)
    landed = _rand.choice(["heads", "tails"])
    won = landed == body.side
    payout = int(body.bet * GAMES_COINFLIP_PAYOUT) if won else 0
    if payout:
        balance = await _games_credit(user["id"], payout)
    await _games_log(user["id"], "flip", body.bet, payout, {"picked": body.side, "landed": landed, "won": won})
    return {"game": "flip", "landed": landed, "won": won, "bet": body.bet, "payout": payout, "coins": balance}


@api.post("/games/dice")
async def game_dice(body: GameDiceIn, user=Depends(current_user)):
    _enforce_allowed_bet(body.bet)
    balance = await _games_debit(user["id"], body.bet)
    roll = _rand.randint(1, 6)
    won = roll == body.guess
    payout = int(body.bet * GAMES_DICE_EXACT_PAYOUT) if won else 0
    if payout:
        balance = await _games_credit(user["id"], payout)
    await _games_log(user["id"], "dice", body.bet, payout, {"mode": "exact", "guess": body.guess, "roll": roll, "won": won})
    return {"game": "dice", "roll": roll, "won": won, "bet": body.bet, "payout": payout, "coins": balance}


@api.post("/games/slots")
async def game_slots(body: GameSlotsIn, user=Depends(current_user)):
    _enforce_allowed_bet(body.bet)
    balance = await _games_debit(user["id"], body.bet)
    reels = _rand.choices(GAMES_SLOT_SYMBOLS, weights=GAMES_SLOT_WEIGHTS, k=3)
    a, b, c = reels
    payout = 0
    tier = "loss"
    if a == b == c:
        # Every triple pays 2× (including three 7s)
        payout = int(body.bet * GAMES_SLOTS_TRIPLE); tier = "triple"
    elif "7️⃣" in reels:
        # A single 7️⃣ returns the wager (1×)
        payout = int(body.bet * GAMES_SLOTS_ANY_SEVEN); tier = "any_seven"
    if payout:
        balance = await _games_credit(user["id"], payout)
    await _games_log(user["id"], "slots", body.bet, payout, {"reels": reels, "tier": tier})
    return {"game": "slots", "reels": reels, "tier": tier, "won": payout > 0, "bet": body.bet, "payout": payout, "coins": balance}


@api.get("/games/history")
async def game_history(limit: int = 30, user=Depends(current_user)):
    rows = await db.game_rounds.find({"user_id": user["id"]}, {"_id": 0}).sort("created_at", -1).limit(min(limit, 100)).to_list(min(limit, 100))
    return rows


@api.get("/games/stats")
async def game_stats(user=Depends(current_user)):
    agg = await db.game_rounds.aggregate([
        {"$match": {"user_id": user["id"]}},
        {"$group": {"_id": "$game", "rounds": {"$sum": 1}, "wagered": {"$sum": "$bet"}, "won": {"$sum": "$payout"}, "net": {"$sum": "$net"}}},
    ]).to_list(50)
    return {"by_game": agg, "min_bet": GAMES_MIN_BET, "max_bet": GAMES_MAX_BET}



# ---------- Models ----------
@api.get("/models/super_new_stars")
async def super_new_stars(limit: int = 12):
    """Newest onboarded models — powers the 'Super New Stars' rail on Messages."""
    docs = await db.models.find(
        {"kyc_status": {"$in": ["approved", "pending", None]}},
        {"_id": 0, "password_hash": 0, "login_email": 0, "kyc_docs": 0},
    ).sort("created_at", -1).to_list(max(limit, 1))
    return docs


@api.get("/models/with_stories")
async def models_with_stories(limit: int = 20):
    """Models that posted a Moment in the last 24 h — powers the Stories
    rail on the Messages tab (replaces the old Super-New-Stars rail).
    Returns models with `has_recent_post=true` sorted by their most recent
    post's `created_at` DESC so the freshest stories appear leftmost."""
    day_ago = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    # Group by model_id keeping the newest post timestamp
    pipeline = [
        {"$match": {"created_at": {"$gte": day_ago}}},
        {"$group": {"_id": "$model_id", "last_post_at": {"$max": "$created_at"}}},
        {"$sort": {"last_post_at": -1}},
        {"$limit": max(limit, 1)},
    ]
    rows = await db.model_posts.aggregate(pipeline).to_list(max(limit, 1))
    if not rows:
        return []
    ids = [r["_id"] for r in rows]
    order = {mid: i for i, mid in enumerate(ids)}
    docs = await db.models.find({"id": {"$in": ids}}, {"_id": 0, "password_hash": 0}).to_list(len(ids))
    for d in docs:
        d["has_recent_post"] = True
    docs.sort(key=lambda d: order.get(d["id"], 999))
    return docs

@api.get("/models")
async def list_models(filter: Optional[str] = None, q: Optional[str] = None, include_offline: bool = False):
    query = {}
    # Default: hide offline models from public discovery
    if not include_offline:
        query["is_online"] = True
    if filter and filter != "for_you":
        if filter == "new":
            query["tags"] = "new"
        elif filter == "live":
            query["is_live"] = True
        else:
            query["languages"] = {"$regex": f"^{filter}$", "$options": "i"}
    if q:
        query["name"] = {"$regex": q, "$options": "i"}
    docs = await db.models.find(query, {"_id": 0, "password_hash": 0, "login_email": 0, "kyc_docs": 0}).to_list(200)
    # Iter-32: flag models with a moment in the last 24 h so the client can
    # paint an Instagram-style story ring around their Discover card.
    day_ago = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    active_ids = await db.model_posts.distinct("model_id", {"created_at": {"$gte": day_ago}})
    active_set = set(active_ids)
    for d in docs:
        d["has_recent_post"] = d.get("id") in active_set
        # Attach live-computed rating + follower fields (mirrors _augment_model)
        up, dn = int(d.get("rating_up", 0) or 0), int(d.get("rating_down", 0) or 0)
        total = up + dn
        d["rating_score"] = round(100.0 * up / total, 1) if total > 0 else None
        d["rating_count"] = total
        d["followers_count"] = int(d.get("followers_count", 0) or 0)
    return docs

@api.get("/models/{model_id}")
async def get_model(model_id: str, lang: Optional[str] = None):
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "password_hash": 0, "login_email": 0, "kyc_docs": 0})
    if not m:
        raise HTTPException(404, "Model not found")
    # Auto-translate bio + captions when `lang` differs from the model's
    # primary language. We only wait for the translation if it's already
    # cached; otherwise we return immediately with the original text and
    # kick off a background job so the NEXT visitor sees the translation.
    # This keeps the profile page snappy (<200ms) even for un-cached langs.
    if lang:
        tgt = _norm_lang(lang)
        src = _norm_lang(m.get("primary_language") or _model_primary_lang(m))

        if tgt != src and m.get("bio"):
            bio = m["bio"]
            bio_key = {"kind": "model_bio", "ref": model_id, "tgt": tgt, "src_hash": hashlib.md5(bio.encode("utf-8")).hexdigest()}
            cached_bio = await db.translation_cache.find_one(bio_key, {"_id": 0, "translated": 1})
            if cached_bio:
                m["bio_original"] = bio
                m["bio"] = cached_bio["translated"]
                m["bio_source_lang"] = src
                m["bio_target_lang"] = tgt
            else:
                # Warm the cache in the background so the next visitor is fast
                asyncio.create_task(_bg_translate_and_cache(bio, src, tgt, bio_key))

        gallery = m.get("gallery") or []
        for i, photo in enumerate(gallery):
            if not isinstance(photo, dict):
                continue
            cap = photo.get("caption")
            if cap and tgt != src:
                cap_key = {"kind": "model_caption", "ref": f"{model_id}:{i}", "tgt": tgt, "src_hash": hashlib.md5(cap.encode("utf-8")).hexdigest()}
                cached_cap = await db.translation_cache.find_one(cap_key, {"_id": 0, "translated": 1})
                if cached_cap:
                    photo["caption_original"] = cap
                    photo["caption"] = cached_cap["translated"]
                else:
                    asyncio.create_task(_bg_translate_and_cache(cap, src, tgt, cap_key))
        m["gallery"] = gallery
    # Attach live-computed follower + rating stats for the profile header.
    up, dn = int(m.get("rating_up", 0) or 0), int(m.get("rating_down", 0) or 0)
    total = up + dn
    m["rating_score"] = round(100.0 * up / total, 1) if total > 0 else None
    m["rating_count"] = total
    m["followers_count"] = int(m.get("followers_count", 0) or 0)
    return m


async def _bg_translate_and_cache(text: str, src: str, tgt: str, key: dict):
    """Background: translate + upsert so subsequent hits are cached."""
    try:
        tr = await translate_text(text, src, tgt)
        if tr.get("translated") and tr["translated"] != text:
            await db.translation_cache.update_one(
                key,
                {"$set": {**key, "translated": tr["translated"], "cached_at": now_iso()}},
                upsert=True,
            )
    except Exception:
        logger.exception("[translate] background cache warm failed for %s→%s", src, tgt)

@api.get("/models/live/all")
async def live_models():
    # Never expose credential fields to authenticated users. `password_hash` and
    # `login_email` were leaking here (flagged in iter-46 code review).
    docs = await db.models.find(
        {"is_live": True},
        {"_id": 0, "password_hash": 0, "login_email": 0, "kyc_docs": 0},
    ).to_list(100)
    return docs

# ---------- Admin: manage models ----------
@api.get("/admin/models/list")
async def admin_list_models(_=Depends(require_admin)):
    """Admin-only listing that INCLUDES login_email (needed for the AdminPanel
    reset-password modal). Public /api/models strips this field."""
    docs = await db.models.find(
        {},
        {"_id": 0, "password_hash": 0, "kyc_docs": 0},
    ).sort("created_at", -1).to_list(500)
    return docs


@api.post("/admin/models")
async def admin_create_model(body: ModelCreateIn, _=Depends(require_admin)):
    data = body.model_dump()
    login_email = data.pop("login_email", None)
    login_password = data.pop("login_password", None)
    m = {
        "id": str(uuid.uuid4()),
        **data,
        "is_live": False,
        "rate_per_min": CALL_RATE_PER_MIN,
        "total_earnings_coins": 0,
        "rating": 4.5,
        "created_at": now_iso(),
    }
    if login_email and login_password:
        if await db.models.find_one({"login_email": login_email}):
            raise HTTPException(400, "Model login email already used")
        m["login_email"] = login_email
        m["password_hash"] = hash_pw(login_password)
    if not m.get("gallery"):
        m["gallery"] = [m["photo_url"]]
    await db.models.insert_one(m)
    m.pop("_id", None); m.pop("password_hash", None)
    return m

@api.delete("/admin/models/{model_id}")
async def admin_delete_model(model_id: str, _=Depends(require_admin)):
    r = await db.models.delete_one({"id": model_id})
    return {"deleted": r.deleted_count}

@api.patch("/admin/models/{model_id}")
async def admin_update_model(model_id: str, body: dict, _=Depends(require_admin)):
    body.pop("id", None); body.pop("_id", None)
    if "private_price_per_min" in body:
        body["private_price_per_min"] = max(1, min(int(body["private_price_per_min"]), 240))
    if "live_entry_price" in body:
        body["live_entry_price"] = max(0, min(int(body["live_entry_price"]), 1000))
    if "take_private_fee" in body:
        body["take_private_fee"] = max(0, min(int(body["take_private_fee"]), 10000))
    await db.models.update_one({"id": model_id}, {"$set": body})
    m = await db.models.find_one({"id": model_id}, {"_id": 0})
    return m

def _date_range_from_preset(preset: Optional[str], date_from: Optional[str], date_to: Optional[str]):
    """Return (from_iso, to_iso) inclusive strings suitable for ISO comparisons.
    Presets: today, 7d, 30d, 90d, ytd, all. Custom overrides preset."""
    now = datetime.now(timezone.utc)
    if date_from or date_to:
        return date_from or "1970-01-01T00:00:00+00:00", date_to or now.isoformat()
    p = (preset or "all").lower()
    if p == "today":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    elif p == "7d":
        start = now - timedelta(days=7)
    elif p == "30d":
        start = now - timedelta(days=30)
    elif p == "90d":
        start = now - timedelta(days=90)
    elif p == "ytd":
        start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        return "1970-01-01T00:00:00+00:00", now.isoformat()
    return start.isoformat(), now.isoformat()

@api.get("/admin/stats")
async def admin_stats(
    preset: Optional[str] = "all",
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    _=Depends(require_admin),
):
    """Aggregate platform stats within a date window. `preset` (today|7d|30d|90d|ytd|all)
    or explicit `date_from` / `date_to` (ISO strings) override the preset."""
    frm, to = _date_range_from_preset(preset, date_from, date_to)
    users = await db.users.count_documents({"role": "user"})
    models = await db.models.count_documents({})
    call_filter = {"started_at": {"$gte": frm, "$lte": to}}
    calls = await db.calls.count_documents(call_filter)
    total_coins = 0
    total_minutes = 0
    async for c in db.calls.find(call_filter, {"coins_billed": 1, "duration_seconds": 1}):
        total_coins += c.get("coins_billed", 0)
        total_minutes += (c.get("duration_seconds") or 0) / 60.0
    gift_filter = {"created_at": {"$gte": frm, "$lte": to}}
    gifts_total = 0
    async for g in db.gifts.find(gift_filter, {"coins": 1}):
        gifts_total += g.get("coins", 0)
    new_users = await db.users.count_documents({"role": "user", "created_at": {"$gte": frm, "$lte": to}})
    return {
        "range": {"from": frm, "to": to, "preset": preset},
        "users": users,
        "new_users": new_users,
        "models": models,
        "calls": calls,
        "call_minutes": round(total_minutes, 1),
        "coins_billed_total": total_coins,
        "gift_coins_total": gifts_total,
        "coins_total": total_coins + gifts_total,
    }

@api.get("/admin/models/{model_id}/history")
async def admin_model_history(
    model_id: str,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    _=Depends(require_admin),
):
    """Full audit trail for a single model — calls + gifts + earnings adjustments —
    used by admin to investigate chargebacks."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "password_hash": 0})
    if not m:
        raise HTTPException(404, "Model not found")
    frm = date_from or "1970-01-01T00:00:00+00:00"
    to = date_to or now_iso()
    calls = await db.calls.find(
        {"model_id": model_id, "started_at": {"$gte": frm, "$lte": to}},
        {"_id": 0},
    ).sort("started_at", -1).to_list(500)
    for c in calls:
        u = await db.users.find_one({"id": c["user_id"]}, {"_id": 0, "email": 1, "display_name": 1, "id": 1, "country": 1, "country_code": 1})
        c["user"] = u or {}
    gifts = await db.gifts.find(
        {"model_id": model_id, "created_at": {"$gte": frm, "$lte": to}},
        {"_id": 0},
    ).sort("created_at", -1).to_list(1000)
    for g in gifts:
        u = await db.users.find_one({"id": g["user_id"]}, {"_id": 0, "email": 1, "display_name": 1, "id": 1})
        g["user"] = u or {}
        meta = next((x for x in GIFTS if x["id"] == g.get("gift_id")), None)
        if meta:
            g["emoji"] = meta["emoji"]
            g["name"] = meta["name"]
    adjustments = await db.earnings_adjustments.find(
        {"model_id": model_id}, {"_id": 0}
    ).sort("created_at", -1).to_list(200)
    return {
        "model": m,
        "totals": {
            "calls": len(calls),
            "gifts": len(gifts),
            "call_coins_billed": sum(c.get("coins_billed", 0) for c in calls),
            "gift_coins": sum(g.get("coins", 0) for g in gifts),
            "adjustments_total": sum(a.get("delta_coins", 0) for a in adjustments),
        },
        "calls": calls,
        "gifts": gifts,
        "adjustments": adjustments,
    }

@api.get("/admin/models/{model_id}/warnings")
async def admin_model_warnings(model_id: str, _=Depends(require_admin)):
    warnings = await db.warnings.find({"model_id": model_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    notices = await db.admin_messages.find({"model_id": model_id, "warning": True}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return {"warnings": warnings, "notices": notices}

@api.get("/admin/users/{user_id}/warnings")
async def admin_user_warnings(user_id: str, _=Depends(require_admin)):
    warnings = await db.warnings.find({"user_id": user_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return {"warnings": warnings}

# ---------- IP Blacklist ----------
@api.get("/admin/ip_blocks")
async def list_ip_blocks(_=Depends(require_admin)):
    docs = await db.ip_blocks.find({}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return docs

@api.post("/admin/ip_blocks")
async def create_ip_block(body: dict, _=Depends(require_admin)):
    kind = (body.get("kind") or "").lower()
    value = (body.get("value") or "").strip()
    if kind not in ("ip", "subnet", "asn"):
        raise HTTPException(400, "kind must be ip | subnet | asn")
    if not value:
        raise HTTPException(400, "value required")
    # Light validation
    if kind == "asn":
        if not value.upper().startswith("AS") or not value[2:].isdigit():
            raise HTTPException(400, "ASN must look like AS15169")
        value = value.upper()
    elif kind == "subnet":
        if not value.endswith("/24") or len(value.split(".")) != 4:
            raise HTTPException(400, "subnet must be 'a.b.c.0/24'")
    doc = {
        "id": str(uuid.uuid4()),
        "kind": kind,
        "value": value,
        "reason": (body.get("reason") or "").strip() or "manual",
        "created_at": now_iso(),
    }
    await db.ip_blocks.insert_one(doc); doc.pop("_id", None)
    _invalidate_ip_block_cache()  # so is_ip_blocked() picks up the new rule immediately
    # Immediately kick any active sessions whose last_ip now matches the block
    try:
        cursor = db.users.find({"last_ip": {"$exists": True}}, {"_id": 0, "id": 1, "last_ip": 1, "signup_asn": 1, "last_asn": 1})
        affected_ids = []
        async for u in cursor:
            u_ip = u.get("last_ip"); u_asn = u.get("last_asn") or u.get("signup_asn")
            b = await is_ip_blocked(u_ip, u_asn)
            if b:
                affected_ids.append(u["id"])
        for uid in affected_ids:
            # Notify + close every WS this user has cluster-wide
            await manager.kill_user_sessions(uid, "IP blocked by admin")
        doc["sessions_killed"] = len(affected_ids)
    except Exception as e:
        logger.warning(f"IP block session sweep failed: {e}")
    return doc

@api.delete("/admin/ip_blocks/{block_id}")
async def delete_ip_block(block_id: str, _=Depends(require_admin)):
    r = await db.ip_blocks.delete_one({"id": block_id})
    if r.deleted_count == 0:
        raise HTTPException(404, "Block not found")
    _invalidate_ip_block_cache()
    return {"deleted": True}

@api.get("/admin/ip_lookup")
async def admin_ip_lookup(ip: str, _=Depends(require_admin)):
    """Return geo + ASN + hosting flags for a given IP. Used by admin to inspect abuse."""
    geo = geolocate_ip(ip)
    is_blocked = await is_ip_blocked(ip, geo.get("asn"))
    return {**geo, "is_blocked": bool(is_blocked), "block": is_blocked}

# ---------- Leaderboard ----------
def _period_range(period: str):
    now = datetime.now(timezone.utc)
    p = (period or "weekly").lower()
    if p == "daily":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    elif p == "monthly":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif p == "all":
        start = datetime(2000, 1, 1, tzinfo=timezone.utc)
    else:  # weekly (Monday-start)
        start = now - timedelta(days=now.weekday())
        start = start.replace(hour=0, minute=0, second=0, microsecond=0)
    return start.isoformat(), now.isoformat()

@api.get("/leaderboard/models")
async def leaderboard_models(period: str = "weekly"):
    """Top-earning models. Sums call coin billings + gift coins in the period."""
    frm, to = _period_range(period)
    # Aggregate from gifts + calls into a per-model coin total
    totals: Dict[str, int] = {}
    async for g in db.gifts.find({"created_at": {"$gte": frm, "$lte": to}}, {"model_id": 1, "coins": 1}):
        totals[g["model_id"]] = totals.get(g["model_id"], 0) + int(g.get("coins", 0))
    async for c in db.calls.find({"started_at": {"$gte": frm, "$lte": to}}, {"model_id": 1, "coins_billed": 1}):
        totals[c["model_id"]] = totals.get(c["model_id"], 0) + int(c.get("coins_billed", 0))
    ranked = sorted(totals.items(), key=lambda x: -x[1])[:20]
    out = []
    for mid, coins in ranked:
        m = await db.models.find_one({"id": mid}, {"_id": 0, "password_hash": 0})
        if m:
            out.append({
                "id": mid,
                "name": m.get("name"),
                "photo_url": m.get("photo_url"),
                "country": m.get("country"),
                "country_code": m.get("country_code"),
                "coins": coins,
                "coins_earned": int(coins * MODEL_SHARE),
            })
    return {"period": period, "from": frm, "to": to, "leaders": out}

@api.get("/leaderboard/users")
async def leaderboard_users(period: str = "weekly"):
    """Top-spending fans in the period. Sums call spend + gift spend."""
    frm, to = _period_range(period)
    totals: Dict[str, int] = {}
    async for g in db.gifts.find({"created_at": {"$gte": frm, "$lte": to}}, {"user_id": 1, "coins": 1}):
        totals[g["user_id"]] = totals.get(g["user_id"], 0) + int(g.get("coins", 0))
    async for c in db.calls.find({"started_at": {"$gte": frm, "$lte": to}}, {"user_id": 1, "coins_billed": 1}):
        totals[c["user_id"]] = totals.get(c["user_id"], 0) + int(c.get("coins_billed", 0))
    ranked = sorted(totals.items(), key=lambda x: -x[1])[:20]
    out = []
    for uid, coins in ranked:
        u = await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})
        if u:
            out.append({
                "id": uid,
                "display_name": u.get("display_name"),
                "avatar_url": u.get("avatar_url"),
                "country": u.get("country"),
                "country_code": u.get("country_code"),
                "coins_spent": coins,
            })
    return {"period": period, "from": frm, "to": to, "leaders": out}

@api.post("/admin/models/{model_id}/adjust")
async def admin_adjust_model_earnings(model_id: str, body: dict, _=Depends(require_admin)):
    """Adjust a model's earnings (e.g. chargeback subtraction). Logged for audit."""
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    delta = int(body.get("delta_coins") or 0)
    if delta == 0:
        raise HTTPException(400, "delta_coins must be non-zero")
    reason = (body.get("reason") or "").strip()
    kind = body.get("kind") or "chargeback"  # chargeback | correction | bonus | fraud
    adj = {
        "id": str(uuid.uuid4()),
        "model_id": model_id,
        "delta_coins": delta,
        "kind": kind,
        "reason": reason,
        "created_at": now_iso(),
    }
    await db.earnings_adjustments.insert_one(adj); adj.pop("_id", None)
    await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": delta}})
    await manager.send_to_model(model_id, {"type": "earnings_adjusted", "delta": delta, "reason": reason})
    return adj

# ---------- Model gifts breakdown ----------
@api.get("/model/gifts/breakdown")
async def model_gifts_breakdown(m=Depends(current_model)):
    """Aggregate gifts received by the current model, grouped by gift catalog id."""
    pipeline = [
        {"$match": {"model_id": m["id"]}},
        {"$group": {
            "_id": "$gift_id",
            "count": {"$sum": 1},
            "coins": {"$sum": "$coins"},
        }},
    ]
    agg = await db.gifts.aggregate(pipeline).to_list(200)
    out = []
    for row in agg:
        meta = next((g for g in GIFTS if g["id"] == row["_id"]), None)
        out.append({
            "gift_id": row["_id"],
            "count": row["count"],
            "coins": row["coins"],
            "emoji": meta["emoji"] if meta else "🎁",
            "name": meta["name"] if meta else row["_id"],
            "cost": meta["cost"] if meta else 0,
        })
    out.sort(key=lambda x: (-x["coins"], -x["count"]))
    total_coins = sum(x["coins"] for x in out)
    total_count = sum(x["count"] for x in out)
    return {"total_coins": total_coins, "total_count": total_count, "gifts": out}

@api.get("/admin/users")
async def admin_list_users(q: Optional[str] = None, _=Depends(require_admin)):
    """List all users. Optional ?q= substring match on email or display_name (case-insensitive)."""
    query = {}
    if q and q.strip():
        rx = {"$regex": q.strip(), "$options": "i"}
        query = {"$or": [{"email": rx}, {"display_name": rx}, {"country": rx}]}
    docs = await db.users.find(query, {"_id": 0, "password_hash": 0}).to_list(500)
    # Enrich with ASN if last_ip present
    for u in docs:
        if u.get("last_ip"):
            geo = geolocate_ip(u["last_ip"])
            u["asn"] = geo.get("asn")
            u["isp"] = geo.get("isp")
            u["is_hosting"] = geo.get("hosting", False)
            u["is_proxy"] = geo.get("proxy", False)
    return docs

# ---------- Friends ----------
@api.get("/friends")
async def list_friends(user=Depends(current_user)):
    docs = await db.friends.find({"user_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(500)
    out = []
    for f in docs:
        m = await db.models.find_one({"id": f["model_id"]}, {"_id": 0})
        if m:
            out.append({"friend_since": f["created_at"], "model": m})
    return out

@api.post("/friends/{model_id}")
async def add_friend(model_id: str, user=Depends(current_user)):
    model = await db.models.find_one({"id": model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    existing = await db.friends.find_one({"user_id": user["id"], "model_id": model_id})
    if existing:
        return {"added": False, "already_friend": True}
    await db.friends.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "created_at": now_iso(),
    })
    return {"added": True}

@api.delete("/friends/{model_id}")
async def remove_friend(model_id: str, user=Depends(current_user)):
    r = await db.friends.delete_one({"user_id": user["id"], "model_id": model_id})
    return {"removed": r.deleted_count}

@api.get("/friends/{model_id}/status")
async def friend_status(model_id: str, user=Depends(current_user)):
    f = await db.friends.find_one({"user_id": user["id"], "model_id": model_id})
    return {"is_friend": bool(f)}

# ---------- Model-side friend request (mirrors /friends but for model→user) ----------
@api.get("/model/friends/{user_id}/status")
async def model_friend_status(user_id: str, m=Depends(current_model)):
    """Model checks whether she's already friended with a specific user."""
    f = await db.friends.find_one({"user_id": user_id, "model_id": m["id"]})
    return {"is_friend": bool(f)}

@api.post("/model/friends/{user_id}")
async def model_add_friend(user_id: str, m=Depends(current_model)):
    """Model sends a friend request to a user (creates the same record used for user→model friending)."""
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    existing = await db.friends.find_one({"user_id": user_id, "model_id": m["id"]})
    if existing:
        return {"added": False, "already_friend": True}
    await db.friends.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "model_id": m["id"],
        "initiated_by": "model",
        "created_at": now_iso(),
    })
    # Notify the user so they can see "You're now connected"
    await manager.send_to_user(user_id, {
        "type": "friend_added",
        "model_id": m["id"],
        "model_name": m.get("name"),
    })
    return {"added": True}

@api.delete("/model/friends/{user_id}")
async def model_remove_friend(user_id: str, m=Depends(current_model)):
    r = await db.friends.delete_one({"user_id": user_id, "model_id": m["id"]})
    return {"removed": r.deleted_count}

# ---------- Model Auth & Dashboard ----------
@api.post("/model/auth/login")
async def model_login(body: ModelLoginIn, request: Request):
    ip = client_ip(request)
    geo = geolocate_ip(ip)
    block = await is_ip_blocked(ip, geo.get("asn"))
    if block:
        raise HTTPException(403, f"Access denied · IP blocked ({block.get('reason') or 'security policy'})")
    # Normalize email so `Bebel@gomeet.com`, `BEBEL@gomeet.com`, and `bebel@gomeet.com` all match.
    login_email = (body.email or "").strip().lower()
    m = await db.models.find_one({"login_email": login_email})
    if not m or not verify_pw(body.password, m.get("password_hash", "")):
        raise HTTPException(401, "Invalid model credentials")
    if m.get("is_disabled"):
        raise HTTPException(403, m.get("disabled_reason") or "Your account has been disabled. Please contact support.")
    geo = geolocate_ip(client_ip(request))
    # Iter-40: auto-flip the model to Online at login so fans can find her
    # immediately. She can still toggle off from the Dashboard header.
    updates = {"last_ip": geo["ip"], "last_seen_at": now_iso(), "is_online": True}
    if geo["country_code"]:
        updates["detected_country_code"] = geo["country_code"]
        updates["detected_country"] = geo["country"]
    await db.models.update_one({"id": m["id"]}, {"$set": updates})
    token = sign_token({"sub": m["id"], "role": "model"})
    m.pop("_id", None); m.pop("password_hash", None)
    m.update(updates)
    return {"token": token, "model": m}

@api.get("/model/me")
async def model_me(m=Depends(current_model)):
    m.pop("password_hash", None)
    up, dn = int(m.get("rating_up", 0) or 0), int(m.get("rating_down", 0) or 0)
    total = up + dn
    m["rating_score"] = round(100.0 * up / total, 1) if total > 0 else None
    m["rating_count"] = total
    m["followers_count"] = int(m.get("followers_count", 0) or 0)
    return m

@api.patch("/model/me")
async def model_update_me(body: ModelUpdateIn, m=Depends(current_model)):
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    # Enforce sane bounds on model-settable prices
    if "private_price_per_min" in updates:
        updates["private_price_per_min"] = max(1, min(int(updates["private_price_per_min"]), 240))
    if "live_entry_price" in updates:
        updates["live_entry_price"] = max(0, min(int(updates["live_entry_price"]), 1000))
    if "take_private_fee" in updates:
        updates["take_private_fee"] = max(0, min(int(updates["take_private_fee"]), 10000))
    if "name" in updates:
        v = str(updates["name"]).strip()[:60]
        if len(v) < 2:
            raise HTTPException(400, "Name must be at least 2 characters")
        updates["name"] = v
    if "live_title" in updates:
        updates["live_title"] = str(updates["live_title"]).strip()[:80]
    if updates:
        await db.models.update_one({"id": m["id"]}, {"$set": updates})
    doc = await db.models.find_one({"id": m["id"]}, {"_id": 0, "password_hash": 0})
    return doc

@api.post("/model/live/toggle")
async def model_toggle_live(m=Depends(current_model)):
    if m.get("kyc_status") != "approved":
        raise HTTPException(403, "Complete KYC verification before going live")
    new_status = not m.get("is_live", False)
    updates = {"is_live": new_status}
    if new_status:
        updates["is_online"] = True  # going live forces online
        # Create a broadcast session with a fresh Agora channel
        session = {
            "id": str(uuid.uuid4()),
            "model_id": m["id"],
            "channel": f"live-{uuid.uuid4().hex[:12]}",
            "entry_price": int(LIVE_ENTRY_PRICE_DEFAULT if m.get("live_entry_price") is None else m.get("live_entry_price")),
            "goal_coins": int(m.get("live_goal_coins") or 0),
            "goal_progress": 0,
            "banned_users": [],
            "muted_users": [],
            "started_at": now_iso(),
            "viewers": [],
            "status": "live",
            "title": m.get("live_title") or "",
        }
        await db.live_sessions.insert_one(session)
        updates["live_session_id"] = session["id"]
        updates["live_channel"] = session["channel"]
    else:
        sid = m.get("live_session_id")
        if sid:
            await db.live_sessions.update_one({"id": sid}, {"$set": {"status": "ended", "ended_at": now_iso()}})
            sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
            for vid in (sess or {}).get("viewers", []):
                await manager.send_to_user(vid, {"type": "live_ended", "model_id": m["id"]})
        updates["live_session_id"] = None
        updates["live_channel"] = None
    await db.models.update_one({"id": m["id"]}, {"$set": updates})
    # Broadcast to ALL users so the Live page + Discover refresh in real time
    await manager.broadcast_users({
        "type": "live_started" if new_status else "live_ended",
        "model_id": m["id"],
        "model_name": m.get("name"),
        "photo_url": m.get("photo_url"),
    })
    # Personal live-start alert to every follower — fills up the live room fast
    if new_status:
        follows = await db.follows.find({"model_id": m["id"]}, {"_id": 0, "user_id": 1}).to_list(5000)
        for f in follows:
            uid = f.get("user_id")
            if not uid:
                continue
            await manager.send_to_user(uid, {
                "type": "followed_model_live",
                "model_id": m["id"],
                "model_name": m.get("name"),
                "photo_url": m.get("photo_url"),
            })
            try:
                await send_push_to_user(
                    uid,
                    title=f"🔴 {m.get('name') or 'Your favorite'} is LIVE",
                    body="Tap to join her live show now",
                    data={"type": "live", "model_id": m["id"]},
                )
            except Exception:
                pass
    resp = {"is_live": new_status, "is_online": updates.get("is_online", m.get("is_online", True))}
    if new_status:
        uid = int(str(uuid.uuid4().int)[:9])
        resp["session_id"] = updates["live_session_id"]
        resp["channel"] = updates["live_channel"]
        resp["entry_price"] = int(LIVE_ENTRY_PRICE_DEFAULT if m.get("live_entry_price") is None else m.get("live_entry_price"))
        resp["goal_coins"] = int(m.get("live_goal_coins") or 0)
        resp["agora"] = {
            "app_id": os.environ.get("AGORA_APP_ID", ""),
            "token": build_agora_token(updates["live_channel"], uid),
            "uid": uid,
            "channel": updates["live_channel"],
        }
    return resp

# ---------- Live broadcast rooms ----------
async def _viewer_avatars(viewer_ids: list, limit: int = 3) -> list:
    """Return up to `limit` viewer profile snapshots (id + display_name + avatar_url)
    for stacked-bubble UI. Most recently added viewers first (end of the list)."""
    if not viewer_ids:
        return []
    subset = list(viewer_ids)[-limit:][::-1]
    docs = await db.users.find(
        {"id": {"$in": subset}}, {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1}
    ).to_list(limit)
    by_id = {d["id"]: d for d in docs}
    return [by_id[uid] for uid in subset if uid in by_id]


async def _top_viewer_bubbles(model_id: str, viewer_ids: list, limit: int = 2) -> list:
    """TikTok-style top viewers by lifetime gift spend to THIS model, restricted
    to users currently in the session. Falls back to most-recent joiners if
    nobody has tipped yet. Includes each viewer's equipped avatar `frame_key`."""
    if not viewer_ids:
        return []
    agg = await db.gifts.aggregate([
        {"$match": {"model_id": model_id, "user_id": {"$in": list(viewer_ids)}}},
        {"$group": {"_id": "$user_id", "total": {"$sum": "$cost"}}},
        {"$sort": {"total": -1}},
        {"$limit": limit},
    ]).to_list(limit)
    ranked_ids = [r["_id"] for r in agg]
    remaining = [uid for uid in reversed(viewer_ids) if uid not in ranked_ids]
    while len(ranked_ids) < limit and remaining:
        ranked_ids.append(remaining.pop(0))
    ranked_ids = ranked_ids[:limit]
    if not ranked_ids:
        return []
    docs = await db.users.find(
        {"id": {"$in": ranked_ids}}, {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1}
    ).to_list(limit)
    by_id = {d["id"]: d for d in docs}
    totals = {r["_id"]: r["total"] for r in agg}
    out = []
    for uid in ranked_ids:
        if uid not in by_id:
            continue
        entry = {**by_id[uid], "gift_coins": int(totals.get(uid, 0))}
        try:
            cos = await _get_active_cosmetics(uid)
            if cos.get("frame"):
                entry["frame_key"] = cos["frame"].get("asset_key")
        except Exception:
            pass
        out.append(entry)
    return out


@api.get("/live/{model_id}/top_viewers")
async def live_top_viewers(model_id: str, period: str = "all", user=Depends(current_user)):
    """Ranked viewers currently in the model's live session — for the TikTok
    'Viewer rankings' drawer. `period=weekly` scopes to the current week's
    gifts (Monday reset) so this doubles as the Guardian leaderboard."""
    session = await db.live_sessions.find_one({"model_id": model_id, "ended_at": None}, {"_id": 0})
    if not session:
        return {"viewers": [], "period": period}
    viewer_ids = session.get("viewers", [])
    if not viewer_ids:
        return {"viewers": [], "period": period}
    match = {"model_id": model_id, "user_id": {"$in": viewer_ids}}
    if period == "weekly":
        now = datetime.now(timezone.utc)
        start_of_week = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        match["created_at"] = {"$gte": start_of_week.isoformat()}
    agg = await db.gifts.aggregate([
        {"$match": match},
        {"$group": {"_id": "$user_id", "total": {"$sum": "$cost"}}},
        {"$sort": {"total": -1}},
    ]).to_list(200)
    totals = {r["_id"]: int(r["total"]) for r in agg}
    docs = await db.users.find(
        {"id": {"$in": viewer_ids}},
        {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1}
    ).to_list(200)
    rows = []
    for d in docs:
        row = {
            "id": d["id"],
            "display_name": d.get("display_name") or "Anon",
            "avatar_url": d.get("avatar_url"),
            "gift_coins": totals.get(d["id"], 0),
        }
        try:
            cos = await _get_active_cosmetics(d["id"])
            if cos.get("frame"):
                row["frame_key"] = cos["frame"].get("asset_key")
        except Exception:
            pass
        rows.append(row)
    rows.sort(key=lambda r: r["gift_coins"], reverse=True)
    return {"viewers": rows[:50], "period": period}


@api.get("/live/{model_id}/session")
async def get_live_session(model_id: str, user=Depends(current_user)):
    """Get details of a model's current live session for the join preview screen."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "password_hash": 0})
    if not m or not m.get("is_live"):
        raise HTTPException(404, "Model is not live right now")
    sid = m.get("live_session_id")
    session = await db.live_sessions.find_one({"id": sid}, {"_id": 0}) if sid else None
    if not session:
        raise HTTPException(404, "Live session not found")
    already_in = user["id"] in session.get("viewers", [])
    viewer_ids = session.get("viewers", [])
    # Follow state so the top-bar can render the +/✓ pill
    is_following = bool(await db.follows.find_one({"user_id": user["id"], "model_id": model_id}))
    m["is_following"] = is_following
    return {
        "model": m,
        "session_id": session["id"],
        "entry_price": session.get("entry_price", LIVE_ENTRY_PRICE_DEFAULT),
        "viewer_count": len(viewer_ids),
        "viewer_avatars": await _top_viewer_bubbles(model_id, viewer_ids, 3),
        "goal_coins": session.get("goal_coins", 0),
        "goal_progress": session.get("goal_progress", 0),
        "already_in": already_in,
        "user_coins": user.get("coins", 0),
    }

@api.post("/live/{model_id}/join")
async def join_live(model_id: str, user=Depends(current_user)):
    """Deduct one-time entry fee and return an Agora AUDIENCE token."""
    await _ensure_user_active(user)
    m = await db.models.find_one({"id": model_id})
    if not m or not m.get("is_live"):
        raise HTTPException(404, "Model is not live")
    sid = m.get("live_session_id")
    session = await db.live_sessions.find_one({"id": sid}) if sid else None
    if not session or session.get("status") != "live":
        raise HTTPException(404, "No active live session")
    price = int(session.get("entry_price", LIVE_ENTRY_PRICE_DEFAULT))
    if user["id"] in session.get("banned_users", []):
        raise HTTPException(403, "You have been banned from this live room")
    already_in = user["id"] in session.get("viewers", [])
    # Only charge on first entry (allow rejoining if user reconnects)
    if not already_in:
        if user.get("coins", 0) < price:
            raise HTTPException(402, f"Need {price} coins to enter this live show")
        await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -price}})
        await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": int(price * MODEL_SHARE)}})
        await db.live_sessions.update_one({"id": sid}, {"$addToSet": {"viewers": user["id"]}})
        # Re-read session to get the accurate viewer list AFTER the addToSet
        fresh = await db.live_sessions.find_one({"id": sid}, {"_id": 0, "viewers": 1})
        current_viewers = fresh.get("viewers", [])
        joined_evt = {
            "type": "live_viewer_joined",
            "model_id": model_id,
            "user_id": user["id"],
            "user_name": user.get("display_name") or user.get("email", "").split("@")[0],
            "coins": price,
            "viewer_count": len(current_viewers),
            "viewer_avatars": await _top_viewer_bubbles(model_id, current_viewers, 3),
        }
        # Attach an entry effect (7-day rental) if the user has one equipped
        try:
            cosmetics = await _get_active_cosmetics(user["id"])
            if cosmetics.get("entry_effect"):
                joined_evt["entry_effect"] = {
                    "asset_key": cosmetics["entry_effect"].get("asset_key"),
                    "emoji": cosmetics["entry_effect"].get("emoji"),
                    "name": cosmetics["entry_effect"].get("name"),
                }
        except Exception:
            pass
        # Notify the model + every OTHER viewer already in the room so their ticker updates
        await manager.send_to_model(model_id, joined_evt)
        for vid in current_viewers:
            if vid != user["id"]:
                await manager.send_to_user(vid, joined_evt)
    uid = int(str(uuid.uuid4().int)[:9])
    # Fresh snapshot AFTER the join so the joining client updates its
    # top-viewer bubble immediately (previously the user only saw themselves
    # after a second viewer arrived and re-triggered the WS event).
    latest = await db.live_sessions.find_one({"id": sid}, {"_id": 0, "viewers": 1})
    latest_viewers = latest.get("viewers", []) if latest else []
    return {
        "session_id": session["id"],
        "channel": session["channel"],
        "entry_price": price,
        "charged": (not already_in) and price or 0,
        "viewer_count": len(latest_viewers),
        "viewer_avatars": await _top_viewer_bubbles(model_id, latest_viewers, 3),
        "agora": {
            "app_id": os.environ.get("AGORA_APP_ID", ""),
            "token": build_agora_token(session["channel"], uid),
            "uid": uid,
            "channel": session["channel"],
        },
    }

@api.post("/live/{model_id}/leave")
async def leave_live(model_id: str, user=Depends(current_user)):
    m = await db.models.find_one({"id": model_id})
    if not m:
        return {"ok": True}
    sid = m.get("live_session_id")
    if sid:
        await db.live_sessions.update_one({"id": sid}, {"$pull": {"viewers": user["id"]}})
        fresh = await db.live_sessions.find_one({"id": sid}, {"_id": 0, "viewers": 1})
        current_viewers = fresh.get("viewers", []) if fresh else []
        left_evt = {
            "type": "live_viewer_left",
            "model_id": model_id,
            "user_id": user["id"],
            "viewer_count": len(current_viewers),
            "viewer_avatars": await _top_viewer_bubbles(model_id, current_viewers, 3),
        }
        await manager.send_to_model(model_id, left_evt)
        for vid in current_viewers:
            await manager.send_to_user(vid, left_evt)
    return {"ok": True}

@api.post("/live/{model_id}/message")
async def live_room_message(model_id: str, body: LiveMessageIn, user=Depends(current_user)):
    """Send a chat message or gift into a live broadcast room."""
    m = await db.models.find_one({"id": model_id})
    if not m or not m.get("is_live"):
        raise HTTPException(404, "Model is not live")
    sid = m.get("live_session_id")
    session = await db.live_sessions.find_one({"id": sid}) if sid else None
    if not session or user["id"] not in session.get("viewers", []):
        raise HTTPException(403, "Join the live room first")
    if user["id"] in session.get("banned_users", []):
        raise HTTPException(403, "You have been banned from this live room")
    if user["id"] in session.get("muted_users", []) and body.text and not body.gift_id:
        raise HTTPException(403, "You are muted in this room — gifts still work")

    gift_meta = None
    if body.gift_id:
        gift = next((g for g in GIFTS if g["id"] == body.gift_id), None)
        if not gift:
            raise HTTPException(400, "Invalid gift")
        u = await db.users.find_one({"id": user["id"]})
        if u.get("coins", 0) < gift["cost"]:
            raise HTTPException(402, "Insufficient coins")
        await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -gift["cost"]}})
        await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": int(gift["cost"] * MODEL_SHARE)}})
        # Bump tipping-goal progress for this session
        await db.live_sessions.update_one({"id": sid}, {"$inc": {"goal_progress": gift["cost"]}})
        gift_meta = gift
        await db.gifts.insert_one({
            "id": str(uuid.uuid4()),
            "user_id": user["id"],
            "model_id": model_id,
            "gift_id": body.gift_id,
            "coins": gift["cost"],
            "context": "live",
            "created_at": now_iso(),
        })

    if not body.text and not gift_meta:
        raise HTTPException(400, "Empty message")

    # Broadcast to all viewers + the model
    payload = {
        "type": "live_message",
        "model_id": model_id,
        "user_id": user["id"],
        "user_name": user.get("display_name") or user.get("email", "").split("@")[0],
        "avatar_url": user.get("avatar_url"),
        "text": body.text,
        "gift": gift_meta and {"emoji": gift_meta["emoji"], "name": gift_meta["name"], "cost": gift_meta["cost"]},
        "created_at": now_iso(),
    }
    await manager.send_to_model(model_id, payload)
    for vid in session.get("viewers", []):
        await manager.send_to_user(vid, payload)
    if gift_meta:
        # Refresh goal progress reactively
        fresh = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
        goal_evt = {
            "type": "live_goal_progress",
            "model_id": model_id,
            "goal_coins": fresh.get("goal_coins", 0),
            "goal_progress": fresh.get("goal_progress", 0),
        }
        await manager.send_to_model(model_id, goal_evt)
        for vid in session.get("viewers", []):
            await manager.send_to_user(vid, goal_evt)
    return {"sent": True}

@api.post("/live/{model_id}/heart")
async def live_heart(model_id: str, user=Depends(current_user)):
    """Fire an animation-only heart event to model + all other viewers.
    Does NOT create a chat message — the client renders a floating heart."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "live_session_id": 1, "is_live": 1})
    if not m or not m.get("is_live") or not m.get("live_session_id"):
        return {"sent": False}
    sess = await db.live_sessions.find_one({"id": m["live_session_id"]}, {"_id": 0, "viewers": 1})
    payload = {"type": "live_heart", "model_id": model_id, "user_id": user["id"]}
    await manager.send_to_model(model_id, payload)
    for vid in (sess or {}).get("viewers", []):
        if vid != user["id"]:
            await manager.send_to_user(vid, payload)
    return {"sent": True}

class ModelLiveMessageIn(BaseModel):
    text: str

@api.post("/model/live/message")
async def model_live_message(body: ModelLiveMessageIn, m=Depends(current_model)):
    """Model sends a text message into her OWN live broadcast (host chat entry).
    Fans out to model's own WS AND every viewer."""
    if not body.text or not body.text.strip():
        raise HTTPException(400, "Empty message")
    sid = m.get("live_session_id")
    if not sid:
        raise HTTPException(400, "Not currently live")
    sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0, "viewers": 1})
    payload = {
        "type": "live_message",
        "model_id": m["id"],
        "user_id": m["id"],
        "user_name": m.get("name", "Host"),
        "avatar_url": m.get("photo_url"),
        "text": body.text,
        "is_host": True,
        "created_at": now_iso(),
    }
    await manager.send_to_model(m["id"], payload)
    for vid in (sess or {}).get("viewers", []):
        await manager.send_to_user(vid, payload)
    return {"sent": True}



@api.post("/model/live/goal")
async def model_set_live_goal(body: dict, m=Depends(current_model)):
    """Model updates her tipping goal for the CURRENT live session AND default for future sessions."""
    goal = max(0, int(body.get("goal_coins") or 0))
    await db.models.update_one({"id": m["id"]}, {"$set": {"live_goal_coins": goal}})
    sid = m.get("live_session_id")
    if sid:
        await db.live_sessions.update_one({"id": sid}, {"$set": {"goal_coins": goal}})
        sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
        payload = {
            "type": "live_goal_progress",
            "model_id": m["id"],
            "goal_coins": goal,
            "goal_progress": (sess or {}).get("goal_progress", 0),
        }
        # Push to model's own channel so her dashboard reflects immediately
        await manager.send_to_model(m["id"], payload)
        for vid in (sess or {}).get("viewers", []):
            await manager.send_to_user(vid, payload)
    return {"goal_coins": goal}

@api.get("/model/live/state")
async def model_live_state(m=Depends(current_model)):
    """Return the model's current live session so the broadcast UI can sync after
    a soft reload (goal_progress, viewers, earnings-so-far, etc.)."""
    sid = m.get("live_session_id")
    if not sid:
        return {"is_live": False}
    sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
    if not sess:
        return {"is_live": False}
    # Earnings-so-far for THIS session: sum of entry fees + gift coins from viewers in this session
    entry_earnings = int(sess.get("entry_price", 0)) * len(sess.get("viewers", []))
    gift_docs = await db.gifts.find({
        "model_id": m["id"],
        "context": "live",
        "created_at": {"$gte": sess.get("started_at", "")},
    }, {"_id": 0}).to_list(1000)
    gift_earnings = sum(int(g.get("coins", 0)) for g in gift_docs)
    # Model earns MODEL_SHARE of every coin
    session_earnings = int((entry_earnings + gift_earnings) * MODEL_SHARE)
    return {
        "is_live": True,
        "session_id": sid,
        "channel": sess["channel"],
        "started_at": sess.get("started_at"),
        "viewer_count": len(sess.get("viewers", [])),
        "goal_coins": sess.get("goal_coins", 0),
        "goal_progress": sess.get("goal_progress", 0),
        "session_earnings": session_earnings,
        "entry_price": sess.get("entry_price", LIVE_ENTRY_PRICE_DEFAULT),
    }

@api.post("/model/live/ban_user/{user_id}")
async def model_ban_user_in_live(user_id: str, m=Depends(current_model)):
    """Ban a viewer from the current live session — kicks them + adds to banlist."""
    sid = m.get("live_session_id")
    if not sid:
        raise HTTPException(400, "Not currently live")
    await db.live_sessions.update_one({"id": sid}, {
        "$addToSet": {"banned_users": user_id},
        "$pull": {"viewers": user_id},
    })
    await manager.send_to_user(user_id, {"type": "live_kicked", "model_id": m["id"], "reason": "banned"})
    return {"banned": user_id}

@api.post("/model/live/mute_user/{user_id}")
async def model_mute_user_in_live(user_id: str, m=Depends(current_model)):
    sid = m.get("live_session_id")
    if not sid:
        raise HTTPException(400, "Not currently live")
    await db.live_sessions.update_one({"id": sid}, {"$addToSet": {"muted_users": user_id}})
    await manager.send_to_user(user_id, {"type": "live_muted", "model_id": m["id"]})
    return {"muted": user_id}

@api.post("/model/live/unmute_user/{user_id}")
async def model_unmute_user_in_live(user_id: str, m=Depends(current_model)):
    sid = m.get("live_session_id")
    if not sid:
        raise HTTPException(400, "Not currently live")
    await db.live_sessions.update_one({"id": sid}, {"$pull": {"muted_users": user_id}})
    # Fire WS so the viewer's "You are muted" banner clears without a refresh
    # (bug from Msg 1063 — mute cleared server-side but banner stuck).
    await manager.send_to_user(user_id, {"type": "live_unmuted", "model_id": m["id"]})
    return {"unmuted": user_id}

@api.get("/live/{model_id}/check")
async def live_check(model_id: str, user=Depends(current_user)):
    """Lightweight polling endpoint used by viewers on mobile to detect bans / end
    when the WebSocket drops. Returns {allowed, banned, active}."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "id": 1, "live_session_id": 1, "is_live": 1})
    if not m or not m.get("is_live") or not m.get("live_session_id"):
        return {"allowed": False, "banned": False, "active": False}
    sess = await db.live_sessions.find_one({"id": m["live_session_id"]}, {"_id": 0, "banned_users": 1, "viewers": 1, "status": 1})
    if not sess or sess.get("status") != "live":
        return {"allowed": False, "banned": False, "active": False}
    banned = user["id"] in (sess.get("banned_users") or [])
    return {
        "allowed": (not banned) and user["id"] in (sess.get("viewers") or []),
        "banned": banned,
        "active": True,
    }


@api.get("/live/{model_id}/viewers")
async def list_live_viewers(model_id: str, m=Depends(current_model)):
    if m["id"] != model_id:
        raise HTTPException(403, "Not your session")
    sid = m.get("live_session_id")
    session = await db.live_sessions.find_one({"id": sid}, {"_id": 0}) if sid else None
    if not session:
        return {"count": 0, "viewers": []}
    users = await db.users.find(
        {"id": {"$in": session.get("viewers", [])}},
        {"_id": 0, "password_hash": 0}
    ).to_list(500)
    # Hydrate `frame_key` so the Manage-Viewers drawer can render each viewer's
    # equipped avatar frame — matches the ranking-drawer UI (bug from Msg 1085).
    for u in users:
        try:
            cos = await _get_active_cosmetics(u["id"])
            if cos.get("frame"):
                u["frame_key"] = cos["frame"].get("asset_key")
        except Exception:
            pass
    return {"count": len(users), "viewers": users}

@api.post("/model/online/toggle")
async def model_toggle_online(m=Depends(current_model)):
    new_status = not m.get("is_online", True)
    updates = {"is_online": new_status}
    # If going offline, also turn off live and stop showing in discover
    if not new_status:
        updates["is_live"] = False
        # If she was broadcasting, tell all viewers the show is ending
        sid = m.get("live_session_id")
        if sid:
            sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
            for vid in (sess or {}).get("viewers", []):
                await manager.send_to_user(vid, {"type": "live_ended", "model_id": m["id"]})
            await db.live_sessions.update_one({"id": sid}, {"$set": {"status": "ended", "ended_at": now_iso()}})
            updates["live_session_id"] = None
            updates["live_channel"] = None
    await db.models.update_one({"id": m["id"]}, {"$set": updates})
    # Fan out presence change so every open chat / discover / live page updates instantly
    await manager.broadcast_users({
        "type": "presence",
        "model_id": m["id"],
        "is_online": new_status,
        "is_live": updates.get("is_live", m.get("is_live", False)),
    })
    return {"is_online": new_status, "is_live": updates.get("is_live", m.get("is_live", False))}

@api.post("/model/auth/logout")
async def model_logout(m=Depends(current_model)):
    """
    Model tapping "Sign out" must go OFFLINE (is_online=false, is_live=false)
    so she doesn't stay listed as online-but-unreachable while she's signed out.
    """
    updates = {"is_online": False, "is_live": False}
    sid = m.get("live_session_id")
    if sid:
        sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
        for vid in (sess or {}).get("viewers", []):
            await manager.send_to_user(vid, {"type": "live_ended", "model_id": m["id"]})
        await db.live_sessions.update_one({"id": sid}, {"$set": {"status": "ended", "ended_at": now_iso()}})
        updates["live_session_id"] = None
        updates["live_channel"] = None
    await db.models.update_one({"id": m["id"]}, {"$set": updates})
    await manager.broadcast_users({"type": "presence", "model_id": m["id"], "is_online": False, "is_live": False})
    return {"ok": True}


@api.get("/model/earnings")
async def model_earnings(m=Depends(current_model)):
    total = m.get("total_earnings_coins", 0)
    # Recent calls in the last 30 days
    calls = await db.calls.find({"model_id": m["id"]}, {"_id": 0}).sort("started_at", -1).to_list(50)
    gifts = await db.gifts.find({"model_id": m["id"]}, {"_id": 0}).sort("created_at", -1).to_list(50)
    total_calls = len(calls)
    total_minutes = sum(max(1, round(c.get("coins_billed", 0) / max(c.get("rate_per_min", 1), 1))) for c in calls)
    return {
        "total_earnings_coins": total,
        "usd_equivalent": round(total * 0.005, 2),  # illustrative: 200 coins ≈ $1
        "total_calls": total_calls,
        "total_minutes": total_minutes,
        "total_gifts": len(gifts),
        "recent_calls": calls[:10],
        "recent_gifts": gifts[:10],
    }

@api.get("/model/incoming_calls")
async def model_incoming_calls(m=Depends(current_model)):
    calls = await db.calls.find({"model_id": m["id"], "status": "live"}, {"_id": 0}).sort("started_at", -1).to_list(20)
    # Enrich with caller info
    out = []
    for c in calls:
        u = await db.users.find_one({"id": c["user_id"]}, {"_id": 0, "password_hash": 0})
        c["caller"] = {
            "id": u.get("id") if u else None,
            "display_name": u.get("display_name") if u else "User",
            "avatar_url": u.get("avatar_url") if u else None,
            "country": u.get("country") if u else None,
            "country_code": u.get("country_code") if u else None,
            "city": u.get("city") if u else None,
        }
        # Agora token for the model to join
        uid = int(str(uuid.uuid4().int)[:9])
        c["agora"] = {
            "app_id": os.environ.get("AGORA_APP_ID", ""),
            "token": build_agora_token(c["channel"], uid),
            "uid": uid,
            "channel": c["channel"],
        }
        out.append(c)
    return out

def _preview_for(m: dict, lang: str) -> str:
    """Pick the best text preview for a conversation row given the viewer's
    preferred language. Returns the translated copy if it exists and the
    target language matches, otherwise falls back to the original text /
    gift caption."""
    if m.get("gift_name"):
        return f"{m.get('gift_name')} 🎁"
    if lang and m.get("translated_text") and m.get("target_lang") == lang:
        return m["translated_text"]
    if m.get("translated_text") and (not m.get("source_lang") or m.get("source_lang") != lang):
        return m["translated_text"]
    return m.get("text") or ""

async def _preview_for_lang(m: dict, viewer_lang: str) -> str:
    """Async preview: guarantees the returned string is in the viewer's language.
    If the stored translation matches, return it. Otherwise translate on-the-fly
    (Gemini) and persist the result on the message doc for future reads."""
    if m.get("gift_name"):
        return f"{m.get('gift_name')} 🎁"
    text = m.get("text") or ""
    if not text.strip():
        return m.get("translated_text") or ""
    tgt = _norm_lang(viewer_lang)
    src = _norm_lang(m.get("source_lang") or "")
    # Original text is already in the viewer's language -> no translation needed
    if src and src == tgt:
        return text
    # Stored translation already targets the viewer's language
    if m.get("translated_text") and _norm_lang(m.get("target_lang") or "") == tgt:
        return m["translated_text"]
    # Per-language cache directly on the message doc
    cache = m.get("translations") or {}
    if tgt in cache and cache[tgt]:
        return cache[tgt]
    # Fallback: translate from source (or existing target) into viewer's language
    tr = await translate_text(text, src or "en", tgt)
    translated = tr["translated"] or text
    try:
        await db.messages.update_one({"id": m["id"]}, {"$set": {f"translations.{tgt}": translated}})
    except Exception:
        pass
    return translated


async def _hydrate_translations(docs: list, viewer_lang: str) -> list:
    """Ensure every text message in `docs` has a `translated_text` field in the
    viewer's language. Mutates docs in-place and returns them."""
    tgt = _norm_lang(viewer_lang)
    for d in docs:
        if d.get("gift_name") or not d.get("text"):
            continue
        src = _norm_lang(d.get("source_lang") or "")
        if src == tgt:
            d["translated_text"] = None
            d["target_lang"] = tgt
            continue
        if d.get("translated_text") and _norm_lang(d.get("target_lang") or "") == tgt:
            continue
        cache = d.get("translations") or {}
        if tgt in cache and cache[tgt]:
            d["translated_text"] = cache[tgt]
            d["target_lang"] = tgt
            continue
        tr = await translate_text(d["text"], src or "en", tgt)
        translated = tr["translated"] or d["text"]
        d["translated_text"] = translated
        d["target_lang"] = tgt
        try:
            await db.messages.update_one({"id": d["id"]}, {"$set": {f"translations.{tgt}": translated}})
        except Exception:
            pass
    return docs

@api.get("/model/messages")
async def model_messages(m=Depends(current_model)):
    # group messages by user; compute unread count of user→model msgs the model
    # hasn't read yet (`read_by_model` flag written by /model/messages/{user_id}/read).
    lang = m.get("primary_language") or _model_primary_lang(m) or "en"
    conv = {}
    async for msg in db.messages.find({"model_id": m["id"], "is_call": {"$ne": True}}).sort("created_at", -1):
        uid = msg["user_id"]
        if uid not in conv:
            conv[uid] = {
                "user_id": uid,
                "last_message": await _preview_for_lang(msg, lang),
                "last_at": msg["created_at"],
                "unread": 0,
            }
    unread_pipeline = [
        {"$match": {"model_id": m["id"], "sender": "user", "read_by_model": {"$ne": True}, "is_call": {"$ne": True}}},
        {"$group": {"_id": "$user_id", "n": {"$sum": 1}}},
    ]
    async for row in db.messages.aggregate(unread_pipeline):
        if row["_id"] in conv:
            conv[row["_id"]]["unread"] = row["n"]
    out = []
    for uid, c in conv.items():
        u = await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})
        if u:
            u["is_online"] = await is_user_online(uid)
            out.append({**c, "user": u})
    out.sort(key=lambda x: x["last_at"], reverse=True)
    return out


@api.get("/model/messages/unread_count")
async def model_unread_count(m=Depends(current_model)):
    n = await db.messages.count_documents(
        {"model_id": m["id"], "sender": "user", "read_by_model": {"$ne": True}, "is_call": {"$ne": True}}
    )
    return {"unread": int(n)}


@api.post("/model/messages/{user_id}/read")
async def model_mark_thread_read(user_id: str, m=Depends(current_model)):
    await db.messages.update_many(
        {"user_id": user_id, "model_id": m["id"], "sender": "user", "read_by_model": {"$ne": True}},
        {"$set": {"read_by_model": True, "read_by_model_at": now_iso()}},
    )
    return {"ok": True}

@api.get("/model/messages/{user_id}")
async def model_get_thread(user_id: str, call_id: Optional[str] = None, m=Depends(current_model)):
    # If `call_id` is passed, return ONLY that call's chat messages.
    if call_id:
        query = {"user_id": user_id, "model_id": m["id"], "call_id": call_id}
    else:
        query = {"user_id": user_id, "model_id": m["id"], "is_call": {"$ne": True}}
    docs = await db.messages.find(query, {"_id": 0}).sort("created_at", 1).to_list(500)
    docs = await _hydrate_translations(docs, m.get("primary_language") or _model_primary_lang(m) or "en")
    user = await db.users.find_one({"id": user_id}, {"_id": 0, "password_hash": 0})
    if user:
        user["is_online"] = await is_user_online(user_id)
    return {"user": user, "messages": docs}

@api.post("/model/messages/{user_id}")
async def model_send_message(user_id: str, body: dict, m=Depends(current_model)):
    text = body.get("text")
    if not text:
        raise HTTPException(400, "Empty message")
    call_id = body.get("call_id")  # when set, message is scoped to the call and hidden from the everyday thread
    user = await db.users.find_one({"id": user_id})
    if not user:
        raise HTTPException(404, "User not found")
    # Translate model's text into user's preferred language
    src = _norm_lang(m.get("primary_language") or _model_primary_lang(m))
    tgt = _norm_lang(user.get("language"))
    tr = await translate_text(text, src, tgt)
    translated = tr["translated"] if tr["source"] != tr["target"] else None
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "model_id": m["id"],
        "sender": "model",
        "text": text,
        "translated_text": translated,
        "source_lang": src,
        "target_lang": tgt,
        "is_call": bool(call_id),
        "call_id": call_id,
        "created_at": now_iso(),
    }
    await db.messages.insert_one(doc); doc.pop("_id", None)
    await manager.send_to_user(user_id, {
        "type": "new_message",
        "from_model_id": m["id"],
        "from_model_name": m.get("name"),
        "text": translated or text,
        "is_call": bool(call_id),
        "call_id": call_id,
    })
    # Only fire off-tab push for regular chat, not for in-call messages
    if not call_id:
        await send_push_to_user(user_id,
            title=f"💬 {m.get('name')} sent you a message",
            body=(translated or text)[:120],
            data={"type": "new_message", "from_model_id": m["id"]},
        )
    return doc
@api.post("/model/block/{user_id}")
async def model_block_user(user_id: str, m=Depends(current_model)):
    await db.blocks.update_one(
        {"model_id": m["id"], "user_id": user_id},
        {"$set": {"id": str(uuid.uuid4()), "model_id": m["id"], "user_id": user_id, "created_at": now_iso()}},
        upsert=True,
    )
    return {"blocked": True}

@api.delete("/model/block/{user_id}")
async def model_unblock_user(user_id: str, m=Depends(current_model)):
    r = await db.blocks.delete_one({"model_id": m["id"], "user_id": user_id})
    return {"unblocked": r.deleted_count > 0}

@api.get("/model/blocks")
async def model_list_blocks(m=Depends(current_model)):
    docs = await db.blocks.find({"model_id": m["id"]}, {"_id": 0}).to_list(500)
    users = []
    for b in docs:
        u = await db.users.find_one({"id": b["user_id"]}, {"_id": 0, "password_hash": 0})
        if u:
            users.append({"user": u, "created_at": b["created_at"]})
    return users


@api.post("/model/calls/start_free")
async def model_start_free_call(body: dict, m=Depends(current_model)):
    """Model initiates a free video call to a user. No coins deducted."""
    user_id = body.get("user_id")
    if not user_id:
        raise HTTPException(400, "user_id required")
    user = await db.users.find_one({"id": user_id})
    if not user:
        raise HTTPException(404, "User not found")
    # Block model→user call if the user is already in a live call, so the fan
    # doesn't get two rings at once. To avoid getting stuck on network-dropped
    # calls, require a `last_billed_at` heartbeat within the last 90 s.
    stale_before = int(time.time()) - 90
    busy = await db.calls.find_one({
        "user_id": user_id,
        "status": {"$in": ["live", "ringing"]},
        "$or": [
            {"last_billed_at": {"$gte": stale_before}},
            {"last_billed_at": {"$exists": False}, "started_at_ts": {"$gte": stale_before}},
        ],
    })
    if busy:
        raise HTTPException(409, f"{user.get('display_name') or 'This user'} is busy on another call — please try again later.")
    call = {
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "model_id": m["id"],
        "kind": "free_model_initiated",
        "rate_per_min": 0,
        "status": "live",
        "coins_billed": 0,
        "initiated_by": "model",
        "started_at": now_iso(),
        "last_billed_at": int(time.time()),
        "channel": f"free-{uuid.uuid4().hex[:12]}",
    }
    await db.calls.insert_one(call); call.pop("_id", None)
    await _set_model_busy(m["id"], True)
    uid = int(str(uuid.uuid4().int)[:9])
    call["agora"] = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(call["channel"], uid),
        "uid": uid,
        "channel": call["channel"],
    }
    # Notify the user via WebSocket (they'll see an incoming-call ring)
    await manager.send_to_user(user_id, {
        "type": "model_calling",
        "call_id": call["id"],
        "channel": call["channel"],
        "agora": call["agora"],
        "model": {
            "id": m["id"],
            "name": m.get("name"),
            "photo_url": m.get("photo_url"),
        },
    })
    # Off-tab push (works if user isn't watching the app)
    if not await is_user_online(user_id):
        await send_push_to_user(user_id,
            title=f"📹 {m.get('name')} is calling you (FREE)",
            body="Tap to answer",
            data={"type": "model_calling", "call_id": call["id"]},
        )
    return call

# ---------- Wallet / Coins ----------
@api.get("/wallet/me")
async def get_wallet(user=Depends(current_user)):
    return {"coins": user.get("coins", 0)}


@api.get("/wallet/purchases")
async def wallet_purchases(user=Depends(current_user), limit: int = 50):
    """Msg 1085 — history of coin-package purchases so users can review their
    receipts under Me → Purchase History."""
    docs = await db.transactions.find(
        {"user_id": user["id"], "type": "topup"},
        {"_id": 0},
    ).sort("created_at", -1).to_list(max(1, min(limit, 200)))
    return docs

@api.get("/wallet/packages")
async def packages():
    return COIN_PACKAGES

@api.post("/wallet/topup")
async def topup(body: TopupIn, user=Depends(current_user)):
    pkg = next((p for p in COIN_PACKAGES if p["id"] == body.package_id), None)
    if not pkg:
        raise HTTPException(400, "Invalid package")
    total_coins = pkg["coins"] + pkg["bonus"]
    # Instant credit (Stripe test) — production would go through checkout+webhook
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": total_coins}})
    await db.transactions.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "type": "topup",
        "package_id": body.package_id,
        "coins": total_coins,
        "amount_usd": pkg["price_usd"],
        "provider": "stripe_test",
        "created_at": now_iso(),
    })
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0, "password_hash": 0})
    return {"success": True, "coins": u["coins"], "added": total_coins}

@api.post("/wallet/stripe/checkout")
async def stripe_checkout(body: TopupIn, request: Request, user=Depends(current_user)):
    """Create a real Stripe Checkout session. Frontend redirects to url; coins
    are credited by the /stripe/webhook handler after the payment settles
    (idempotent via `stripe_session_id`)."""
    pkg = next((p for p in COIN_PACKAGES if p["id"] == body.package_id), None)
    if not pkg:
        raise HTTPException(400, "Invalid package")
    if not STRIPE_KEY:
        raise HTTPException(500, "Stripe not configured")
    import stripe
    stripe.api_key = STRIPE_KEY
    # Derive the return URL from the caller's Origin so preview + production
    # both redirect back to the correct host — override with FRONTEND_URL env
    # if you're calling the API from a non-browser client.
    frontend_url = (
        os.environ.get("FRONTEND_URL")
        or request.headers.get("origin")
        or request.headers.get("referer", "").rstrip("/")
        or "https://model-live.preview.emergentagent.com"
    )
    try:
        session = stripe.checkout.Session.create(
            mode="payment",
            line_items=[{
                "price_data": {
                    "currency": "usd",
                    "product_data": {"name": f"{pkg['coins']+pkg['bonus']} Coins"},
                    "unit_amount": int(pkg["price_usd"] * 100),
                },
                "quantity": 1,
            }],
            success_url=f"{frontend_url}/app/wallet?success=1&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{frontend_url}/app/wallet?canceled=1",
            metadata={"user_id": user["id"], "package_id": body.package_id},
            client_reference_id=user["id"],
        )
        # Track the intent so we can reconcile if the webhook is late/missing
        await db.stripe_sessions.insert_one({
            "id": session.id,
            "user_id": user["id"],
            "package_id": body.package_id,
            "coins": pkg["coins"] + pkg["bonus"],
            "amount_usd": pkg["price_usd"],
            "status": "pending",
            "created_at": now_iso(),
        })
        return {"url": session.url, "session_id": session.id}
    except Exception as e:
        raise HTTPException(500, f"Stripe error: {e}")


@api.post("/stripe/webhook")
async def stripe_webhook(request: Request):
    """Stripe → GoMeet callback. Credits coins on `checkout.session.completed`.
    Idempotent — a repeated event for the same session is a no-op thanks to the
    `stripe_sessions.status == 'credited'` guard."""
    payload = await request.body()
    sig = request.headers.get("stripe-signature", "")
    secret = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
    if not secret:
        raise HTTPException(500, "Webhook secret not configured")
    import stripe
    try:
        event = stripe.Webhook.construct_event(payload, sig, secret)
    except Exception as e:
        # Signature verification failed → 400 so Stripe retries with a different key
        raise HTTPException(400, f"Invalid signature: {e}")

    if event["type"] != "checkout.session.completed":
        return {"received": True, "type": event["type"], "ignored": True}

    obj = event["data"]["object"]
    session_id = obj.get("id")
    user_id = (obj.get("metadata") or {}).get("user_id") or obj.get("client_reference_id")
    package_id = (obj.get("metadata") or {}).get("package_id")
    if not user_id or not package_id:
        logger.warning(f"[stripe] webhook missing metadata session={session_id}")
        return {"received": True, "error": "missing_metadata"}

    tracked = await db.stripe_sessions.find_one({"id": session_id})
    if tracked and tracked.get("status") == "credited":
        # Idempotent — Stripe retries webhook if we're slow to respond
        return {"received": True, "already_credited": True}

    pkg = next((p for p in COIN_PACKAGES if p["id"] == package_id), None)
    if not pkg:
        logger.warning(f"[stripe] webhook unknown package={package_id}")
        return {"received": True, "error": "unknown_package"}
    coins = pkg["coins"] + pkg["bonus"]

    await db.users.update_one({"id": user_id}, {"$inc": {"coins": coins}})
    await db.transactions.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "type": "topup",
        "package_id": package_id,
        "coins": coins,
        "amount_usd": pkg["price_usd"],
        "provider": "stripe",
        "stripe_session_id": session_id,
        "created_at": now_iso(),
    })
    await db.stripe_sessions.update_one(
        {"id": session_id},
        {"$set": {"status": "credited", "credited_at": now_iso()}},
        upsert=True,
    )
    # Push a WS event so the user's wallet balance updates instantly
    await manager.send_to_user(user_id, {"type": "wallet_topup", "coins": coins, "session_id": session_id})
    logger.info(f"[stripe] credited {coins} coins to {user_id} (session={session_id})")
    return {"received": True, "credited": coins}

# ---------- Gifts ----------
@api.get("/gifts")
async def get_gifts():
    return GIFTS

@api.post("/gifts/send/{model_id}")
async def send_gift(model_id: str, body: GiftIn, user=Depends(current_user)):
    gift = next((g for g in GIFTS if g["id"] == body.gift_id), None)
    if not gift:
        raise HTTPException(400, "Invalid gift")
    if user.get("coins", 0) < gift["cost"]:
        raise HTTPException(402, "Insufficient coins")
    model = await db.models.find_one({"id": model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -gift["cost"]}})
    earn = int(gift["cost"] * MODEL_SHARE)
    await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": earn}})
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "gift_id": gift["id"],
        "gift_name": gift["name"],
        "emoji": gift["emoji"],
        "cost": gift["cost"],
        "created_at": now_iso(),
    }
    await db.gifts.insert_one(doc); doc.pop("_id", None)

    # Also insert a chat message so the gift shows up in the conversation.
    # If sent during a private call (`call_id` provided), mark as in-call so it
    # only surfaces in the call chat overlay, not the everyday DM thread.
    msg = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "sender": "user",
        "text": None,
        "gift_id": gift["id"],
        "gift_name": gift["name"],
        "gift_emoji": gift["emoji"],
        "gift_cost": gift["cost"],
        "is_call": bool(body.call_id),
        "call_id": body.call_id,
        "created_at": now_iso(),
    }
    await db.messages.insert_one(msg); msg.pop("_id", None)

    # Notify model in real-time + push (both chat + call room)
    payload_for_model = {
        "type": "new_message",
        "from_user_id": user["id"],
        "from_user_name": user.get("display_name"),
        "text": f"{gift['emoji']} {gift['name']}",
        "is_call": bool(body.call_id),
        "call_id": body.call_id,
    }
    await manager.send_to_model(model_id, payload_for_model)
    # Extra broadcast so in-call gift animation fires on the model's side
    gift_event = {
        "type": "gift_sent",
        "from_user_id": user["id"],
        "emoji": gift["emoji"],
        "name": gift["name"],
        "cost": gift["cost"],
    }
    await manager.send_to_model(model_id, gift_event)
    await manager.send_to_user(user["id"], gift_event)
    if not body.call_id:
        await send_push_to_user(model_id,
            title=f"🎁 {user.get('display_name') or 'A fan'} sent you {gift['name']}!",
            body=f"+{earn} coins earned",
            data={"type": "gift", "gift_id": gift["id"]},
        )
    # Iter-27 · If the model is currently live, broadcast a chat tip line so
    # everyone watching sees "X tipped MODEL 🌹 Rose · 200 🪙" in the feed
    try:
        if model.get("is_live"):
            tip_line = {
                "type": "live_message",
                "model_id": model_id,
                "user_id": None,           # system message — don't dedupe
                "system": True,
                "kind": "tip",
                "text": f"{user.get('display_name')} tipped {model.get('name', 'the model')} {gift['emoji']} {gift['name']} · {gift['cost']} 🪙",
                "from_user": user.get("display_name"),
                "to_user": model.get("name"),
                "emoji": gift["emoji"],
                "gift_name": gift["name"],
                "coins": gift["cost"],
                "created_at": now_iso(),
            }
            await manager.broadcast_all(tip_line)
    except Exception:
        pass
    return {"gift": doc, "message": msg, "coins_left": user["coins"] - gift["cost"]}

# ---------- Calls ----------
@api.post("/calls/start")
async def start_call(body: CallStartIn, user=Depends(current_user)):
    await _ensure_user_active(user)
    model = await db.models.find_one({"id": body.model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    if not model.get("is_online"):
        raise HTTPException(400, "Model is offline")
    if model.get("is_live"):
        raise HTTPException(409, f"{model.get('name', 'Model')} is broadcasting live — join her live and take her private from there")
    if model.get("is_busy"):
        raise HTTPException(409, f"{model.get('name', 'Model')} is currently in another call. Please try again shortly.")
    if await _is_blocked(body.model_id, user["id"]):
        raise HTTPException(403, "This model is not accepting calls from you")
    rate = model.get("private_price_per_min", 240) if body.kind == "private" else CALL_RATE_PER_MIN
    if user.get("coins", 0) < rate:
        raise HTTPException(402, "Not enough coins to start call")
    call = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": body.model_id,
        "kind": body.kind,
        "rate_per_min": rate,
        "status": "live",
        "coins_billed": rate,
        "started_at": now_iso(),
        "last_billed_at": int(time.time()),
        "channel": f"gm-{uuid.uuid4().hex[:12]}",
    }
    # First minute charged immediately
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -rate}})
    await db.models.update_one({"id": body.model_id}, {"$inc": {"total_earnings_coins": int(rate * MODEL_SHARE)}})
    await db.calls.insert_one(call)
    call.pop("_id", None)
    await _set_model_busy(body.model_id, True)
    # Agora credentials for the caller (user)
    uid = int(str(uuid.uuid4().int)[:9])
    call["agora"] = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(call["channel"], uid),
        "uid": uid,
        "channel": call["channel"],
    }
    # Notify the model over WebSocket (ringtone / accept modal)
    await manager.send_to_model(body.model_id, {
        "type": "incoming_call",
        "call_id": call["id"],
        "channel": call["channel"],
        "kind": body.kind,
        "rate_per_min": rate,
        "caller": {
            "id": user["id"],
            "display_name": user.get("display_name"),
            "avatar_url": user.get("avatar_url"),
        },
    })
    # If model has no live WebSocket cluster-wide, attempt push (FCM stub for now)
    if not await is_model_ws_connected(body.model_id):
        await send_push_to_user(body.model_id,
            title=f"📞 Incoming call from {user.get('display_name') or 'a viewer'}",
            body=f"{rate} coins/min · Tap to accept",
            data={"type": "incoming_call", "call_id": call["id"]},
        )
    return call

@api.post("/calls/{call_id}/tick")
async def tick_call(call_id: str, user=Depends(current_user)):
    call = await db.calls.find_one({"id": call_id, "status": "live"})
    if not call:
        raise HTTPException(404, "No active call")
    if call["user_id"] != user["id"]:
        raise HTTPException(403, "Not your call")
    now = int(time.time())
    elapsed = now - call["last_billed_at"]
    if elapsed < 60:
        return {"billed": 0, "next_bill_in": 60 - elapsed}
    # If this call has a discounted window (Multi-beam private), the rate steps
    # up to the full rate once we're past the discount window from call start.
    rate = call["rate_per_min"]
    discount_seconds = call.get("discount_seconds") or 0
    full_rate = call.get("full_rate_per_min") or 0
    if discount_seconds and full_rate:
        try:
            started_dt = datetime.fromisoformat((call.get("started_at") or now_iso()).replace("Z", "+00:00"))
            started_ts = int(started_dt.timestamp())
        except Exception:
            started_ts = now
        if now - started_ts >= discount_seconds:
            rate = full_rate
    u = await db.users.find_one({"id": user["id"]})
    if u.get("coins", 0) < rate:
        await db.calls.update_one({"id": call_id}, {"$set": {"status": "ended", "ended_reason": "insufficient_coins", "ended_at": now_iso()}})
        await _set_model_busy(call["model_id"], False)
        await manager.send_to_model(call["model_id"], {"type": "call_ended", "call_id": call_id, "by": "system"})
        return {"ended": True, "reason": "insufficient_coins"}
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -rate}})
    # Revenue split for Multi-beam private calls with a seated mb-admin: 50% model, 25% mb-admin, 25% system
    mb_admin_id = call.get("mb_admin_id")
    if mb_admin_id:
        model_share = int(rate * MODEL_SHARE)
        mb_admin_share = int(rate * 0.25)
        await db.models.update_one({"id": call["model_id"]}, {"$inc": {"total_earnings_coins": model_share}})
        await db.models.update_one({"id": mb_admin_id}, {"$inc": {"mb_admin_earnings_coins": mb_admin_share}})
    else:
        await db.models.update_one({"id": call["model_id"]}, {"$inc": {"total_earnings_coins": int(rate * MODEL_SHARE)}})
    await db.calls.update_one({"id": call_id}, {"$inc": {"coins_billed": rate}, "$set": {"last_billed_at": now, "rate_per_min": rate}})
    return {"billed": rate, "rate_per_min": rate}

async def _record_call_chip(call: dict, ended_by: str):
    """Insert a synthetic 'call chip' message into both timelines so users + models
    see a Video Call · MM:SS entry in the chat history."""
    started = call.get("started_at") or call.get("created_at")
    ended = now_iso()
    status = call.get("status") or "ended"
    if status == "declined":
        duration = 0  # decline never established a stream
    else:
        duration = int(call.get("duration_seconds") or 0)
        if duration == 0 and started:
            try:
                s = datetime.fromisoformat(started.replace("Z", "+00:00"))
                duration = max(0, int((datetime.now(timezone.utc) - s).total_seconds()))
            except Exception:
                duration = 0
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": call["user_id"],
        "model_id": call["model_id"],
        "sender": "system",
        "is_call": True,
        "call_id": call["id"],
        "call_status": call.get("status") or "ended",
        "duration_seconds": duration,
        "coins_billed": int(call.get("coins_billed") or 0),
        "ended_by": ended_by,
        "created_at": ended,
    }
    await db.messages.insert_one(doc); doc.pop("_id", None)
    # Update duration on the call doc so admin history shows it too
    await db.calls.update_one({"id": call["id"]}, {"$set": {"duration_seconds": duration}})
    return doc

@api.post("/calls/{call_id}/end")
async def end_call(call_id: str, user=Depends(current_user)):
    call = await db.calls.find_one({"id": call_id})
    if not call:
        raise HTTPException(404, "Call not found")
    if call["user_id"] != user["id"]:
        raise HTTPException(403, "Not your call")
    # If the model never accepted this call (accepted_at absent), refund the upfront
    # amount so the caller isn't charged for a call that never actually happened.
    if not call.get("accepted_at"):
        refund = call.get("coins_billed", 0)
        if refund > 0:
            await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": refund}})
            await db.models.update_one({"id": call["model_id"]}, {"$inc": {"total_earnings_coins": -int(refund * MODEL_SHARE)}})
    await db.calls.update_one({"id": call_id}, {"$set": {"status": "ended", "ended_at": now_iso(), "ended_reason": "user"}})
    call["status"] = "ended"
    await _set_model_busy(call["model_id"], False)
    chip = await _record_call_chip(call, "user")
    # Sync both sides in real time
    await manager.send_to_model(call["model_id"], {"type": "call_ended", "call_id": call_id, "by": "user", "chip": chip})
    await manager.send_to_user(call["user_id"], {"type": "call_ended", "call_id": call_id, "by": "user", "chip": chip})
    return {"ended": True}

@api.post("/model/calls/{call_id}/end")
async def model_end_call(call_id: str, m=Depends(current_model)):
    call = await db.calls.find_one({"id": call_id})
    if not call or call["model_id"] != m["id"]:
        raise HTTPException(404, "Call not found")
    await db.calls.update_one({"id": call_id}, {"$set": {"status": "ended", "ended_at": now_iso(), "ended_reason": "model"}})
    call["status"] = "ended"
    await _set_model_busy(call["model_id"], False)
    chip = await _record_call_chip(call, "model")
    await manager.send_to_user(call["user_id"], {"type": "call_ended", "call_id": call_id, "by": "model", "chip": chip})
    await manager.send_to_model(call["model_id"], {"type": "call_ended", "call_id": call_id, "by": "model", "chip": chip})
    return {"ended": True}

@api.post("/model/calls/{call_id}/accept")
async def model_accept_call(call_id: str, m=Depends(current_model)):
    """Called by the model client when she navigates into the call room.
    For `private_from_live` calls, this ends her live broadcast (kicks other viewers)
    and flips her `is_busy` flag on."""
    call = await db.calls.find_one({"id": call_id, "model_id": m["id"]})
    if not call:
        raise HTTPException(404, "Call not found")
    if call.get("status") != "live":
        return {"accepted": True, "already": True}
    await db.calls.update_one({"id": call_id}, {"$set": {"accepted_at": now_iso()}})
    await _set_model_busy(m["id"], True)
    if call.get("kind") == "private_from_live":
        await _end_live_session(m["id"], reason="taken_private")
    return {"accepted": True}


@api.post("/model/calls/{call_id}/decline")
async def model_decline_call(call_id: str, m=Depends(current_model)):
    call = await db.calls.find_one({"id": call_id})
    if not call or call["model_id"] != m["id"]:
        raise HTTPException(404, "Call not found")
    # Refund coins to user
    refund = call.get("coins_billed", 0)
    if refund > 0:
        await db.users.update_one({"id": call["user_id"]}, {"$inc": {"coins": refund}})
        # If this call had a Multi-beam Admin cut, claw it back proportionally so nobody keeps a windfall
        if call.get("mb_admin_id"):
            await db.models.update_one({"id": call["model_id"]}, {"$inc": {"total_earnings_coins": -int(refund * MODEL_SHARE)}})
            await db.models.update_one({"id": call["mb_admin_id"]}, {"$inc": {"mb_admin_earnings_coins": -int(refund * 0.25)}})
        else:
            await db.models.update_one({"id": call["model_id"]}, {"$inc": {"total_earnings_coins": -int(refund * MODEL_SHARE)}})
    await db.calls.update_one({"id": call_id}, {"$set": {"status": "declined", "ended_at": now_iso(), "ended_reason": "model_declined"}})
    call["status"] = "declined"
    await _set_model_busy(call["model_id"], False)
    chip = await _record_call_chip(call, "model_declined")
    await manager.send_to_user(call["user_id"], {"type": "call_declined", "call_id": call_id, "refund": refund, "chip": chip})
    return {"declined": True, "refunded": refund}

@api.get("/calls/{call_id}")
async def get_call(call_id: str, user=Depends(current_user)):
    call = await db.calls.find_one({"id": call_id}, {"_id": 0})
    if not call or call["user_id"] != user["id"]:
        raise HTTPException(404, "Not found")
    model = await db.models.find_one({"id": call["model_id"]}, {"_id": 0})
    call["model"] = model
    uid = int(str(uuid.uuid4().int)[:9])
    call["agora"] = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(call["channel"], uid),
        "uid": uid,
        "channel": call["channel"],
    }
    return call

@api.get("/model/calls/{call_id}")
async def model_get_call(call_id: str, m=Depends(current_model)):
    """Model fetches a specific call by id (used by ModelCallRoom to populate caller details)."""
    call = await db.calls.find_one({"id": call_id}, {"_id": 0})
    if not call or call["model_id"] != m["id"]:
        raise HTTPException(404, "Not found")
    u = await db.users.find_one({"id": call["user_id"]}, {"_id": 0, "password_hash": 0})
    call["caller"] = {
        "id": u.get("id") if u else None,
        "display_name": u.get("display_name") if u else "User",
        "avatar_url": u.get("avatar_url") if u else None,
        "country": u.get("country") if u else None,
        "country_code": u.get("country_code") if u else None,
        "city": u.get("city") if u else None,
    }
    return call

# ---------- Messages ----------
@api.get("/messages/conversations")
async def list_conversations(user=Depends(current_user)):
    # Fetch all NON-CALL messages involving user, group by model
    lang = user.get("language") or "en"
    conv = {}
    async for m in db.messages.find({"user_id": user["id"], "is_call": {"$ne": True}}).sort("created_at", -1):
        mid = m["model_id"]
        if mid not in conv:
            conv[mid] = {
                "model_id": mid,
                "last_message": await _preview_for_lang(m, lang),
                "last_at": m["created_at"],
                "unread": 0,
            }
    # Count unread model→user messages per conversation
    unread_pipeline = [
        {"$match": {"user_id": user["id"], "sender": "model", "read_by_user": {"$ne": True}, "is_call": {"$ne": True}}},
        {"$group": {"_id": "$model_id", "n": {"$sum": 1}}},
    ]
    async for row in db.messages.aggregate(unread_pipeline):
        if row["_id"] in conv:
            conv[row["_id"]]["unread"] = int(row["n"])
    # attach model info
    out = []
    for mid, c in conv.items():
        model = await db.models.find_one({"id": mid}, {"_id": 0})
        if model:
            out.append({**c, "model": model})
    out.sort(key=lambda x: x["last_at"], reverse=True)
    return out

@api.get("/messages/unread_count")
async def unread_count(user=Depends(current_user)):
    """Total unread model→user messages for the top-level messages badge."""
    n = await db.messages.count_documents({
        "user_id": user["id"],
        "sender": "model",
        "read_by_user": {"$ne": True},
        "is_call": {"$ne": True},
    })
    return {"count": n}

@api.post("/messages/{model_id}/read")
async def mark_thread_read(model_id: str, user=Depends(current_user)):
    r = await db.messages.update_many(
        {"user_id": user["id"], "model_id": model_id, "sender": "model", "read_by_user": {"$ne": True}},
        {"$set": {"read_by_user": True}},
    )
    return {"marked": r.modified_count}

@api.get("/messages/{model_id}")
async def get_thread(model_id: str, call_id: Optional[str] = None, user=Depends(current_user)):
    # If `call_id` is passed, return ONLY that private-call's chat messages.
    # Otherwise, return everyday DMs (excluding messages tagged to any call).
    if call_id:
        query = {"user_id": user["id"], "model_id": model_id, "call_id": call_id}
    else:
        query = {"user_id": user["id"], "model_id": model_id, "is_call": {"$ne": True}}
    docs = await db.messages.find(query, {"_id": 0}).sort("created_at", 1).to_list(500)
    docs = await _hydrate_translations(docs, user.get("language") or "en")
    # Auto-mark read on fetch (user opened the thread)
    await db.messages.update_many(
        {"user_id": user["id"], "model_id": model_id, "sender": "model", "read_by_user": {"$ne": True}},
        {"$set": {"read_by_user": True}},
    )
    model = await db.models.find_one({"id": model_id}, {"_id": 0})
    return {"model": model, "messages": docs}

# Auto-reply lines from model (mocked)
AUTO_REPLIES = [
    "Hey handsome 😘 how are you today?",
    "I was just thinking about you 💕",
    "Want to see something special? Start a video call 🎥",
    "Send me a rose 🌹 and I'll make your day",
    "I'm feeling lonely tonight… wanna chat?",
    "You have great energy ✨",
]

@api.post("/messages/{model_id}")
async def send_message(model_id: str, body: SendMessageIn, user=Depends(current_user)):
    model = await db.models.find_one({"id": model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    if await _is_blocked(model_id, user["id"]):
        raise HTTPException(403, "This model is not accepting messages from you")
    if not body.text and not body.gift_id and not body.image_url:
        raise HTTPException(400, "Empty message")
    gift_meta = None
    if body.gift_id:
        gift = next((g for g in GIFTS if g["id"] == body.gift_id), None)
        if not gift:
            raise HTTPException(400, "Invalid gift")
        u = await db.users.find_one({"id": user["id"]})
        if u.get("coins", 0) < gift["cost"]:
            raise HTTPException(402, "Insufficient coins")
        await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -gift["cost"]}})
        await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": int(gift["cost"] * MODEL_SHARE)}})
        gift_meta = gift
    # Translate user's text into the model's primary language (for the model to read).
    src = _norm_lang(user.get("language"))
    tgt = _norm_lang(model.get("primary_language") or _model_primary_lang(model))
    translated = None
    if body.text:
        tr = await translate_text(body.text, src, tgt)
        translated = tr["translated"] if tr["source"] != tr["target"] else None
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "sender": "user",
        "text": body.text,
        "translated_text": translated,
        "source_lang": src if body.text else None,
        "target_lang": tgt if body.text else None,
        "gift_id": body.gift_id,
        "gift_name": gift_meta["name"] if gift_meta else None,
        "gift_emoji": gift_meta["emoji"] if gift_meta else None,
        "image_url": body.image_url,
        "is_call": bool(body.call_id),
        "call_id": body.call_id,
        "created_at": now_iso(),
    }
    await db.messages.insert_one(doc); doc.pop("_id", None)

    # Notify the model in real time
    await manager.send_to_model(model_id, {
        "type": "new_message",
        "from_user_id": user["id"],
        "from_user_name": user.get("display_name"),
        "text": translated or body.text or (gift_meta and f"{gift_meta['emoji']} {gift_meta['name']}"),
        "is_call": bool(body.call_id),
        "call_id": body.call_id,
    })
    if (body.text or gift_meta) and not body.call_id:
        # Skip push for in-call messages — they'll be visible in the call chat overlay
        preview = body.text or f"{gift_meta['emoji']} sent you a {gift_meta['name']}"
        await send_push_to_user(model_id,
            title=f"💬 {user.get('display_name') or 'A fan'} sent you a message",
            body=preview[:120],
            data={"type": "new_message", "from_user_id": user["id"]},
        )

    return {"sent": doc, "reply": None}

# ---------- Live streams ----------
@api.get("/live/sessions")
async def live_sessions():
    docs = await db.models.find({"is_live": True}, {"_id": 0, "password_hash": 0, "login_email": 0, "kyc_docs": 0}).to_list(50)
    return docs

async def _end_live_session(model_id: str, reason: str = "ended"):
    """End a model's live broadcast: flip flags, close the session, kick every viewer."""
    m = await db.models.find_one({"id": model_id})
    if not m or not m.get("is_live"):
        return
    sid = m.get("live_session_id")
    if sid:
        await db.live_sessions.update_one({"id": sid}, {"$set": {"status": "ended", "ended_at": now_iso(), "end_reason": reason}})
        sess = await db.live_sessions.find_one({"id": sid}, {"_id": 0}) or {}
        for vid in sess.get("viewers", []):
            await manager.send_to_user(vid, {"type": "live_ended", "model_id": model_id, "reason": reason})
    await db.models.update_one({"id": model_id}, {"$set": {"is_live": False, "live_session_id": None, "live_channel": None}})
    await manager.broadcast_users({"type": "live_ended", "model_id": model_id, "reason": reason})


@api.post("/live/{model_id}/private_request")
async def private_request(model_id: str, user=Depends(current_user)):
    """
    Pull the model OUT of her live broadcast into a private 1:1 call.
    Cost = flat `take_private_fee` (set by the model, default 0) + first minute at her per-minute rate.
    Ends the live for all other viewers as soon as she accepts.
    """
    await _ensure_user_active(user)
    model = await db.models.find_one({"id": model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    if model.get("is_busy"):
        raise HTTPException(409, f"{model.get('name', 'Model')} is currently in another call")
    take_fee = max(0, int(model.get("take_private_fee") or 0))
    price = int(model.get("private_price_per_min", 240))
    total_upfront = take_fee + price
    if user.get("coins", 0) < total_upfront:
        raise HTTPException(402, f"Need at least {total_upfront} coins to take {model.get('name','model')} private ({take_fee} take fee + {price} first min)")
    call = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "kind": "private_from_live",
        "rate_per_min": price,
        "take_private_fee": take_fee,
        "status": "live",
        "coins_billed": total_upfront,
        "started_at": now_iso(),
        "last_billed_at": int(time.time()),
        "channel": f"priv-{uuid.uuid4().hex[:12]}",
    }
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -total_upfront}})
    await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": int(total_upfront * MODEL_SHARE)}})
    await db.calls.insert_one(call); call.pop("_id", None)
    # Note: do NOT end the live here. If the model declines or doesn't answer, the
    # user gets refunded and the live keeps running. Live is ended when the model
    # accepts via POST /api/model/calls/{id}/accept.
    uid = int(str(uuid.uuid4().int)[:9])
    call["agora"] = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(call["channel"], uid),
        "uid": uid,
        "channel": call["channel"],
    }
    # 🔔 CRITICAL: notify the model so she leaves her broadcast + joins the private channel.
    await manager.send_to_model(model_id, {
        "type": "incoming_call",
        "call_id": call["id"],
        "channel": call["channel"],
        "kind": "private_from_live",
        "rate_per_min": price,
        "take_private_fee": take_fee,
        "caller": {
            "id": user["id"],
            "display_name": user.get("display_name"),
            "avatar_url": user.get("avatar_url"),
        },
    })
    if not await is_model_ws_connected(model_id):
        await send_push_to_user(model_id,
            title=f"🔒 Private show request · {user.get('display_name') or 'A viewer'}",
            body=f"{take_fee} take fee + {price} coins/min · Tap to accept",
            data={"type": "incoming_call", "call_id": call["id"]},
        )
    return call

# ---------- First Impressions ----------
@api.get("/match/next")
async def match_next(user=Depends(current_user)):
    # Return random online model that user hasn't seen recently (MVP: just random)
    import random
    docs = await db.models.find({"is_online": True}, {"_id": 0}).to_list(50)
    if not docs:
        return None
    return random.choice(docs)

@api.post("/match/decide")
async def match_decide(body: LikeIn, user=Depends(current_user)):
    await db.matches.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": body.target_model_id,
        "liked": body.liked,
        "created_at": now_iso(),
    })
    # Auto-inject a "hey we matched" message when the user likes so the model sees it in their inbox
    if body.liked:
        model = await db.models.find_one({"id": body.target_model_id})
        if model:
            display_name = user.get("display_name") or user.get("email", "someone").split("@")[0]
            greeting = f"Hey {model.get('name', 'there')} 👋 we matched on First Impressions! Say hi 💫"
            msg = {
                "id": str(uuid.uuid4()),
                "user_id": user["id"],
                "model_id": body.target_model_id,
                "sender": "user",
                "text": greeting,
                "is_match_intro": True,
                "created_at": now_iso(),
            }
            await db.messages.insert_one(msg); msg.pop("_id", None)
            await manager.send_to_model(body.target_model_id, {
                "type": "new_message",
                "from_user_id": user["id"],
                "from_user_name": display_name,
                "text": greeting,
                "is_match_intro": True,
            })
            await send_push_to_user(body.target_model_id,
                title=f"✨ You matched with {display_name}!",
                body=greeting,
                data={"type": "match", "from_user_id": user["id"]},
            )
    # Mutual match: always true if user liked (mocked)
    return {"match": body.liked}

# ---------- Uploads (photos, KYC docs) ----------
ALLOWED_MIME = {"image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "video/mp4", "video/webm", "video/quicktime"}

async def _current_uploader(authorization: Optional[str] = Header(None)) -> dict:
    """Resolve either a user or a model from the bearer token."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    data = decode_token(authorization.split(" ", 1)[1])
    role = data.get("role", "user")
    uid = data["sub"]
    if role == "model":
        doc = await db.models.find_one({"id": uid})
        if not doc:
            raise HTTPException(401, "Model not found")
        return {"id": uid, "role": "model"}
    doc = await db.users.find_one({"id": uid})
    if not doc:
        raise HTTPException(401, "User not found")
    return {"id": uid, "role": role}

@api.post("/upload/image")
async def upload_image(
    file: UploadFile = File(...),
    uploader=Depends(_current_uploader),
):
    ct = file.content_type or "application/octet-stream"
    if ct not in ALLOWED_MIME:
        raise HTTPException(400, f"Unsupported file type: {ct}")
    data = await file.read()
    # Images/PDFs: 10 MB — Videos: 50 MB
    max_size = 50 * 1024 * 1024 if ct.startswith("video/") else 10 * 1024 * 1024
    if len(data) > max_size:
        raise HTTPException(400, f"File too large (max {max_size // (1024 * 1024)}MB)")
    ext = file.filename.split(".")[-1].lower() if file.filename and "." in file.filename else "bin"
    path = f"{APP_NAME}/uploads/{uploader['id']}/{uuid.uuid4().hex}.{ext}"
    result = put_object(path, data, ct)
    await db.files.insert_one({
        "id": str(uuid.uuid4()),
        "storage_path": result["path"],
        "uploader_id": uploader["id"],
        "uploader_role": uploader["role"],
        "content_type": ct,
        "size": result.get("size", len(data)),
        "is_deleted": False,
        "created_at": now_iso(),
    })
    return {"path": result["path"], "size": result.get("size", len(data)), "content_type": ct}

@api.get("/files/{path:path}")
async def download_file(path: str):
    """Public download (photos are viewable by anyone with the storage path)."""
    record = await db.files.find_one({"storage_path": path, "is_deleted": False})
    if not record:
        raise HTTPException(404, "File not found")
    data, ct = get_object(path)
    return Response(content=data, media_type=record.get("content_type") or ct)

# ---------- Model onboarding / KYC ----------
@api.get("/model/onboarding/status")
async def model_onboarding_status(m=Depends(current_model)):
    return {
        "kyc_status": m.get("kyc_status", "not_started"),
        "kyc_rejection_reason": m.get("kyc_rejection_reason"),
        "has_photo": bool(m.get("photo_url")),
    }

@api.post("/model/kyc/submit")
async def model_submit_kyc(body: KYCIn, m=Depends(current_model)):
    await db.models.update_one(
        {"id": m["id"]},
        {"$set": {
            "kyc_status": "pending",
            "kyc_data": body.model_dump(),
            "kyc_submitted_at": now_iso(),
            "kyc_rejection_reason": None,
        }},
    )
    return {"submitted": True, "status": "pending"}

@api.patch("/model/photos")
async def model_update_photos(body: dict, m=Depends(current_model)):
    """Update model's profile photo URL (from /files/... path) and gallery."""
    updates = {}
    if "photo_url" in body: updates["photo_url"] = body["photo_url"]
    if "gallery" in body and isinstance(body["gallery"], list):
        updates["gallery"] = body["gallery"]
    if updates:
        await db.models.update_one({"id": m["id"]}, {"$set": updates})
    doc = await db.models.find_one({"id": m["id"]}, {"_id": 0, "password_hash": 0})
    return doc

# ---------- Admin KYC review ----------
@api.get("/admin/kyc/queue")
async def admin_kyc_queue(_=Depends(require_admin)):
    docs = await db.models.find(
        {"kyc_status": "pending"},
        {"_id": 0, "password_hash": 0},
    ).sort("kyc_submitted_at", -1).to_list(200)
    return docs

@api.post("/admin/kyc/{model_id}/approve")
async def admin_kyc_approve(model_id: str, _=Depends(require_admin)):
    await db.models.update_one({"id": model_id}, {"$set": {"kyc_status": "approved", "kyc_rejection_reason": None}})
    await manager.send_to_model(model_id, {"type": "kyc_approved"})
    return {"approved": True}

@api.post("/admin/kyc/{model_id}/reject")
async def admin_kyc_reject(model_id: str, body: dict, _=Depends(require_admin)):
    reason = body.get("reason", "Rejected — please resubmit with clearer photos.")
    await db.models.update_one({"id": model_id}, {"$set": {"kyc_status": "rejected", "kyc_rejection_reason": reason}})
    await manager.send_to_model(model_id, {"type": "kyc_rejected", "reason": reason})
    return {"rejected": True}

# ---------- Payouts ----------
@api.patch("/model/payout/method")
async def set_payout_method(body: PayoutMethodIn, m=Depends(current_model)):
    method = body.model_dump()
    await db.models.update_one({"id": m["id"]}, {"$set": {"payout_method": method}})
    return {"saved": True, "method": method}

@api.get("/model/payout/method")
async def get_payout_method(m=Depends(current_model)):
    return m.get("payout_method")

@api.post("/model/payout/request")
async def request_payout(body: PayoutRequestIn, m=Depends(current_model)):
    if not m.get("payout_method"):
        raise HTTPException(400, "Add a payout method first")
    coins = body.coins
    if coins < MIN_PAYOUT_COINS:
        raise HTTPException(400, f"Minimum payout is {MIN_PAYOUT_COINS} coins (${MIN_PAYOUT_COINS/COINS_PER_USD:.2f})")
    avail = m.get("total_earnings_coins", 0)
    if coins > avail:
        raise HTTPException(400, "Not enough earnings")
    usd = round(coins / COINS_PER_USD, 2)
    payout = {
        "id": str(uuid.uuid4()),
        "model_id": m["id"],
        "model_name": m["name"],
        "coins": coins,
        "usd_amount": usd,
        "method": m["payout_method"],
        "status": "pending",  # pending | processing | paid | rejected
        "created_at": now_iso(),
    }
    # Escrow the coins immediately so the model can't double-request
    await db.models.update_one({"id": m["id"]}, {"$inc": {"total_earnings_coins": -coins}})
    await db.payouts.insert_one(payout); payout.pop("_id", None)
    return payout

@api.get("/model/payouts")
async def model_payouts(m=Depends(current_model)):
    docs = await db.payouts.find({"model_id": m["id"]}, {"_id": 0}).sort("created_at", -1).to_list(100)
    return docs

@api.get("/admin/payouts")
async def admin_payouts(_=Depends(require_admin), status: Optional[str] = None):
    q = {"status": status} if status else {}
    docs = await db.payouts.find(q, {"_id": 0}).sort("created_at", -1).to_list(500)
    return docs

@api.post("/admin/payouts/{payout_id}/mark_paid")
async def admin_mark_paid(payout_id: str, body: dict = None, _=Depends(require_admin)):
    tx_ref = (body or {}).get("tx_ref", "")
    await db.payouts.update_one(
        {"id": payout_id},
        {"$set": {"status": "paid", "paid_at": now_iso(), "tx_ref": tx_ref}},
    )
    p = await db.payouts.find_one({"id": payout_id}, {"_id": 0})
    if p:
        await manager.send_to_model(p["model_id"], {"type": "payout_paid", "payout_id": payout_id, "usd_amount": p["usd_amount"]})
    return {"paid": True}

@api.post("/admin/payouts/{payout_id}/reject")
async def admin_reject_payout(payout_id: str, body: dict = None, _=Depends(require_admin)):
    reason = (body or {}).get("reason", "Rejected")
    p = await db.payouts.find_one({"id": payout_id})
    if not p:
        raise HTTPException(404, "Not found")
    # Refund coins back to model
    await db.models.update_one({"id": p["model_id"]}, {"$inc": {"total_earnings_coins": p["coins"]}})
    await db.payouts.update_one({"id": payout_id}, {"$set": {"status": "rejected", "rejection_reason": reason}})
    return {"rejected": True}

# ---------- Model photos (device uploads) ----------
def _abs_file_url(path: str) -> str:
    if not path: return path
    if path.startswith("http"): return path
    # Return a relative /api/files/... path; frontend prepends REACT_APP_BACKEND_URL
    return f"/api/files/{path}"

@api.post("/model/photos/add")
async def model_add_photo(body: dict, m=Depends(current_model)):
    """Append a newly-uploaded photo to the gallery (and optionally set as main)."""
    path = body.get("path")
    make_primary = body.get("make_primary", False)
    if not path:
        raise HTTPException(400, "path required")
    url = _abs_file_url(path)
    updates = {"$push": {"gallery": url}}
    if make_primary:
        updates["$set"] = {"photo_url": url}
    await db.models.update_one({"id": m["id"]}, updates)
    doc = await db.models.find_one({"id": m["id"]}, {"_id": 0, "password_hash": 0})
    return doc

@api.post("/model/photos/set_primary")
async def model_set_primary(body: dict, m=Depends(current_model)):
    url = body.get("url")
    if not url:
        raise HTTPException(400, "url required")
    await db.models.update_one({"id": m["id"]}, {"$set": {"photo_url": url}})
    doc = await db.models.find_one({"id": m["id"]}, {"_id": 0, "password_hash": 0})
    return doc

@api.delete("/model/photos")
async def model_delete_photo(body: dict, m=Depends(current_model)):
    url = body.get("url")
    if not url:
        raise HTTPException(400, "url required")
    await db.models.update_one({"id": m["id"]}, {"$pull": {"gallery": url}})
    # If we deleted the primary, replace with next available
    fresh = await db.models.find_one({"id": m["id"]})
    if fresh.get("photo_url") == url:
        new_primary = (fresh.get("gallery") or [None])[0]
        if new_primary:
            await db.models.update_one({"id": m["id"]}, {"$set": {"photo_url": new_primary}})
    doc = await db.models.find_one({"id": m["id"]}, {"_id": 0, "password_hash": 0})
    return doc

# ---------- Admin: user management ----------
@api.post("/admin/users/{user_id}/adjust_coins")
async def admin_adjust_coins(user_id: str, body: AdjustCoinsIn, _=Depends(require_admin)):
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    new_balance = max(0, (u.get("coins", 0)) + body.delta)
    delta = new_balance - u.get("coins", 0)
    await db.users.update_one({"id": user_id}, {"$set": {"coins": new_balance}})
    await db.transactions.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user_id,
        "type": "admin_adjust",
        "coins": delta,
        "reason": body.reason or "Admin adjustment",
        "created_at": now_iso(),
    })
    # Notify user in real-time if connected
    await manager.send_to_user(user_id, {
        "type": "coins_adjusted", "delta": delta, "balance": new_balance,
        "reason": body.reason or "Admin adjustment",
    })
    return {"balance": new_balance, "delta": delta}

@api.delete("/admin/users/{user_id}")
async def admin_delete_user(user_id: str, _=Depends(require_admin)):
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    if u.get("role") == "admin":
        raise HTTPException(400, "Cannot delete admin")
    await db.users.delete_one({"id": user_id})
    # Cascade: remove friends, messages, tickets for cleanliness
    await db.friends.delete_many({"user_id": user_id})
    await db.messages.delete_many({"user_id": user_id})
    return {"deleted": True}

# ---------- Reports (Trust & Safety) ----------
@api.post("/reports")
async def create_report(body: ReportIn, authorization: Optional[str] = Header(None)):
    """Both users and models can submit reports. Reporter role auto-detected from token."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    data = decode_token(authorization.split(" ", 1)[1])
    reporter_role = data.get("role", "user")
    reporter_id = data["sub"]
    # Validate target exists
    if body.target_kind == "model":
        target = await db.models.find_one({"id": body.target_id}, {"_id": 0, "password_hash": 0})
    else:
        target = await db.users.find_one({"id": body.target_id}, {"_id": 0, "password_hash": 0})
    if not target:
        raise HTTPException(404, "Target not found")
    report = {
        "id": str(uuid.uuid4()),
        "reporter_id": reporter_id,
        "reporter_role": reporter_role,
        "target_kind": body.target_kind,
        "target_id": body.target_id,
        "target_name": target.get("name") or target.get("display_name") or target.get("email"),
        "reason": body.reason,
        "details": body.details or "",
        "status": "open",  # open | reviewed | dismissed | actioned
        "created_at": now_iso(),
    }
    await db.reports.insert_one(report); report.pop("_id", None)
    return report

@api.get("/admin/reports")
async def admin_list_reports(status: Optional[str] = None, _=Depends(require_admin)):
    q = {"status": status} if status else {}
    docs = await db.reports.find(q, {"_id": 0}).sort("created_at", -1).to_list(500)
    # Enrich with reporter identity
    out = []
    for r in docs:
        if r["reporter_role"] == "model":
            rep = await db.models.find_one({"id": r["reporter_id"]}, {"_id": 0, "password_hash": 0})
            r["reporter_name"] = rep.get("name") if rep else "Unknown"
            r["reporter_email"] = rep.get("login_email") if rep else None
        else:
            rep = await db.users.find_one({"id": r["reporter_id"]}, {"_id": 0, "password_hash": 0})
            r["reporter_name"] = rep.get("display_name") if rep else "Unknown"
            r["reporter_email"] = rep.get("email") if rep else None
        # Fresh target snapshot with disabled flag
        if r["target_kind"] == "model":
            t = await db.models.find_one({"id": r["target_id"]}, {"_id": 0, "password_hash": 0})
        else:
            t = await db.users.find_one({"id": r["target_id"]}, {"_id": 0, "password_hash": 0})
        r["target"] = t
        out.append(r)
    return out

@api.patch("/admin/reports/{report_id}")
async def admin_update_report(report_id: str, body: dict, _=Depends(require_admin)):
    status = body.get("status")
    if status not in ("open", "reviewed", "dismissed", "actioned"):
        raise HTTPException(400, "Bad status")
    await db.reports.update_one({"id": report_id}, {"$set": {"status": status, "updated_at": now_iso()}})
    return {"updated": True}

# ---------- Admin: user account actions ----------
@api.post("/admin/users/{user_id}/action")
async def admin_user_action(user_id: str, body: AdminUserActionIn, _=Depends(require_admin)):
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    if u.get("role") == "admin":
        raise HTTPException(400, "Cannot act on admin")
    if body.action == "disable":
        await db.users.update_one({"id": user_id}, {"$set": {"is_disabled": True, "disabled_reason": body.message or "Account disabled by admin", "disabled_at": now_iso()}})
        await manager.send_to_user(user_id, {
            "type": "account_disabled",
            "reason": body.message or "Account disabled by admin",
        })
    elif body.action == "enable":
        await db.users.update_one({"id": user_id}, {"$set": {"is_disabled": False, "disabled_reason": None}})
    elif body.action == "delete":
        await db.users.delete_one({"id": user_id})
        await db.friends.delete_many({"user_id": user_id})
        await db.messages.delete_many({"user_id": user_id})
        return {"deleted": True}
    elif body.action == "warn":
        # Store warning + push notify. Warnings are surfaced in the model's
        # Notices tab AND collected in warnings_history for admin review.
        text = body.message or "Please respect community guidelines."
        warn = {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "kind": "warning",
            "text": text,
            "created_at": now_iso(),
        }
        await db.warnings.insert_one(warn); warn.pop("_id", None)
        await manager.send_to_user(user_id, {"type": "admin_warning", "text": text})
    return {"ok": True, "action": body.action}

@api.post("/admin/models/{model_id}/action")
async def admin_model_action(model_id: str, body: AdminUserActionIn, _=Depends(require_admin)):
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    if body.action == "disable":
        await db.models.update_one({"id": model_id}, {"$set": {"is_disabled": True, "is_online": False, "is_live": False, "disabled_reason": body.message or "Account disabled by admin", "disabled_at": now_iso()}})
        # End any active broadcast + calls so she can't stay in-session
        await db.calls.update_many({"model_id": model_id, "status": {"$in": ["live", "ringing"]}},
                                     {"$set": {"status": "ended", "ended_reason": "disabled", "ended_at": now_iso()}})
        await db.live_sessions.update_many({"model_id": model_id, "status": "live"},
                                             {"$set": {"status": "ended", "ended_at": now_iso()}})
        # Kick the model out in real-time — frontend WS handler logs her out
        await manager.send_to_model(model_id, {
            "type": "account_disabled",
            "reason": body.message or "Account disabled by admin",
        })
    elif body.action == "enable":
        await db.models.update_one({"id": model_id}, {"$set": {"is_disabled": False, "disabled_reason": None}})
    elif body.action == "delete":
        await db.models.delete_one({"id": model_id})
        return {"deleted": True}
    elif body.action == "warn":
        text = body.message or "Please respect community guidelines."
        # Insert into both `warnings` (audit trail) AND `admin_messages` (Notices tab)
        warn = {
            "id": str(uuid.uuid4()),
            "model_id": model_id,
            "kind": "warning",
            "text": text,
            "created_at": now_iso(),
        }
        await db.warnings.insert_one(warn); warn.pop("_id", None)
        notice = {
            "id": str(uuid.uuid4()),
            "model_id": model_id,
            "text": text,
            "warning": True,
            "sender": "admin",
            "read": False,
            "created_at": now_iso(),
        }
        await db.admin_messages.insert_one(notice); notice.pop("_id", None)
        await manager.send_to_model(model_id, {
            "type": "admin_notice",
            "text": text, "warning": True, "id": notice["id"],
        })
        await send_push_to_user(model_id,
            title="⚠️ Warning from Admin",
            body=text[:120],
            data={"type": "admin_notice"},
        )
    return {"ok": True, "action": body.action}

# ---------- Admin → Model messaging ----------
@api.post("/admin/models/{model_id}/message")
async def admin_message_model(model_id: str, body: AdminMessageIn, _=Depends(require_admin)):
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    doc = {
        "id": str(uuid.uuid4()),
        "model_id": model_id,
        "text": body.text,
        "warning": body.warning,
        "sender": "admin",
        "read": False,
        "created_at": now_iso(),
    }
    await db.admin_messages.insert_one(doc); doc.pop("_id", None)
    # Real-time push so the model sees the notice tab badge / toast
    await manager.send_to_model(model_id, {
        "type": "admin_notice",
        "text": body.text,
        "warning": body.warning,
        "id": doc["id"],
    })
    await send_push_to_user(model_id,
        title="📣 Admin notice" if not body.warning else "⚠️ Warning from Admin",
        body=body.text[:120],
        data={"type": "admin_notice"},
    )
    return doc

@api.get("/model/admin_messages")
async def model_admin_messages(m=Depends(current_model)):
    docs = await db.admin_messages.find({"model_id": m["id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return docs

@api.post("/model/admin_messages/{msg_id}/read")
async def model_admin_message_read(msg_id: str, m=Depends(current_model)):
    await db.admin_messages.update_one({"id": msg_id, "model_id": m["id"]}, {"$set": {"read": True}})
    return {"ok": True}

# ---------- Support Tickets ----------
@api.post("/model/tickets")
async def model_create_ticket(body: TicketIn, m=Depends(current_model)):
    """Model raises a support ticket (parallel to user's /tickets endpoint)."""
    ticket = {
        "id": str(uuid.uuid4()),
        "user_id": m["id"],  # store under user_id (unified index); flag as model source
        "user_email": m.get("login_email"),
        "user_name": m.get("name"),
        "user_role": "model",
        "subject": body.subject,
        "category": body.category,
        "status": "open",
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "messages": [{
            "id": str(uuid.uuid4()),
            "sender": "model",
            "sender_id": m["id"],
            "sender_name": m.get("name"),
            "text": body.body,
            "created_at": now_iso(),
        }],
    }
    await db.tickets.insert_one(ticket); ticket.pop("_id", None)
    return ticket

@api.get("/model/tickets")
async def model_list_tickets(m=Depends(current_model)):
    docs = await db.tickets.find({"user_id": m["id"], "user_role": "model"}, {"_id": 0}).sort("updated_at", -1).to_list(100)
    return docs

@api.post("/model/tickets/{ticket_id}/reply")
async def model_reply_ticket(ticket_id: str, body: TicketReplyIn, m=Depends(current_model)):
    t = await db.tickets.find_one({"id": ticket_id})
    if not t or t.get("user_id") != m["id"]:
        raise HTTPException(404, "Not found")
    msg = {
        "id": str(uuid.uuid4()),
        "sender": "model",
        "sender_id": m["id"],
        "sender_name": m.get("name"),
        "text": body.message,
        "created_at": now_iso(),
    }
    await db.tickets.update_one(
        {"id": ticket_id},
        {"$push": {"messages": msg}, "$set": {"status": "open", "updated_at": now_iso()}}
    )
    return {"ok": True}

@api.post("/tickets")
async def create_ticket(body: TicketIn, user=Depends(current_user)):
    ticket = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "user_email": user["email"],
        "user_name": user.get("display_name"),
        "subject": body.subject,
        "category": body.category,
        "status": "open",  # open | pending_user | resolved | closed
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "messages": [{
            "id": str(uuid.uuid4()),
            "sender": "user",
            "sender_id": user["id"],
            "sender_name": user.get("display_name") or user["email"],
            "text": body.body,
            "created_at": now_iso(),
        }],
    }
    await db.tickets.insert_one(ticket)
    ticket.pop("_id", None)
    return ticket

@api.get("/tickets")
async def list_my_tickets(user=Depends(current_user)):
    docs = await db.tickets.find({"user_id": user["id"]}, {"_id": 0}).sort("updated_at", -1).to_list(100)
    return docs

@api.get("/tickets/{ticket_id}")
async def get_ticket(ticket_id: str, user=Depends(current_user)):
    t = await db.tickets.find_one({"id": ticket_id}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Not found")
    if user.get("role") != "admin" and t["user_id"] != user["id"]:
        raise HTTPException(403, "Not your ticket")
    return t

@api.post("/tickets/{ticket_id}/reply")
async def reply_ticket(ticket_id: str, body: TicketReplyIn, user=Depends(current_user)):
    t = await db.tickets.find_one({"id": ticket_id})
    if not t:
        raise HTTPException(404, "Not found")
    if user.get("role") != "admin" and t["user_id"] != user["id"]:
        raise HTTPException(403, "Not your ticket")
    is_admin = user.get("role") == "admin"
    msg = {
        "id": str(uuid.uuid4()),
        "sender": "admin" if is_admin else "user",
        "sender_id": user["id"],
        "sender_name": user.get("display_name") or user["email"],
        "text": body.message,
        "created_at": now_iso(),
    }
    new_status = "pending_user" if is_admin else "open"
    await db.tickets.update_one({"id": ticket_id}, {
        "$push": {"messages": msg},
        "$set": {"updated_at": now_iso(), "status": new_status},
    })
    # Notify the counterparty
    if is_admin:
        await manager.send_to_user(t["user_id"], {"type": "ticket_reply", "ticket_id": ticket_id, "message": body.message})
    return {"sent": True}

@api.get("/admin/tickets")
async def admin_list_tickets(status: Optional[str] = None, _=Depends(require_admin)):
    q = {}
    if status: q["status"] = status
    docs = await db.tickets.find(q, {"_id": 0}).sort("updated_at", -1).to_list(500)
    return docs

@api.patch("/admin/tickets/{ticket_id}/status")
async def admin_ticket_status(ticket_id: str, body: dict, _=Depends(require_admin)):
    status = body.get("status")
    if status not in ("open", "pending_user", "resolved", "closed"):
        raise HTTPException(400, "Bad status")
    await db.tickets.update_one({"id": ticket_id}, {"$set": {"status": status, "updated_at": now_iso()}})
    return {"updated": True}

# ---------- Stripe Connect Express ----------
@api.post("/model/stripe/connect_link")
async def stripe_connect_link(m=Depends(current_model)):
    if not STRIPE_KEY:
        raise HTTPException(500, "Stripe not configured")
    stripe = stripe_client()
    frontend_url = os.environ.get("FRONTEND_URL", "https://model-live.preview.emergentagent.com")
    account_id = m.get("stripe_account_id")
    try:
        if not account_id:
            account = stripe.Account.create(
                type="express",
                capabilities={"transfers": {"requested": True}},
                metadata={"model_id": m["id"], "model_name": m.get("name", "")},
                email=m.get("login_email"),
            )
            account_id = account.id
            await db.models.update_one({"id": m["id"]}, {"$set": {"stripe_account_id": account_id}})
        link = stripe.AccountLink.create(
            account=account_id,
            refresh_url=f"{frontend_url}/model/dashboard?stripe=refresh",
            return_url=f"{frontend_url}/model/dashboard?stripe=return",
            type="account_onboarding",
        )
        return {"onboarding_url": link.url, "account_id": account_id}
    except Exception as e:
        raise HTTPException(500, f"Stripe error: {e}")

@api.get("/model/stripe/status")
async def stripe_connect_status(m=Depends(current_model)):
    if not m.get("stripe_account_id"):
        return {"connected": False}
    try:
        stripe = stripe_client()
        acct = stripe.Account.retrieve(m["stripe_account_id"])
        return {
            "connected": True,
            "account_id": acct.id,
            "charges_enabled": bool(acct.charges_enabled),
            "payouts_enabled": bool(acct.payouts_enabled),
            "details_submitted": bool(acct.details_submitted),
        }
    except Exception as e:
        logger.error(f"Stripe status fail: {e}")
        return {"connected": True, "error": str(e)}

# Override admin mark_paid to auto-transfer via Stripe Connect when possible
@api.post("/admin/payouts/{payout_id}/mark_paid_auto")
async def admin_mark_paid_auto(payout_id: str, _=Depends(require_admin)):
    p = await db.payouts.find_one({"id": payout_id})
    if not p:
        raise HTTPException(404, "Not found")
    if p["status"] != "pending":
        raise HTTPException(400, "Not pending")
    if p["method"]["kind"] != "bank":
        raise HTTPException(400, "Only Stripe Connect bank payouts can be auto-paid")
    model = await db.models.find_one({"id": p["model_id"]})
    if not model or not model.get("stripe_account_id"):
        raise HTTPException(400, "Model has no Stripe Connect account")
    try:
        stripe = stripe_client()
        transfer = stripe.Transfer.create(
            amount=int(p["usd_amount"] * 100),
            currency="usd",
            destination=model["stripe_account_id"],
            metadata={"payout_id": payout_id, "model_id": p["model_id"]},
        )
        await db.payouts.update_one({"id": payout_id}, {"$set": {
            "status": "paid", "paid_at": now_iso(),
            "tx_ref": transfer.id, "auto_paid": True,
        }})
        await manager.send_to_model(p["model_id"], {"type": "payout_paid", "payout_id": payout_id, "usd_amount": p["usd_amount"]})
        return {"paid": True, "transfer_id": transfer.id}
    except Exception as e:
        raise HTTPException(500, f"Stripe transfer failed: {e}")

# ---------- Push notifications (FCM stub) ----------
@api.post("/notifications/register_token")
async def register_fcm_token(body: FCMTokenIn, user=Depends(current_user)):
    await db.push_tokens.update_one(
        {"user_id": user["id"], "token": body.token},
        {"$set": {"user_id": user["id"], "token": body.token, "platform": body.platform, "updated_at": now_iso()}},
        upsert=True,
    )
    return {"registered": True}

@api.post("/model/notifications/register_token")
async def register_fcm_token_model(body: FCMTokenIn, m=Depends(current_model)):
    await db.push_tokens.update_one(
        {"model_id": m["id"], "token": body.token},
        {"$set": {"model_id": m["id"], "token": body.token, "platform": body.platform, "updated_at": now_iso()}},
        upsert=True,
    )
    return {"registered": True}

# ---------- Real-time WebSocket ----------
@app.websocket("/api/ws")
async def websocket_endpoint(ws: WebSocket, token: str = Query(...)):
    """Connect with ?token=<jwt>. Model role gets model_conns bucket."""
    try:
        data = decode_token(token)
    except Exception:
        await ws.close(code=1008); return
    role = data.get("role", "user")
    ident = data["sub"]
    kind = "model" if role == "model" else "user"
    await manager.connect(ws, kind, ident)
    try:
        # Send a hello
        await ws.send_json({"type": "hello", "role": role})
        while True:
            msg = await ws.receive_text()
            # Optional: keepalive pong
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(ws, kind, ident)
    except Exception:
        manager.disconnect(ws, kind, ident)

# ---------- Agora token (real) ----------
def build_agora_token(channel: str, uid: int, ttl: int = 3600) -> str:
    app_id = os.environ.get("AGORA_APP_ID", "")
    cert = os.environ.get("AGORA_APP_CERTIFICATE", "")
    if not app_id or not cert:
        return ""
    try:
        from agora_token_builder import RtcTokenBuilder
        expire_ts = int(time.time()) + ttl
        # role = 1 (publisher)
        return RtcTokenBuilder.buildTokenWithUid(app_id, cert, channel, uid, 1, expire_ts)
    except Exception as e:
        logger.error(f"Agora token build failed: {e}")
        return ""

@api.post("/agora/token")
async def agora_token(payload: dict, user=Depends(current_user)):
    app_id = os.environ.get("AGORA_APP_ID", "")
    cert = os.environ.get("AGORA_APP_CERTIFICATE", "")
    channel = payload.get("channel", "")
    uid = int(payload.get("uid", 0)) or int(str(uuid.uuid4().int)[:9])
    if not app_id or not cert or not channel:
        return {"app_id": app_id, "token": "", "mock": True, "channel": channel, "uid": uid}
    token = build_agora_token(channel, uid, 3600)
    return {"app_id": app_id, "token": token, "mock": False, "channel": channel, "uid": uid}

# ---------- Health ----------
@api.get("/")
async def root():
    return {"service": "GoMeet API", "status": "ok"}

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("shutdown")
async def shutdown():
    try:
        await manager.stop()
    except Exception:
        pass
    client.close()


# ============ Multi-Beam Rooms (iter-23) ============
# Two fixed rooms, always visible at the top of Live. Each has 8 slots:
#   • 1 host  — reserved for a paying USER (200 coins to claim; permanent until leave)
#   • 1 admin — first come, any role (permanent until leave)
#   • 6 model slots — models only, 60-second timer, auto-released
# Gifts can be directed to a specific model tile; users can also invite a
# model to a discounted private call (120 coins for 3 minutes flat).

MB_ROOM_COUNT = 2
MB_MODEL_SLOTS = 6
MB_MODEL_SLOT_TTL_S = 60
MB_HOST_COST_COINS = 200
MB_PRIVATE_INVITE_COST = 120  # legacy — kept for reference; new pricing uses MB_PRIVATE_DISCOUNT_RATE
MB_PRIVATE_INVITE_MINUTES = 3  # legacy — kept for reference


async def _seed_multibeam_rooms():
    for i in range(1, MB_ROOM_COUNT + 1):
        room_id = f"multi-beam-{i}"
        existing = await db.multi_beam_rooms.find_one({"id": room_id})
        if not existing:
            await db.multi_beam_rooms.insert_one({
                "id": room_id,
                "name": f"Multi-beam {i}",
                "channel": f"mb-{i}",
                "host_user_id": None,
                "host_paid_at": None,
                "admin_id": None,
                "admin_role": None,
                "viewer_count": 0,
                "created_at": now_iso(),
            })


async def multibeam_sweeper():
    """Every 3 s, expire model slots whose 60-s TTL has run out."""
    while True:
        try:
            cutoff = datetime.now(timezone.utc).isoformat()
            async for slot in db.multi_beam_slots.find({"expires_at": {"$lt": cutoff}}):
                await db.multi_beam_slots.delete_one({"_id": slot["_id"]})
                await manager.broadcast_users({
                    "type": "mb_slot_expired",
                    "room_id": slot["room_id"],
                    "slot_index": slot.get("slot_index"),
                })
        except Exception as e:
            logger.warning(f"multibeam_sweeper tick failed: {e}")
        await asyncio.sleep(3)


def _mb_agora_creds(channel: str, uid: int):
    return {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(channel, uid, 1800),
        "uid": uid,
        "channel": channel,
    }


async def _mb_room_state(room: dict):
    """Assemble a full snapshot of a multi-beam room."""
    slots = await db.multi_beam_slots.find({"room_id": room["id"]}, {"_id": 0}).to_list(20)
    # Attach display info per slot
    for s in slots:
        if s["kind"] == "model":
            m = await db.models.find_one({"id": s["occupant_id"]}, {"_id": 0, "name": 1, "id": 1, "photo_url": 1, "country_code": 1})
            s["occupant"] = m
        elif s["kind"] == "admin":
            # mb-admins are always models
            m = await db.models.find_one({"id": s["occupant_id"]}, {"_id": 0, "id": 1, "name": 1, "photo_url": 1})
            s["occupant"] = {"id": m["id"], "display_name": m.get("name"), "avatar_url": m.get("photo_url")} if m else None
        else:  # host — could be user or model
            u = await db.users.find_one({"id": s["occupant_id"]}, {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1})
            if not u:
                m = await db.models.find_one({"id": s["occupant_id"]}, {"_id": 0, "id": 1, "name": 1, "photo_url": 1})
                if m:
                    u = {"id": m["id"], "display_name": m.get("name"), "avatar_url": m.get("photo_url")}
            s["occupant"] = u
        # Iter-29: attach the occupant's active avatar frame so remote peers
        # can render the same decorative ring on the cam-off placeholder as
        # the equipped user sees on themselves.
        try:
            if s.get("occupant") and s["occupant"].get("id"):
                cos = await _get_active_cosmetics(s["occupant"]["id"])
                if cos.get("frame"):
                    s["occupant"]["frame_key"] = cos["frame"].get("asset_key")
        except Exception:
            pass
    # Live viewer count from the presence table so the /rooms list card matches reality
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    live_viewer_count = await db.mb_presence.count_documents({"room_id": room["id"], "last_seen": {"$gte": cutoff}})
    return {
        "id": room["id"],
        "name": room["name"],
        "channel": room["channel"],
        "slots": slots,
        "occupied_model_slots": len([s for s in slots if s["kind"] == "model"]),
        "has_host": any(s["kind"] == "host" for s in slots),
        "has_admin": any(s["kind"] == "admin" for s in slots),
        "viewer_count": live_viewer_count,
    }


async def _mb_viewer_bubbles(room_id: str, limit: int = 3) -> list:
    """Compute the top viewer avatar bubbles for a Multi-beam room (ranked by
    gift spend to any seated model this session, fallback to most recent
    presence). Includes each viewer's active avatar `frame_key` so premium
    frames render on the top-bar bubbles. Shared by `mb_get_room` and the
    heartbeat/leave broadcasts so the model side updates on the FIRST join
    without a page reload."""
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    recent_rows = await db.mb_presence.find(
        {"room_id": room_id, "last_seen": {"$gte": cutoff}},
        {"_id": 0, "subject_id": 1},
    ).sort("last_seen", -1).to_list(20)
    ids: list = []
    for r in recent_rows:
        sid = r.get("subject_id")
        if sid and sid not in ids:
            ids.append(sid)
        if len(ids) >= 6:
            break
    slot_docs = await db.multi_beam_slots.find({"room_id": room_id}, {"_id": 0, "occupant_id": 1, "kind": 1}).to_list(20)
    model_ids = [s.get("occupant_id") for s in slot_docs if s.get("occupant_id") and s.get("kind") != "admin"]
    ranked_ids: list = []
    if model_ids and ids:
        agg = await db.gifts.aggregate([
            {"$match": {"model_id": {"$in": model_ids}, "user_id": {"$in": ids}}},
            {"$group": {"_id": "$user_id", "total": {"$sum": "$cost"}}},
            {"$sort": {"total": -1}},
            {"$limit": limit},
        ]).to_list(limit)
        ranked_ids = [r["_id"] for r in agg]
    for uid in ids:
        if uid not in ranked_ids:
            ranked_ids.append(uid)
        if len(ranked_ids) >= limit:
            break
    ranked_ids = ranked_ids[:limit]
    avatars = []
    for uid in ranked_ids:
        u = await db.users.find_one({"id": uid}, {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1})
        if not u:
            # Fall back to the models table — a MODEL can join a room as a
            # viewer (browsing before requesting a slot). Without this her
            # avatar would render as the generic placeholder (Msg 1085 bug).
            m = await db.models.find_one({"id": uid}, {"_id": 0, "id": 1, "name": 1, "photo_url": 1})
            if m:
                u = {"id": m["id"], "display_name": m.get("name") or "Model", "avatar_url": m.get("photo_url")}
        if not u:
            continue
        try:
            cos = await _get_active_cosmetics(uid)
            if cos.get("frame"):
                u["frame_key"] = cos["frame"].get("asset_key")
        except Exception:
            pass
        avatars.append(u)
    return avatars


async def _mb_admin_for_room(room_id: str) -> Optional[str]:
    """Return the currently-seated Multi-beam Admin's model_id for this room, or None."""
    slot = await db.multi_beam_slots.find_one({"room_id": room_id, "kind": "admin"})
    if not slot:
        return None
    # Verify the occupant is still an approved mb-admin
    m = await db.models.find_one({"id": slot["occupant_id"]}, {"_id": 0, "id": 1, "mb_admin_status": 1})
    if not m or m.get("mb_admin_status") != "approved":
        return None
    return slot["occupant_id"]


# -------- Multi-beam Admin: application flow --------

class MBAdminApplyIn(BaseModel):
    note: Optional[str] = ""


@api.post("/model/mb_admin/apply")
async def model_apply_mb_admin(body: MBAdminApplyIn, m=Depends(current_model)):
    if m.get("mb_admin_status") == "approved":
        raise HTTPException(400, "You're already a Multi-beam Admin")
    if m.get("mb_admin_status") == "pending":
        raise HTTPException(400, "Your application is already under review")
    await db.models.update_one(
        {"id": m["id"]},
        {"$set": {
            "mb_admin_status": "pending",
            "mb_admin_note": (body.note or "").strip()[:500],
            "mb_admin_applied_at": now_iso(),
        }},
    )
    return {"status": "pending"}


@api.get("/model/mb_admin/status")
async def model_mb_admin_status(m=Depends(current_model)):
    return {
        "status": m.get("mb_admin_status") or "none",
        "note": m.get("mb_admin_note") or "",
        "applied_at": m.get("mb_admin_applied_at"),
        "approved_at": m.get("mb_admin_approved_at"),
        "reject_reason": m.get("mb_admin_reject_reason"),
        "earnings_coins": m.get("mb_admin_earnings_coins") or 0,
    }


@api.get("/admin/mb_admin/applications")
async def admin_list_mb_admin_apps(status: Optional[str] = None, _=Depends(require_admin)):
    q = {"mb_admin_status": {"$in": ["pending", "approved", "rejected"]}}
    if status:
        q["mb_admin_status"] = status
    rows = await db.models.find(
        q,
        {"_id": 0, "id": 1, "name": 1, "photo_url": 1, "email": 1, "login_email": 1,
         "mb_admin_status": 1, "mb_admin_note": 1, "mb_admin_applied_at": 1,
         "mb_admin_approved_at": 1, "mb_admin_reject_reason": 1, "mb_admin_earnings_coins": 1},
    ).sort("mb_admin_applied_at", -1).to_list(200)
    return rows


@api.post("/admin/mb_admin/applications/{model_id}/approve")
async def admin_approve_mb_admin(model_id: str, _=Depends(require_admin)):
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    await db.models.update_one(
        {"id": model_id},
        {"$set": {
            "mb_admin_status": "approved",
            "mb_admin_approved_at": now_iso(),
            "mb_admin_reject_reason": None,
        }},
    )
    await manager.send_to_model(model_id, {"type": "mb_admin_approved"})
    return {"approved": True}


class MBAdminRejectIn(BaseModel):
    reason: Optional[str] = ""


@api.post("/admin/mb_admin/applications/{model_id}/reject")
async def admin_reject_mb_admin(model_id: str, body: MBAdminRejectIn, _=Depends(require_admin)):
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    await db.models.update_one(
        {"id": model_id},
        {"$set": {
            "mb_admin_status": "rejected",
            "mb_admin_reject_reason": (body.reason or "").strip()[:500],
        }},
    )
    # Kick them out of any currently-occupied admin slot
    await db.multi_beam_slots.delete_many({"kind": "admin", "occupant_id": model_id})
    await manager.send_to_model(model_id, {"type": "mb_admin_rejected", "reason": body.reason})
    return {"rejected": True}


@api.get("/multi_beam/rooms")
async def mb_list_rooms(authorization: Optional[str] = Header(None)):
    """
    Multi-beam rooms are only surfaced when a Multi-beam Admin is currently seated.
    Approved Multi-beam Admins (via ?as=admin) see ALL rooms, seated or empty, so they
    can pick one to host.
    """
    caller_is_mb_admin = False
    caller_role = None
    if authorization:
        try:
            payload = jwt.decode(authorization.split()[1], JWT_SECRET, algorithms=["HS256"])
            caller_role = payload.get("role")
            if caller_role == "model":
                m = await db.models.find_one({"id": payload.get("sub")}, {"_id": 0, "mb_admin_status": 1})
                if m and m.get("mb_admin_status") == "approved":
                    caller_is_mb_admin = True
        except Exception:
            pass
    rooms = await db.multi_beam_rooms.find({}, {"_id": 0}).sort("id", 1).to_list(10)
    states = [await _mb_room_state(r) for r in rooms]
    if caller_is_mb_admin:
        return states
    # Regular users + non-mb-admin models: only rooms with a seated mb-admin are visible
    return [s for s in states if s.get("has_admin")]


@api.get("/multi_beam/rooms/{room_id}")
async def mb_get_room(room_id: str, request: Request, authorization: Optional[str] = Header(None)):
    room = await db.multi_beam_rooms.find_one({"id": room_id}, {"_id": 0})
    if not room:
        raise HTTPException(404, "Room not found")
    state = await _mb_room_state(room)
    # Live viewer count = presence rows updated in the last 30 s
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    state["viewer_count"] = await db.mb_presence.count_documents({"room_id": room_id, "last_seen": {"$gte": cutoff}})
    # TikTok-style top viewer avatars for the bubble (ranked by weekly gift spend
    # to any seated model → fallback recency). Shared helper so heartbeat +
    # leave broadcasts stay in sync.
    state["viewer_avatars"] = await _mb_viewer_bubbles(room_id, 3)
    # Provide Agora creds so the caller can join as audience
    uid = int(str(uuid.uuid4().int)[:9])
    state["agora"] = _mb_agora_creds(room["channel"], uid)
    # If the caller occupies a slot, attach publishing creds to that slot doc.
    caller_id = None
    if authorization:
        try:
            payload = jwt.decode(authorization.split()[1], JWT_SECRET, algorithms=["HS256"])
            caller_id = payload.get("sub")
        except Exception:
            caller_id = None
    if caller_id:
        for s in state["slots"]:
            if s.get("occupant_id") == caller_id and s.get("agora_uid"):
                s["agora"] = _mb_agora_creds(room["channel"], s["agora_uid"])
    return state


class MBHeartbeatIn(BaseModel):
    session_id: str


@api.post("/multi_beam/rooms/{room_id}/heartbeat")
async def mb_heartbeat(room_id: str, body: MBHeartbeatIn, authorization: Optional[str] = Header(None)):
    """Client pings this every 15 s while inside a multi-beam room."""
    subject_id = None
    if authorization:
        try:
            payload = jwt.decode(authorization.split()[1], JWT_SECRET, algorithms=["HS256"])
            subject_id = payload.get("sub")
        except Exception:
            pass
    # Was this a fresh join or an existing session refresh?
    is_new = not await db.mb_presence.find_one({"room_id": room_id, "session_id": body.session_id})
    await db.mb_presence.update_one(
        {"room_id": room_id, "session_id": body.session_id},
        {"$set": {"room_id": room_id, "session_id": body.session_id, "subject_id": subject_id, "last_seen": now_iso()}},
        upsert=True,
    )
    if is_new:
        cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
        count = await db.mb_presence.count_documents({"room_id": room_id, "last_seen": {"$gte": cutoff}})
        avatars = await _mb_viewer_bubbles(room_id, 3)
        await manager.broadcast_all({"type": "mb_viewer_count", "room_id": room_id, "viewer_count": count, "viewer_avatars": avatars})
        # Announce the join in chat (system message) — mirrors the "X joined" toast in Live rooms
        display_name = None
        role = None
        if subject_id:
            u = await db.users.find_one({"id": subject_id}, {"_id": 0, "display_name": 1})
            if u:
                display_name = u.get("display_name")
                role = "user"
            else:
                mm = await db.models.find_one({"id": subject_id}, {"_id": 0, "name": 1})
                if mm:
                    display_name = mm.get("name")
                    role = "model"
        if display_name:
            join_msg = {
                "id": str(uuid.uuid4()),
                "type": "mb_chat",
                "kind": "system_join",
                "room_id": room_id,
                "from_id": subject_id,
                "from_name": display_name,
                "from_role": role or "user",
                "text": f"{display_name} joined the room",
                "created_at": now_iso(),
            }
            await db.mb_chat.insert_one({**join_msg, "system": True})
            await manager.broadcast_all(join_msg)
        # Iter-26: fan out any equipped entry effect so viewers see the splash
        if subject_id:
            try:
                cosmetics = await _get_active_cosmetics(subject_id)
                if cosmetics.get("entry_effect"):
                    await manager.broadcast_all({
                        "type": "mb_entry_effect",
                        "room_id": room_id,
                        "user_id": subject_id,
                        "user_name": display_name,
                        "asset_key": cosmetics["entry_effect"].get("asset_key"),
                        "emoji": cosmetics["entry_effect"].get("emoji"),
                        "name": cosmetics["entry_effect"].get("name"),
                    })
            except Exception:
                pass
    return {"ok": True}


@api.post("/multi_beam/rooms/{room_id}/leave_viewer")
async def mb_leave_viewer(room_id: str, body: MBHeartbeatIn):
    result = await db.mb_presence.delete_one({"room_id": room_id, "session_id": body.session_id})
    if result.deleted_count:
        cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
        count = await db.mb_presence.count_documents({"room_id": room_id, "last_seen": {"$gte": cutoff}})
        avatars = await _mb_viewer_bubbles(room_id, 3)
        await manager.broadcast_all({"type": "mb_viewer_count", "room_id": room_id, "viewer_count": count, "viewer_avatars": avatars})
    return {"ok": True}


@api.get("/multi_beam/rooms/{room_id}/top_viewers")
async def mb_top_viewers(room_id: str, period: str = "all"):
    """TikTok-style ranked viewers for a multi-beam room. Ranks by gift spend to
    any of the model occupants currently seated in the room. `period=weekly`
    scopes to the current week (Guardian leaderboard).

    Bug fix (iter-51): also includes every MODEL currently seated on stage
    (host + models, excluding the admin) so the seated MB Admin can moderate
    them (mute / ban session) directly from the viewer-ranking drawer.
    """
    room = await db.multi_beam_rooms.find_one({"id": room_id}, {"_id": 0})
    if not room:
        raise HTTPException(404, "Room not found")
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    rows = await db.mb_presence.find(
        {"room_id": room_id, "last_seen": {"$gte": cutoff}},
        {"_id": 0, "subject_id": 1},
    ).to_list(500)
    viewer_ids = list({r.get("subject_id") for r in rows if r.get("subject_id")})
    slot_docs = await db.multi_beam_slots.find({"room_id": room_id}, {"_id": 0, "occupant_id": 1, "kind": 1}).to_list(20)
    # Models seated on stage (host + regular models, NOT the admin) — included
    # in the ranking rows so the seated MB admin can moderate them, AND used
    # as the target-model filter for gift totals.
    stage_model_ids = [s.get("occupant_id") for s in slot_docs if s.get("occupant_id") and s.get("kind") != "admin"]

    if not viewer_ids and not stage_model_ids:
        return {"viewers": [], "period": period}

    # Gift totals aggregated once — only over the current viewer set (users).
    totals: dict[str, int] = {}
    if viewer_ids:
        agg_match = {"user_id": {"$in": viewer_ids}}
        if stage_model_ids:
            agg_match["model_id"] = {"$in": stage_model_ids}
        if period == "weekly":
            now = datetime.now(timezone.utc)
            start_of_week = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
            agg_match["created_at"] = {"$gte": start_of_week.isoformat()}
        agg = await db.gifts.aggregate([
            {"$match": agg_match},
            {"$group": {"_id": "$user_id", "total": {"$sum": "$cost"}}},
            {"$sort": {"total": -1}},
        ]).to_list(200)
        totals = {r["_id"]: int(r["total"]) for r in agg}

    rows_out: list = []
    if viewer_ids:
        user_docs = await db.users.find(
            {"id": {"$in": viewer_ids}},
            {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1}
        ).to_list(500)
        found_user_ids = {d["id"] for d in user_docs}
        rows_out.extend([
            {
                "id": d["id"],
                "display_name": d.get("display_name") or "Anon",
                "avatar_url": d.get("avatar_url"),
                "gift_coins": totals.get(d["id"], 0),
                "kind": "user",
            }
            for d in user_docs
        ])
        # Any viewer_id NOT in users → check the models table (a MODEL browsing
        # the room as a viewer, before requesting a slot). Msg 1085 bug fix.
        model_viewer_ids = [uid for uid in viewer_ids if uid not in found_user_ids and uid not in (stage_model_ids or [])]
        if model_viewer_ids:
            m_docs = await db.models.find(
                {"id": {"$in": model_viewer_ids}},
                {"_id": 0, "id": 1, "name": 1, "photo_url": 1},
            ).to_list(20)
            rows_out.extend([
                {
                    "id": d["id"],
                    "display_name": d.get("name") or "Model",
                    "avatar_url": d.get("photo_url"),
                    "gift_coins": 0,
                    "kind": "model",
                    "on_stage": False,
                }
                for d in m_docs
            ])
    if stage_model_ids:
        model_docs = await db.models.find(
            {"id": {"$in": stage_model_ids}},
            {"_id": 0, "id": 1, "name": 1, "photo_url": 1}
        ).to_list(20)
        rows_out.extend([
            {
                "id": d["id"],
                "display_name": d.get("name") or "Model",
                "avatar_url": d.get("photo_url"),
                "gift_coins": 0,
                "kind": "model",
                "on_stage": True,
            }
            for d in model_docs
        ])

    # Frame_key hydration (only for users — models don't equip cosmetic frames)
    for r in rows_out:
        if r.get("kind") != "user":
            continue
        try:
            cos = await _get_active_cosmetics(r["id"])
            if cos.get("frame"):
                r["frame_key"] = cos["frame"].get("asset_key")
        except Exception:
            pass

    rows_out.sort(key=lambda r: (0 if r.get("on_stage") else 1, -r["gift_coins"]))
    return {"viewers": rows_out[:60], "period": period}


@api.get("/multi_beam/rooms/{room_id}/viewers")
async def mb_list_viewers(room_id: str):
    """Return all currently-present users + models in this multi-beam room, split by role."""
    cutoff = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    rows = await db.mb_presence.find({"room_id": room_id, "last_seen": {"$gte": cutoff}}, {"_id": 0}).to_list(500)
    seen_ids = set()
    users = []
    models = []
    for r in rows:
        sid = r.get("subject_id")
        if not sid or sid in seen_ids:
            continue
        seen_ids.add(sid)
        u = await db.users.find_one({"id": sid}, {"_id": 0, "id": 1, "display_name": 1, "avatar_url": 1})
        if u:
            users.append(u)
            continue
        m = await db.models.find_one({"id": sid}, {"_id": 0, "id": 1, "name": 1, "photo_url": 1})
        if m:
            models.append({"id": m["id"], "display_name": m.get("name"), "avatar_url": m.get("photo_url")})
    return {"users": users, "models": models, "total": len(users) + len(models)}


class MBCamStateIn(BaseModel):
    cam_off: bool


@api.post("/multi_beam/rooms/{room_id}/cam_state")
async def mb_cam_state(room_id: str, body: MBCamStateIn, authorization: Optional[str] = Header(None)):
    """
    Record whether the caller currently has their camera turned off on their
    Multi-beam slot, and fan the state out via WebSocket so late-joining
    viewers/models can render the profile-picture placeholder without waiting
    for an Agora `user-unpublished` event (which only fires for state changes
    that happen *after* they subscribed).
    """
    if not authorization:
        raise HTTPException(401, "Not authenticated")
    try:
        payload = jwt.decode(authorization.split()[1], JWT_SECRET, algorithms=["HS256"])
        subject_id = payload.get("sub")
    except Exception:
        raise HTTPException(401, "Invalid token")

    slot = await db.multi_beam_slots.find_one({"room_id": room_id, "occupant_id": subject_id})
    if not slot:
        # Caller isn't seated — nothing to persist, but still fan out (helps
        # future features like temporary cam-off signals from audience hosts)
        agora_uid = None
    else:
        agora_uid = slot.get("agora_uid")
        await db.multi_beam_slots.update_one({"_id": slot["_id"]}, {"$set": {"cam_off": bool(body.cam_off)}})

    await manager.broadcast_all({
        "type": "mb_cam_state",
        "room_id": room_id,
        "occupant_id": subject_id,
        "agora_uid": agora_uid,
        "cam_off": bool(body.cam_off),
    })
    return {"ok": True}


class MBChatIn(BaseModel):
    text: str


@api.post("/multi_beam/rooms/{room_id}/chat")
async def mb_send_chat(room_id: str, body: MBChatIn, authorization: Optional[str] = Header(None)):
    if not authorization:
        raise HTTPException(401, "Not authenticated")
    text = (body.text or "").strip()
    if not text:
        raise HTTPException(400, "Empty message")
    if len(text) > 300:
        text = text[:300]
    try:
        payload = jwt.decode(authorization.split()[1], JWT_SECRET, algorithms=["HS256"])
        subject_id = payload["sub"]
        role = payload.get("role", "user")
    except Exception:
        raise HTTPException(401, "Bad token")
    if role == "user":
        if await _mb_is_user_banned(room_id, subject_id):
            raise HTTPException(403, "You are banned from this room")
        if await _mb_is_user_muted(room_id, subject_id):
            raise HTTPException(403, "You have been muted by the Multi-beam Admin")
    if role == "model":
        m = await db.models.find_one({"id": subject_id}, {"_id": 0, "name": 1, "photo_url": 1})
        display_name = (m or {}).get("name") or "Model"
        avatar = (m or {}).get("photo_url")
    else:
        u = await db.users.find_one({"id": subject_id}, {"_id": 0, "display_name": 1, "avatar_url": 1})
        display_name = (u or {}).get("display_name") or "Fan"
        avatar = (u or {}).get("avatar_url")
    msg = {
        "id": str(uuid.uuid4()),
        "room_id": room_id,
        "from_id": subject_id, "from_role": role,
        "from_name": display_name, "from_avatar": avatar,
        "text": text,
        "created_at": now_iso(),
    }
    await db.mb_chat.insert_one(dict(msg)); msg.pop("_id", None)
    await manager.broadcast_users({"type": "mb_chat", **msg})
    await manager.broadcast_models({"type": "mb_chat", **msg})
    return msg


@api.get("/multi_beam/rooms/{room_id}/chat")
async def mb_get_chat(room_id: str, limit: int = 50):
    rows = await db.mb_chat.find({"room_id": room_id}, {"_id": 0}).sort("created_at", -1).limit(min(limit, 100)).to_list(min(limit, 100))
    rows.reverse()
    return rows


async def _mb_seat_model(room: dict, model_id: str):
    """Seat a KYC-approved model into the first available multi-beam slot (60-s TTL)."""
    room_id = room["id"]
    m = await db.models.find_one({"id": model_id})
    if not m or m.get("kyc_status") != "approved":
        raise HTTPException(403, "Only KYC-approved models can be seated")
    # Kick any existing slot this model has in ANY room
    await db.multi_beam_slots.delete_many({"occupant_id": model_id, "kind": "model"})
    taken = {s["slot_index"] async for s in db.multi_beam_slots.find({"room_id": room_id, "kind": "model"})}
    idx = next((i for i in range(MB_MODEL_SLOTS) if i not in taken), None)
    if idx is None:
        raise HTTPException(409, "All model slots are taken — try again shortly")
    expires = datetime.now(timezone.utc) + timedelta(seconds=MB_MODEL_SLOT_TTL_S)
    uid = int(str(uuid.uuid4().int)[:9])
    slot = {
        "id": str(uuid.uuid4()),
        "room_id": room_id,
        "kind": "model",
        "slot_index": idx,
        "occupant_id": model_id,
        "occupied_at": now_iso(),
        "expires_at": expires.isoformat(),
        "agora_uid": uid,
    }
    await db.multi_beam_slots.insert_one(slot)
    slot.pop("_id", None)
    slot["agora"] = _mb_agora_creds(room["channel"], uid)
    await manager.broadcast_all({"type": "mb_slot_claimed", "room_id": room_id, "slot_index": idx})
    return slot


class MBClaimIn(BaseModel):
    kind: Literal["model", "host", "admin"]


@api.post("/multi_beam/rooms/{room_id}/claim")
async def mb_claim_slot(room_id: str, body: MBClaimIn, request: Request, authorization: Optional[str] = Header(None)):
    """
    Claim a slot in the room.
    • kind=model → any KYC-approved model can claim a 60-s slot (must not already be in another slot).
    • kind=host  → any user; costs 200 coins; permanent until leave.
    • kind=admin → any user (or model); free; first-come; permanent until leave.
    """
    room = await db.multi_beam_rooms.find_one({"id": room_id})
    if not room:
        raise HTTPException(404, "Room not found")
    # Resolve caller (either user or model based on token payload)
    if not authorization:
        raise HTTPException(401, "Not authenticated")
    try:
        token = authorization.split()[1]
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        role = payload.get("role", "user")
        subject_id = payload["sub"]
    except Exception:
        raise HTTPException(401, "Bad token")
    if body.kind == "model":
        # If a Multi-beam Admin is seated in this room, direct claims are BLOCKED — the
        # model must request a slot via /request_slot which the admin then approves.
        mb_admin_id = await _mb_admin_for_room(room_id)
        if mb_admin_id:
            raise HTTPException(403, "A Multi-beam Admin is on stage — use POST /multi_beam/rooms/{id}/request_slot to request approval")
        return await _mb_seat_model(room, subject_id)
    if body.kind == "host":
        # Must be a user (not a model) and must have >= 200 coins. Kicks previous host.
        if role == "user" and await _mb_is_user_banned(room_id, subject_id):
            raise HTTPException(403, "You are banned from this room")
        u = await db.users.find_one({"id": subject_id, "coins": {"$gte": MB_HOST_COST_COINS}})
        if not u:
            raise HTTPException(402, "Need 200 coins to become host")
        # Charge
        await db.users.update_one({"id": subject_id}, {"$inc": {"coins": -MB_HOST_COST_COINS}})
        # Revenue split: 50% mb-admin (if present in this room), 50% system.
        # No mb-admin → 100% system.
        mb_admin_id = await _mb_admin_for_room(room_id)
        mb_admin_share = 0
        if mb_admin_id:
            mb_admin_share = int(MB_HOST_COST_COINS * 0.5)
            await db.models.update_one(
                {"id": mb_admin_id},
                {"$inc": {"mb_admin_earnings_coins": mb_admin_share}},
            )
        await db.mb_revenue_ledger.insert_one({
            "id": str(uuid.uuid4()),
            "room_id": room_id,
            "kind": "host_claim",
            "user_id": subject_id,
            "coins": MB_HOST_COST_COINS,
            "mb_admin_id": mb_admin_id,
            "mb_admin_share": mb_admin_share,
            "system_share": MB_HOST_COST_COINS - mb_admin_share,
            "created_at": now_iso(),
        })
        # Replace any existing host
        await db.multi_beam_slots.delete_many({"room_id": room_id, "kind": "host"})
        uid = int(str(uuid.uuid4().int)[:9])
        slot = {
            "id": str(uuid.uuid4()), "room_id": room_id, "kind": "host", "slot_index": 0,
            "occupant_id": subject_id, "occupied_at": now_iso(),
            "expires_at": (datetime.now(timezone.utc) + timedelta(hours=6)).isoformat(),
            "agora_uid": uid,
        }
        await db.multi_beam_slots.insert_one(slot); slot.pop("_id", None)
        slot["agora"] = _mb_agora_creds(room["channel"], uid)
        await manager.broadcast_all({"type": "mb_host_changed", "room_id": room_id, "host_user_id": subject_id})
        return slot
    # admin — only KYC-approved models with mb_admin_status='approved' can claim
    if role != "model":
        raise HTTPException(403, "Only Multi-beam Admin models can claim the admin slot")
    m = await db.models.find_one({"id": subject_id})
    if not m or m.get("mb_admin_status") != "approved":
        raise HTTPException(403, "You must be an approved Multi-beam Admin. Apply from your model dashboard.")
    existing = await db.multi_beam_slots.find_one({"room_id": room_id, "kind": "admin"})
    if existing:
        raise HTTPException(409, "Admin slot already occupied")
    # Kick any existing admin slot this model has in ANY room (only one at a time)
    await db.multi_beam_slots.delete_many({"occupant_id": subject_id, "kind": "admin"})
    # Iter-29: a NEW admin session starts fresh — wipe stale chat, gifts,
    # pending stage requests and cam-off states from any previous session.
    # Iter-40: also wipe the previous session's user bans so returning fans
    # aren't silently locked out by a ban issued by the last MB-Admin.
    await db.mb_chat.delete_many({"room_id": room_id})
    await db.mb_stage_requests.delete_many({"room_id": room_id})
    await db.mb_room_bans.delete_many({"room_id": room_id})
    uid = int(str(uuid.uuid4().int)[:9])
    slot = {
        "id": str(uuid.uuid4()), "room_id": room_id, "kind": "admin", "slot_index": 0,
        "occupant_id": subject_id, "occupant_role": role, "occupied_at": now_iso(),
        "expires_at": (datetime.now(timezone.utc) + timedelta(hours=6)).isoformat(),
        "agora_uid": uid,
    }
    await db.multi_beam_slots.insert_one(slot); slot.pop("_id", None)
    slot["agora"] = _mb_agora_creds(room["channel"], uid)
    # Mark the MB Admin as busy so incoming private-call attempts return 409
    # ("in another call") while she is managing the room — same treatment as
    # models who are hosting a Live broadcast (bug from Msg 1063).
    await db.models.update_one({"id": subject_id}, {"$set": {"is_busy": True}})
    await manager.broadcast_all({"type": "busy_state", "model_id": subject_id, "is_busy": True})
    await manager.broadcast_all({"type": "mb_admin_changed", "room_id": room_id, "admin_id": subject_id})
    return slot


@api.post("/multi_beam/rooms/{room_id}/leave")
async def mb_leave(room_id: str, kind: Optional[str] = None, authorization: Optional[str] = Header(None)):
    """
    Release slots owned by the caller in this room.
    Optional `kind` query param ('model' | 'host' | 'admin') restricts to a single slot type.

    Special case: if the caller was seated in the admin slot, leaving the admin slot AUTO-ENDS the
    entire room (kicks everyone, expires pending stage requests, broadcasts `mb_room_ended`).
    """
    if not authorization:
        raise HTTPException(401, "Not authenticated")
    try:
        payload = jwt.decode(authorization.split()[1], JWT_SECRET, algorithms=["HS256"])
        subject_id = payload["sub"]
    except Exception:
        raise HTTPException(401, "Bad token")
    # Detect an admin-seat departure BEFORE any deletes
    admin_slot = await db.multi_beam_slots.find_one({"room_id": room_id, "kind": "admin", "occupant_id": subject_id})
    admin_leaving = bool(admin_slot) and (kind in (None, "admin"))
    if admin_leaving:
        await db.multi_beam_slots.delete_many({"room_id": room_id})
        await db.mb_slot_requests.update_many(
            {"room_id": room_id, "status": "pending"},
            {"$set": {"status": "expired"}},
        )
        # Clear the MB Admin's busy flag so users can call her again
        # (set when she claimed the admin seat above).
        await db.models.update_one({"id": subject_id}, {"$set": {"is_busy": False}})
        await manager.broadcast_all({"type": "busy_state", "model_id": subject_id, "is_busy": False})
        await manager.broadcast_all({"type": "mb_room_ended", "room_id": room_id, "reason": "admin_left"})
        return {"released": 1, "room_ended": True}
    q = {"room_id": room_id, "occupant_id": subject_id}
    if kind in ("model", "host", "admin"):
        q["kind"] = kind
    result = await db.multi_beam_slots.delete_many(q)
    await manager.broadcast_all({"type": "mb_slot_released", "room_id": room_id})
    return {"released": result.deleted_count}


class MBGiftIn(BaseModel):
    gift_id: str
    to_model_id: str


@api.post("/multi_beam/rooms/{room_id}/gift")
async def mb_send_gift(room_id: str, body: MBGiftIn, user=Depends(current_user)):
    room = await db.multi_beam_rooms.find_one({"id": room_id})
    if not room:
        raise HTTPException(404, "Room not found")
    if await _mb_is_user_banned(room_id, user["id"]):
        raise HTTPException(403, "You are banned from this room")
    slot = await db.multi_beam_slots.find_one({
        "room_id": room_id, "occupant_id": body.to_model_id, "kind": {"$in": ["model", "admin"]},
    })
    if not slot:
        raise HTTPException(404, "That model is no longer in the room")
    is_gift_to_admin = slot["kind"] == "admin"
    gift = next((g for g in GIFTS if g["id"] == body.gift_id), None)
    if not gift:
        raise HTTPException(400, "Unknown gift")
    updated = await db.users.find_one_and_update(
        {"id": user["id"], "coins": {"$gte": gift["cost"]}},
        {"$inc": {"coins": -gift["cost"]}},
        return_document=True,
    )
    if not updated:
        raise HTTPException(402, "Insufficient coins")
    if is_gift_to_admin:
        # Gift is FOR the mb-admin directly — she takes 50%, 50% system, no third party.
        admin_share = int(gift["cost"] * 0.5)
        await db.models.update_one({"id": body.to_model_id}, {"$inc": {"mb_admin_earnings_coins": admin_share, "total_earnings_coins": admin_share}})
        model_share = 0
        mb_admin_share = admin_share
        mb_admin_id = body.to_model_id
    else:
        # Gift to a model slot. Revenue split:
        #  - mb-admin present in room: 50% model, 25% mb-admin, 25% system
        #  - no mb-admin:              50% model, 50% system
        mb_admin_id = await _mb_admin_for_room(room_id)
        model_share = int(gift["cost"] * 0.5)
        if mb_admin_id and mb_admin_id != body.to_model_id:
            mb_admin_share = int(gift["cost"] * 0.25)
        else:
            mb_admin_share = 0
        await db.models.update_one({"id": body.to_model_id}, {"$inc": {"total_earnings_coins": model_share, "earnings_coins": model_share}})
        if mb_admin_share > 0:
            await db.models.update_one({"id": mb_admin_id}, {"$inc": {"mb_admin_earnings_coins": mb_admin_share}})
    await db.gift_transactions.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user["id"], "model_id": body.to_model_id,
        "gift_id": body.gift_id, "coins": gift["cost"], "model_share": model_share,
        "mb_admin_id": mb_admin_id if mb_admin_share > 0 else None,
        "mb_admin_share": mb_admin_share,
        "system_share": gift["cost"] - model_share - mb_admin_share,
        "source": "multi_beam", "room_id": room_id, "to_kind": slot["kind"], "created_at": now_iso(),
    })
    await manager.send_to_model(body.to_model_id, {
        "type": "gift_received", "from_user": user.get("display_name"),
        "gift": gift["name"], "emoji": gift["emoji"], "coins": gift["cost"], "source": "multi_beam", "room_id": room_id,
    })
    await manager.broadcast_all({
        "type": "mb_gift", "room_id": room_id, "to_model_id": body.to_model_id,
        "to_kind": slot["kind"],
        "from_user": user.get("display_name"), "gift": gift["name"], "emoji": gift["emoji"],
    })
    # Iter-27 · post a system chat message so everyone sees "X tipped Y a Rose 🌹 (200 🪙)"
    to_name = None
    if slot["kind"] == "model":
        m_doc = await db.models.find_one({"id": body.to_model_id}, {"_id": 0, "name": 1})
        to_name = m_doc.get("name") if m_doc else None
    else:
        # MB Admins are stored in the models collection too (they earn via
        # `mb_admin_earnings_coins`), so look them up there — not in `users`.
        # This was previously mis-routed and left `to_user` blank in chat.
        a_doc = await db.models.find_one({"id": body.to_model_id}, {"_id": 0, "name": 1})
        to_name = (a_doc.get("name") if a_doc else None) or "the host"
    sys_msg = {
        "id": str(uuid.uuid4()),
        "room_id": room_id,
        "system": True,
        "kind": "tip",
        "text": f"{user.get('display_name')} tipped {to_name or 'someone'} {gift['emoji']} {gift['name']} · {gift['cost']} 🪙",
        "from_user": user.get("display_name"),
        "to_user": to_name,
        "emoji": gift["emoji"],
        "gift_name": gift["name"],
        "coins": gift["cost"],
        "created_at": now_iso(),
    }
    await db.mb_chat.insert_one(dict(sys_msg))
    sys_msg.pop("_id", None)
    await manager.broadcast_all({"type": "mb_chat", **sys_msg})
    return {"ok": True, "coins": updated["coins"]}


# ---------- Multi-beam: Moderation (bans, mutes, kicks) ----------

async def _mb_is_user_banned(room_id: str, user_id: str) -> bool:
    row = await db.mb_room_bans.find_one({"room_id": room_id, "user_id": user_id})
    return bool(row)


async def _mb_is_user_muted(room_id: str, user_id: str) -> bool:
    row = await db.mb_room_mutes.find_one({"room_id": room_id, "user_id": user_id})
    return bool(row)


async def _require_seated_mb_admin(room_id: str, model_id: str):
    mb_admin_id = await _mb_admin_for_room(room_id)
    if mb_admin_id != model_id:
        raise HTTPException(403, "Only the seated Multi-beam Admin can moderate this room")


@api.post("/multi_beam/rooms/{room_id}/mod/kick_model/{target_model_id}")
async def mb_mod_kick_model(room_id: str, target_model_id: str, m=Depends(current_model)):
    await _require_seated_mb_admin(room_id, m["id"])
    if target_model_id == m["id"]:
        raise HTTPException(400, "Cannot kick yourself")
    slot = await db.multi_beam_slots.find_one({"room_id": room_id, "occupant_id": target_model_id, "kind": "model"})
    if not slot:
        raise HTTPException(404, "That model is not on stage")
    await db.multi_beam_slots.delete_one({"_id": slot["_id"]})
    await manager.send_to_model(target_model_id, {"type": "mb_kicked", "room_id": room_id, "reason": "kicked_by_admin"})
    await manager.broadcast_all({"type": "mb_slot_released", "room_id": room_id, "slot_index": slot.get("slot_index")})
    return {"kicked": True}


class MBBanIn(BaseModel):
    reason: Optional[str] = ""


@api.post("/multi_beam/rooms/{room_id}/mod/ban_user/{user_id}")
async def mb_mod_ban_user(room_id: str, user_id: str, body: MBBanIn, m=Depends(current_model)):
    """Ban a user OR a MODEL from the room for this session. Also kicks the
    target off any seated slot they're currently occupying (bug from Msg 1063
    — banning a seated model must remove them from stage, not just mute them)."""
    await _require_seated_mb_admin(room_id, m["id"])
    if user_id == m["id"]:
        raise HTTPException(400, "Cannot ban yourself")
    await db.mb_room_bans.update_one(
        {"room_id": room_id, "user_id": user_id},
        {"$set": {
            "room_id": room_id, "user_id": user_id,
            "banned_by": m["id"], "reason": (body.reason or "").strip()[:200],
            "created_at": now_iso(),
        }},
        upsert=True,
    )
    # Kick the target off any seated slot and clear their viewer session
    kicked_slots = await db.multi_beam_slots.find({"room_id": room_id, "occupant_id": user_id}, {"_id": 0, "slot_index": 1, "kind": 1}).to_list(10)
    await db.multi_beam_slots.delete_many({"room_id": room_id, "occupant_id": user_id})
    await db.mb_viewers.delete_many({"room_id": room_id, "user_id": user_id})
    # Fire both channels — the target could be a MODEL (seated) or a plain USER
    await manager.send_to_user(user_id, {"type": "mb_banned", "room_id": room_id, "reason": body.reason or ""})
    await manager.send_to_model(user_id, {"type": "mb_banned", "room_id": room_id, "reason": body.reason or ""})
    for s in kicked_slots:
        await manager.broadcast_all({"type": "mb_slot_released", "room_id": room_id, "slot_index": s.get("slot_index")})
    if not kicked_slots:
        await manager.broadcast_all({"type": "mb_slot_released", "room_id": room_id})
    return {"banned": True, "kicked_slot": bool(kicked_slots)}


@api.post("/multi_beam/rooms/{room_id}/mod/unban_user/{user_id}")
async def mb_mod_unban_user(room_id: str, user_id: str, m=Depends(current_model)):
    await _require_seated_mb_admin(room_id, m["id"])
    await db.mb_room_bans.delete_one({"room_id": room_id, "user_id": user_id})
    return {"unbanned": True}


@api.post("/multi_beam/rooms/{room_id}/mod/mute_user/{user_id}")
async def mb_mod_mute_user(room_id: str, user_id: str, m=Depends(current_model)):
    """Mute a user or MODEL in this room's chat. Fires WS on BOTH channels so
    seated models also receive the mute event (bug from Msg 1063)."""
    await _require_seated_mb_admin(room_id, m["id"])
    await db.mb_room_mutes.update_one(
        {"room_id": room_id, "user_id": user_id},
        {"$set": {"room_id": room_id, "user_id": user_id, "muted_by": m["id"], "created_at": now_iso()}},
        upsert=True,
    )
    await manager.send_to_user(user_id, {"type": "mb_muted", "room_id": room_id})
    await manager.send_to_model(user_id, {"type": "mb_muted", "room_id": room_id})
    return {"muted": True}


@api.post("/multi_beam/rooms/{room_id}/mod/unmute_user/{user_id}")
async def mb_mod_unmute_user(room_id: str, user_id: str, m=Depends(current_model)):
    """Unmute a user or MODEL in this room's chat. Fires a `mb_unmuted` WS
    event on both channels so the target's "You are muted" banner clears
    without a manual refresh (bug from Msg 1063)."""
    await _require_seated_mb_admin(room_id, m["id"])
    await db.mb_room_mutes.delete_one({"room_id": room_id, "user_id": user_id})
    await manager.send_to_user(user_id, {"type": "mb_unmuted", "room_id": room_id})
    await manager.send_to_model(user_id, {"type": "mb_unmuted", "room_id": room_id})
    return {"unmuted": True}


@api.post("/multi_beam/rooms/{room_id}/mod/force_mute/{target_model_id}")
async def mb_mod_force_mute_model(room_id: str, target_model_id: str, m=Depends(current_model)):
    """Force the target model to disable their mic (they receive a WS event and toggle client-side)."""
    await _require_seated_mb_admin(room_id, m["id"])
    await manager.send_to_model(target_model_id, {"type": "mb_force_mute", "room_id": room_id})
    return {"ok": True}


@api.post("/multi_beam/rooms/{room_id}/mod/end_stream")
async def mb_mod_end_stream(room_id: str, m=Depends(current_model)):
    """The seated Multi-beam Admin closes the entire room: kicks all models and host,
    releases the admin slot, and broadcasts a `mb_room_ended` event."""
    await _require_seated_mb_admin(room_id, m["id"])
    await db.multi_beam_slots.delete_many({"room_id": room_id})
    await db.mb_slot_requests.update_many(
        {"room_id": room_id, "status": "pending"},
        {"$set": {"status": "expired"}},
    )
    # Clear the admin's busy flag so users can reach her again
    await db.models.update_one({"id": m["id"]}, {"$set": {"is_busy": False}})
    await manager.broadcast_all({"type": "busy_state", "model_id": m["id"], "is_busy": False})
    await manager.broadcast_all({"type": "mb_room_ended", "room_id": room_id})
    return {"ended": True}


@api.get("/multi_beam/rooms/{room_id}/mod/bans")
async def mb_mod_list_bans(room_id: str, m=Depends(current_model)):
    await _require_seated_mb_admin(room_id, m["id"])
    rows = await db.mb_room_bans.find({"room_id": room_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    # Attach user display info
    for r in rows:
        u = await db.users.find_one({"id": r["user_id"]}, {"_id": 0, "display_name": 1, "avatar_url": 1})
        if u:
            r["display_name"] = u.get("display_name")
            r["avatar_url"] = u.get("avatar_url")
    return rows


MB_PRIVATE_DISCOUNT_RATE = 40   # coins/min for the first 3 min
MB_PRIVATE_DISCOUNT_SECONDS = 3 * 60  # 3-minute discount window


@api.post("/multi_beam/rooms/{room_id}/invite_private/{model_id}")
async def mb_invite_private(room_id: str, model_id: str, user=Depends(current_user)):
    """
    User invites a multi-beam model to a private call.
    Pricing: 40 coins/min for the first 3 minutes, then 120 coins/min (regular rate).
    The first minute is charged upfront on invite.
    """
    slot = await db.multi_beam_slots.find_one({"room_id": room_id, "occupant_id": model_id, "kind": "model"})
    if not slot:
        raise HTTPException(404, "That model is no longer in the room")
    if await _mb_is_user_banned(room_id, user["id"]):
        raise HTTPException(403, "You are banned from this room")
    if await _is_blocked(model_id, user["id"]):
        raise HTTPException(403, "This model is not accepting calls from you")
    updated = await db.users.find_one_and_update(
        {"id": user["id"], "coins": {"$gte": MB_PRIVATE_DISCOUNT_RATE}},
        {"$inc": {"coins": -MB_PRIVATE_DISCOUNT_RATE}},
        return_document=True,
    )
    if not updated:
        raise HTTPException(402, f"Need at least {MB_PRIVATE_DISCOUNT_RATE} coins to start a Multi-beam private call")
    m = await db.models.find_one({"id": model_id})
    if not m:
        raise HTTPException(404, "Model not found")
    # Revenue split on the first-minute charge.
    #  - mb-admin present: 50% model, 25% mb-admin, 25% system
    #  - no mb-admin:      50% model, 50% system
    mb_admin_id = await _mb_admin_for_room(room_id)
    model_first_share = int(MB_PRIVATE_DISCOUNT_RATE * MODEL_SHARE)
    if mb_admin_id and mb_admin_id != model_id:
        mb_admin_first_share = int(MB_PRIVATE_DISCOUNT_RATE * 0.25)
        await db.models.update_one({"id": mb_admin_id}, {"$inc": {"mb_admin_earnings_coins": mb_admin_first_share}})
    else:
        mb_admin_first_share = 0
    await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": model_first_share}})
    # Release her multi-beam slot so someone else can claim it while she takes the private call
    await db.multi_beam_slots.delete_one({"_id": slot["_id"]})
    await manager.broadcast_all({"type": "mb_slot_released", "room_id": room_id})
    channel = f"mbpriv-{uuid.uuid4().hex[:10]}"
    caller_uid = int(str(uuid.uuid4().int)[:9])
    call_id = str(uuid.uuid4())
    call_doc = {
        "id": call_id,
        "channel": channel,
        "user_id": user["id"],
        "model_id": model_id,
        "kind": "multi_beam_private",
        "status": "live",
        "started_at": now_iso(),
        "last_billed_at": int(time.time()),
        # Billing: discounted rate for first 3 min, then full rate.
        "rate_per_min": MB_PRIVATE_DISCOUNT_RATE,
        "full_rate_per_min": CALL_RATE_PER_MIN,
        "discount_seconds": MB_PRIVATE_DISCOUNT_SECONDS,
        "coins_billed": MB_PRIVATE_DISCOUNT_RATE,  # first minute already billed
        "caller": {"id": user["id"], "display_name": user.get("display_name")},
        "mb_admin_id": mb_admin_id if mb_admin_id and mb_admin_id != model_id else None,
    }
    await db.calls.insert_one(call_doc); call_doc.pop("_id", None)
    await _set_model_busy(model_id, True)
    # Notify the model with an incoming-call event (same shape as regular calls)
    await manager.send_to_model(model_id, {
        "type": "incoming_call",
        "call_id": call_id,
        "channel": channel,
        "kind": "multi_beam_private",
        "rate_per_min": MB_PRIVATE_DISCOUNT_RATE,
        "full_rate_per_min": CALL_RATE_PER_MIN,
        "discount_seconds": MB_PRIVATE_DISCOUNT_SECONDS,
        "caller": {
            "id": user["id"],
            "display_name": user.get("display_name"),
            "avatar_url": user.get("avatar_url"),
        },
    })
    if not await is_model_ws_connected(model_id):
        await send_push_to_user(model_id,
            title=f"📞 Multi-beam private from {user.get('display_name') or 'a viewer'}",
            body=f"{MB_PRIVATE_DISCOUNT_RATE} coins/min · Tap to accept",
            data={"type": "incoming_call", "call_id": call_id},
        )
    user_agora = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(channel, caller_uid),
        "uid": caller_uid,
        "channel": channel,
    }
    return {"call_id": call_id, "channel": channel, "agora": user_agora, "coins": updated["coins"]}


# ---------- Multi-beam: Request-to-Stage flow ----------

@api.post("/multi_beam/rooms/{room_id}/request_slot")
async def mb_request_slot(room_id: str, m=Depends(current_model)):
    """
    Model requests a Multi-beam grid slot.
    - If NO Multi-beam Admin is seated in this room, we fall back to instant seating.
    - If an MB Admin IS seated, we create a pending request the admin can approve/reject.
    """
    room = await db.multi_beam_rooms.find_one({"id": room_id})
    if not room:
        raise HTTPException(404, "Room not found")
    if m.get("kyc_status") != "approved":
        raise HTTPException(403, "Only KYC-approved models can request a slot")
    # Already on-stage?
    existing_slot = await db.multi_beam_slots.find_one({"room_id": room_id, "kind": "model", "occupant_id": m["id"]})
    if existing_slot:
        raise HTTPException(409, "You're already on stage in this room")

    mb_admin_id = await _mb_admin_for_room(room_id)
    if not mb_admin_id:
        slot = await _mb_seat_model(room, m["id"])
        return {"seated": True, "slot": slot}

    # Free slot check up-front so we don't queue useless requests
    taken = {s["slot_index"] async for s in db.multi_beam_slots.find({"room_id": room_id, "kind": "model"})}
    if len([i for i in range(MB_MODEL_SLOTS) if i not in taken]) == 0:
        raise HTTPException(409, "All model slots are taken — try again shortly")

    # Deduplicate — one pending request per model per room
    pending = await db.mb_slot_requests.find_one({"room_id": room_id, "model_id": m["id"], "status": "pending"})
    if pending:
        return {"pending": True, "request_id": pending["id"]}

    req = {
        "id": str(uuid.uuid4()),
        "room_id": room_id,
        "model_id": m["id"],
        "model_name": m.get("name"),
        "model_photo_url": m.get("photo_url"),
        "status": "pending",
        "created_at": now_iso(),
        "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat(),
    }
    await db.mb_slot_requests.insert_one(req); req.pop("_id", None)
    await manager.send_to_model(mb_admin_id, {"type": "mb_slot_request", "room_id": room_id, "request": req})
    await manager.broadcast_all({"type": "mb_slot_request_created", "room_id": room_id})
    return {"pending": True, "request_id": req["id"]}


@api.get("/multi_beam/rooms/{room_id}/slot_requests")
async def mb_list_slot_requests(room_id: str, m=Depends(current_model)):
    """Only the seated Multi-beam Admin of this room can see pending requests."""
    mb_admin_id = await _mb_admin_for_room(room_id)
    if mb_admin_id != m["id"]:
        raise HTTPException(403, "Only the seated Multi-beam Admin can view requests")
    rows = await db.mb_slot_requests.find(
        {"room_id": room_id, "status": "pending"}, {"_id": 0}
    ).sort("created_at", 1).to_list(50)
    # Filter out expired
    now_dt = datetime.now(timezone.utc)
    fresh = []
    for r in rows:
        try:
            exp = datetime.fromisoformat(r["expires_at"].replace("Z", "+00:00"))
            if exp <= now_dt:
                await db.mb_slot_requests.update_one({"id": r["id"]}, {"$set": {"status": "expired"}})
                continue
        except Exception:
            pass
        fresh.append(r)
    return fresh


@api.post("/multi_beam/rooms/{room_id}/slot_requests/{request_id}/approve")
async def mb_approve_slot_request(room_id: str, request_id: str, m=Depends(current_model)):
    mb_admin_id = await _mb_admin_for_room(room_id)
    if mb_admin_id != m["id"]:
        raise HTTPException(403, "Only the seated Multi-beam Admin can approve requests")
    req = await db.mb_slot_requests.find_one({"id": request_id, "room_id": room_id})
    if not req:
        raise HTTPException(404, "Request not found")
    if req.get("status") != "pending":
        raise HTTPException(409, f"Request already {req.get('status')}")
    room = await db.multi_beam_rooms.find_one({"id": room_id})
    try:
        slot = await _mb_seat_model(room, req["model_id"])
    except HTTPException as e:
        await db.mb_slot_requests.update_one({"id": request_id}, {"$set": {"status": "rejected", "reject_reason": e.detail}})
        raise
    await db.mb_slot_requests.update_one(
        {"id": request_id},
        {"$set": {"status": "approved", "approved_at": now_iso(), "approved_by": m["id"]}},
    )
    await manager.send_to_model(req["model_id"], {"type": "mb_slot_approved", "room_id": room_id, "slot": slot})
    await manager.broadcast_all({"type": "mb_slot_request_resolved", "room_id": room_id})
    return {"approved": True, "slot": slot}


class MBRejectSlotIn(BaseModel):
    reason: Optional[str] = ""


@api.post("/multi_beam/rooms/{room_id}/slot_requests/{request_id}/reject")
async def mb_reject_slot_request(room_id: str, request_id: str, body: MBRejectSlotIn, m=Depends(current_model)):
    mb_admin_id = await _mb_admin_for_room(room_id)
    if mb_admin_id != m["id"]:
        raise HTTPException(403, "Only the seated Multi-beam Admin can reject requests")
    req = await db.mb_slot_requests.find_one({"id": request_id, "room_id": room_id})
    if not req:
        raise HTTPException(404, "Request not found")
    if req.get("status") != "pending":
        raise HTTPException(409, f"Request already {req.get('status')}")
    await db.mb_slot_requests.update_one(
        {"id": request_id},
        {"$set": {"status": "rejected", "reject_reason": (body.reason or "").strip()[:200], "rejected_at": now_iso()}},
    )
    await manager.send_to_model(req["model_id"], {"type": "mb_slot_rejected", "room_id": room_id, "reason": body.reason or ""})
    await manager.broadcast_all({"type": "mb_slot_request_resolved", "room_id": room_id})
    return {"rejected": True}


@api.get("/multi_beam/rooms/{room_id}/my_request")
async def mb_my_slot_request(room_id: str, m=Depends(current_model)):
    """Model checks the status of her own pending request in this room."""
    req = await db.mb_slot_requests.find_one(
        {"room_id": room_id, "model_id": m["id"], "status": "pending"}, {"_id": 0}
    )
    return req or {"status": "none"}


# ---------- Safety sweeper: auto-clear stuck busy models ----------
async def busy_sweeper():
    """
    Every 30s, find calls that are still 'live' but haven't been billed/ticked in >120s
    (i.e. the client crashed / lost network / never ended). Mark them ended and clear
    the model's is_busy flag so users can reach her again.
    """
    while True:
        try:
            cutoff = int(time.time()) - 120  # 2 minutes without activity
            stale = await db.calls.find({
                "status": {"$in": ["live", "ringing"]},
                "last_billed_at": {"$lt": cutoff},
            }).to_list(200)
            for c in stale:
                await db.calls.update_one({"id": c["id"]}, {"$set": {
                    "status": "ended",
                    "ended_reason": "stale",
                    "ended_at": now_iso(),
                }})
                await _set_model_busy(c["model_id"], False)
                await manager.send_to_model(c["model_id"], {"type": "call_ended", "call_id": c["id"], "by": "system"})
                await manager.send_to_user(c["user_id"], {"type": "call_ended", "call_id": c["id"], "by": "system"})
        except Exception as e:
            logger.warning(f"busy_sweeper tick failed: {e}")
        await asyncio.sleep(30)



# ─────────────────────────────────────────────────────────────────────────
#  Iter-28 · Model Timeline + Locked Media
# ─────────────────────────────────────────────────────────────────────────


class TimelinePostIn(BaseModel):
    media_url: str
    media_type: str  # "image" | "video"
    caption: Optional[str] = ""


@api.post("/model/posts")
async def create_timeline_post(body: TimelinePostIn, m=Depends(current_model)):
    """Model publishes a pic/video to her profile feed."""
    if body.media_type not in ("image", "video"):
        raise HTTPException(400, "media_type must be 'image' or 'video'")
    doc = {
        "id": str(uuid.uuid4()),
        "model_id": m["id"],
        "media_url": body.media_url,
        "media_type": body.media_type,
        "caption": (body.caption or "").strip()[:400],
        "likes_count": 0,
        "created_at": now_iso(),
    }
    await db.model_posts.insert_one(dict(doc))
    doc.pop("_id", None)
    return doc


@api.get("/models/{model_id}/posts")
async def list_timeline_posts(model_id: str, limit: int = 30):
    """Anyone can browse a model's timeline feed (like Instagram)."""
    rows = await db.model_posts.find({"model_id": model_id}, {"_id": 0}).sort("created_at", -1).limit(min(limit, 60)).to_list(min(limit, 60))
    return rows


@api.delete("/model/posts/{post_id}")
async def delete_timeline_post(post_id: str, m=Depends(current_model)):
    doc = await db.model_posts.find_one({"id": post_id})
    if not doc or doc.get("model_id") != m["id"]:
        raise HTTPException(404, "Post not found")
    await db.model_posts.delete_one({"id": post_id})
    return {"ok": True}


@api.post("/model/posts/{post_id}/like")
async def toggle_timeline_like(post_id: str, user=Depends(current_user)):
    """Toggle-like a timeline post. Returns the new count + liked bool."""
    existing = await db.model_post_likes.find_one({"post_id": post_id, "user_id": user["id"]})
    if existing:
        await db.model_post_likes.delete_one({"_id": existing["_id"]})
        upd = await db.model_posts.find_one_and_update(
            {"id": post_id}, {"$inc": {"likes_count": -1}}, return_document=True
        )
        return {"liked": False, "likes_count": max(0, (upd or {}).get("likes_count", 0))}
    await db.model_post_likes.insert_one({"post_id": post_id, "user_id": user["id"], "created_at": now_iso()})
    upd = await db.model_posts.find_one_and_update(
        {"id": post_id}, {"$inc": {"likes_count": 1}}, return_document=True
    )
    return {"liked": True, "likes_count": (upd or {}).get("likes_count", 1)}


# ── Post Comments + Reactions (Iter-32) ──────────────────────────────────


class CommentIn(BaseModel):
    text: str


@api.post("/model/posts/{post_id}/comments")
async def add_comment(post_id: str, body: CommentIn, user=Depends(current_user)):
    text = (body.text or "").strip()[:300]
    if not text:
        raise HTTPException(400, "Empty comment")
    post = await db.model_posts.find_one({"id": post_id})
    if not post:
        raise HTTPException(404, "Post not found")
    doc = {
        "id": str(uuid.uuid4()),
        "post_id": post_id,
        "user_id": user["id"],
        "user_name": user.get("display_name") or "Fan",
        "user_avatar": user.get("avatar_url"),
        "text": text,
        "created_at": now_iso(),
    }
    await db.model_post_comments.insert_one(dict(doc))
    doc.pop("_id", None)
    await db.model_posts.update_one({"id": post_id}, {"$inc": {"comments_count": 1}})
    # Notify the post's model in real-time
    try:
        await manager.send_to_model(post["model_id"], {"type": "post_comment", **doc})
    except Exception:
        pass
    return doc


@api.get("/model/posts/{post_id}/comments")
async def list_comments(post_id: str, limit: int = 50):
    rows = await db.model_post_comments.find({"post_id": post_id}, {"_id": 0}).sort("created_at", 1).limit(min(limit, 100)).to_list(min(limit, 100))
    return rows


class ReactionIn(BaseModel):
    emoji: str  # e.g. "🌹" "❤️" "🔥"


VALID_REACTIONS = {"🌹", "❤️", "🔥", "💋", "👑", "😍"}


@api.post("/model/posts/{post_id}/react")
async def react_post(post_id: str, body: ReactionIn, user=Depends(current_user)):
    if body.emoji not in VALID_REACTIONS:
        raise HTTPException(400, "Invalid reaction")
    # Toggle: if same emoji already reacted, remove; otherwise upsert (one reaction per user per post)
    existing = await db.model_post_reactions.find_one({"post_id": post_id, "user_id": user["id"]})
    if existing:
        if existing.get("emoji") == body.emoji:
            await db.model_post_reactions.delete_one({"_id": existing["_id"]})
        else:
            await db.model_post_reactions.update_one({"_id": existing["_id"]}, {"$set": {"emoji": body.emoji}})
    else:
        await db.model_post_reactions.insert_one({"post_id": post_id, "user_id": user["id"], "emoji": body.emoji, "created_at": now_iso()})
    # Return aggregated counts
    rows = await db.model_post_reactions.aggregate([
        {"$match": {"post_id": post_id}},
        {"$group": {"_id": "$emoji", "count": {"$sum": 1}}},
    ]).to_list(20)
    counts = {r["_id"]: r["count"] for r in rows}
    mine = await db.model_post_reactions.find_one({"post_id": post_id, "user_id": user["id"]}, {"_id": 0, "emoji": 1})
    return {"reactions": counts, "my_reaction": mine.get("emoji") if mine else None}


@api.get("/model/posts/{post_id}/reactions")
async def list_reactions(post_id: str, authorization: Optional[str] = Header(None)):
    """Public counts + `my_reaction` for the caller. Accepts user OR model
    tokens so a model can see her own post's reaction counts from her
    dashboard timeline preview."""
    rows = await db.model_post_reactions.aggregate([
        {"$match": {"post_id": post_id}},
        {"$group": {"_id": "$emoji", "count": {"$sum": 1}}},
    ]).to_list(20)
    my_reaction = None
    if authorization and authorization.lower().startswith("bearer "):
        try:
            data = decode_token(authorization.split(" ", 1)[1])
            if data.get("role") != "model":
                mine = await db.model_post_reactions.find_one({"post_id": post_id, "user_id": data["sub"]}, {"_id": 0, "emoji": 1})
                my_reaction = mine.get("emoji") if mine else None
        except Exception:
            pass
    return {"reactions": {r["_id"]: r["count"] for r in rows}, "my_reaction": my_reaction}




# ── Locked Media ─────────────────────────────────────────────────────────

class LockedMediaIn(BaseModel):
    media_url: str
    media_type: str            # "image" | "video"
    price_coins: int
    caption: Optional[str] = ""
    target: str = "broadcast"  # "dm" | "broadcast"
    target_user_id: Optional[str] = None


@api.post("/model/locked_media")
async def create_locked_media(body: LockedMediaIn, m=Depends(current_model)):
    """Model creates a paid pic/video message. If `target=dm` it also
    generates a chat message linking to it in the DM thread; if
    `target=broadcast` it lands in the model's paid-post feed for every fan."""
    if body.media_type not in ("image", "video"):
        raise HTTPException(400, "media_type must be 'image' or 'video'")
    if body.price_coins < 10 or body.price_coins > 100000:
        raise HTTPException(400, "price_coins must be between 10 and 100000")
    if body.target not in ("dm", "broadcast"):
        raise HTTPException(400, "target must be 'dm' or 'broadcast'")
    if body.target == "dm" and not body.target_user_id:
        raise HTTPException(400, "target_user_id required for DM locked media")
    doc = {
        "id": str(uuid.uuid4()),
        "model_id": m["id"],
        "media_url": body.media_url,
        "media_type": body.media_type,
        "caption": (body.caption or "").strip()[:400],
        "price_coins": int(body.price_coins),
        "target": body.target,
        "target_user_id": body.target_user_id if body.target == "dm" else None,
        "created_at": now_iso(),
    }
    await db.locked_media.insert_one(dict(doc))
    doc.pop("_id", None)
    # For DM: emit a chat message that references this locked media, using the
    # SAME schema as regular DM messages so both /model/messages/{user_id} and
    # /messages/{model_id} thread endpoints pick it up.
    if body.target == "dm" and body.target_user_id:
        preview_text = f"🔒 Paid {body.media_type} · {body.price_coins} 🪙"
        msg = {
            "id": str(uuid.uuid4()),
            "user_id": body.target_user_id,
            "model_id": m["id"],
            "sender": "model",
            "text": preview_text,
            "locked_media_id": doc["id"],
            "locked_price_coins": int(body.price_coins),
            "locked_media_type": body.media_type,
            "is_call": False,
            "created_at": now_iso(),
        }
        await db.messages.insert_one(dict(msg))
        msg.pop("_id", None)
        await manager.send_to_user(body.target_user_id, {
            "type": "new_message",
            "from_model_id": m["id"],
            "from_model_name": m.get("name"),
            "text": preview_text,
            "locked_media_id": doc["id"],
            "is_call": False,
        })
        try:
            await send_push_to_user(body.target_user_id,
                title=f"🔒 {m.get('name')} sent you paid {body.media_type}",
                body=f"Unlock for {body.price_coins} 🪙",
                data={"type": "new_message", "from_model_id": m["id"]},
            )
        except Exception:
            pass
    return doc


async def _locked_media_view(media: dict, viewer_id: Optional[str]) -> dict:
    """Return the locked-media doc with `unlocked` + (only when unlocked)
    the real `media_url`. Also surfaces `opened_by_target` so the owning
    model can see a `✓ Opened` indicator on her own DM bubble."""
    m = dict(media)
    m.pop("_id", None)
    unlocked = False
    if viewer_id and viewer_id == m.get("model_id"):
        unlocked = True  # the owning model always sees her own media
    elif viewer_id:
        exists = await db.locked_media_unlocks.find_one({"media_id": m["id"], "user_id": viewer_id})
        unlocked = bool(exists)
    if not unlocked:
        # Hide the raw storage URL from clients that haven't paid
        m["media_url"] = None
    m["unlocked"] = unlocked
    # `opened_by_target` is set once the target user unlocks the DM. Used by
    # the model side to render an "Opened" seal on her own bubble.
    m["opened_by_target"] = bool(m.get("opened_by_target", False))
    m["opened_at"] = m.get("opened_at")
    return m


@api.get("/locked_media/{media_id}")
async def get_locked_media(media_id: str, authorization: Optional[str] = Header(None)):
    """Accepts BOTH user AND model bearer tokens. The owning model sees her
    own media as already-unlocked; a fan sees `media_url=null` until she
    has paid to unlock it (short-circuits inside `_locked_media_view`)."""
    doc = await db.locked_media.find_one({"id": media_id})
    if not doc:
        raise HTTPException(404, "Locked media not found")
    caller_id: Optional[str] = None
    caller_role: Optional[str] = None
    if authorization and authorization.lower().startswith("bearer "):
        try:
            data = decode_token(authorization.split(" ", 1)[1])
            caller_id = data.get("sub")
            caller_role = data.get("role")
        except Exception:
            caller_id = None
    if not caller_id:
        raise HTTPException(401, "Missing token")
    # DM privacy: only the target user or the owning model may fetch it.
    if doc.get("target") == "dm":
        if caller_role == "model":
            if doc.get("model_id") != caller_id:
                raise HTTPException(403, "This locked media is private")
        else:
            if doc.get("target_user_id") != caller_id:
                raise HTTPException(403, "This locked media is private")
    return await _locked_media_view(doc, caller_id)


@api.post("/locked_media/{media_id}/unlock")
async def unlock_locked_media(media_id: str, user=Depends(current_user)):
    doc = await db.locked_media.find_one({"id": media_id})
    if not doc:
        raise HTTPException(404, "Locked media not found")
    # Already unlocked → no-op (idempotent). Still mark opened_by_target=true
    # so a re-open by the same buyer doesn't reset the flag.
    already = await db.locked_media_unlocks.find_one({"media_id": media_id, "user_id": user["id"]})
    if already:
        return await _locked_media_view(doc, user["id"])
    price = int(doc.get("price_coins", 0))
    if int(user.get("coins", 0)) < price:
        raise HTTPException(400, "Not enough coins")
    # 50/50 split — model share credited to the SAME field the model dashboard
    # aggregates (`total_earnings_coins`) so paid-media earnings appear in the
    # model's real payout balance. `mb_admin_earnings_coins`/etc. remain zero.
    model_share = int(price * MODEL_SHARE)
    system_share = price - model_share
    # Debit the buyer
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -price}})
    # Credit the model into the canonical earnings bucket
    await db.models.update_one(
        {"id": doc["model_id"]},
        {"$inc": {"total_earnings_coins": model_share}},
    )
    # Record unlock + earnings row for accounting
    await db.locked_media_unlocks.insert_one({
        "id": str(uuid.uuid4()),
        "media_id": media_id,
        "user_id": user["id"],
        "model_id": doc["model_id"],
        "coins_paid": price,
        "model_share": model_share,
        "system_share": system_share,
        "unlocked_at": now_iso(),
    })
    # Stamp the locked media doc so the model sees "Opened" on her own bubble.
    # For DM (single target) we record `opened_by_target=true`; for broadcast
    # feeds we don't stamp (many fans unlock the same asset).
    if doc.get("target") == "dm" and doc.get("target_user_id") == user["id"]:
        await db.locked_media.update_one(
            {"id": media_id},
            {"$set": {"opened_by_target": True, "opened_at": now_iso()}},
        )
        doc["opened_by_target"] = True
    # Notify the model in real-time
    await manager.send_to_model(doc["model_id"], {
        "type": "locked_media_unlocked",
        "media_id": media_id,
        "buyer_id": user["id"],
        "buyer_name": user.get("display_name"),
        "coins": price,
        "model_share": model_share,
    })
    return await _locked_media_view(doc, user["id"])


@api.get("/models/{model_id}/paid_feed")
async def model_paid_feed(model_id: str, user=Depends(current_user), limit: int = 30):
    """The model's public paid-post feed (broadcast target only)."""
    rows = await db.locked_media.find(
        {"model_id": model_id, "target": "broadcast"},
        {"_id": 0}
    ).sort("created_at", -1).limit(min(limit, 60)).to_list(min(limit, 60))
    return [await _locked_media_view(r, user["id"]) for r in rows]


# ─────────────────────────────────────────────────────────────────────────
#  Iter-29 · Daily Login Streak Rewards
# ─────────────────────────────────────────────────────────────────────────
#
# Coin drop rewards for consecutive-day check-ins.  Every 24 h that a user
# calls `POST /me/streak/claim` (typically once per login) they get a small
# bonus that scales with their current streak length, capped at 7-day cycle.
STREAK_REWARDS = [10, 20, 35, 50, 80, 120, 200]   # day 1 → day 7 → resets


@api.get("/me/streak")
async def get_my_streak(user=Depends(current_user)):
    """Return today's claimable amount + the current streak length + whether
    the caller has already claimed today."""
    now = datetime.now(timezone.utc)
    today = now.date().isoformat()
    row = await db.user_streaks.find_one({"user_id": user["id"]}, {"_id": 0}) or {}
    last = row.get("last_claim_date")
    streak_len = int(row.get("streak_len", 0))
    claimed_today = last == today
    # If the last claim wasn't yesterday, the streak has broken → next claim starts at day 1
    yesterday_iso = (now - timedelta(days=1)).date().isoformat()
    if last and last != today and last != yesterday_iso:
        streak_len = 0
    next_day_index = 0 if claimed_today else (streak_len % 7)
    return {
        "streak_len": streak_len,
        "claimed_today": claimed_today,
        "today_reward": STREAK_REWARDS[next_day_index],
        "next_reward_at": (now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)).isoformat() if claimed_today else None,
        "week": STREAK_REWARDS,
    }


@api.post("/me/streak/claim")
async def claim_my_streak(user=Depends(current_user)):
    now = datetime.now(timezone.utc)
    today = now.date().isoformat()
    yesterday_iso = (now - timedelta(days=1)).date().isoformat()
    row = await db.user_streaks.find_one({"user_id": user["id"]}) or {"user_id": user["id"], "streak_len": 0, "last_claim_date": None}
    if row.get("last_claim_date") == today:
        raise HTTPException(400, "Already claimed today")
    # Continue streak if last claim was yesterday, otherwise reset
    streak_len = (row.get("streak_len") or 0)
    streak_len = streak_len + 1 if row.get("last_claim_date") == yesterday_iso else 1
    reward_idx = (streak_len - 1) % 7
    reward = STREAK_REWARDS[reward_idx]
    await db.user_streaks.update_one(
        {"user_id": user["id"]},
        {"$set": {"streak_len": streak_len, "last_claim_date": today, "updated_at": now.isoformat()}},
        upsert=True,
    )
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": reward}})
    return {"ok": True, "streak_len": streak_len, "reward": reward}


# ─────────────────────────────────────────────────────────────────────────
#  Iter-29 · System-Admin Analytics
# ─────────────────────────────────────────────────────────────────────────


@api.get("/admin/analytics")
async def admin_analytics(admin=Depends(require_admin)):
    """Aggregate analytics for the admin panel: top spenders, top earning
    models, session/gift totals, active user counts.  Aggregations run in-
    Mongo so this stays cheap even on many-thousand-row collections."""
    now = datetime.now(timezone.utc)
    week_ago = (now - timedelta(days=7)).isoformat()
    # ── Top spenders (users, past 7 days) ────────────────────────────────
    top_spenders_pipe = [
        {"$match": {"created_at": {"$gte": week_ago}}},
        {"$group": {"_id": "$user_id", "coins_spent": {"$sum": "$coins"}}},
        {"$sort": {"coins_spent": -1}},
        {"$limit": 10},
    ]
    spender_rows = await db.gifts.aggregate(top_spenders_pipe).to_list(10)
    top_spenders = []
    for r in spender_rows:
        u = await db.users.find_one({"id": r["_id"]}, {"_id": 0, "id": 1, "display_name": 1, "email": 1, "avatar_url": 1, "coins": 1})
        if u:
            u["coins_spent_7d"] = int(r["coins_spent"])
            top_spenders.append(u)
    # ── Top earners (models, past 7 days) ────────────────────────────────
    earner_pipe = [
        {"$match": {"created_at": {"$gte": week_ago}}},
        {"$group": {"_id": "$model_id", "coins_earned": {"$sum": "$coins"}}},
        {"$sort": {"coins_earned": -1}},
        {"$limit": 10},
    ]
    earner_rows = await db.gifts.aggregate(earner_pipe).to_list(10)
    top_models = []
    for r in earner_rows:
        m = await db.models.find_one({"id": r["_id"]}, {"_id": 0, "id": 1, "name": 1, "photo_url": 1, "country_code": 1})
        if m:
            m["coins_earned_7d"] = int(r["coins_earned"])
            # Split is 50%
            m["payout_owed_7d"] = int(r["coins_earned"]) // 2
            top_models.append(m)
    # ── Global counters ──────────────────────────────────────────────────
    total_users = await db.users.count_documents({})
    total_models = await db.models.count_documents({})
    active_users_7d = await db.gifts.distinct("user_id", {"created_at": {"$gte": week_ago}})
    # Total gifts + call totals in the last 7 days
    gifts_agg = await db.gifts.aggregate([
        {"$match": {"created_at": {"$gte": week_ago}}},
        {"$group": {"_id": None, "count": {"$sum": 1}, "coins": {"$sum": "$coins"}}}
    ]).to_list(1)
    calls_agg = await db.calls.aggregate([
        {"$match": {"created_at": {"$gte": week_ago}, "status": "ended"}},
        {"$group": {"_id": None, "count": {"$sum": 1}, "seconds": {"$sum": "$duration_seconds"}, "coins": {"$sum": "$coins_charged"}}}
    ]).to_list(1)
    return {
        "period_days": 7,
        "totals": {
            "users": total_users,
            "models": total_models,
            "active_users_7d": len(active_users_7d),
            "gifts_7d": (gifts_agg[0].get("count") if gifts_agg else 0) or 0,
            "coins_gifted_7d": (gifts_agg[0].get("coins") if gifts_agg else 0) or 0,
            "calls_7d": (calls_agg[0].get("count") if calls_agg else 0) or 0,
            "call_seconds_7d": (calls_agg[0].get("seconds") if calls_agg else 0) or 0,
            "coins_billed_7d": (calls_agg[0].get("coins") if calls_agg else 0) or 0,
        },
        "top_spenders": top_spenders,
        "top_models": top_models,
    }




# ─────────────────────────────────────────────────────────────────────────
#  Iter-26 Store — Avatar Frames + Entry Effects
# ─────────────────────────────────────────────────────────────────────────
STORE_ITEMS: List[dict] = [
    # ─── Avatar Frames (permanent) ─────────────────────────────────────
    {"id": "frame_neon",     "kind": "avatar_frame",  "name": "Neon Pulse",     "price_coins": 500,   "rarity": "common",    "asset_key": "neon-pulse",     "emoji": "💠"},
    {"id": "frame_gold",     "kind": "avatar_frame",  "name": "Gold Glow",      "price_coins": 1500,  "rarity": "rare",      "asset_key": "gold-glow",      "emoji": "🌟"},
    {"id": "frame_diamond",  "kind": "avatar_frame",  "name": "Diamond Ring",   "price_coins": 4000,  "rarity": "epic",      "asset_key": "diamond-ring",   "emoji": "💎"},
    {"id": "frame_royal",    "kind": "avatar_frame",  "name": "Royal Halo",     "price_coins": 10000, "rarity": "legendary", "asset_key": "royal-halo",     "emoji": "👑"},
    {"id": "frame_flame",    "kind": "avatar_frame",  "name": "Blaze",          "price_coins": 2500,  "rarity": "epic",      "asset_key": "blaze",          "emoji": "🔥"},
    {"id": "frame_galaxy",   "kind": "avatar_frame",  "name": "Galaxy",         "price_coins": 8000,  "rarity": "legendary", "asset_key": "galaxy",         "emoji": "🌌"},
    # ─── Entry Effects (7-day rental) ──────────────────────────────────
    {"id": "effect_confetti", "kind": "entry_effect", "name": "Confetti Storm",  "price_coins": 300,   "rarity": "common",    "asset_key": "confetti",      "emoji": "🎉"},
    {"id": "effect_petals",   "kind": "entry_effect", "name": "Rose Petals",     "price_coins": 800,   "rarity": "rare",      "asset_key": "petals",        "emoji": "🌹"},
    {"id": "effect_firework", "kind": "entry_effect", "name": "Firework Burst",  "price_coins": 1500,  "rarity": "epic",      "asset_key": "firework",      "emoji": "🎆"},
    {"id": "effect_crown",    "kind": "entry_effect", "name": "Crown Descent",   "price_coins": 3500,  "rarity": "legendary", "asset_key": "crown",         "emoji": "👑"},
    {"id": "effect_hearts",   "kind": "entry_effect", "name": "Heart Shower",    "price_coins": 500,   "rarity": "rare",      "asset_key": "hearts",        "emoji": "💖"},
    {"id": "effect_lightning","kind": "entry_effect", "name": "Lightning Storm", "price_coins": 2000,  "rarity": "epic",      "asset_key": "lightning",     "emoji": "⚡"},
]


async def _seed_store_catalog():
    """Idempotently seed the store catalog. Existing docs are updated in-place."""
    for item in STORE_ITEMS:
        await db.store_catalog.update_one({"id": item["id"]}, {"$set": item}, upsert=True)


async def _get_active_cosmetics(user_id: str) -> dict:
    """Return the equipped frame + effect for `user_id`. Silently drops
    expired effect rentals so we never render a paid effect the user no
    longer owns."""
    u = await db.users.find_one({"id": user_id}, {"_id": 0, "active_frame_id": 1, "active_entry_effect_id": 1}) or {}
    out: Dict[str, Any] = {"frame": None, "entry_effect": None}
    fid = u.get("active_frame_id")
    if fid:
        frame = await db.store_catalog.find_one({"id": fid, "kind": "avatar_frame"}, {"_id": 0})
        if frame:
            out["frame"] = frame
    eid = u.get("active_entry_effect_id")
    if eid:
        purchase = await db.user_purchases.find_one({"user_id": user_id, "item_id": eid, "kind": "entry_effect"})
        if purchase:
            expires = purchase.get("expires_at")
            if expires and expires < datetime.now(timezone.utc).isoformat():
                await db.users.update_one({"id": user_id}, {"$set": {"active_entry_effect_id": None}})
            else:
                effect = await db.store_catalog.find_one({"id": eid, "kind": "entry_effect"}, {"_id": 0})
                if effect:
                    out["entry_effect"] = effect
    return out


@api.get("/store/catalog")
async def store_catalog(kind: Optional[str] = None, user=Depends(current_user)):
    """List catalog items, annotating each with `owned` + `owned_until` (ISO)
    for the caller so the UI can label items as owned / expired / for-sale."""
    q: dict = {}
    if kind:
        q["kind"] = kind
    items = await db.store_catalog.find(q, {"_id": 0}).to_list(500)
    my_purchases = {p["item_id"]: p for p in await db.user_purchases.find({"user_id": user["id"]}, {"_id": 0}).to_list(500)}
    for it in items:
        p = my_purchases.get(it["id"])
        it["owned"] = bool(p)
        it["owned_until"] = p.get("expires_at") if p else None
    rarity_rank = {"legendary": 0, "epic": 1, "rare": 2, "common": 3}
    items.sort(key=lambda x: (x["kind"], rarity_rank.get(x.get("rarity"), 9), x.get("price_coins", 0)))
    return {"items": items}


@api.post("/store/buy/{item_id}")
async def store_buy(item_id: str, user=Depends(current_user)):
    item = await db.store_catalog.find_one({"id": item_id})
    if not item:
        raise HTTPException(404, "Item not found")
    price = int(item.get("price_coins", 0))
    if int(user.get("coins", 0)) < price:
        raise HTTPException(400, "Not enough coins")
    now = datetime.now(timezone.utc)
    doc: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "item_id": item_id,
        "kind": item["kind"],
        "purchased_at": now.isoformat(),
        "expires_at": None,
    }
    if item["kind"] == "entry_effect":
        doc["expires_at"] = (now + timedelta(days=7)).isoformat()
        await db.user_purchases.delete_many({"user_id": user["id"], "item_id": item_id})
    else:
        exists = await db.user_purchases.find_one({"user_id": user["id"], "item_id": item_id})
        if exists:
            raise HTTPException(400, "Already owned")
    await db.user_purchases.insert_one(doc)
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -price}})
    doc.pop("_id", None)
    return {"ok": True, "purchase": doc, "coins_left": int(user.get("coins", 0)) - price}


class EquipIn(BaseModel):
    kind: str  # "avatar_frame" | "entry_effect"
    item_id: Optional[str] = None  # None → unequip


@api.post("/me/equip")
async def me_equip(body: EquipIn, user=Depends(current_user)):
    if body.kind not in ("avatar_frame", "entry_effect"):
        raise HTTPException(400, "Invalid kind")
    field = "active_frame_id" if body.kind == "avatar_frame" else "active_entry_effect_id"
    if body.item_id is None:
        await db.users.update_one({"id": user["id"]}, {"$set": {field: None}})
        return {"ok": True, field: None}
    p = await db.user_purchases.find_one({"user_id": user["id"], "item_id": body.item_id, "kind": body.kind})
    if not p:
        raise HTTPException(400, "You don't own this item")
    if p.get("expires_at") and p["expires_at"] < datetime.now(timezone.utc).isoformat():
        raise HTTPException(400, "This rental has expired — buy again to re-equip")
    await db.users.update_one({"id": user["id"]}, {"$set": {field: body.item_id}})
    return {"ok": True, field: body.item_id}


@api.get("/me/bag")
async def my_bag(user=Depends(current_user)):
    purchases = await db.user_purchases.find({"user_id": user["id"]}, {"_id": 0}).to_list(500)
    catalog = {c["id"]: c for c in await db.store_catalog.find({}, {"_id": 0}).to_list(500)}
    now_iso = datetime.now(timezone.utc).isoformat()
    for p in purchases:
        c = catalog.get(p["item_id"], {})
        p["item"] = c
        p["expired"] = bool(p.get("expires_at") and p["expires_at"] < now_iso)
    active = await _get_active_cosmetics(user["id"])
    return {"items": purchases, "active": active}


# ═════════════════════════════════════════════════════════════════════
# Iter-41 · Follow / Rating / Post-report / Latest-feed / Admin actions
# ═════════════════════════════════════════════════════════════════════

async def _augment_model(doc: dict, viewer_user_id: Optional[str] = None) -> dict:
    """Attach live-computed followers_count / rating fields to a model doc
    before returning it to the client. Also computes `is_following` when a
    signed-in fan requested it."""
    if not doc: return doc
    doc = {k: v for k, v in doc.items() if k != "password_hash"}
    doc["followers_count"] = int(doc.get("followers_count", 0) or 0)
    up, dn = int(doc.get("rating_up", 0) or 0), int(doc.get("rating_down", 0) or 0)
    doc["rating_up"] = up
    doc["rating_down"] = dn
    total = up + dn
    doc["rating_score"] = round(100.0 * up / total, 1) if total > 0 else None
    doc["rating_count"] = total
    if viewer_user_id:
        f = await db.follows.find_one({"user_id": viewer_user_id, "model_id": doc.get("id")})
        doc["is_following"] = bool(f)
    return doc


class FollowIn(BaseModel):
    pass  # body-less toggle


@api.post("/models/{model_id}/follow")
async def toggle_follow(model_id: str, user=Depends(current_user)):
    """Toggle follow state. Increments/decrements the cached counter."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "id": 1})
    if not m: raise HTTPException(404, "Model not found")
    existing = await db.follows.find_one({"user_id": user["id"], "model_id": model_id})
    if existing:
        await db.follows.delete_one({"_id": existing["_id"]})
        await db.models.update_one({"id": model_id}, {"$inc": {"followers_count": -1}})
        return {"following": False}
    await db.follows.insert_one({
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "followed_at": now_iso(),
    })
    await db.models.update_one({"id": model_id}, {"$inc": {"followers_count": 1}})
    return {"following": True}


class RateModelIn(BaseModel):
    call_id: Optional[str] = None
    vote: Literal["up", "down"]


@api.post("/models/{model_id}/rate")
async def rate_model(model_id: str, body: RateModelIn, user=Depends(current_user)):
    """A fan rates a model after a call. One rating per user per model
    (upserted). If the fan changes their vote we adjust the counters."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "id": 1})
    if not m: raise HTTPException(404, "Model not found")
    prev = await db.model_ratings.find_one({"user_id": user["id"], "model_id": model_id})
    inc = {}
    if prev and prev.get("vote") == body.vote:
        return {"vote": body.vote, "changed": False}
    if prev:
        # Flip: subtract from the old bucket
        inc[f"rating_{prev['vote']}"] = -1
    inc[f"rating_{body.vote}"] = inc.get(f"rating_{body.vote}", 0) + 1
    await db.models.update_one({"id": model_id}, {"$inc": inc})
    await db.model_ratings.update_one(
        {"user_id": user["id"], "model_id": model_id},
        {"$set": {
            "user_id": user["id"],
            "model_id": model_id,
            "vote": body.vote,
            "call_id": body.call_id,
            "updated_at": now_iso(),
        }},
        upsert=True,
    )
    return {"vote": body.vote, "changed": True}


@api.get("/models/{model_id}/rating")
async def get_model_rating(model_id: str):
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "rating_up": 1, "rating_down": 1, "followers_count": 1})
    if not m: raise HTTPException(404, "Model not found")
    up, dn = int(m.get("rating_up", 0) or 0), int(m.get("rating_down", 0) or 0)
    total = up + dn
    return {
        "rating_up": up,
        "rating_down": dn,
        "rating_count": total,
        "rating_score": round(100.0 * up / total, 1) if total else None,
        "followers_count": int(m.get("followers_count", 0) or 0),
    }


class ReportPostIn(BaseModel):
    reason: str = Field(..., min_length=3, max_length=280)


@api.post("/model/posts/{post_id}/report")
async def report_post(post_id: str, body: ReportPostIn, user=Depends(current_user)):
    p = await db.model_posts.find_one({"id": post_id}, {"_id": 0, "id": 1, "model_id": 1})
    if not p: raise HTTPException(404, "Post not found")
    dup = await db.post_reports.find_one({"post_id": post_id, "reporter_user_id": user["id"]})
    if dup: return {"reported": True, "duplicate": True}
    await db.post_reports.insert_one({
        "id": str(uuid.uuid4()),
        "post_id": post_id,
        "post_model_id": p["model_id"],
        "reporter_user_id": user["id"],
        "reason": body.reason,
        "resolved": False,
        "created_at": now_iso(),
    })
    return {"reported": True}


@api.get("/admin/post_reports")
async def admin_list_post_reports(status: Optional[str] = None, _=Depends(require_admin)):
    q = {}
    if status == "open": q["resolved"] = False
    elif status == "resolved": q["resolved"] = True
    reports = await db.post_reports.find(q, {"_id": 0}).sort("created_at", -1).to_list(200)
    # Attach post + reporter + model previews
    out = []
    for r in reports:
        post = await db.model_posts.find_one({"id": r["post_id"]}, {"_id": 0, "media_url": 1, "media_type": 1, "caption": 1})
        model = await db.models.find_one({"id": r["post_model_id"]}, {"_id": 0, "name": 1, "photo_url": 1, "email": 1})
        reporter = await db.users.find_one({"id": r["reporter_user_id"]}, {"_id": 0, "display_name": 1, "email": 1})
        r["post"] = post; r["model"] = model; r["reporter"] = reporter
        out.append(r)
    return out


@api.post("/admin/post_reports/{report_id}/resolve")
async def admin_resolve_report(report_id: str, delete_post: bool = False, _=Depends(require_admin)):
    r = await db.post_reports.find_one({"id": report_id})
    if not r: raise HTTPException(404, "Report not found")
    if delete_post:
        await db.model_posts.delete_one({"id": r["post_id"]})
        # Also cascade-clean comments & reactions
        await db.model_post_comments.delete_many({"post_id": r["post_id"]})
        await db.model_post_reactions.delete_many({"post_id": r["post_id"]})
    await db.post_reports.update_one({"id": report_id}, {"$set": {"resolved": True, "resolved_at": now_iso()}})
    return {"resolved": True}


class AdminResetPasswordIn(BaseModel):
    email: EmailStr
    role: Literal["user", "model"]
    new_password: str = Field(..., min_length=6, max_length=200)


@api.post("/admin/reset_password")
async def admin_reset_password(body: AdminResetPasswordIn, _=Depends(require_admin)):
    """Admin sets a new password directly for a user OR model. Useful when
    a fan reports the password-reset email never arrived."""
    if body.role == "user":
        doc = await db.users.find_one({"email": body.email.lower()}, {"_id": 0, "id": 1})
        coll = db.users
    else:
        # Models are stored with either `login_email` (dashboard sign-in) or
        # a plain `email`. Match either one for admin convenience.
        e = body.email.lower()
        doc = await db.models.find_one(
            {"$or": [{"login_email": e}, {"email": e}]}, {"_id": 0, "id": 1},
        )
        coll = db.models
    if not doc:
        raise HTTPException(404, f"{body.role.title()} not found")
    ph = hash_pw(body.new_password)
    await coll.update_one({"id": doc["id"]}, {"$set": {"password_hash": ph, "password_reset_at": now_iso()}})
    return {"reset": True, "role": body.role}


@api.get("/timeline/latest")
async def timeline_latest(limit: int = 30, skip: int = 0):
    """A public 'Latest Moments' feed pulling posts from every model, newest
    first. Used by the fan-side Latest tab that replaced the Match feature."""
    posts = await db.model_posts.find({}, {"_id": 0}).sort("created_at", -1).skip(skip).limit(min(max(limit, 1), 60)).to_list(60)
    # Attach owning-model preview so the feed renders as `<Model> · <caption>`
    out = []
    for p in posts:
        m = await db.models.find_one({"id": p["model_id"]}, {"_id": 0, "name": 1, "photo_url": 1})
        p["model"] = m or {}
        out.append(p)
    return out


# --- Follower + rating augmentation on existing model endpoints ------------

@api.get("/models/{model_id}/stats")
async def model_public_stats(model_id: str, user_id: Optional[str] = None):
    """Standalone endpoint frontends can call to lazily fetch stats without
    reloading the whole model doc (used by the profile page header)."""
    m = await db.models.find_one({"id": model_id}, {"_id": 0})
    if not m: raise HTTPException(404, "Model not found")
    return await _augment_model(m, viewer_user_id=user_id)



@app.on_event("startup")
async def _boot():
    await manager.start(db)
    # Iter-21 recommended indexes
    try:
        await db.game_rounds.create_index([("user_id", 1), ("created_at", -1)])
    except Exception:
        pass
    try:
        await db.translation_cache.create_index(
            [("kind", 1), ("ref", 1), ("tgt", 1), ("src_hash", 1)], unique=True
        )
    except Exception:
        pass
    # Iter-23: seed the 2 fixed multi-beam rooms + their 8 slots each
    await _seed_multibeam_rooms()
    # Iter-26: seed the store catalog (avatar frames + entry effects)
    await _seed_store_catalog()
    asyncio.create_task(busy_sweeper())
    asyncio.create_task(multibeam_sweeper())

# Register router at the very end so ALL @api.* routes (including iter-23
# multi-beam) are picked up by FastAPI.
app.include_router(api)

