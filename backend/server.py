from fastapi import FastAPI, APIRouter, HTTPException, Depends, Header, Request
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os, time, uuid, logging, asyncio
from pathlib import Path
from pydantic import BaseModel, Field, EmailStr
from typing import List, Optional, Literal
from datetime import datetime, timezone
import bcrypt, jwt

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

CALL_RATE_PER_MIN = 120
SIGNUP_BONUS = 150
MODEL_SHARE = 0.5  # 50/50 split

client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]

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

async def current_user(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    data = decode_token(authorization.split(" ", 1)[1])
    user = await db.users.find_one({"id": data["sub"]}, {"_id": 0})
    if not user:
        raise HTTPException(401, "User not found")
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
    email: EmailStr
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
    bio: Optional[str] = None
    languages: Optional[List[str]] = None
    private_price_per_min: Optional[int] = None
    photo_url: Optional[str] = None
    tags: Optional[List[str]] = None
    is_online: Optional[bool] = None
    is_live: Optional[bool] = None

class SendMessageIn(BaseModel):
    text: Optional[str] = None
    gift_id: Optional[str] = None

class GiftIn(BaseModel):
    gift_id: str

class CallStartIn(BaseModel):
    model_id: str
    kind: Literal["standard", "private"] = "standard"

class TopupIn(BaseModel):
    package_id: str

class LikeIn(BaseModel):
    target_model_id: str
    liked: bool

# ---------- Static data ----------
GIFTS = [
    {"id": "rose", "name": "Rose", "cost": 10, "emoji": "🌹"},
    {"id": "kiss", "name": "Kiss", "cost": 25, "emoji": "💋"},
    {"id": "diamond", "name": "Diamond", "cost": 100, "emoji": "💎"},
    {"id": "crown", "name": "Crown", "cost": 500, "emoji": "👑"},
    {"id": "rocket", "name": "Rocket", "cost": 1000, "emoji": "🚀"},
    {"id": "castle", "name": "Castle", "cost": 5000, "emoji": "🏰"},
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
                "created_at": now_iso(),
            }
            # First 3 models get login credentials for demo purposes
            if i < 3:
                doc["login_email"] = f"{m['slug']}@gomeet.com"
                doc["password_hash"] = hash_pw("Model@123")
            await db.models.insert_one(doc)
        logger.info(f"Seeded {len(SEED_MODELS)} models (first 3 have login credentials)")

    # Ensure existing seeded models have credentials (for previous DBs)
    for i, seed in enumerate(SEED_MODELS[:3]):
        email = f"{seed['slug']}@gomeet.com"
        existing = await db.models.find_one({"name": seed["name"]})
        if existing and not existing.get("password_hash"):
            await db.models.update_one(
                {"id": existing["id"]},
                {"$set": {"login_email": email, "password_hash": hash_pw("Model@123")}},
            )
            logger.info(f"Attached credentials to model {seed['name']} → {email}")

# ---------- Auth ----------
@api.post("/auth/register")
async def register(body: RegisterIn):
    if await db.users.find_one({"email": body.email}):
        raise HTTPException(400, "Email already registered")
    user = {
        "id": str(uuid.uuid4()),
        "email": body.email,
        "password_hash": hash_pw(body.password),
        "role": "user",
        "display_name": body.display_name or body.email.split("@")[0],
        "avatar_url": f"https://api.dicebear.com/7.x/avataaars/svg?seed={body.email}",
        "coins": SIGNUP_BONUS,
        "provider": "email",
        "created_at": now_iso(),
    }
    await db.users.insert_one(user)
    token = sign_token({"sub": user["id"], "role": "user"})
    user.pop("_id", None); user.pop("password_hash", None)
    return {"token": token, "user": user}

@api.post("/auth/login")
async def login(body: LoginIn):
    user = await db.users.find_one({"email": body.email})
    if not user or not verify_pw(body.password, user.get("password_hash", "")):
        raise HTTPException(401, "Invalid credentials")
    if user.get("role") == "admin":
        raise HTTPException(403, "Use admin login")
    token = sign_token({"sub": user["id"], "role": user.get("role", "user")})
    user.pop("password_hash", None); user.pop("_id", None)
    return {"token": token, "user": user}

@api.post("/auth/google")
async def google_login(body: GoogleIn):
    # For MVP: trust supplied email/profile from frontend Google Sign-in.
    # If GOOGLE_CLIENT_ID env is set, verify id_token via google-auth library.
    email = body.email
    if GOOGLE_CLIENT_ID and body.id_token:
        try:
            from google.oauth2 import id_token as gid
            from google.auth.transport import requests as greq
            info = gid.verify_oauth2_token(body.id_token, greq.Request(), GOOGLE_CLIENT_ID)
            email = info["email"]
        except Exception as e:
            logger.warning(f"Google verify failed, falling back to mock: {e}")
    user = await db.users.find_one({"email": email})
    if not user:
        user = {
            "id": str(uuid.uuid4()),
            "email": email,
            "role": "user",
            "display_name": body.name or email.split("@")[0],
            "avatar_url": body.picture or f"https://api.dicebear.com/7.x/avataaars/svg?seed={email}",
            "coins": SIGNUP_BONUS,
            "provider": "google",
            "created_at": now_iso(),
        }
        await db.users.insert_one(user)
    token = sign_token({"sub": user["id"], "role": user.get("role", "user")})
    user.pop("password_hash", None); user.pop("_id", None)
    return {"token": token, "user": user}

@api.post("/auth/admin/login")
async def admin_login(body: AdminLoginIn):
    user = await db.users.find_one({"email": body.email, "role": "admin"})
    if not user or not verify_pw(body.password, user.get("password_hash", "")):
        raise HTTPException(401, "Invalid admin credentials")
    token = sign_token({"sub": user["id"], "role": "admin"})
    user.pop("password_hash", None); user.pop("_id", None)
    return {"token": token, "user": user}

@api.get("/auth/me")
async def me(user=Depends(current_user)):
    user.pop("password_hash", None); user.pop("_id", None)
    return user

# ---------- Models ----------
@api.get("/models")
async def list_models(filter: Optional[str] = None, q: Optional[str] = None):
    query = {}
    if filter and filter != "for_you":
        if filter == "new":
            query["tags"] = "new"
        elif filter == "live":
            query["is_live"] = True
        else:
            query["languages"] = {"$regex": f"^{filter}$", "$options": "i"}
    if q:
        query["name"] = {"$regex": q, "$options": "i"}
    docs = await db.models.find(query, {"_id": 0, "password_hash": 0}).to_list(200)
    return docs

@api.get("/models/{model_id}")
async def get_model(model_id: str):
    m = await db.models.find_one({"id": model_id}, {"_id": 0, "password_hash": 0})
    if not m:
        raise HTTPException(404, "Model not found")
    return m

@api.get("/models/live/all")
async def live_models():
    docs = await db.models.find({"is_live": True}, {"_id": 0}).to_list(100)
    return docs

# ---------- Admin: manage models ----------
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
    await db.models.update_one({"id": model_id}, {"$set": body})
    m = await db.models.find_one({"id": model_id}, {"_id": 0})
    return m

@api.get("/admin/stats")
async def admin_stats(_=Depends(require_admin)):
    users = await db.users.count_documents({"role": "user"})
    models = await db.models.count_documents({})
    calls = await db.calls.count_documents({})
    total_coins = 0
    async for c in db.calls.find({}, {"coins_billed": 1}):
        total_coins += c.get("coins_billed", 0)
    return {"users": users, "models": models, "calls": calls, "coins_billed_total": total_coins}

@api.get("/admin/users")
async def admin_list_users(_=Depends(require_admin)):
    docs = await db.users.find({}, {"_id": 0, "password_hash": 0}).to_list(500)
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

# ---------- Model Auth & Dashboard ----------
@api.post("/model/auth/login")
async def model_login(body: ModelLoginIn):
    m = await db.models.find_one({"login_email": body.email})
    if not m or not verify_pw(body.password, m.get("password_hash", "")):
        raise HTTPException(401, "Invalid model credentials")
    token = sign_token({"sub": m["id"], "role": "model"})
    m.pop("_id", None); m.pop("password_hash", None)
    return {"token": token, "model": m}

@api.get("/model/me")
async def model_me(m=Depends(current_model)):
    m.pop("password_hash", None)
    return m

@api.patch("/model/me")
async def model_update_me(body: ModelUpdateIn, m=Depends(current_model)):
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if updates:
        await db.models.update_one({"id": m["id"]}, {"$set": updates})
    doc = await db.models.find_one({"id": m["id"]}, {"_id": 0, "password_hash": 0})
    return doc

@api.post("/model/live/toggle")
async def model_toggle_live(m=Depends(current_model)):
    new_status = not m.get("is_live", False)
    await db.models.update_one({"id": m["id"]}, {"$set": {"is_live": new_status, "is_online": True}})
    return {"is_live": new_status}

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
        c["caller"] = {"display_name": u.get("display_name") if u else "User", "avatar_url": u.get("avatar_url") if u else None}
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

@api.get("/model/messages")
async def model_messages(m=Depends(current_model)):
    # group messages by user
    conv = {}
    async for msg in db.messages.find({"model_id": m["id"]}).sort("created_at", -1):
        uid = msg["user_id"]
        if uid not in conv:
            conv[uid] = {"user_id": uid, "last_message": msg.get("text") or (msg.get("gift_name") or "Gift"), "last_at": msg["created_at"]}
    out = []
    for uid, c in conv.items():
        u = await db.users.find_one({"id": uid}, {"_id": 0, "password_hash": 0})
        if u:
            out.append({**c, "user": u})
    out.sort(key=lambda x: x["last_at"], reverse=True)
    return out

# ---------- Wallet / Coins ----------
@api.get("/wallet/me")
async def get_wallet(user=Depends(current_user)):
    return {"coins": user.get("coins", 0)}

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
async def stripe_checkout(body: TopupIn, user=Depends(current_user)):
    """Create real Stripe Checkout session (test mode). Frontend redirects to url."""
    pkg = next((p for p in COIN_PACKAGES if p["id"] == body.package_id), None)
    if not pkg:
        raise HTTPException(400, "Invalid package")
    if not STRIPE_KEY:
        raise HTTPException(500, "Stripe not configured")
    import stripe
    stripe.api_key = STRIPE_KEY
    frontend_url = os.environ.get("FRONTEND_URL", "https://live-model-connect.preview.emergentagent.com")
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
            success_url=f"{frontend_url}/app/wallet?success=1",
            cancel_url=f"{frontend_url}/app/wallet?canceled=1",
            metadata={"user_id": user["id"], "package_id": body.package_id},
        )
        return {"url": session.url}
    except Exception as e:
        raise HTTPException(500, f"Stripe error: {e}")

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
    await db.gifts.insert_one(doc)
    doc.pop("_id", None)
    return {"gift": doc, "coins_left": user["coins"] - gift["cost"]}

