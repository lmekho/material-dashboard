import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import ModelCard from "@/components/ModelCard";
import { Trophy } from "@phosphor-icons/react";
import { useAppWebSocket } from "@/lib/useAppWebSocket";

const FILTERS = [
  { id: "for_you", label: "For You" },
  { id: "new", label: "New" },
  { id: "English", label: "English" },
  { id: "Turkish", label: "Turkish" },
  { id: "Arabic", label: "Arabic" },
  { id: "Russian", label: "Russian" },
  { id: "Portuguese", label: "Portuguese" },
];

export default function Discover() {
  const nav = useNavigate();
  const [filter, setFilter] = useState("for_you");
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.get(`/models?filter=${filter}`).then((r) => setModels(r.data)).finally(() => setLoading(false));
  }, [filter]);

  const refreshList = useCallback(() => {
    api.get(`/models?filter=${filter}`).then((r) => setModels(r.data)).catch(() => {});
  }, [filter]);

  useAppWebSocket((event) => {
    if (!event) return;
    if (event.type === "live_started" || event.type === "live_ended" || event.type === "busy_state" || event.type === "presence") {
      refreshList();
    }
  });

  return (
    <div className="pb-24">
      {/* Filter pills */}
      <div className="sticky top-[64px] z-20 bg-[#050507]/80 backdrop-blur-xl py-3 border-b border-white/[0.05]">
        <div className="flex gap-2 px-4 overflow-x-auto no-scrollbar">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              data-testid={`filter-${f.id}`}
              onClick={() => setFilter(f.id)}
              className={`shrink-0 h-9 px-4 rounded-full font-semibold text-sm transition-all ${
                filter === f.id
                  ? "bg-white text-black"
                  : "bg-transparent border border-white/10 text-white/60 hover:text-white"
              }`}
            >
              {f.id === "for_you" ? (
                <span className="text-brand-gradient font-bold">{f.label}</span>
              ) : (
                f.label
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="px-3 pt-4 grid grid-cols-2 gap-3">
        <button
          data-testid="discover-leaderboard-tile"
          onClick={() => nav("/app/leaderboard")}
          className="col-span-2 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#F59E0B]/25 via-[#FF2A9D]/20 to-[#7C3AED]/25 border border-[#F59E0B]/40 p-4 active:scale-[0.99] transition-transform"
        >
          <Trophy size={28} weight="fill" className="text-[#F59E0B]" />
          <div className="flex-1 text-left">
            <p className="font-display font-black text-white">Weekly Leaderboard</p>
            <p className="text-white/60 text-xs">Top-earning models & top-spending fans</p>
          </div>
          <span className="text-white/60">›</span>
        </button>
        {loading && [...Array(6)].map((_, i) => (
          <div key={i} className="aspect-[3/4] rounded-2xl bg-[#121217] animate-pulse" />
        ))}
        {!loading && models.map((m, i) => <ModelCard key={m.id} model={m} idx={i} />)}
        {!loading && models.length === 0 && (
          <p className="col-span-2 text-center text-white/50 py-10">No models in this filter yet.</p>
        )}
      </div>
    </div>
  );
}
