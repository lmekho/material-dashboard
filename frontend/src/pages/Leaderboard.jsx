import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { Trophy, Crown, Coin, ArrowLeft, Users, Sparkle } from "@phosphor-icons/react";

const PERIODS = [
  { key: "daily", label: "Today" },
  { key: "weekly", label: "This week" },
  { key: "monthly", label: "This month" },
  { key: "all", label: "All time" },
];

export default function Leaderboard() {
  const nav = useNavigate();
  const [period, setPeriod] = useState("weekly");
  const [tab, setTab] = useState("models");
  const [models, setModels] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api.get(`/leaderboard/models?period=${period}`),
      api.get(`/leaderboard/users?period=${period}`),
    ]).then(([m, u]) => {
      setModels(m.data.leaders || []);
      setUsers(u.data.leaders || []);
    }).finally(() => setLoading(false));
  }, [period]);

  const currentList = tab === "models" ? models : users;

  const medal = (i) => (i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `#${i + 1}`);

  return (
    <div className="pb-24 min-h-screen">
      <div className="glass sticky top-0 z-10 flex items-center gap-3 px-4 py-3">
        <button
          data-testid="lb-back"
          onClick={() => nav(-1)}
          className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10"
        >
          <ArrowLeft size={20} className="text-white" />
        </button>
        <div className="flex-1">
          <p className="font-display font-black text-white text-lg flex items-center gap-1.5">
            <Trophy size={20} weight="fill" className="text-[#F59E0B]" /> Leaderboard
          </p>
          <p className="text-white/50 text-xs">Top earners & top spenders</p>
        </div>
      </div>

      {/* Period picker */}
      <div className="flex gap-2 overflow-x-auto px-4 py-3 no-scrollbar">
        {PERIODS.map((p) => (
          <button
            key={p.key}
            data-testid={`lb-period-${p.key}`}
            onClick={() => setPeriod(p.key)}
            className={`h-9 px-4 rounded-full text-xs font-bold shrink-0 ${
              period === p.key ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"
            }`}
          >{p.label}</button>
        ))}
      </div>

      {/* Tabs */}
      <div className="px-4 flex gap-3 border-b border-white/10">
        <button
          data-testid="lb-tab-models"
          onClick={() => setTab("models")}
          className={`px-3 pb-2 font-bold text-sm flex items-center gap-1.5 ${
            tab === "models" ? "text-white border-b-2 border-[#FF2A9D]" : "text-white/50"
          }`}
        >
          <Crown size={14} weight="fill" /> Top Models
        </button>
        <button
          data-testid="lb-tab-users"
          onClick={() => setTab("users")}
          className={`px-3 pb-2 font-bold text-sm flex items-center gap-1.5 ${
            tab === "users" ? "text-white border-b-2 border-[#FF2A9D]" : "text-white/50"
          }`}
        >
          <Users size={14} weight="fill" /> Top Fans
        </button>
      </div>

      {loading && <div className="text-center py-10 text-white/50">Loading…</div>}

      {!loading && currentList.length === 0 && (
        <div className="text-center py-16 px-6">
          <Sparkle size={48} weight="duotone" className="mx-auto text-white/20" />
          <p className="text-white/60 mt-3 font-semibold">No activity in this window yet</p>
          <p className="text-white/40 text-xs mt-1">Try a wider time range.</p>
        </div>
      )}

      <div className="px-3 pt-3 space-y-2">
        {currentList.map((row, i) => (
          <motion.div
            key={row.id}
            data-testid={`lb-row-${row.id}`}
            initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }}
            onClick={() => tab === "models" ? nav(`/app/model/${row.id}`) : null}
            className={`flex items-center gap-3 px-3 py-3 rounded-2xl ${
              i < 3
                ? "bg-gradient-to-r from-[#F59E0B]/25 to-transparent border border-[#F59E0B]/40"
                : "bg-[#121217] border border-white/[0.06]"
            } ${tab === "models" ? "cursor-pointer active:scale-[0.99] transition-transform" : ""}`}
          >
            <span className="w-8 text-center font-black text-lg">{medal(i)}</span>
            <img
              src={row.photo_url || row.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${row.id}`}
              alt=""
              className="w-12 h-12 rounded-full object-cover ring-2 ring-white/10"
            />
            <div className="flex-1 min-w-0">
              <p className="font-bold text-white truncate">{row.name || row.display_name || "Anonymous"}</p>
              <div className="flex items-center gap-1 text-[11px] text-white/50">
                {row.country_code && <img src={`https://flagcdn.com/w20/${row.country_code}.png`} alt="" className="w-3 h-2" />}
                <span>{row.country || "—"}</span>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono font-black text-[#F59E0B] text-lg">
                {(row.coins || row.coins_spent || 0).toLocaleString()}
              </p>
              <p className="text-[10px] text-white/50">{tab === "models" ? "coins earned" : "coins spent"}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