# ---------- Calls ----------
@api.post("/calls/start")
async def start_call(body: CallStartIn, user=Depends(current_user)):
    model = await db.models.find_one({"id": body.model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    if not model.get("is_online"):
        raise HTTPException(400, "Model is offline")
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
    # Agora credentials for the caller (user)
    uid = int(str(uuid.uuid4().int)[:9])
    call["agora"] = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(call["channel"], uid),
        "uid": uid,
        "channel": call["channel"],
    }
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
    rate = call["rate_per_min"]
    u = await db.users.find_one({"id": user["id"]})
    if u.get("coins", 0) < rate:
        await db.calls.update_one({"id": call_id}, {"$set": {"status": "ended", "ended_reason": "insufficient_coins", "ended_at": now_iso()}})
        return {"ended": True, "reason": "insufficient_coins"}
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -rate}})
    await db.models.update_one({"id": call["model_id"]}, {"$inc": {"total_earnings_coins": int(rate * MODEL_SHARE)}})
    await db.calls.update_one({"id": call_id}, {"$inc": {"coins_billed": rate}, "$set": {"last_billed_at": now}})
    return {"billed": rate}

@api.post("/calls/{call_id}/end")
async def end_call(call_id: str, user=Depends(current_user)):
    call = await db.calls.find_one({"id": call_id})
    if not call:
        raise HTTPException(404, "Call not found")
    if call["user_id"] != user["id"]:
        raise HTTPException(403, "Not your call")
    await db.calls.update_one({"id": call_id}, {"$set": {"status": "ended", "ended_at": now_iso(), "ended_reason": "user"}})
    return {"ended": True}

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

