import React, { useEffect, useState } from "react";
import { Lock, Coin, Play } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

/**
 * Renders a paid pic/video message. Two states:
 *   Locked    → blurred placeholder + "Unlock for N 🪙" button
 *   Unlocked  → actual image/video, no re-prompt
 *
 * The backend returns `media_url: null` while locked, so we simply gate
 * rendering on `unlocked`.
 */
export default function LockedMediaBubble({ mediaId, isMine }) {
  const [media, setMedia] = useState(null);
  const [busy, setBusy] = useState(false);
  const { refreshUser, refreshWallet } = useAuth();

  const load = async () => {
    try { const { data } = await api.get(`/locked_media/${mediaId}`); setMedia(data); }
    catch { /* silently ignore — bubble simply doesn't render */ }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId]);

  const unlock = async () => {
    if (!media || busy) return;
    if (!window.confirm(`Unlock this ${media.media_type} for ${media.price_coins} 🪙?`)) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/locked_media/${mediaId}/unlock`);
      setMedia(data);
      toast.success("Unlocked!");
      refreshWallet?.(); refreshUser?.();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Unlock failed");
    } finally { setBusy(false); }
  };

  if (!media) {
    return (
      <div className="px-3 py-2 rounded-2xl bg-white/5 text-white/50 text-xs" data-testid="locked-media-loading">Loading…</div>
    );
  }

  const bgTone = isMine
    ? "bg-gradient-to-br from-[#FF2A9D] to-[#F59E0B] rounded-tr-sm"
    : "bg-gradient-to-br from-[#7C3AED] to-[#FF2A9D] rounded-tl-sm";

  if (media.unlocked && media.media_url) {
    return (
      <div className={`p-1 rounded-2xl ${bgTone} shadow-lg max-w-[260px]`} data-testid={`locked-media-unlocked-${mediaId}`}>
        {media.media_type === "video" ? (
          <video src={media.media_url} controls playsInline className="w-full max-h-[320px] rounded-xl object-cover bg-black" />
        ) : (
          <img src={media.media_url} alt="" className="w-full max-h-[320px] rounded-xl object-cover bg-black" />
        )}
        {media.caption && <p className="text-white/90 text-xs px-2 py-1">{media.caption}</p>}
      </div>
    );
  }

  return (
    <button
      data-testid={`locked-media-unlock-${mediaId}`}
      onClick={unlock}
      disabled={busy || isMine}
      className={`p-3 rounded-2xl ${bgTone} shadow-lg max-w-[260px] text-left`}
    >
      <div className="relative w-full h-40 rounded-xl bg-black/60 grid place-items-center overflow-hidden">
        <Lock size={40} weight="fill" className="text-white/70" />
        {media.media_type === "video" && <Play size={22} weight="fill" className="absolute bottom-2 right-2 text-white/80" />}
      </div>
      {media.caption && <p className="text-white/90 text-xs mt-2 line-clamp-2">{media.caption}</p>}
      <p className="mt-2 text-white font-black text-sm inline-flex items-center gap-1 bg-black/40 rounded-full px-2 py-0.5">
        <Coin size={14} weight="fill" className="text-[#FFD700]" />
        {isMine ? `${media.price_coins} 🪙 · paid ${media.media_type}` : `Unlock for ${media.price_coins} 🪙`}
      </p>
    </button>
  );
}
