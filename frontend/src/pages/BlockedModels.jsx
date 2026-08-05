import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API } from "@/lib/api";
import { toast } from "sonner";
import { CaretLeft, ShieldCheck } from "@phosphor-icons/react";

export default function BlockedModels() {
  const nav = useNavigate();
  const [items, setItems] = useState(null);

  const load = async () => {
    try {
      const { data } = await api.get("/me/blocks");
      setItems(data || []);
    } catch (e) {
      toast.error("Could not load blocked models");
      setItems([]);
    }
  };
  useEffect(() => { load(); }, []);

  const unblock = async (id) => {
    try {
      await api.delete(`/me/block/${id}`);
      setItems((s) => (s || []).filter((x) => x.model_id !== id));
      toast.success("Unblocked");
    } catch (e) {
      toast.error("Failed to unblock");
    }
  };

  const photoOf = (m) => m?.photo_url?.startsWith("/api/")
    ? `${API.replace(/\/api$/, "")}${m.photo_url}`
    : m?.photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${m?.id || "x"}`;

  return (
    <div className="pb-24 pt-3 px-4">
      <div className="flex items-center gap-2 mb-4">
        <button data-testid="blocked-back" onClick={() => nav(-1)} className="w-9 h-9 rounded-full grid place-items-center bg-white/5">
          <CaretLeft weight="bold" size={18} className="text-white" />
        </button>
        <h1 className="font-display text-2xl font-black text-white">Blocked models</h1>
      </div>

      {items === null && (
        <div className="grid place-items-center h-40 text-white/50">Loading…</div>
      )}
      {items && items.length === 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#121217] p-6 text-center">
          <ShieldCheck size={32} weight="duotone" className="text-[#00E676] mx-auto mb-2" />
          <p className="text-white/70">You haven't blocked anyone. Nice!</p>
          <p className="text-white/40 text-xs mt-1">Blocked models can't call you or see your messages.</p>
        </div>
      )}

      {items && items.length > 0 && (
        <div className="grid grid-cols-1 gap-2">
          {items.map((it) => (
            <div
              key={it.model_id}
              data-testid={`blocked-row-${it.model_id}`}
              className="flex items-center gap-3 p-3 rounded-2xl bg-[#121217] border border-white/[0.06]"
            >
              <img src={photoOf(it.model)} alt="" className="w-12 h-12 rounded-full object-cover ring-2 ring-red-500/20" />
              <div className="flex-1 min-w-0">
                <div className="text-white font-semibold truncate">{it.model?.display_name || "Model"}</div>
                <div className="text-white/40 text-xs">Blocked {new Date(it.blocked_at).toLocaleDateString()}</div>
              </div>
              <button
                data-testid={`blocked-unblock-${it.model_id}`}
                onClick={() => unblock(it.model_id)}
                className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/20 text-white text-sm font-bold"
              >
                Unblock
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
