import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Coin, Lightning } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { toast } from "sonner";

/**
 * Compact top-up drawer for coin purchases inside live rooms, multi-beam
 * rooms and private calls. Shows the same Stripe packages as the Wallet
 * page but stays overlay-style so the user doesn't lose their room.
 * Opens Stripe checkout in a new tab.
 */
export default function QuickTopUp({ open, onClose }) {
  const [pkgs, setPkgs] = useState([]);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!open) return;
    api.get("/wallet/packages").then((r) => setPkgs(r.data || [])).catch(() => {});
  }, [open]);

  const checkout = async (p) => {
    setBusy(p.id);
    try {
      const { data } = await api.post("/wallet/stripe/checkout", { package_id: p.id });
      window.open(data.url, "_blank", "noopener");
      toast.success("Complete payment in the new tab — coins arrive instantly");
    } catch (e) { toast.error(e.response?.data?.detail || "Checkout failed"); }
    finally { setBusy(null); }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm"
            data-testid="quick-topup-backdrop"
          />
          <motion.div
            initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 300, damping: 26 }}
            data-testid="quick-topup-sheet"
            className="fixed inset-x-0 bottom-0 z-[120] max-w-md mx-auto rounded-t-3xl bg-[#121217] border-t border-white/[0.08] p-4 pb-8 space-y-3"
          >
            <div className="flex items-center gap-2">
              <Lightning size={20} weight="fill" className="text-[#F59E0B]" />
              <p className="font-black text-white flex-1">Quick top-up</p>
              <button
                data-testid="quick-topup-close"
                onClick={onClose}
                className="w-8 h-8 grid place-items-center rounded-full bg-white/5 text-white/70"
              >
                <X size={14} weight="bold" />
              </button>
            </div>
            <p className="text-white/50 text-[11px]">Payment opens in a new tab — keep this window open so your session stays alive.</p>

            <div className="grid grid-cols-2 gap-2">
              {pkgs.map((p) => (
                <button
                  key={p.id}
                  data-testid={`quick-topup-${p.id}`}
                  disabled={busy === p.id}
                  onClick={() => checkout(p)}
                  className="rounded-2xl bg-black/40 border border-white/10 p-3 text-left hover:border-[#F59E0B]/60 disabled:opacity-50"
                >
                  <div className="text-white font-black text-lg inline-flex items-center gap-1">
                    <Coin size={14} weight="fill" className="text-[#F59E0B]" />
                    {p.coins}
                  </div>
                  <div className="text-white/50 text-[10px] uppercase tracking-widest font-bold">${(p.price_cents / 100).toFixed(2)}</div>
                </button>
              ))}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
