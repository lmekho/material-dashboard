import { useEffect, useRef } from "react";
import { api } from "@/lib/api";

/**
 * Opens a WebSocket to /api/ws?token=... using the current session token.
 * Reconnects with exponential backoff. Calls `onMessage(event)` for each JSON payload.
 */
export function useAppWebSocket(onMessage) {
  const wsRef = useRef(null);
  const retryRef = useRef(0);
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  useEffect(() => {
    let closed = false;

    const connect = () => {
      const token = localStorage.getItem("gm_token");
      if (!token || closed) return;
      const backendUrl = api.defaults.baseURL.replace(/^http/, "ws").replace(/\/api$/, "");
      const url = `${backendUrl}/api/ws?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => { retryRef.current = 0; };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          handlerRef.current?.(data);
        } catch {}
      };
      ws.onclose = () => {
        if (closed) return;
        const delay = Math.min(1000 * 2 ** retryRef.current, 15000);
        retryRef.current += 1;
        setTimeout(connect, delay);
      };
      ws.onerror = () => { try { ws.close(); } catch {} };
    };

    connect();
    return () => {
      closed = true;
      try { wsRef.current?.close(); } catch {}
    };
  }, []);
}
