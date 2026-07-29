import React from "react";
import { useAuth } from "@/context/AuthContext";
import { useNavigate } from "react-router-dom";
import { SignOut, Wallet, Gear, Heart, Coin } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";

export default function Profile() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  if (!user) return null;

  return (
    <div className="pb-24 px-4 pt-4">
      <div className="rounded-3xl bg-[#121217] border border-white/[0.06] p-6 text-center">
        <img
          src={user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.email}`}
          alt=""
          className="w-24 h-24 rounded-full mx-auto ring-4 ring-[#FF2A9D]/30 object-cover"
        />
        <h2 className="font-display text-2xl font-black text-white mt-3">{user.display_name}</h2>
        <p className="text-white/50 text-sm">{user.email}</p>

        <div className="mt-5 flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-black/30 border border-white/10 w-fit mx-auto">
          <Coin size={18} weight="fill" className="text-[#F59E0B]" />
          <span data-testid="profile-coins" className="font-mono font-bold text-white">{user.coins ?? 0}</span>
          <span className="text-white/50 text-xs">coins</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2">
        <button
          data-testid="profile-wallet"
          onClick={() => nav("/app/wallet")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20"
        >
          <Wallet size={22} weight="duotone" className="text-[#FF2A9D]" />
          <span className="text-white font-semibold flex-1 text-left">Top up coins</span>
          <span className="text-white/40">›</span>
        </button>
        <button
          data-testid="profile-favorites"
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06]"
        >
          <Heart size={22} weight="duotone" className="text-[#FF2A9D]" />
          <span className="text-white font-semibold flex-1 text-left">Favorites</span>
          <span className="text-white/40">›</span>
        </button>
        <button
          data-testid="profile-settings"
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06]"
        >
          <Gear size={22} weight="duotone" className="text-white/70" />
          <span className="text-white font-semibold flex-1 text-left">Settings</span>
          <span className="text-white/40">›</span>
        </button>
      </div>

      <Button
        data-testid="btn-logout"
        onClick={() => { logout(); nav("/login"); }}
        className="w-full h-12 mt-6 rounded-full bg-red-600/20 border border-red-500/30 text-red-400 hover:bg-red-600/30 flex items-center gap-2 justify-center"
      >
        <SignOut size={20} weight="bold" /> Sign out
      </Button>
    </div>
  );
}
