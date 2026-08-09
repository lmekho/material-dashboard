"""Iter-27 (post-fix) regression: /multi_beam/rooms/{room_id}/leave `kind` query param.

Verifies that:
 1) POST /leave?kind=host called by an mb-admin does NOT remove her admin slot.
 2) POST /leave?kind=model called by an mb-admin does NOT remove her admin slot.
 3) POST /leave (no kind) still works — releases ALL slots owned by the caller (backward-compat).
 4) POST /leave?kind=model releases only the model slot when the caller owns both.
"""
import os
import asyncio
import uuid
import pytest
import requests
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")
load_dotenv("/app/frontend/.env")

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
ROOM_ID = "multi-beam-1"

MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";   ISIL_PASS  = "Model@123"
ADMIN_EMAIL = "admin@gomeet.com"; ADMIN_PASS = "Admin@123"

_LOOP = asyncio.new_event_loop()

def _run(coro): return _LOOP.run_until_complete(coro)
def _hdr(t): return {"Authorization": f"Bearer {t}"}


@pytest.fixture(scope="module")
def db():
    c = AsyncIOMotorClient(os.environ["MONGO_URL"])
    return c[os.environ["DB_NAME"]]


@pytest.fixture(scope="module", autouse=True)
def reset(db):
    async def _r():
        await db.multi_beam_slots.delete_many({"room_id": ROOM_ID})
        await db.mb_slot_requests.delete_many({"room_id": ROOM_ID})
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {"mb_admin_status": None, "mb_admin_earnings_coins": 0}},
        )
    _run(_r())
    yield
    _run(_r())


def _login_model(email, pw):
    r = requests.post(f"{BASE_URL}/api/model/auth/login",
                      json={"email": email, "password": pw}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _login_admin():
    r = requests.post(f"{BASE_URL}/api/auth/admin/login",
                      json={"email": ADMIN_EMAIL, "password": ADMIN_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mally_token(): return _login_model(MALLY_EMAIL, MALLY_PASS)
@pytest.fixture(scope="module")
def isil_token(): return _login_model(ISIL_EMAIL, ISIL_PASS)
@pytest.fixture(scope="module")
def admin_token(): return _login_admin()


@pytest.fixture(scope="module")
def mally_id(db):
    async def _f():
        m = await db.models.find_one({"login_email": MALLY_EMAIL}, {"_id": 0, "id": 1})
        return m["id"]
    return _run(_f())


@pytest.fixture(scope="module")
def isil_id(db):
    async def _f():
        m = await db.models.find_one({"login_email": ISIL_EMAIL}, {"_id": 0, "id": 1})
        return m["id"]
    return _run(_f())


def _approve_mally_as_admin(admin_token, mally_id, mally_token):
    # apply (idempotent) then admin approves
    requests.post(f"{BASE_URL}/api/model/mb_admin/apply",
                  json={"note": "TEST_iter27_leavekind"},
                  headers=_hdr(mally_token), timeout=20)
    r = requests.post(f"{BASE_URL}/api/admin/mb_admin/applications/{mally_id}/approve",
                      headers=_hdr(admin_token), timeout=20)
    assert r.status_code == 200, r.text


def test_01_seat_mally_admin_leave_kind_host_untouched(admin_token, mally_token, mally_id, db):
    _approve_mally_as_admin(admin_token, mally_id, mally_token)
    # Claim admin
    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                      json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
    assert r.status_code == 200, r.text

    # Call /leave?kind=host — mally has no host slot; must NOT delete her admin slot
    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave?kind=host",
                      headers=_hdr(mally_token), timeout=20)
    assert r.status_code == 200, r.text
    assert r.json().get("released") == 0

    async def _q():
        return await db.multi_beam_slots.find_one(
            {"room_id": ROOM_ID, "kind": "admin", "occupant_id": mally_id}
        )
    assert _run(_q()) is not None, "Admin slot should still exist"


def test_02_leave_kind_model_when_no_model_slot_untouched(mally_token, mally_id, db):
    # Mally is still admin-seated from test_01. Now /leave?kind=model — no model slot => nothing deleted.
    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave?kind=model",
                      headers=_hdr(mally_token), timeout=20)
    assert r.status_code == 200, r.text
    assert r.json().get("released") == 0

    async def _q():
        return await db.multi_beam_slots.find_one(
            {"room_id": ROOM_ID, "kind": "admin", "occupant_id": mally_id}
        )
    assert _run(_q()) is not None, "Admin slot must persist through /leave?kind=model"


def test_03_leave_without_kind_still_releases_model_slot(isil_token, isil_id, db):
    # Isil requests → since mally is admin-seated, this creates a PENDING request (no slot yet)
    # Manually insert a model slot for isil so we can test that /leave (no kind) releases it.
    async def _seed():
        await db.multi_beam_slots.insert_one({
            "id": str(uuid.uuid4()),
            "room_id": ROOM_ID,
            "kind": "model",
            "slot_index": 3,
            "occupant_id": isil_id,
            "occupant_name": "Isil",
            "created_at": "2026-01-01T00:00:00+00:00",
        })
    _run(_seed())

    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave",
                      headers=_hdr(isil_token), timeout=20)
    assert r.status_code == 200, r.text
    assert r.json().get("released") == 1

    async def _q():
        return await db.multi_beam_slots.find_one(
            {"room_id": ROOM_ID, "occupant_id": isil_id}
        )
    assert _run(_q()) is None


def test_04_leave_kind_model_releases_only_model_when_owner_has_both(mally_token, mally_id, db):
    # Manually insert a model slot for mally alongside her admin slot,
    # to prove /leave?kind=model only removes the model one.
    async def _seed():
        await db.multi_beam_slots.insert_one({
            "id": str(uuid.uuid4()),
            "room_id": ROOM_ID,
            "kind": "model",
            "slot_index": 5,
            "occupant_id": mally_id,
            "occupant_name": "Mally",
            "created_at": "2026-01-01T00:00:00+00:00",
        })
    _run(_seed())

    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave?kind=model",
                      headers=_hdr(mally_token), timeout=20)
    assert r.status_code == 200, r.text
    assert r.json().get("released") == 1

    async def _admin():
        return await db.multi_beam_slots.find_one(
            {"room_id": ROOM_ID, "kind": "admin", "occupant_id": mally_id}
        )
    async def _model():
        return await db.multi_beam_slots.find_one(
            {"room_id": ROOM_ID, "kind": "model", "occupant_id": mally_id}
        )
    assert _run(_admin()) is not None, "Admin slot must still exist"
    assert _run(_model()) is None, "Model slot must have been released"
