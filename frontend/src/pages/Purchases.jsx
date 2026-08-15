import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, Coin, Receipt, CheckCircle } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";

/**
 * Purchase history page (Me tab → "Purchase history").
 * Msg 1085 — lists every completed coin-package top-up so users can review
 * their receipts. Data comes from GET /api/wallet/purchases (transactions
 * where type=topup).
 */
export default function Purchases() {
  const nav = useNavigate();
  const { t } = useT();
  const [rows, setRows] = useState(null);

  useEffect(() => {
    api
      .get("/wallet/purchases")
      .then((r) => setRows(r.data || []))
      .catch(() => setRows([]));
  }, []);

  const totalCoins = (rows || []).reduce((s, r) => s + (r.coins || 0), 0);
  const totalUsd = (rows || []).reduce((s, r) => s + (r.amount_usd || 0), 0);

  return (
    <div className="pb-24 px-4 pt-4 min-h-screen bg-[#050507]">
      <header className="flex items-center gap-2 mb-4">
        <button
          data-testid="purchases-back"
          onClick={() => nav("/app/me")}
          className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10"
          aria-label="Back"
        >
          <ArrowLeft size={20} className="text-white" />
        </button>
        <h1 className="text-white font-black text-xl">
          {t("purchases.title", "Purchase history")}
        </h1>
      </header>

      {/* Summary hero */}
      <div
        className="rounded-3xl overflow-hidden relative p-5 mb-4"
        style={{ background: "linear-gradient(135deg, #1a1a22 0%, #2d1a3a 100%)" }}
      >
        <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full bg-[#F59E0B]/25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="w-12 h-12 rounded-2xl bg-[#F59E0B]/20 grid place-items-center">
            <Receipt size={22} weight="fill" className="text-[#F59E0B]" />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-white/60 text-[11px] uppercase tracking-widest font-bold">
              {t("purchases.total", "Total spent")}
            </p>
            <p
              data-testid="purchases-total-usd"
              className="text-white font-black text-2xl tabular-nums"
            >
              ${totalUsd.toFixed(2)}
            </p>
            <p className="text-white/50 text-xs inline-flex items-center gap-1 mt-0.5">
              <Coin size={12} weight="fill" className="text-[#F59E0B]" />
              <span data-testid="purchases-total-coins">
                {totalCoins.toLocaleString()} {t("purchases.coins_added", "coins added")}
              </span>
            </p>
          </div>
        </div>
      </div>

      {rows === null && (
        <div className="text-white/40 text-center py-12 text-sm">
          {t("common.loading", "Loading…")}
        </div>
      )}
      {rows !== null && rows.length === 0 && (
        <div className="text-white/40 text-center py-12 text-sm" data-testid="purchases-empty">
          {t("purchases.empty", "No purchases yet — hit “Top up coins” to get started.")}
        </div>
      )}

      <ul className="space-y-2" data-testid="purchases-list">
        {(rows || []).map((r, i) => (
          <motion.li
            key={r.id || i}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.03 }}
            className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 flex items-center gap-3"
          >
            <span className="w-11 h-11 rounded-full bg-[#00E676]/12 grid place-items-center">
              <CheckCircle size={20} weight="fill" className="text-[#00E676]" />
            </span>
            <div className="flex-1 min-w-0">
              <p className="text-white font-black text-sm">
                +{(r.coins || 0).toLocaleString()} {t("purchases.coins", "coins")}
              </p>
              <p className="text-white/50 text-[11px]">
                {r.created_at ? new Date(r.created_at).toLocaleString() : ""}
                {r.provider ? ` · ${r.provider}` : ""}
              </p>
            </div>
            <span className="text-white/90 font-black text-sm tabular-nums">
              ${(r.amount_usd || 0).toFixed(2)}
            </span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}
