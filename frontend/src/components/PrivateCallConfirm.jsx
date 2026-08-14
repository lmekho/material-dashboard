import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Lock, Heart, X, Sparkle, Coins, Clock } from "@phosphor-icons/react";

/**
 * TikTok-style themed confirmation for "Take Private" from a Live room.
 * Mirrors the pink→purple gradient of the Private CTA pill so the flow feels
 * continuous with the button that opened it.
 *
 * Props:
 *   open        boolean
 *   onClose     () => void
 *   onConfirm   () => Promise<void> | void
 *   model       { name, photo_url, avatar_url }
 *   takeFee     number (one-time coins)
 *   perMin      number (coins/min after the initial minute)
 */
export default function PrivateCallConfirm({ open, onClose, onConfirm, model, takeFee = 0, perMin = 240 }) {
  const total = (takeFee || 0) + perMin;
  const avatar =
    model?.photo_url || model?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${model?.name || "m"}`;
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-md"
            onClick={onClose}
            data-testid="private-confirm-scrim"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.85, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 12 }}
            transition={{ type: "spring", stiffness: 320, damping: 26 }}
            className="fixed inset-0 z-[81] grid place-items-center p-4 pointer-events-none"
          >
            <div
              className="pointer-events-auto w-full max-w-sm rounded-[28px] overflow-hidden shadow-[0_30px_80px_rgba(255,42,157,0.35)]"
              data-testid="private-confirm-dialog"
            >
              {/* Header — gradient hero with avatar + hearts */}
              <div className="relative px-6 pt-7 pb-5 text-center bg-[linear-gradient(135deg,#FF2A9D_0%,#B24BF3_55%,#7C3AED_100%)] overflow-hidden">
                {/* Floating hearts backdrop */}
                <div className="pointer-events-none absolute inset-0 opacity-40">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <motion.div
                      key={i}
                      initial={{ y: 20, opacity: 0.4 }}
                      animate={{ y: -80, opacity: 0 }}
                      transition={{ duration: 3, repeat: Infinity, delay: i * 0.55, ease: "easeOut" }}
                      className="absolute"
                      style={{ left: `${10 + i * 18}%`, bottom: 0 }}
                    >
                      <Heart size={16 + (i % 2) * 6} weight="fill" className="text-white/70" />
                    </motion.div>
                  ))}
                </div>
                <button
                  onClick={onClose}
                  data-testid="private-confirm-close"
                  aria-label="Close"
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/25 grid place-items-center text-white active:scale-95 z-10"
                >
                  <X size={14} weight="bold" />
                </button>
                {/* Avatar w/ pulsing halo */}
                <div className="relative inline-block mb-3">
                  <motion.span
                    className="absolute inset-0 rounded-full"
                    animate={{
                      boxShadow: [
                        "0 0 0 0 rgba(255,255,255,0.6)",
                        "0 0 0 18px rgba(255,255,255,0)",
                      ],
                    }}
                    transition={{ duration: 1.8, repeat: Infinity }}
                  />
                  <img
                    src={avatar}
                    alt=""
                    className="relative w-20 h-20 rounded-full object-cover ring-4 ring-white/70 shadow-lg"
                    onError={(e) => {
                      e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${model?.name || "m"}`;
                    }}
                  />
                  <span className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-white grid place-items-center shadow-md">
                    <Lock size={14} weight="fill" className="text-[#FF2A9D]" />
                  </span>
                </div>
                <h3 className="text-white font-black text-lg leading-tight">
                  Take {model?.name || "her"} PRIVATE?
                </h3>
                <p className="text-white/80 text-xs mt-1.5 inline-flex items-center gap-1">
                  <Sparkle size={11} weight="fill" /> Just the two of you · her live ends now
                </p>
              </div>

              {/* Body — pricing rows */}
              <div className="bg-[#121218] px-5 pt-4 pb-5">
                <div className="space-y-2 mb-4">
                  {takeFee > 0 && (
                    <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.06] px-3 py-2.5" data-testid="private-confirm-take-fee">
                      <span className="w-8 h-8 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] grid place-items-center">
                        <Coins size={16} weight="fill" />
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-white text-sm font-black leading-tight">One-time entry</p>
                        <p className="text-white/50 text-[11px]">Charged now</p>
                      </div>
                      <span className="text-white font-black text-sm tabular-nums">{takeFee} 🪙</span>
                    </div>
                  )}
                  <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.06] px-3 py-2.5" data-testid="private-confirm-per-min">
                    <span className="w-8 h-8 rounded-full bg-[#FF2A9D]/15 text-[#FF2A9D] grid place-items-center">
                      <Clock size={16} weight="fill" />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-sm font-black leading-tight">Then every minute</p>
                      <p className="text-white/50 text-[11px]">Billed per-minute</p>
                    </div>
                    <span className="text-white font-black text-sm tabular-nums">{perMin} 🪙</span>
                  </div>
                </div>

                {/* Total pill */}
                <div className="flex items-center justify-between px-3 py-2 rounded-2xl bg-[linear-gradient(90deg,#FF2A9D22_0%,#7C3AED22_100%)] border border-[#FF2A9D]/30 mb-4">
                  <span className="text-white/80 text-xs font-black uppercase tracking-wider">First charge</span>
                  <span className="text-white font-display font-black text-lg tabular-nums" data-testid="private-confirm-total">
                    {total} 🪙
                  </span>
                </div>

                {/* Actions */}
                <div className="flex gap-2">
                  <button
                    onClick={onClose}
                    data-testid="private-confirm-cancel"
                    className="flex-1 h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.10] border border-white/[0.08] text-white text-sm font-black transition-colors"
                  >
                    Not now
                  </button>
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => { onConfirm?.(); onClose?.(); }}
                    data-testid="private-confirm-ok"
                    className="flex-[1.4] h-12 rounded-2xl text-white text-sm font-black shadow-[0_10px_28px_rgba(124,58,237,0.55)] bg-[linear-gradient(90deg,#FF2A9D_0%,#B24BF3_55%,#7C3AED_100%)] inline-flex items-center justify-center gap-2"
                  >
                    <Lock size={14} weight="fill" />
                    Start private · {total} 🪙
                  </motion.button>
                </div>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
