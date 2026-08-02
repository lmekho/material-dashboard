import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useAppWebSocket } from "@/lib/useAppWebSocket";

const UnreadCtx = createContext({ unread: 0, bump: () => {}, reset: () => {}, refresh: () => {} });

/**
 * Tracks the unread-message count for the signed-in user. Refreshes from
 * `/messages/unread_count` on mount, whenever the WebSocket announces a new
 * message, and whenever a thread is opened / marked-read.
 */
export function UnreadProvider({ children }) {
  const [unread, setUnread] = useState(0);
  const { user } = useAuth();

  const refresh = useCallback(async () => {
    if (!user || user.role !== "user") { setUnread(0); return; }
    try {
      const { data } = await api.get("/messages/unread_count");
      setUnread(data?.count || 0);
    } catch { /* silent */ }
  }, [user]);

  useEffect(() => { refresh(); }, [refresh]);

  useAppWebSocket((event) => {
    if (!event) return;
    if (event.type === "new_message" && event.from_model_id) {
      // A model sent us a new message — increment badge, refresh authoritative count
      setUnread((n) => n + 1);
      refresh();
    }
  });

  return (
    <UnreadCtx.Provider value={{
      unread,
      bump: () => setUnread((n) => n + 1),
      reset: () => setUnread(0),
      refresh,
    }}>
      {children}
    </UnreadCtx.Provider>
  );
}

export const useUnread = () => useContext(UnreadCtx);
