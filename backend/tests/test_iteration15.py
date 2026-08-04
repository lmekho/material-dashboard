"""Iteration 15 backend regression tests.

Iter-15 is a frontend-only fix (BroadcastRoom.jsx now listens for incoming_call
WS events + calls POST /api/model/calls/{call_id}/decline on decline).

Backend contract that MUST hold:
  1. POST /api/live/{model_id}/private_request still creates call + fires
     incoming_call WS event to model (already covered by test_iteration14.py).
  2. POST /api/model/calls/{call_id}/decline
       - refunds coins to user
       - decrements model.total_earnings_coins
       - sets call.status='declined'
       - fires call_declined WS event to user with refund amount
       - clears model busy state
  3. GET /api/model/incoming_calls returns the private call with agora creds so
     ModelCallRoom can join priv-* channel.
"""
import os
import time
import json
import asyncio
import pytest
import requests
import websockets
from pymongo import MongoClient

if "REACT_APP_BACKEND_URL" not in os.environ:
    with open("/app/frontend/.env") as _f:
        for _line in _f:
            if _line.startswith("REACT_APP_BACKEND_URL="):
                os.environ["REACT_APP_BACKEND_URL"] = _line.split("=", 1)[1].strip()

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
WS_URL = BASE.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"

_mongo = MongoClient("mongodb://localhost:27017")
_db = _mongo["test_database"]

USER = ("demo@gomeet.com", "Demo@123")
MODEL = ("isil@gomeet.com", "Model@123")
TIMEOUT = 20


