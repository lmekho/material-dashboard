import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { Broadcast, VideoCamera, Lock } from "@phosphor-icons/react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { useT } from "@/lib/i18n";

export default function Live() {
  const [models, setModels] = useState([]);
  const [mbRooms, setMbRooms] = useState([]);
  const nav = useNavigate();
  const { refreshWallet } = useAuth();
  const { t } = useT();

  const load = useCallback(() => {
    api.get("/live/sessions").then((r) => setModels(r.data)).catch(() => {});
    api.get("/multi_beam/rooms").then((r) => setMbRooms(r.data || [])).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  // Real-time refresh: any model going live/offline updates this list without a manual refresh
  useAppWebSocket((event) => {
    if (!event) return;
    if (
      event.type === "live_started" ||
      event.type === "live_ended" ||
      event.type === "busy_state" ||
      event.type === "presence" ||
      event.type?.startsWith("mb_")
    ) {
      load();
    }
  });

  // Re-poll every 15s so occupancy/viewer counts on the Multi-beam cards stay fresh
  // even when we don't get an explicit WS event.
  useEffect(() => {
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const requestPrivate = async (modelId) => {
    try {
      const { data } = await api.post(`/live/${modelId}/private_request`);
      await refreshWallet();
      toast.success("Private show requested 🔒 — connecting…");
      nav(`/app/call/${data.id}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not start private show");
    }
  };

  return (
    <div className="pb-24">
      <div className="px-4 pt-4 pb-3">
        <h1 className="font-display text-3xl font-black text-white">{t("live.title", "Live Now")}</h1>
        <p className="text-white/60 text-sm">Join a broadcast or take a model private</p>
      </div>

      {/* Multi-beam rooms — always at the top */}
      <div className="grid grid-cols-2 gap-3 px-3 mb-3">
        {mbRooms.map((r) => {
          const adminSlot = (r.slots || []).find((x) => x.kind === "admin");
          const modelsOnStage = (r.slots || []).filter((x) => x.kind === "model");
          return (
            <button
              key={r.id}
              data-testid={`mb-card-${r.id}`}
              onClick={() => nav(`/app/multi_beam/${r.id}`)}
              className="relative rounded-2xl overflow-hidden aspect-[3/4] bg-gradient-to-br from-[#FF2A9D]/25 via-[#7A1FA2]/20 to-[#0b0b12] border border-[#FF2A9D]/40 text-left"
            >
              {adminSlot?.occupant?.avatar_url && (
                <img
                  src={adminSlot.occupant.avatar_url}
                  alt=""
                  className="absolute inset-0 w-full h-full object-cover opacity-50"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
              <div className="absolute top-2 left-2 flex items-center gap-1 bg-[#FF2A9D] text-white text-[10px] font-black px-2 py-0.5 rounded-full">
                MULTI-BEAM
              </div>
              <div className="absolute top-2 right-2 flex items-center gap-1 bg-black/60 backdrop-blur-sm text-white/90 text-[10px] font-bold px-2 py-0.5 rounded-full">
                👥 {r.viewer_count || 0}
              </div>
              {adminSlot?.occupant && (
                <div className="absolute inset-x-3 top-9 flex items-center gap-2 bg-black/50 backdrop-blur-sm rounded-full py-1 px-2">
                  <img
                    src={adminSlot.occupant.avatar_url}
                    alt=""
                    className="w-6 h-6 rounded-full object-cover border-2 border-[#F59E0B]"
                  />
                  <span className="text-[10px] font-black text-[#F59E0B] truncate">Hosted by {adminSlot.occupant.display_name}</span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 p-3">
                <p className="font-display font-black text-white text-lg leading-tight">{r.name}</p>
                <p className="text-white/80 text-xs mt-0.5">
                  {modelsOnStage.length}/6 on stage · Tap to join
                </p>
              </div>
              {/* Model preview strip — live avatars when someone's on stage */}
              <div className="absolute inset-x-3 bottom-14 grid grid-cols-6 gap-1">
                {Array.from({ length: 6 }).map((_, i) => {
                  const s = modelsOnStage.find((x) => x.slot_index === i);
                  return (
                    <div
                      key={i}
                      className={`aspect-square rounded-md overflow-hidden ${s ? "border border-[#FF2A9D]" : "bg-white/[0.05] border border-white/10"}`}
                    >
                      {s?.occupant?.photo_url ? (
                        <img src={s.occupant.photo_url} alt="" className="w-full h-full object-cover" />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3 px-3">
        {models.map((m, i) => (
          <motion.div
            key={m.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04 }}
            data-testid={`live-card-${m.id}`}
            className="relative rounded-2xl overflow-hidden aspect-[3/4] bg-[#121217] border border-white/[0.05]"
          >
            <img src={m.photo_url} alt={m.name} className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
            <div className="absolute top-2 left-2 px-2 py-1 rounded-full bg-[#FF2A9D] flex items-center gap-1">
              <Broadcast size={12} weight="fill" className="text-white" />
              <span className="text-[10px] font-black text-white uppercase">Live</span>
            </div>
            <div className="absolute bottom-3 left-3 right-3">
              <p className="font-display font-bold text-white">{m.name}</p>
              {m.live_title ? (
                <p data-testid={`live-title-${m.id}`} className="text-white text-xs font-bold italic truncate mt-0.5">🎬 {m.live_title}</p>
              ) : (
                <p className="text-white/70 text-xs">{m.country}</p>
              )}
              <div className="mt-2 flex gap-2">
                <button
                  data-testid={`live-join-${m.id}`}
                  onClick={() => nav(`/app/live/${m.id}`)}
                  className="flex-1 h-9 rounded-full brand-gradient text-white text-xs font-bold flex items-center justify-center gap-1 shadow-lg"
                >
                  <VideoCamera size={14} weight="fill" /> {m.live_entry_price === 0 ? "FREE" : `${m.live_entry_price ?? 100} 🪙 Enter`}
                </button>
                <button
                  data-testid={`live-private-${m.id}`}
                  onClick={() => requestPrivate(m.id)}
                  className="h-9 px-3 rounded-full bg-white/10 border border-white/20 text-white text-xs font-bold flex items-center gap-1"
                >
                  <Lock size={14} weight="fill" /> {m.private_price_per_min}/min
                </button>
              </div>
            </div>
          </motion.div>
        ))}
        {models.length === 0 && (
          <p className="col-span-2 text-center text-white/50 py-10">No live sessions right now.</p>
        )}
      </div>
    </div>
  );
}
