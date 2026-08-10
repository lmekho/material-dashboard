import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api } from "@/lib/api";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    const token = localStorage.getItem("gm_token");
    if (!token) { setLoading(false); return; }
    try {
      // Decode role from token to pick the right endpoint
      let role = "user";
      try {
        const payload = JSON.parse(atob(token.split(".")[1]));
        role = payload.role || "user";
      } catch {}
      if (role === "model") {
        const { data } = await api.get("/model/me");
        setUser({ ...data, role: "model" });
      } else {
        const { data } = await api.get("/auth/me");
        setUser(data);
      }
    } catch {
      localStorage.removeItem("gm_token");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadMe(); }, [loadMe]);

  const setSession = (token, u) => {
    localStorage.setItem("gm_token", token);
    setUser(u);
  };

  const logout = () => {
    localStorage.removeItem("gm_token");
    setUser(null);
  };

  const refreshWallet = async () => {
    if (!user) return;
    try {
      const { data } = await api.get("/wallet/me");
      setUser((u) => (u ? { ...u, coins: data.coins } : u));
    } catch {}
  };

  // Refresh the full user object (used after store buys / equip so `coins`
  // and `active_cosmetics` propagate everywhere).
  const refreshUser = async () => {
    try {
      const { data } = await api.get("/auth/me");
      setUser(data);
    } catch {}
  };

  return (
    <AuthCtx.Provider value={{ user, setUser, setSession, logout, loading, refreshWallet, refreshUser }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
