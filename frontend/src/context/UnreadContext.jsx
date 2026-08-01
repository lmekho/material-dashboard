import React, { createContext, useContext, useState, useEffect } from "react";

const UnreadCtx = createContext({ unread: 0, bump: () => {}, reset: () => {} });

export function UnreadProvider({ children }) {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const saved = parseInt(localStorage.getItem("gm_unread") || "0");
    if (saved) setUnread(saved);
  }, []);
  useEffect(() => {
    localStorage.setItem("gm_unread", String(unread));
  }, [unread]);
  return (
    <UnreadCtx.Provider value={{
      unread,
      bump: () => setUnread((n) => n + 1),
      reset: () => setUnread(0),
    }}>
      {children}
    </UnreadCtx.Provider>
  );
}

export const useUnread = () => useContext(UnreadCtx);
