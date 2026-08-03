import { useEffect, useRef } from "react";
import { api } from "@/lib/api";

/**
 * Shared-singleton WebSocket:
 * - ONE socket per browser tab, regardless of how many components mount useAppWebSocket()
 * - Automatic reconnect w/ exponential backoff
 * - Keepalive ping every 25s so idle intermediaries (LB, CDN) don't drop the tunnel
 * - Auto-reconnect when the token changes (login / role switch)
 * - Every subscriber receives every message via a lightweight fan-out
 */

// --- Module-level singleton state ---
let socket = null;
let currentToken = null;
let retry = 0;
let pingTimer = null;
let reconnectTimer = null;
const listeners = new Set();

function fanOut(event) {
  for (const cb of listeners) {
    try { cb(event); } catch (err) { console.warn("ws listener error", err); }
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = Math.min(1000 * 2 ** retry, 10000);
  retry += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectSocket();
  }, delay);
}

function connectSocket() {
  const token = localStorage.getItem("gm_token");
  if (!token) return;
  currentToken = token;
  try { socket?.close(); } catch {}

  const backendBase = api.defaults.baseURL.replace(/^http/, "ws").replace(/\/api$/, "");
  const url = `${backendBase}/api/ws?token=${encodeURIComponent(token)}`;
  const ws = new WebSocket(url);
  socket = ws;

  ws.onopen = () => {
    retry = 0;
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      try { ws.readyState === 1 && ws.send("ping"); } catch {}
    }, 25000);
    fanOut({ type: "__ws_open__" });
  };

  ws.onmessage = (ev) => {
    if (ev.data === "pong") return;
    try {
      const data = JSON.parse(ev.data);
      fanOut(data);
    } catch {}
  };

  ws.onclose = () => {
    clearInterval(pingTimer); pingTimer = null;
    if (socket === ws) socket = null;
    fanOut({ type: "__ws_close__" });
    // Only reconnect if a token is still present (user hasn't logged out)
    if (localStorage.getItem("gm_token")) scheduleReconnect();
  };

  ws.onerror = () => { try { ws.close(); } catch {} };
}

// Watch for token changes (login / logout) so the singleton re-connects with a new JWT.
if (typeof window !== "undefined") {
  setInterval(() => {
    const t = localStorage.getItem("gm_token");
    if (t && t !== currentToken) {
      // Token changed (login or role switch) — force a fresh socket
      retry = 0;
      connectSocket();
    } else if (!t && socket) {
      // Logged out — tear down
      try { socket.close(); } catch {}
      socket = null; currentToken = null;
    } else if (t && !socket && !reconnectTimer) {
      // No socket yet — open one
      connectSocket();
    }
  }, 1500);

  // React to page visibility → aggressively reconnect when the user returns
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && localStorage.getItem("gm_token") && (!socket || socket.readyState > 1)) {
      retry = 0;
      connectSocket();
    }
  });
}

/**
 * React hook — subscribe a callback to WebSocket events.
 * The callback is stable-ref'd so state closures stay fresh across renders.
 */
export function useAppWebSocket(onMessage) {
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  useEffect(() => {
    const cb = (event) => handlerRef.current?.(event);
    listeners.add(cb);
    // Ensure a socket exists (first hook usage after page load / re-login)
    if (!socket && localStorage.getItem("gm_token")) connectSocket();
    return () => { listeners.delete(cb); };
  }, []);
}
