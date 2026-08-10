import React, { useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Camera, VideoCamera, X, Coin, Lock, Play } from "@phosphor-icons/react";
import { api, API } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

/**
 * Model-only composer that uploads a photo/video, sets an unlock price and
 * fires it into the DM thread as a locked message. Backend endpoints:
 *   POST /upload/image           (returns { path })
 *   POST /model/locked_media     (creates locked doc + DM chat entry)
 *
 * On success `onSent(message)` is invoked with the freshly-created chat
 * bubble payload so the caller can optimistically render it without a
 * roundtrip.
 */
export default function LockedMediaComposer({ open, onClose, targetUserId, onSent }) {
  const { session, user: currentUser } = useAuth();
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [price, setPrice] = useState(500);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const pickFile = (f) => {
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) { toast.error("File too large (max 50MB)"); return; }
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
  };

  const reset = () => {
    setFile(null);
    if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch {} setPreviewUrl(null); }
    setCaption(""); setPrice(500);
  };

  const send = async () => {
    if (!file || busy) return;
    const p = parseInt(price, 10);
    if (isNaN(p) || p < 10 || p > 100000) { toast.error("Price must be 10–100 000 🪙"); return; }
    setBusy(true);
    try {
      // 1. Upload the raw media
      const fd = new FormData();
      fd.append("file", file);
      const up = await fetch(`${API}/upload/image`, {
        method: "POST", body: fd, headers: { Authorization: `Bearer ${session}` },
      });
      if (!up.ok) throw new Error("Upload failed");
      const { path } = await up.json();
      const media_url = `${API}/files/${path}`;
      const media_type = (file.type || "").startsWith("video/") ? "video" : "image";
      // 2. Create the locked-media doc as a DM
      const { data: locked } = await api.post("/model/locked_media", {
        media_url, media_type, caption,
        price_coins: p,
        target: "dm",
        target_user_id: targetUserId,
      });
      // 3. Optimistically add the message bubble to the thread
      onSent?.({
        id: `local-${Date.now()}`,
        sender: "model",
        sender_id: currentUser?.id,
        receiver_id: targetUserId,
        content: `🔒 Paid ${media_type} · ${p} 🪙`,
        locked_media_id: locked.id,
        created_at: new Date().toISOString(),
      });
      toast.success("Sent 🔒");
      reset();
      onClose?.();
    } catch (e) {
      toast.error(e?.response?.data?.detail || e?.message || "Send failed");
    } finally { setBusy(false); }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm"
            onClick={() => !busy && onClose?.()}
          />
          <motion.div
            initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
            className="fixed inset-x-0 bottom-0 z-50 max-w-md mx-auto bg-[#121217] rounded-t-3xl p-4 space-y-3"
            data-testid="locked-media-composer"
          >
            <div className="flex items-center gap-2">
              <Lock size={18} weight="fill" className="text-[#FF2A9D]" />
              <h3 className="font-black text-white">Send paid content</h3>
              <button data-testid="locked-composer-close" onClick={() => !busy && onClose?.()} className="ml-auto w-8 h-8 rounded-full bg-white/5 grid place-items-center">
                <X size={14} weight="bold" />
              </button>
            </div>

            {/* Preview / picker */}
            {!file ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  data-testid="locked-composer-photo"
                  onClick={() => { fileRef.current.accept = "image/*"; fileRef.current.click(); }}
                  className="rounded-2xl border-2 border-dashed border-white/15 p-6 grid place-items-center gap-2 hover:border-[#FF2A9D]/60"
                >
                  <Camera size={22} className="text-white/60" />
                  <span className="text-white/80 text-xs font-bold">Photo</span>
                </button>
                <button
                  data-testid="locked-composer-video"
                  onClick={() => { fileRef.current.accept = "video/*"; fileRef.current.click(); }}
                  className="rounded-2xl border-2 border-dashed border-white/15 p-6 grid place-items-center gap-2 hover:border-[#FF2A9D]/60"
                >
                  <VideoCamera size={22} className="text-white/60" />
                  <span className="text-white/80 text-xs font-bold">Video (max 50MB)</span>
                </button>
              </div>
            ) : (
              <div className="relative rounded-2xl overflow-hidden bg-black">
                {(file.type || "").startsWith("video/") ? (
                  <video src={previewUrl} className="w-full max-h-56 object-cover" controls muted playsInline />
                ) : (
                  <img src={previewUrl} alt="preview" className="w-full max-h-56 object-cover" />
                )}
                <button
                  data-testid="locked-composer-change"
                  onClick={reset}
                  className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white grid place-items-center"
                >
                  <X size={12} weight="bold" />
                </button>
                {(file.type || "").startsWith("video/") && (
                  <Play size={22} weight="fill" className="absolute inset-0 m-auto text-white/80 pointer-events-none" />
                )}
              </div>
            )}
            <input ref={fileRef} type="file" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />

            {/* Price */}
            <div className="flex items-center gap-2 rounded-xl bg-black/40 border border-white/10 p-2">
              <Coin size={16} weight="fill" className="text-[#F59E0B]" />
              <input
                data-testid="locked-composer-price"
                type="number" min={10} max={100000}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="flex-1 bg-transparent text-white text-sm outline-none"
                placeholder="Unlock price (coins)"
              />
              <span className="text-white/40 text-xs">coins</span>
            </div>
            <p className="text-white/50 text-[11px]">User pays this to unlock. You keep 50% (=&nbsp;{Math.floor((parseInt(price, 10) || 0) / 2).toLocaleString()} 🪙).</p>

            {/* Caption */}
            <input
              data-testid="locked-composer-caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Caption (optional)"
              maxLength={400}
              className="w-full h-10 bg-black/40 border border-white/10 rounded-xl px-3 text-white text-sm outline-none focus:border-[#FF2A9D]/60"
            />

            <button
              data-testid="locked-composer-send"
              onClick={send}
              disabled={!file || busy}
              className="w-full h-11 rounded-full brand-gradient text-white font-black text-sm disabled:opacity-40 inline-flex items-center justify-center gap-2"
            >
              <Lock size={14} weight="fill" /> {busy ? "Sending…" : "Send locked message"}
            </button>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
