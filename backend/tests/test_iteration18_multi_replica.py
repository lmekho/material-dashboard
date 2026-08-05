"""
Iteration 18 — Multi-replica WebSocket fan-out regression test.

Verifies that the refactored ConnectionManager delivers real-time events
across replicas using the MongoDB `ws_events` collection (change stream in
production, polling fallback on standalone Mongo).

Requires two backend replicas listening on ports 8001 and 8003.
The test spins up replica-2 on port 8003 for the duration of the test.
"""
import asyncio
import json
import os
import subprocess
import time

import httpx
import pytest
import websockets

REP1 = "http://localhost:8001"
REP2 = "http://localhost:8003"
WS1  = "ws://localhost:8001"


@pytest.fixture(scope="module")
def replica2():
    """Boot a second backend replica on port 8003."""
    proc = subprocess.Popen(
        ["python3", "-m", "uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8003"],
        cwd="/app/backend",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    # Wait until it's serving
    deadline = time.time() + 20
    while time.time() < deadline:
        try:
            r = httpx.get(f"{REP2}/api/auth/login", timeout=1)
            if r.status_code in (200, 400, 401, 404, 405, 422):
                break
        except Exception:
            pass
        time.sleep(0.5)
    yield proc
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except Exception:
        proc.kill()


@pytest.mark.asyncio
async def test_cross_replica_message_delivery(replica2):
    async with httpx.AsyncClient(timeout=10) as h:
        # Login user on replica-1 (WS will attach here)
        r = await h.post(f"{REP1}/api/auth/login", json={"email": "demo@gomeet.com", "password": "Demo@123"})
        assert r.status_code == 200, r.text
        user_token = r.json()["token"]
        user_id = r.json()["user"]["id"]

        # Login model on replica-2 (will trigger the event from here)
        r2 = await h.post(f"{REP2}/api/model/auth/login", json={"email": "isil@gomeet.com", "password": "Model@123"})
        assert r2.status_code == 200, r2.text
        model_token = r2.json()["token"]

        received = []
        async with websockets.connect(f"{WS1}/api/ws?token={user_token}") as ws:
            await asyncio.sleep(0.6)  # let presence + connect settle across replicas

            # Trigger message on REPLICA-2 → must reach WS on REPLICA-1
            resp = await h.post(
                f"{REP2}/api/model/messages/{user_id}",
                headers={"Authorization": f"Bearer {model_token}"},
                json={"text": f"xrep-test-{int(time.time())}"},
            )
            assert resp.status_code in (200, 201), resp.text

            # Wait up to 4s for the delivered event
            try:
                deadline = asyncio.get_event_loop().time() + 4.0
                while asyncio.get_event_loop().time() < deadline:
                    raw = await asyncio.wait_for(ws.recv(), timeout=deadline - asyncio.get_event_loop().time())
                    received.append(json.loads(raw))
                    if received[-1].get("type") == "new_message":
                        break
            except asyncio.TimeoutError:
                pass

            # Presence must also be visible cluster-wide from replica-2's perspective
            r3 = await h.get(f"{REP2}/api/model/messages", headers={"Authorization": f"Bearer {model_token}"})
            threads = r3.json()
            me = next((t for t in threads if t.get("user_id") == user_id), None)
            assert me is not None
            assert me["user"]["is_online"] is True, "Replica-2 must see user online (cluster-wide presence)"

        assert any(e.get("type") == "new_message" for e in received), \
            f"cross-replica new_message not delivered. Events seen: {[e.get('type') for e in received]}"
