import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { CaretLeft, ShieldSlash, Trash, Scroll, FileText, Users, LockKey } from "@phosphor-icons/react";

export default function Settings() {
  const nav = useNavigate();
  const { user, logout } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const deleteAccount = async () => {
    setBusy(true);
    try {
      await api.delete("/auth/me");
      toast.success("Account deleted");
      logout();
      window.location.href = "/login";
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not delete account");
    } finally {
      setBusy(false);
    }
  };

  const items = [
    { key: "blocked", label: "Blocked models", desc: "Manage models you've blocked", icon: ShieldSlash, to: "/app/settings/blocked" },
    { key: "password", label: "Change password", desc: "Request a password reset link", icon: LockKey, to: "/forgot-password" },
    { key: "privacy", label: "Privacy policy", desc: "How we handle your data", icon: FileText, to: "/legal/privacy" },
    { key: "terms", label: "Terms of service", desc: "Ground rules for using GoMeet", icon: Scroll, to: "/legal/terms" },
    { key: "community", label: "Community guidelines", desc: "How to be a good member", icon: Users, to: "/legal/community" },
  ];

  return (
    <div className="pb-24 pt-3 px-4">
      <div className="flex items-center gap-2 mb-4">
        <button data-testid="settings-back" onClick={() => nav(-1)} className="w-9 h-9 rounded-full grid place-items-center bg-white/5">
          <CaretLeft weight="bold" size={18} className="text-white" />
        </button>
        <h1 className="font-display text-2xl font-black text-white">Settings</h1>
      </div>

      <div className="grid grid-cols-1 gap-2">
        {items.map(({ key, label, desc, icon: Icon, to }) => (
          <button
            key={key}
            data-testid={`settings-${key}`}
            onClick={() => nav(to)}
            className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20 transition-colors text-left"
          >
            <Icon size={22} weight="duotone" className="text-[#FF2A9D] shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-white font-semibold">{label}</div>
              <div className="text-white/50 text-xs mt-0.5">{desc}</div>
            </div>
            <span className="text-white/40">›</span>
          </button>
        ))}
      </div>

      <div className="mt-6 rounded-2xl bg-red-500/5 border border-red-500/20 p-4">
        <div className="flex items-center gap-2 mb-2">
          <Trash size={20} weight="duotone" className="text-red-400" />
          <div className="text-white font-bold">Delete account</div>
        </div>
        <p className="text-white/60 text-xs leading-relaxed">
          Removes your profile, chats, coin balance and unlocks. This cannot be undone.
        </p>
        {!confirming ? (
          <button
            data-testid="settings-delete-account"
            onClick={() => setConfirming(true)}
            className="mt-3 h-10 px-4 rounded-full bg-red-600/25 border border-red-500/40 text-red-300 font-bold text-sm"
          >
            Delete my account
          </button>
        ) : (
          <div className="mt-3 flex gap-2">
            <button
              data-testid="settings-delete-cancel"
              onClick={() => setConfirming(false)}
              disabled={busy}
              className="h-10 px-4 rounded-full bg-white/10 text-white font-bold text-sm"
            >Cancel</button>
            <button
              data-testid="settings-delete-confirm"
              onClick={deleteAccount}
              disabled={busy}
              className="h-10 px-4 rounded-full bg-red-600 text-white font-black text-sm disabled:opacity-50"
            >{busy ? "Deleting…" : "Yes, delete everything"}</button>
          </div>
        )}
      </div>

      <div className="mt-6 text-center">
        <p className="text-white/30 text-[11px]">Signed in as {user?.email}</p>
      </div>
    </div>
  );
}