def _post(path, payload, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.post(f"{API}{path}", json=payload, headers=h, timeout=TIMEOUT)


def _get(path, token=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.get(f"{API}{path}", headers=h, timeout=TIMEOUT)


def _login_user(email, pw):
    r = _post("/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


def _login_model(email, pw):
    r = _post("/model/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="session")
def demo():
    j = _login_user(*USER)
    _db.users.update_one({"id": j["user"]["id"]}, {"$set": {"coins": 10000}})
    return j


@pytest.fixture(scope="session")
def model_isil():
    return _login_model(*MODEL)


def _reset_model_state(model_id):
    _db.models.update_one(
        {"id": model_id},
        {"$set": {"is_online": True, "is_busy": False, "is_live": False}},
    )
    _db.calls.update_many(
        {"model_id": model_id, "status": {"$in": ["live", "incoming"]}},
        {"$set": {"status": "ended", "ended_reason": "test-cleanup"}},
    )


async def _ws_reader(token, bag, stop):
    try:
        async with websockets.connect(f"{WS_URL}?token={token}", open_timeout=10) as ws:
            bag["connected"] = True
            while not stop.is_set():
                try:
                    msg = await asyncio.wait_for(ws.recv(), timeout=0.3)
                except asyncio.TimeoutError:
                    continue
                except websockets.ConnectionClosed:
                    break
                try:
                    bag.setdefault("events", []).append(json.loads(msg))
                except Exception:
                    pass
    except Exception as e:
        bag["error"] = str(e)


async def _wait_connected(bags, timeout_s=3.0):
    for _ in range(int(timeout_s / 0.1)):
        if all(b.get("connected") for b in bags):
            return True
        await asyncio.sleep(0.1)
    return all(b.get("connected") for b in bags)


class TestPrivateDeclineRefund:
    """Iter-15 relies on this endpoint for the Decline button in BroadcastRoom."""

    @pytest.mark.asyncio
    async def test_model_decline_refunds_user_and_fires_ws(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        user_id = demo["user"]["id"]
        _reset_model_state(model_id)
        _db.users.update_one({"id": user_id}, {"$set": {"coins": 10000}})

        # Snapshot model earnings before
        m_before = _db.models.find_one({"id": model_id}) or {}
        earnings_before = int(m_before.get("total_earnings_coins", 0))

        # Connect user WS to listen for call_declined
        bag_u = {}
        su = asyncio.Event()
        tu = asyncio.create_task(_ws_reader(demo["token"], bag_u, su))
        assert await _wait_connected([bag_u]), f"user WS didn't connect: {bag_u}"
        await asyncio.sleep(0.2)

        call_id = None
        try:
            # (1) User initiates private request
            r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
            assert r.status_code == 200, r.text
            call = r.json()
            call_id = call["id"]
            coins_billed = call.get("rate_per_min")
            assert isinstance(coins_billed, int) and coins_billed > 0

            u_after_charge = _db.users.find_one({"id": user_id})
            assert u_after_charge["coins"] == 10000 - coins_billed

            # Model earnings should have been credited on the charge
            m_after_charge = _db.models.find_one({"id": model_id})
            earnings_mid = int(m_after_charge.get("total_earnings_coins", 0))

            # (2) Model declines
            r2 = _post(f"/model/calls/{call_id}/decline", {}, model_tok)
            assert r2.status_code == 200, r2.text
            body = r2.json()
            assert body.get("declined") is True, body
            assert body.get("refunded") == coins_billed, body

            # DB: call status
            call_doc = _db.calls.find_one({"id": call_id})
            assert call_doc.get("status") == "declined", call_doc
            assert call_doc.get("ended_reason") == "model_declined", call_doc

            # DB: user refunded
            u_after_decline = _db.users.find_one({"id": user_id})
            assert u_after_decline["coins"] == 10000, (
                f"user not refunded: {u_after_decline['coins']} (expected 10000)"
            )

            # DB: model earnings reverted (model share subtracted)
            m_after_decline = _db.models.find_one({"id": model_id})
            earnings_end = int(m_after_decline.get("total_earnings_coins", 0))
            # The delta from mid -> end must be negative or equal-to-earnings_before
            assert earnings_end <= earnings_mid, (
                f"model earnings not reduced on decline: mid={earnings_mid} end={earnings_end}"
            )
            # And ideally back to earnings_before (model share bookkeeping)
            assert earnings_end == earnings_before, (
                f"model earnings not restored to pre-call value. before={earnings_before} end={earnings_end}"
            )

            # DB: model no longer busy
            assert m_after_decline.get("is_busy") is False, m_after_decline

            # (3) WS call_declined event to user with refund
            await asyncio.sleep(1.2)
            evs = [e for e in bag_u.get("events", []) if e.get("type") == "call_declined"]
            assert evs, f"no call_declined WS event to user. events={bag_u.get('events')}"
            ev = evs[-1]
            assert ev.get("call_id") == call_id, ev
            assert ev.get("refund") == coins_billed, ev
        finally:
            await su.set() if False else None
            su.set()
            try:
                await asyncio.wait_for(tu, timeout=2)
            except Exception:
                pass
            _reset_model_state(model_id)

    def test_decline_unknown_call_returns_404(self, model_isil):
        r = _post("/model/calls/does-not-exist-xyz/decline", {}, model_isil["token"])
        assert r.status_code == 404, r.text

    def test_decline_requires_model_auth(self, demo, model_isil):
        # A user token should NOT be able to hit model decline endpoint
        model_id = model_isil["model"]["id"]
        _reset_model_state(model_id)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 10000}})
        r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
        assert r.status_code == 200, r.text
        call_id = r.json()["id"]
        try:
            r2 = _post(f"/model/calls/{call_id}/decline", {}, demo["token"])
            assert r2.status_code in (401, 403, 404), r2.status_code
        finally:
            # cleanup: model actually declines
            _post(f"/model/calls/{call_id}/decline", {}, model_isil["token"])
            _reset_model_state(model_id)


class TestIncomingCallsListForModelCallRoom:
    """After BroadcastRoom accepts, ModelCallRoom pulls the call from
    GET /api/model/incoming_calls and joins the same priv-* channel."""

    def test_incoming_calls_returns_private_call_with_agora(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        _reset_model_state(model_id)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 10000}})

        r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
        assert r.status_code == 200, r.text
        call = r.json()
        call_id = call["id"]
        channel = call["channel"]
        try:
            r2 = _get("/model/incoming_calls", model_isil["token"])
            assert r2.status_code == 200, r2.text
            items = r2.json()
            assert isinstance(items, list) and items, items
            match = next((c for c in items if c.get("id") == call_id), None)
            assert match is not None, f"private call not surfaced. items={items}"
            assert match.get("channel") == channel
            assert match.get("kind") == "private"
            ag = match.get("agora") or {}
            assert ag.get("channel") == channel
            assert isinstance(ag.get("token"), str) and ag["token"]
            assert isinstance(ag.get("uid"), int)
            assert ag.get("app_id")
            # no mongo _id leaked
            assert "_id" not in match
        finally:
            _post(f"/model/calls/{call_id}/decline", {}, model_isil["token"])
            _reset_model_state(model_id)
