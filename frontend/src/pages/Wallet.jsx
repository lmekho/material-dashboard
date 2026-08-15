import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { Coin, Sparkle } from "@phosphor-icons/react";
import { useSearchParams } from "react-router-dom";
import { useT } from "@/lib/i18n";

export default function Wallet() {
  const [packages, setPackages] = useState([]);
  const { user, refreshWallet } = useAuth();
  const [busy, setBusy] = useState(null);
  const [params] = useSearchParams();
  const { t } = useT();

  useEffect(() => {
    api.get("/wallet/packages").then((r) => setPackages(r.data));
    if (params.get("success")) {
      toast.success("Top-up successful!");
      // The Stripe webhook is what actually credits the coins — poll for up
      // to 15s after redirect so the balance updates as soon as it lands.
      let tries = 0;
      const poll = setInterval(() => {
        refreshWallet();
        if (++tries >= 8) clearInterval(poll);
      }, 2000);
      refreshWallet();
      return () => clearInterval(poll);
    } else if (params.get("canceled")) {
      toast.error("Payment canceled");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buyStripe = async (pkg) => {
    setBusy(pkg.id);
    try {
      const { data } = await api.post("/wallet/stripe/checkout", { package_id: pkg.id });
      window.location.href = data.url;
    } catch (e) {
      toast.error(e.response?.data?.detail || "Stripe checkout failed");
      setBusy(null);
    }
  };

  return (
    <div className="pb-24 px-4 pt-4">
      <div className="rounded-3xl overflow-hidden relative p-6 mb-6" style={{ background: "linear-gradient(135deg, #1a1a22 0%, #2d1a3a 100%)" }}>
        <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-[#F59E0B]/30 blur-3xl" />
        <p className="text-white/60 text-xs uppercase tracking-widest font-bold">{t("wallet.balance", "Your Balance")}</p>
        <div className="flex items-center gap-3 mt-2">
          <div className="w-14 h-14 rounded-full coin-gradient grid place-items-center">
            <Coin size={30} weight="fill" className="text-white" />
          </div>
          <p data-testid="wallet-balance" className="font-mono font-black text-white text-5xl">{user?.coins ?? 0}</p>
        </div>
        <p className="text-white/50 text-sm mt-3">120 coins = 1 minute of video call</p>
      </div>

      <h2 className="font-display text-xl font-bold text-white mb-3 flex items-center gap-2">
        <Sparkle size={20} weight="duotone" className="text-[#FF2A9D]" />
        {t("wallet.buy_coins", "Top up coins")}
      </h2>

      <div className="grid grid-cols-2 gap-3">
        {packages.map((p, i) => (
          <motion.div
            key={p.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            data-testid={`pkg-${p.id}`}
            className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 hover:border-[#FF2A9D]/50 transition-colors"
          >
            <p className="font-mono font-black text-white text-3xl">{p.coins}</p>
            {p.bonus > 0 && (
              <p className="text-[#00E676] text-xs font-bold">+{p.bonus} bonus 🎁</p>
            )}
            <p className="text-white/50 text-xs mt-1">coins</p>
            <p className="text-white font-bold text-lg mt-3">${p.price_usd}</p>
            <div className="mt-3">
              <button
                data-testid={`buy-stripe-${p.id}`}
                onClick={() => buyStripe(p)}
                disabled={busy === p.id}
                className="w-full h-10 rounded-full brand-gradient text-white text-xs font-black active:scale-95 disabled:opacity-50 shadow-lg"
              >
                {busy === p.id ? "…" : "Pay with Stripe"}
              </button>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
