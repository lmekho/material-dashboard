import React from "react";
import { useNavigate } from "react-router-dom";
import { CalendarCheck } from "@phosphor-icons/react";
import { useAuth } from "@/context/AuthContext";

export default function TopBar() {
  const { user } = useAuth();
  const nav = useNavigate();
  if (!user) return null;
  return (
    <header
      data-testid="top-bar"
      className="sticky top-0 z-30 glass px-4 py-3 flex items-center justify-between"
    >
      <button
        data-testid="top-bar-avatar"
        onClick={() => nav("/app/profile")}
        className="rounded-full overflow-visible"
      >
        {user.active_cosmetics?.frame?.asset_key ? (
          <span className={`avatar-frame frame-${user.active_cosmetics.frame.asset_key} inline-block`} style={{ width: 40, height: 40 }}>
            <img
              src={user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.email}`}
              alt={user.display_name}
              className="rounded-full object-cover"
              style={{ width: 40, height: 40 }}
            />
          </span>
        ) : (
          <img
            src={user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.email}`}
            alt={user.display_name}
            className="w-10 h-10 rounded-full ring-2 ring-white/20 object-cover"
          />
        )}
      </button>

      <button
        data-testid="top-bar-coins"
        onClick={() => nav("/app/wallet")}
        className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-black/40 border border-white/10 hover:border-[#FF2A9D]/50 transition-colors"
      >
        <span className="font-mono font-bold text-white">{user.coins ?? 0}</span>
        <span className="w-5 h-5 rounded-full coin-gradient inline-block" />
      </button>

      <button
        data-testid="top-bar-daily"
        className="w-10 h-10 grid place-items-center rounded-full bg-black/40 border border-white/10 text-white/70"
      >
        <CalendarCheck size={22} weight="duotone" />
      </button>
    </header>
  );
}
