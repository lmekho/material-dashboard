import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Users, Coin, Broadcast, Gift, Clock, TrendUp } from "@phosphor-icons/react";

/**
 * Analytics tab inside the Admin Panel — last 7 days snapshot.
 *  • Top spending users
 *  • Top earning models (incl. payout owed at 50%)
 *  • Coin + gift + call totals
 */
export default function AdminAnalytics() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get("/admin/analytics").then((r) => setData(r.data)).finally(() => setLoading(false));
  }, []);

  if (loading || !data) return <p className="text-white/60 p-6 text-center">Loading analytics…</p>;
  const t = data.totals || {};
  const minutes = Math.floor((t.call_seconds_7d || 0) / 60);

  return (
    <div className="space-y-6" data-testid="admin-analytics">
      {/* KPI grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi icon={Users} label="Active users (7d)" value={t.active_users_7d} accent="#00E676" />
        <Kpi icon={TrendUp} label="Total users" value={t.users} accent="#38BDF8" />
        <Kpi icon={Broadcast} label="Total models" value={t.models} accent="#A855F7" />
        <Kpi icon={Gift} label="Gifts (7d)" value={t.gifts_7d} accent="#FF2A9D" />
        <Kpi icon={Coin} label="Coins gifted (7d)" value={t.coins_gifted_7d} accent="#F59E0B" />
        <Kpi icon={Coin} label="Coins billed (7d)" value={t.coins_billed_7d} accent="#FFD700" />
        <Kpi icon={Clock} label="Call minutes (7d)" value={minutes} accent="#7C3AED" />
        <Kpi icon={Broadcast} label="Calls (7d)" value={t.calls_7d} accent="#EC4899" />
      </div>

      {/* Top spenders */}
      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
        <h3 className="font-black text-white mb-3 flex items-center gap-2"><Coin size={18} weight="fill" className="text-[#F59E0B]" /> Top Spenders · 7d</h3>
        {data.top_spenders?.length === 0 ? (
          <p className="text-white/40 text-sm">No gifts yet in the past 7 days.</p>
        ) : (
          <div className="space-y-1.5">
            {data.top_spenders.map((u, i) => (
              <div key={u.id} data-testid={`admin-analytics-spender-${u.id}`} className="flex items-center gap-3 py-1.5 border-b border-white/[0.04] last:border-b-0">
                <span className="w-5 text-white/40 font-mono">{i + 1}.</span>
                <img src={u.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${u.id}`} alt="" className="w-8 h-8 rounded-full object-cover" />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-white truncate">{u.display_name}</p>
                  <p className="text-[10px] text-white/40 truncate">{u.email}</p>
                </div>
                <span className="font-mono font-black text-[#F59E0B]">{u.coins_spent_7d.toLocaleString()} 🪙</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top earning models */}
      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
        <h3 className="font-black text-white mb-3 flex items-center gap-2"><Broadcast size={18} weight="fill" className="text-[#FF2A9D]" /> Top Earning Models · 7d</h3>
        {data.top_models?.length === 0 ? (
          <p className="text-white/40 text-sm">No earnings yet in the past 7 days.</p>
        ) : (
          <div className="space-y-1.5">
            {data.top_models.map((m, i) => (
              <div key={m.id} data-testid={`admin-analytics-model-${m.id}`} className="flex items-center gap-3 py-1.5 border-b border-white/[0.04] last:border-b-0">
                <span className="w-5 text-white/40 font-mono">{i + 1}.</span>
                <img src={m.photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${m.id}`} alt="" className="w-8 h-8 rounded-full object-cover" />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-white truncate">{m.name}</p>
                  <p className="text-[10px] text-white/40 uppercase">{m.country_code || "??"}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono font-black text-[#FF2A9D] text-sm">{m.coins_earned_7d.toLocaleString()} 🪙</p>
                  <p className="text-[10px] text-white/40 font-mono">payout: {m.payout_owed_7d.toLocaleString()}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, accent }) {
  return (
    <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-3">
      <div className="flex items-center gap-2 mb-1">
        <Icon size={14} weight="fill" style={{ color: accent }} />
        <p className="text-[10px] uppercase tracking-wider text-white/50 truncate">{label}</p>
      </div>
      <p className="text-2xl font-black font-mono" style={{ color: accent }}>{(value ?? 0).toLocaleString()}</p>
    </div>
  );
}
