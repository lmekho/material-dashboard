import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Phone, X, Lock } from "@phosphor-icons/react";

/**
 * Full-screen incoming call modal for models.
 * Props:
 *   call: { call_id, channel, kind, rate_per_min, caller: {display_name, avatar_url} }
 *   onAccept, onDecline
 */
export default function IncomingCallModal({ call, onAccept, onDecline }) {
  return (
    <AnimatePresence>
      {call && (
        <motion.div
          data-testid="incoming-call-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl grid place-items-center px-6"
        >
          <motion.div
            initial={{ scale: 0.9, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="w-full max-w-sm rounded-3xl bg-gradient-to-b from-[#1a1a22] to-[#050507] border border-white/10 p-6 text-center shadow-2xl relative overflow-hidden"
          >
            <div className="absolute -top-16 -right-16 w-40 h-40 rounded-full bg-[#FF2A9D]/30 blur-3xl" />
            <div className="absolute -bottom-20 -left-16 w-40 h-40 rounded-full bg-[#7C3AED]/30 blur-3xl" />

            <p className="text-[#FF2A9D] text-xs font-black uppercase tracking-widest">Incoming call</p>
            <motion.div
              animate={{ scale: [1, 1.05, 1] }}
              transition={{ duration: 1.2, repeat: Infinity }}
              className="w-28 h-28 mx-auto mt-4 rounded-full ring-4 ring-[#FF2A9D]/40 overflow-hidden"
            >
              <img
                src={call.caller?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${call.caller?.id}`}
                alt=""
                className="w-full h-full object-cover"
              />
            </motion.div>
            <h2 className="font-display font-black text-3xl text-white mt-4">
              {call.caller?.display_name || "Someone"}
            </h2>
            <p className="text-white/60 text-sm mt-1 flex items-center justify-center gap-1">
              {call.kind === "private" && <Lock size={14} weight="fill" className="text-[#FF2A9D]" />}
              wants to {call.kind === "private" ? "start a private show" : "video call"} · {call.rate_per_min} coins/min
            </p>

            <div className="flex items-center justify-center gap-6 mt-8">
              <button
                data-testid="ring-decline"
                onClick={onDecline}
                className="w-16 h-16 rounded-full bg-red-600 grid place-items-center shadow-xl active:scale-95"
              >
                <X size={26} weight="bold" className="text-white" />
              </button>
              <motion.button
                animate={{ scale: [1, 1.1, 1] }}
                transition={{ duration: 1, repeat: Infinity }}
                data-testid="ring-accept"
                onClick={onAccept}
                className="w-16 h-16 rounded-full bg-[#00E676] grid place-items-center shadow-xl active:scale-95"
              >
                <Phone size={26} weight="fill" className="text-black" />
              </motion.button>
            </div>
            <div className="flex justify-between text-xs text-white/40 mt-2 px-4">
              <span>Decline</span>
              <span>Accept</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
