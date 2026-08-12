import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Warning, X } from "@phosphor-icons/react";

/**
 * Themed confirmation dialog. Drop-in replacement for `window.confirm(...)`.
 *
 * Usage:
 *   const [open, setOpen] = useState(false);
 *   <ConfirmDialog
 *     open={open}
 *     onClose={() => setOpen(false)}
 *     onConfirm={handleConfirm}
 *     title="End Multi-beam?"
 *     message="This will kick every model off the stage and close the room."
 *     confirmLabel="End room"
 *     tone="danger"
 *   />
 */
export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title = "Are you sure?",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "danger",
  icon,
}) {
  const confirmColor =
    tone === "danger"
      ? "bg-[#EF4444] hover:bg-[#DC2626]"
      : tone === "warning"
      ? "bg-[#F59E0B] hover:bg-[#D97706]"
      : "bg-[#FF2A9D] hover:bg-[#DB1A85]";

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm"
            onClick={onClose}
            data-testid="confirm-scrim"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 12 }}
            transition={{ type: "spring", stiffness: 320, damping: 26 }}
            className="fixed inset-0 z-[81] grid place-items-center p-4 pointer-events-none"
          >
            <div
              className="pointer-events-auto w-full max-w-sm rounded-3xl overflow-hidden bg-[#121218] border border-white/[0.08] shadow-[0_30px_80px_rgba(0,0,0,0.6)]"
              data-testid="confirm-dialog"
            >
              <div className="px-5 pt-6 pb-4 flex flex-col items-center text-center">
                <div className={`w-14 h-14 rounded-full grid place-items-center mb-3 ${
                  tone === "danger" ? "bg-red-500/15 text-red-400" :
                  tone === "warning" ? "bg-amber-500/15 text-amber-400" :
                  "bg-[#FF2A9D]/15 text-[#FF2A9D]"
                }`}>
                  {icon || <Warning size={26} weight="fill" />}
                </div>
                <h3 className="text-white font-black text-lg" data-testid="confirm-title">{title}</h3>
                {message && (
                  <p className="text-white/70 text-sm mt-2 leading-snug whitespace-pre-line" data-testid="confirm-message">
                    {message}
                  </p>
                )}
              </div>
              <div className="px-5 pb-5 flex gap-2">
                <button
                  onClick={onClose}
                  className="flex-1 h-11 rounded-2xl bg-white/[0.06] hover:bg-white/[0.10] border border-white/[0.08] text-white text-sm font-black transition-colors"
                  data-testid="confirm-cancel"
                >
                  {cancelLabel}
                </button>
                <button
                  onClick={() => { onConfirm?.(); onClose?.(); }}
                  className={`flex-1 h-11 rounded-2xl text-white text-sm font-black transition-colors ${confirmColor}`}
                  data-testid="confirm-ok"
                >
                  {confirmLabel}
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