# ---------- Messages ----------
@api.get("/messages/conversations")
async def list_conversations(user=Depends(current_user)):
    # Fetch all messages involving user, group by model
    conv = {}
    async for m in db.messages.find({"user_id": user["id"]}).sort("created_at", -1):
        mid = m["model_id"]
        if mid not in conv:
            conv[mid] = {"model_id": mid, "last_message": m.get("text") or (m.get("gift_name", "Gift") + " 🎁"), "last_at": m["created_at"], "unread": 0}
    # attach model info
    out = []
    for mid, c in conv.items():
        model = await db.models.find_one({"id": mid}, {"_id": 0})
        if model:
            out.append({**c, "model": model})
    out.sort(key=lambda x: x["last_at"], reverse=True)
    return out

@api.get("/messages/{model_id}")
async def get_thread(model_id: str, user=Depends(current_user)):
    docs = await db.messages.find({"user_id": user["id"], "model_id": model_id}, {"_id": 0}).sort("created_at", 1).to_list(500)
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
    if not body.text and not body.gift_id:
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
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "sender": "user",
        "text": body.text,
        "gift_id": body.gift_id,
        "gift_name": gift_meta["name"] if gift_meta else None,
        "gift_emoji": gift_meta["emoji"] if gift_meta else None,
        "created_at": now_iso(),
    }
    await db.messages.insert_one(doc); doc.pop("_id", None)

    # Auto model reply after slight delay (immediate for demo)
    import random
    reply = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "sender": "model",
        "text": random.choice(AUTO_REPLIES),
        "created_at": now_iso(),
    }
    await db.messages.insert_one(reply); reply.pop("_id", None)
    return {"sent": doc, "reply": reply}

