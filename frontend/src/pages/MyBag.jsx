import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Backpack, Storefront, CheckCircle } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import AvatarWithFrame from "@/components/AvatarWithFrame";
import GiftEffect from "@/components/GiftEffect";

/**
 * All cosmetic items the caller owns.
 *   - Green ring = currently equipped
 *   - Faded = rental expired (can be re-purchased in Store)
 * Tapping an item equips/unequips it.
 */
export default function MyBag() {
  const nav = useNavigate();
  const { user, refreshUser } = useAuth();
  const [data, setData] = useState({ items: [], active: {} });
  const [previewing, setPreviewing] = useState(null);

  const load = async () => {
    try { const { data } = await api.get("/me/bag"); setData(data); }
    catch { toast.error("Couldn't load bag"); }
  };
  useEffect(() => { load(); }, []);

  const activeFrameId = data.active?.frame?.id;
  const activeEffectId = data.active?.entry_effect?.id;

  const equip = async (p) => {
    const kind = p.kind;
    const isActive = (kind === "avatar_frame" ? activeFrameId : activeEffectId) === p.item_id;
    try {
      await api.post("/me/equip", { kind, item_id: isActive ? null : p.item_id });
      toast.success(isActive ? "Unequipped" : `Equipped ${p.item?.name || ""}`);
      await refreshUser?.();
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Equip failed");
    }
  };

  const empty = !data.items?.length;

  return (
    <div className="min-h-screen bg-[#0b0b12] text-white pb-24">
      <header className="sticky top-0 z-30 backdrop-blur-md bg-black/40 border-b border-white/10 px-4 py-3 flex items-center gap-3">
        <button data-testid="bag-back" onClick={() => nav(-1)} className="w-9 h-9 rounded-full bg-white/5 grid place-items-center">
          <ArrowLeft size={16} weight="bold" />
        </button>
        <Backpack size={20} weight="fill" className="text-[#FF2A9D]" />
        <h1 className="font-black text-lg flex-1">My Bag</h1>
      </header>

      {empty ? (
        <div className="p-10 text-center">
          <Backpack size={40} weight="duotone" className="text-white/30 mx-auto mb-3" />
          <p className="text-white/60 mb-4">Your bag is empty.</p>
          <button data-testid="bag-open-store" onClick={() => nav("/app/store")} className="h-10 px-5 rounded-full brand-gradient text-white font-black text-sm inline-flex items-center gap-1">
            <Storefront size={14} weight="fill" /> Go to Store
          </button>
        </div>
      ) : (
        <div className="p-4 grid grid-cols-2 gap-3">
          {data.items.map((p) => {
            const activeId = p.kind === "avatar_frame" ? activeFrameId : activeEffectId;
            const isEquipped = activeId === p.item_id;
            const isFrame = p.kind === "avatar_frame";
            return (
              <div
                key={p.id}
                data-testid={`bag-item-${p.item_id}`}
                className={`relative rounded-2xl border p-3 bg-[#121217] rarity-${p.item?.rarity || "common"} ${p.expired ? "opacity-40" : ""} ${isEquipped ? "ring-2 ring-[#00E676]" : ""}`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border rarity-${p.item?.rarity || "common"}`}>{p.item?.rarity}</span>
                  {isEquipped && <CheckCircle size={16} weight="fill" className="text-[#00E676]" />}
                </div>
                <div className="h-24 grid place-items-center my-3">
                  {isFrame ? (
                    <AvatarWithFrame
                      src={user?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user?.email}`}
                      frameKey={p.item?.asset_key}
                      size={64}
                    />
                  ) : (
                    <button
                      data-testid={`bag-preview-${p.item_id}`}
                      onClick={() => { setPreviewing(p.item); setTimeout(() => setPreviewing(null), 2400); }}
                      className="text-5xl active:scale-90 transition-transform"
                    >{p.item?.emoji}</button>
                  )}
                </div>
                <p className="font-black text-white text-sm truncate">{p.item?.name}</p>
                {p.expired && <p className="text-red-400 text-[10px]">Expired</p>}
                <button
                  data-testid={`bag-equip-${p.item_id}`}
                  onClick={() => equip(p)}
                  disabled={p.expired}
                  className={`mt-2 w-full h-8 rounded-full text-[11px] font-black ${isEquipped ? "bg-white text-black" : "bg-[#00E676] text-black"} disabled:opacity-40`}
                >{isEquipped ? "Unequip" : "Equip"}</button>
              </div>
            );
          })}
        </div>
      )}

      {previewing && <GiftEffect gift={{ name: previewing.name, emoji: previewing.emoji }} />}
    </div>
  );
}
