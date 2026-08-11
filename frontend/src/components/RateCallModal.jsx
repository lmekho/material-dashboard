import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ThumbsUp, ThumbsDown, X } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { toast } from "sonner";

/**
 * Post-call thumbs-up/down rating popup. Rendered after a private video
 * call ends. Sends the vote to `/api/models/{model_id}/rate` and lets the
 * fan dismiss without rating. Contributes to the model's public rating
 * shown on her profile card and in the Admin panel filters.
 */
export default function RateCallModal({ open, modelId, modelName, modelPhoto, callId, onClose }) {
  const [busy, setBusy] = useState(false);
  const [voted, setVoted] = useState(null);

  const submit = async (vote) => {
    if (busy) return;
    setBusy(true);
    setVoted(vote);
    try {
      await api.post(`/models/${modelId}/rate`, { call_id: callId, vote });
      toast.success(vote === "up" ? "Thanks for the 👍" : "Feedback received");
      setTimeout(() => onClose?.(), 800);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Rating failed");
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm grid place-items-center p-4"
          data-testid="rate-call-modal"
          onClick={() => !busy && onClose?.()}
        >
          <motion.div
            initial={{ y: 30, scale: 0.9 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 30, scale: 0.9 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-[#121217] border border-white/[0.08] p-6 shadow-2xl relative"
          >
            <button
              data-testid="rate-call-skip"
              onClick={() => onClose?.()}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/5 grid place-items-center text-white/60"
            >
              <X size={16} weight="bold" />
            </button>
            <div className="flex flex-col items-center text-center">
              <img
                src={modelPhoto || `https://api.dicebear.com/7.x/avataaars/svg?seed=${modelId}`}
                alt=""
                className="w-20 h-20 rounded-full object-cover ring-4 ring-[#FF2A9D]/60 shadow-lg mb-3"
              />
              <p className="font-black text-white text-lg">How was your call with</p>
              <p className="font-black text-[#FF2A9D] text-xl">{modelName || "her"}?</p>
              <p className="text-white/50 text-xs mt-1">Your rating helps other fans + the model</p>

              <div className="mt-5 flex gap-4">
                <button
                  data-testid="rate-call-down"
                  disabled={busy}
                  onClick={() => submit("down")}
                  className={`w-24 h-24 rounded-3xl border-2 grid place-items-center transition-all ${
                    voted === "down"
                      ? "bg-red-500/20 border-red-500 scale-110"
                      : "bg-white/5 border-white/10 hover:border-red-500/60"
                  }`}
                >
                  <ThumbsDown size={40} weight={voted === "down" ? "fill" : "regular"} className="text-red-400" />
                </button>
                <button
                  data-testid="rate-call-up"
                  disabled={busy}
                  onClick={() => submit("up")}
                  className={`w-24 h-24 rounded-3xl border-2 grid place-items-center transition-all ${
                    voted === "up"
                      ? "bg-[#00E676]/20 border-[#00E676] scale-110"
                      : "bg-white/5 border-white/10 hover:border-[#00E676]/60"
                  }`}
                >
                  <ThumbsUp size={40} weight={voted === "up" ? "fill" : "regular"} className="text-[#00E676]" />
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
