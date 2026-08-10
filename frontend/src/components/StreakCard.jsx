import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Coin, Fire } from "@phosphor-icons/react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { motion, AnimatePresence } from "framer-motion";

/**
 * Compact 7-day streak card. Tapping "Claim" awards the day's coin bonus
 * (10 → 20 → 35 → 50 → 80 → 120 → 200, resets on day 8) and updates the
 * user's coin balance. Auto-hides when already claimed today.
 */
export default function StreakCard({ compact = false }) {
  const { refreshWallet } = useAuth();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pop, setPop] = useState(null);

  const load = async () => {
    try { const { data } = await api.get("/me/streak"); setData(data); } catch {}
  };
  useEffect(() => { load(); }, []);

  const claim = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post("/me/streak/claim");
      setPop({ reward: data.reward, streak: data.streak_len });
      setTimeout(() => setPop(null), 2400);
      toast.success(`+${data.reward} 🪙 · Day ${data.streak_len} streak!`);
      refreshWallet?.();
      await load();
    } catch (e) { toast.error(e?.response?.data?.detail || "Claim failed"); }
    finally { setBusy(false); }
  };

  if (!data) return null;
  const week = data.week || [];
  const currentIdx = data.claimed_today ? (data.streak_len - 1) % 7 : (data.streak_len % 7);

  return (
    <div data-testid="streak-card" className={`rounded-2xl border ${data.claimed_today ? "border-white/10 bg-white/[0.03]" : "border-[#F59E0B]/40 bg-gradient-to-br from-[#F59E0B]/10 via-[#FF2A9D]/10 to-transparent"} p-3`}>
      <div className="flex items-center gap-2 mb-2">
        <Fire size={18} weight="fill" className="text-[#F59E0B]" />
        <span className="font-black text-white text-sm">Daily Streak · {data.streak_len} 🔥</span>
        {!data.claimed_today && (
          <button
            data-testid="streak-claim"
            disabled={busy}
            onClick={claim}
            className="ml-auto h-8 px-3 rounded-full brand-gradient text-white text-[11px] font-black inline-flex items-center gap-1 disabled:opacity-50"
          >
            <Coin size={12} weight="fill" /> Claim +{data.today_reward}
          </button>
        )}
        {data.claimed_today && (
          <span className="ml-auto text-[10px] font-black text-[#00E676] uppercase">Claimed ✓</span>
        )}
      </div>
      {!compact && (
        <div className="flex gap-1">
          {week.map((coins, i) => {
            const isPast = i < currentIdx;
            const isToday = i === currentIdx;
            return (
              <div key={i} className={`flex-1 rounded-lg py-1 text-center border ${isPast ? "bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]" : isToday ? "bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#F59E0B] ring-1 ring-[#F59E0B]/60" : "bg-white/[0.04] border-white/10 text-white/40"}`}>
                <p className="text-[8px] font-black uppercase">D{i + 1}</p>
                <p className="text-[10px] font-mono font-black">{coins}</p>
              </div>
            );
          })}
        </div>
      )}
      <AnimatePresence>
        {pop && (
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1.5, opacity: 1 }}
            exit={{ scale: 2, opacity: 0 }}
            className="fixed inset-0 grid place-items-center pointer-events-none z-50"
          >
            <div className="rounded-2xl brand-gradient px-8 py-4 shadow-2xl text-center">
              <p className="text-white font-black text-3xl">+{pop.reward} 🪙</p>
              <p className="text-white/80 text-sm font-bold">Day {pop.streak} · 🔥 keep going!</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
