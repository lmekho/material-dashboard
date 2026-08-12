import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { X } from "@phosphor-icons/react";
import { useAuth } from "@/context/AuthContext";

export default function GiftDrawer({ open, onClose, modelId, inCall = false, callId = null, liveMode = false, onSent, onSend, gifts: giftsProp }) {
  const [gifts, setGifts] = useState([]);
  const { user, refreshWallet } = useAuth();

  useEffect(() => {
    if (giftsProp?.length) { setGifts(giftsProp); return; }
    if (open) api.get("/gifts").then((r) => setGifts(r.data));
  }, [open, giftsProp]);

  const send = async (g) => {
    if ((user?.coins ?? 0) < g.cost) {
      toast.error("Not enough coins — top up your wallet");
      return;
    }
    try {
      if (onSend) {
        // Caller-provided handler (e.g. Multi-beam room uses /multi_beam/rooms/{id}/gift)
        await onSend(g);
      } else if (liveMode) {
        // In a live room, gifts are broadcast to all viewers via the live endpoint
        await api.post(`/live/${modelId}/message`, { gift_id: g.id });
      } else {
        await api.post(`/gifts/send/${modelId}`, { gift_id: g.id, call_id: inCall ? callId : null });
      }
      // Broadcast to fan clients (in a call room they still see the fly animation)
      // No on-screen toast — the animation and coin deduction are feedback enough.
      await refreshWallet();
      if (onSent) onSent(g.emoji);
      onClose?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to send gift");
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[99] bg-black/60 backdrop-blur-sm"
          />
          <motion.div
            data-testid="gift-drawer"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="fixed bottom-0 left-0 right-0 mx-auto w-full max-w-[480px] z-[100] glass rounded-t-3xl p-5 max-h-[85vh] overflow-y-auto shadow-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-xl font-bold text-white">Send a Gift</h3>
              <button data-testid="gift-drawer-close" onClick={onClose} className="w-9 h-9 grid place-items-center rounded-full bg-white/10">
                <X size={18} className="text-white" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {gifts.map((g) => (
                <button
                  key={g.id}
                  data-testid={`gift-${g.id}`}
                  onClick={() => send(g)}
                  className="flex flex-col items-center gap-2 p-3 rounded-2xl bg-[#1a1a22] border border-white/[0.06] hover:border-[#FF2A9D]/50 active:scale-95 transition-all"
                >
                  <span className="text-4xl">{g.emoji}</span>
                  <span className="text-xs font-semibold text-white">{g.name}</span>
                  <span className="text-[11px] font-mono font-bold text-[#F59E0B]">{g.cost} 🪙</span>
                </button>
              ))}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
