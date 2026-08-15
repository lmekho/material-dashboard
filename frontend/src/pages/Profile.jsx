import React, { useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useNavigate } from "react-router-dom";
import { SignOut, Wallet, Gear, Heart, Coin, Ticket, Camera, PencilSimple, Check, X, GameController, Storefront, Backpack, Receipt } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { api, API } from "@/lib/api";
import { toast } from "sonner";
import AvatarWithFrame from "@/components/AvatarWithFrame";
import LanguagePicker from "@/components/LanguagePicker";
import { useT } from "@/lib/i18n";

// Client-side avatar cropper: draws the incoming file onto a 512x512 canvas
// (center-crop to square) and returns a PNG blob.
async function cropToSquare(file, size = 512) {
  const bitmap = await createImageBitmap(file);
  const s = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - s) / 2;
  const sy = (bitmap.height - s) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, sx, sy, s, s, 0, 0, size, size);
  return await new Promise((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.9));
}

export default function Profile() {
  const { user, setUser, logout } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(user?.display_name || "");
  if (!user) return null;

  const avatarSrc = user.avatar_url?.startsWith("/api/")
    ? `${API.replace(/\/api$/, "")}${user.avatar_url}`
    : user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.email}`;

  const uploadAvatar = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const blob = await cropToSquare(file, 512);
      const fd = new FormData();
      fd.append("file", blob, "avatar.jpg");
      const { data } = await api.post("/upload/image", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const url = `/api/files/${data.path}`;
      const { data: updated } = await api.patch("/auth/me", { avatar_url: url });
      setUser(updated);
      toast.success("Avatar updated ✨");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const saveName = async () => {
    const n = nameDraft.trim();
    if (!n || n === user.display_name) { setEditingName(false); return; }
    try {
      const { data } = await api.patch("/auth/me", { display_name: n });
      setUser(data);
      toast.success("Name updated");
      setEditingName(false);
    } catch (e) { toast.error("Failed to update name"); }
  };

  return (
    <div className="pb-24 px-4 pt-4">
      <div className="rounded-3xl bg-[#121217] border border-white/[0.06] p-6 text-center">
        <div className="relative w-24 h-24 mx-auto">
          {user.active_cosmetics?.frame?.asset_key ? (
            <span className={`avatar-frame frame-${user.active_cosmetics.frame.asset_key} inline-block`} style={{ width: 96, height: 96 }}>
              <img
                data-testid="profile-avatar"
                src={avatarSrc}
                alt=""
                className={`rounded-full object-cover ${uploading ? "opacity-40" : ""}`}
                style={{ width: 96, height: 96 }}
              />
            </span>
          ) : (
            <img
              data-testid="profile-avatar"
              src={avatarSrc}
              alt=""
              className={`w-24 h-24 rounded-full ring-4 ring-[#FF2A9D]/30 object-cover ${uploading ? "opacity-40" : ""}`}
            />
          )}
          <button
            data-testid="profile-change-avatar"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="absolute bottom-0 right-0 w-9 h-9 rounded-full brand-gradient grid place-items-center shadow-lg ring-2 ring-[#121217] active:scale-95 transition-transform"
            title="Change avatar"
          >
            <Camera size={16} weight="fill" className="text-white" />
          </button>
          <input
            data-testid="profile-avatar-input"
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => uploadAvatar(e.target.files?.[0])}
          />
          {uploading && (
            <div className="absolute inset-0 grid place-items-center">
              <div className="w-8 h-8 border-2 border-white/30 border-t-[#FF2A9D] rounded-full animate-spin" />
            </div>
          )}
        </div>

        {!editingName ? (
          <button
            data-testid="profile-edit-name"
            onClick={() => { setNameDraft(user.display_name || ""); setEditingName(true); }}
            className="inline-flex items-center gap-1.5 mt-3 font-display text-2xl font-black text-white group"
          >
            {user.display_name}
            <PencilSimple size={14} weight="bold" className="text-white/40 group-hover:text-white/80 transition-colors" />
          </button>
        ) : (
          <div className="mt-3 flex items-center justify-center gap-1.5">
            <input
              data-testid="profile-name-input"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") setEditingName(false); }}
              maxLength={40}
              autoFocus
              className="bg-black/40 border border-white/20 rounded-full px-3 h-9 text-white text-center font-bold outline-none focus:border-[#FF2A9D]"
            />
            <button data-testid="profile-name-save" onClick={saveName} className="w-8 h-8 grid place-items-center rounded-full bg-[#00E676] text-black">
              <Check size={14} weight="bold" />
            </button>
            <button onClick={() => setEditingName(false)} className="w-8 h-8 grid place-items-center rounded-full bg-white/10 text-white">
              <X size={14} weight="bold" />
            </button>
          </div>
        )}
        <p className="text-white/50 text-sm mt-1">{user.email}</p>

        {user.country_code && (
          <div className="mt-2 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10">
            <img src={`https://flagcdn.com/w20/${user.country_code}.png`} alt="" className="w-4 h-3" />
            <span className="text-white/70 text-xs">{user.country}{user.city ? ` · ${user.city}` : ""}</span>
          </div>
        )}

        <div className="mt-5 flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-black/30 border border-white/10 w-fit mx-auto">
          <Coin size={18} weight="fill" className="text-[#F59E0B]" />
          <span data-testid="profile-coins" className="font-mono font-bold text-white">{user.coins ?? 0}</span>
          <span className="text-white/50 text-xs">{t("profile.coins", "coins")}</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2">
        <button
          data-testid="profile-wallet"
          onClick={() => nav("/app/wallet")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20"
        >
          <Wallet size={22} weight="duotone" className="text-[#FF2A9D]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.topup", "Top up coins")}</span>
          <span className="text-white/40">›</span>
        </button>
        <LanguagePicker />
        <button
          data-testid="profile-store"
          onClick={() => nav("/app/store")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-gradient-to-r from-[#FF2A9D]/12 to-transparent border border-[#FF2A9D]/30 hover:border-[#FF2A9D]/60"
        >
          <Storefront size={22} weight="duotone" className="text-[#FF2A9D]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.store", "Store · frames & effects")}</span>
          <span className="text-[10px] font-black text-black bg-[#FF2A9D] px-2 py-0.5 rounded-full">{t("profile.new_badge", "NEW")}</span>
        </button>
        <button
          data-testid="profile-purchases"
          onClick={() => nav("/app/purchases")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20"
        >
          <Receipt size={22} weight="duotone" className="text-[#F59E0B]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.purchases", "Purchase history")}</span>
          <span className="text-white/40">›</span>
        </button>
        <button
          data-testid="profile-bag"
          onClick={() => nav("/app/bag")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20"
        >
          <Backpack size={22} weight="duotone" className="text-[#F59E0B]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.bag", "My Bag")}</span>
          <span className="text-white/40">›</span>
        </button>
        <button
          data-testid="profile-games"
          onClick={() => nav("/app/games")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-gradient-to-r from-[#F59E0B]/12 to-transparent border border-[#F59E0B]/30 hover:border-[#F59E0B]/60"
        >
          <GameController size={22} weight="duotone" className="text-[#F59E0B]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.games", "Casino & mini games")}</span>
          <span className="text-[10px] font-black text-black bg-[#F59E0B] px-2 py-0.5 rounded-full">{t("profile.new_badge", "NEW")}</span>
        </button>
        <button
          data-testid="profile-support"
          onClick={() => nav("/app/support")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20"
        >
          <Ticket size={22} weight="duotone" className="text-[#FF2A9D]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.support", "Support & tickets")}</span>
          <span className="text-white/40">›</span>
        </button>
        <button
          data-testid="profile-favorites"
          onClick={() => nav("/app/messages")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06]"
        >
          <Heart size={22} weight="duotone" className="text-[#FF2A9D]" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.favorites", "Friends & Favorites")}</span>
          <span className="text-white/40">›</span>
        </button>
        <button
          data-testid="profile-settings"
          onClick={() => nav("/app/settings")}
          className="flex items-center gap-3 p-4 rounded-2xl bg-[#121217] border border-white/[0.06] hover:border-white/20"
        >
          <Gear size={22} weight="duotone" className="text-white/70" />
          <span className="text-white font-semibold flex-1 text-left">{t("profile.settings", "Settings")}</span>
          <span className="text-white/40">›</span>
        </button>
      </div>

      <Button
        data-testid="btn-logout"
        onClick={() => { logout(); nav("/login"); }}
        className="w-full h-12 mt-6 rounded-full bg-red-600/20 border border-red-500/30 text-red-400 hover:bg-red-600/30 flex items-center gap-2 justify-center"
      >
        <SignOut size={20} weight="bold" /> {t("profile.signout", "Sign out")}
      </Button>
    </div>
  );
}
