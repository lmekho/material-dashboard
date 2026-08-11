import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import ModelCard from "@/components/ModelCard";
import StreakCard from "@/components/StreakCard";
import { Trophy, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { useT } from "@/lib/i18n";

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
  const { t } = useT();
  const [filter, setFilter] = useState("for_you");
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");        // search input value (bound to text field)
  const [qDebounced, setQDebounced] = useState(""); // debounced value sent to backend

  // Debounce the search query so we don't fire a request on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (filter) params.set("filter", filter);
    if (qDebounced) params.set("q", qDebounced);
    // When actively searching, allow offline models so results aren't empty
    if (qDebounced) params.set("include_offline", "true");
    api.get(`/models?${params.toString()}`).then((r) => setModels(r.data)).finally(() => setLoading(false));
  }, [filter, qDebounced]);

  const refreshList = useCallback(() => {
    const params = new URLSearchParams();
    if (filter) params.set("filter", filter);
    if (qDebounced) params.set("q", qDebounced);
    if (qDebounced) params.set("include_offline", "true");
    api.get(`/models?${params.toString()}`).then((r) => setModels(r.data)).catch(() => {});
  }, [filter, qDebounced]);

  useAppWebSocket((event) => {
    if (!event) return;
    if (event.type === "live_started" || event.type === "live_ended" || event.type === "busy_state" || event.type === "presence") {
      refreshList();
    }
  });

  return (
    <div className="pb-24">
      {/* Search + Filter pills */}
      <div className="sticky top-[64px] z-20 bg-[#050507]/80 backdrop-blur-xl py-3 border-b border-white/[0.05]">
        <div className="px-4 pb-3">
          <div className="relative">
            <MagnifyingGlass size={16} weight="bold" className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 pointer-events-none" />
            <input
              data-testid="discover-search-input"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("discover.search", "Search models by name…")}
              className="w-full h-10 pl-9 pr-9 rounded-full bg-white/5 border border-white/10 text-white placeholder:text-white/40 text-sm outline-none focus:border-[#FF2A9D]/60 focus:bg-white/10 transition-colors"
            />
            {q && (
              <button
                data-testid="discover-search-clear"
                onClick={() => setQ("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 grid place-items-center"
                aria-label="Clear search"
              ><X size={12} weight="bold" /></button>
            )}
          </div>
        </div>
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
        <div className="col-span-2">
          <StreakCard />
        </div>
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
