import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarCheck, X } from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "@/context/AuthContext";
import StreakCard from "@/components/StreakCard";
import { api } from "@/lib/api";

/**
 * Top bar shown on every user-facing tab. The calendar 🗓 button opens
 * the Daily Streak sheet. When the current-day reward is unclaimed the
 * button gets a gold pulse (`.streak-glow`) to invite the tap.
 */
export default function TopBar() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [streakOpen, setStreakOpen] = useState(false);
  const [unclaimed, setUnclaimed] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const fetchStreak = () =>
      api.get("/me/streak").then((r) => { if (!cancelled) setUnclaimed(!r.data.claimed_today); }).catch(() => {});
    fetchStreak();
    // Re-check every 5 min so the glow appears if the user leaves the tab
    // open through midnight.
    const t = setInterval(fetchStreak, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(t); };
  }, [user]);

  if (!user) return null;
  return (
    <>
      <header
        data-testid="top-bar"
        className="sticky top-0 z-30 glass px-4 py-3 flex items-center justify-between"
      >
        <button
          data-testid="top-bar-avatar"
          onClick={() => nav("/app/profile")}
          className="rounded-full overflow-visible"
        >
          {user.active_cosmetics?.frame?.asset_key ? (
            <span className={`avatar-frame frame-${user.active_cosmetics.frame.asset_key} inline-block`} style={{ width: 40, height: 40 }}>
              <img
                src={user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.email}`}
                alt={user.display_name}
                className="rounded-full object-cover"
                style={{ width: 40, height: 40 }}
              />
            </span>
          ) : (
            <img
              src={user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user.email}`}
              alt={user.display_name}
              className="w-10 h-10 rounded-full ring-2 ring-white/20 object-cover"
            />
          )}
        </button>

        <button
          data-testid="top-bar-coins"
          onClick={() => nav("/app/wallet")}
          className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-black/40 border border-white/10 hover:border-[#FF2A9D]/50 transition-colors"
        >
          <span className="font-mono font-bold text-white">{user.coins ?? 0}</span>
          <span className="w-5 h-5 rounded-full coin-gradient inline-block" />
        </button>

        <button
          data-testid="top-bar-daily"
          onClick={() => { setStreakOpen(true); setUnclaimed(false); }}
          className={`w-10 h-10 grid place-items-center rounded-full border transition-colors ${
            unclaimed
              ? "bg-[#F59E0B]/15 border-[#F59E0B]/60 text-[#F59E0B] streak-glow"
              : "bg-black/40 border-white/10 text-white/70 hover:border-[#F59E0B]/50 hover:text-[#F59E0B]"
          }`}
          title={unclaimed ? "🔥 Claim today's coins!" : "Daily streak"}
        >
          <CalendarCheck size={22} weight="duotone" />
        </button>
      </header>

      {/* Daily-streak sheet — appears from the top-right, dismissable by
          tapping the backdrop or the close button. Uses the shared
          StreakCard so we don't duplicate the reward logic. */}
      <AnimatePresence>
        {streakOpen && (
          <motion.div
            data-testid="daily-streak-sheet"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm grid place-items-start p-4 pt-16"
            onClick={() => setStreakOpen(false)}
          >
            <motion.div
              initial={{ y: -20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -20, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[440px] mx-auto rounded-3xl bg-[#0f0f16] border border-white/[0.08] p-4 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-2">
                <p className="text-white font-black text-base">🔥 Daily streak</p>
                <button
                  data-testid="daily-streak-close"
                  onClick={() => setStreakOpen(false)}
                  className="w-8 h-8 grid place-items-center rounded-full bg-white/5 hover:bg-white/10 text-white/70"
                >
                  <X size={16} weight="bold" />
                </button>
              </div>
              <StreakCard />
              <p className="text-white/40 text-[11px] mt-3 text-center">
                Come back every day to keep the streak alive and claim bigger coin rewards.
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