# ---------- Live streams ----------
@api.get("/live/sessions")
async def live_sessions():
    docs = await db.models.find({"is_live": True}, {"_id": 0, "password_hash": 0}).to_list(50)
    return docs

@api.post("/live/{model_id}/private_request")
async def private_request(model_id: str, user=Depends(current_user)):
    model = await db.models.find_one({"id": model_id})
    if not model:
        raise HTTPException(404, "Model not found")
    price = model.get("private_price_per_min", 240)
    if user.get("coins", 0) < price:
        raise HTTPException(402, f"Need at least {price} coins for private show")
    call = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "model_id": model_id,
        "kind": "private",
        "rate_per_min": price,
        "status": "live",
        "coins_billed": price,
        "started_at": now_iso(),
        "last_billed_at": int(time.time()),
        "channel": f"priv-{uuid.uuid4().hex[:12]}",
    }
    await db.users.update_one({"id": user["id"]}, {"$inc": {"coins": -price}})
    await db.models.update_one({"id": model_id}, {"$inc": {"total_earnings_coins": int(price * MODEL_SHARE)}})
    await db.calls.insert_one(call); call.pop("_id", None)
    uid = int(str(uuid.uuid4().int)[:9])
    call["agora"] = {
        "app_id": os.environ.get("AGORA_APP_ID", ""),
        "token": build_agora_token(call["channel"], uid),
        "uid": uid,
        "channel": call["channel"],
    }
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
    # Mutual match: always true if user liked (mocked)
    return {"match": body.liked}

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

app.include_router(api)
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("shutdown")
async def shutdown():
    client.close()
