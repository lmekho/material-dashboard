import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, X, HandWaving } from "@phosphor-icons/react";

/**
 * TikTok-friendly popup shown to the seated MB-Admin whenever a model wants
 * to come on stage. Shows their avatar + name + Accept / Decline buttons.
 * Matches the app's dark theme.
 */
export default function StageRequestModal({ open, request, onAccept, onDecline }) {
  if (!request) return null;
  const seed = request.model_id || "req";
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm"
            data-testid="stage-request-scrim"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 10 }}
            transition={{ type: "spring", stiffness: 320, damping: 26 }}
            className="fixed inset-0 z-[81] grid place-items-center p-4 pointer-events-none"
          >
            <div
              data-testid="stage-request-modal"
              className="pointer-events-auto w-full max-w-sm rounded-3xl overflow-hidden bg-[#121218] border border-[#FF2A9D]/30 shadow-[0_30px_80px_rgba(255,42,157,0.35)]"
            >
              <div className="relative bg-gradient-to-br from-[#FF2A9D]/20 to-[#7C3AED]/20 px-6 pt-8 pb-5 flex flex-col items-center text-center">
                <div className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/40 text-[#FF2A9D] text-[10px] font-black uppercase tracking-wider">
                  <HandWaving size={11} weight="fill" /> Stage request
                </div>
                <motion.img
                  initial={{ scale: 0.7, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.05, type: "spring", stiffness: 320, damping: 22 }}
                  src={request.model_photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`}
                  alt=""
                  className="w-24 h-24 rounded-full object-cover ring-4 ring-[#FF2A9D]/40 shadow-[0_0_28px_rgba(255,42,157,0.5)]"
                  onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
                />
                <h3 className="text-white font-black text-xl mt-3" data-testid="stage-request-name">
                  {request.model_name || "A model"}
                </h3>
                <p className="text-white/70 text-sm mt-1">wants to come on stage</p>
              </div>
              <div className="px-5 py-4 flex gap-2">
                <button
                  data-testid="stage-request-decline"
                  onClick={() => onDecline?.(request)}
                  className="flex-1 h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.10] border border-white/[0.08] text-white font-black text-sm inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <X size={14} weight="bold" /> Decline
                </button>
                <button
                  data-testid="stage-request-accept"
                  onClick={() => onAccept?.(request)}
                  className="flex-1 h-12 rounded-2xl bg-gradient-to-r from-[#00E676] to-[#00B85D] text-black font-black text-sm inline-flex items-center justify-center gap-1.5 shadow-[0_10px_24px_rgba(0,230,118,0.35)] active:scale-95 transition-transform"
                >
                  <Check size={14} weight="bold" /> Bring her up
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
