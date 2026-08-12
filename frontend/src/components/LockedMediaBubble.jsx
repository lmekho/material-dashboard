import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Lock, Coin, Play, X, CheckCircle } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import ConfirmDialog from "@/components/ConfirmDialog";

/**
 * Renders a paid pic/video message. Three states:
 *   Locked            → blurred placeholder + "Unlock for N 🪙" button
 *   Unlocked (buyer)  → thumbnail (tap to open fullscreen viewer)
 *   Own (model)       → thumbnail + "Opened ✓" seal once the target opens it
 *
 * The backend returns `media_url: null` while locked so we simply gate
 * rendering on `unlocked`. `opened_by_target` is set once the target user
 * has unlocked — it powers the "Opened" seal for the model.
 */
export default function LockedMediaBubble({ mediaId, isMine }) {
  const [media, setMedia] = useState(null);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [askUnlock, setAskUnlock] = useState(false);
  const { refreshUser, refreshWallet } = useAuth();

  const load = async () => {
    try { const { data } = await api.get(`/locked_media/${mediaId}`); setMedia(data); }
    catch { /* silently ignore — bubble simply doesn't render */ }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId]);

  const requestUnlock = () => {
    if (!media || busy) return;
    setAskUnlock(true);
  };
  const confirmUnlock = async () => {
    if (!media || busy) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/locked_media/${mediaId}/unlock`);
      setMedia(data);
      toast.success("Unlocked!");
      refreshWallet?.(); refreshUser?.();
      setExpanded(true);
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

  // Model side seal — did the buyer open the media yet?
  const seenSeal = isMine && media.opened_by_target && (
    <span
      data-testid={`locked-media-seen-${mediaId}`}
      className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#00E676] text-black text-[10px] font-black shadow-lg"
    >
      <CheckCircle size={12} weight="fill" /> Opened
    </span>
  );

  // Unlocked state — thumbnail is tap-to-expand
  if (media.unlocked && media.media_url) {
    return (
      <>
        <div className={`relative p-1 rounded-2xl ${bgTone} shadow-lg max-w-[260px]`} data-testid={`locked-media-unlocked-${mediaId}`}>
          {media.media_type === "video" ? (
            <video
              src={media.media_url}
              controls
              playsInline
              className="w-full max-h-[320px] rounded-xl object-cover bg-black cursor-pointer"
              onClick={(e) => { e.preventDefault(); setExpanded(true); }}
            />
          ) : (
            <button
              type="button"
              data-testid={`locked-media-open-${mediaId}`}
              onClick={() => setExpanded(true)}
              className="block w-full text-left"
              aria-label="Open full size"
            >
              <img
                src={media.media_url}
                alt=""
                className="w-full max-h-[320px] rounded-xl object-cover bg-black"
              />
            </button>
          )}
          {seenSeal}
          {media.caption && <p className="text-white/90 text-xs px-2 py-1">{media.caption}</p>}
          {/* Small "paid" caption both sides see once the media is unlocked. */}
          <p
            data-testid={`locked-media-paid-caption-${mediaId}`}
            className="px-2 pb-1 text-white/70 text-[10px] font-medium tracking-wide"
          >
            {isMine
              ? `Paid ${media.media_type} · ${media.price_coins} 🪙`
              : `You paid ${media.price_coins} 🪙 for this ${media.media_type}`}
          </p>
        </div>

        <AnimatePresence>
          {expanded && (
            <motion.div
              data-testid={`locked-media-viewer-${mediaId}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[110] bg-black/95 backdrop-blur-sm grid place-items-center p-4"
              onClick={() => setExpanded(false)}
            >
              <button
                data-testid="locked-media-viewer-close"
                onClick={(e) => { e.stopPropagation(); setExpanded(false); }}
                className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 backdrop-blur border border-white/20 grid place-items-center text-white"
              >
                <X size={20} weight="bold" />
              </button>
              {media.media_type === "video" ? (
                <video
                  src={media.media_url}
                  controls
                  autoPlay
                  playsInline
                  className="max-w-full max-h-full rounded-xl bg-black"
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <img
                  src={media.media_url}
                  alt=""
                  className="max-w-full max-h-full rounded-xl bg-black object-contain"
                  onClick={(e) => e.stopPropagation()}
                />
              )}
              {media.caption && (
                <p
                  className="absolute bottom-4 left-4 right-4 text-white/95 text-sm font-medium text-center px-3 py-2 rounded-full bg-black/50 backdrop-blur pointer-events-none"
                >{media.caption}</p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </>
    );
  }

  // Locked state — buyer sees an "unlock" CTA; model sees a preview only.
  return (
    <>
    <button
      data-testid={`locked-media-unlock-${mediaId}`}
      onClick={requestUnlock}
      disabled={busy || isMine}
      className={`relative p-3 rounded-2xl ${bgTone} shadow-lg max-w-[260px] text-left`}
    >
      <div className="relative w-full h-40 rounded-xl bg-black/60 grid place-items-center overflow-hidden">
        <Lock size={40} weight="fill" className="text-white/70" />
        {media.media_type === "video" && <Play size={22} weight="fill" className="absolute bottom-2 right-2 text-white/80" />}
      </div>
      {seenSeal}
      {media.caption && <p className="text-white/90 text-xs mt-2 line-clamp-2">{media.caption}</p>}
      <p className="mt-2 text-white font-black text-sm inline-flex items-center gap-1 bg-black/40 rounded-full px-2 py-0.5">
        <Coin size={14} weight="fill" className="text-[#FFD700]" />
        {isMine ? `${media.price_coins} 🪙 · paid ${media.media_type}` : `Unlock for ${media.price_coins} 🪙`}
      </p>
    </button>
    <ConfirmDialog
      open={askUnlock}
      onClose={() => setAskUnlock(false)}
      onConfirm={confirmUnlock}
      title={`Unlock this ${media.media_type}?`}
      message={`This will deduct ${media.price_coins} 🪙 from your wallet. You'll be able to view it right away.`}
      confirmLabel={`Unlock for ${media.price_coins} 🪙`}
      tone="primary"
      icon={<Lock size={26} weight="fill" />}
    />
    </>
  );
}
