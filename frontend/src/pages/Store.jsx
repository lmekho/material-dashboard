import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Coin, CheckCircle, Storefront, Backpack } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import AvatarWithFrame from "@/components/AvatarWithFrame";
import GiftEffect from "@/components/GiftEffect";

/**
 * Coin-only store for cosmetic items:
 *  - Avatar Frames    → permanent
 *  - Entry Effects    → 7-day rental
 *
 * Buy → coins are deducted server-side, item lands in the caller's bag.
 * Owned items are labelled and the "Buy" button becomes "Equip / Unequip".
 */
export default function Store() {
  const nav = useNavigate();
  const { user, refreshUser } = useAuth();
  const [tab, setTab] = useState("avatar_frame");
  const [items, setItems] = useState([]);
  const [previewing, setPreviewing] = useState(null); // { asset_key, emoji, name } for effect preview

  const load = async () => {
    try {
      const { data } = await api.get(`/store/catalog?kind=${tab}`);
      setItems(data.items || []);
    } catch { toast.error("Couldn't load store"); }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const activeFrameId = user?.active_cosmetics?.frame?.id;
  const activeEffectId = user?.active_cosmetics?.entry_effect?.id;

  const buy = async (item) => {
    try {
      await api.post(`/store/buy/${item.id}`);
      toast.success(`Purchased ${item.name}!`);
      await refreshUser?.();
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Purchase failed");
    }
  };
  const equip = async (item) => {
    try {
      const isActive = (item.kind === "avatar_frame" ? activeFrameId : activeEffectId) === item.id;
      await api.post("/me/equip", { kind: item.kind, item_id: isActive ? null : item.id });
      toast.success(isActive ? "Unequipped" : `Equipped ${item.name}`);
      await refreshUser?.();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Equip failed");
    }
  };

  return (
    <div className="min-h-screen bg-[#0b0b12] text-white pb-24">
      <header className="sticky top-0 z-30 backdrop-blur-md bg-black/40 border-b border-white/10 px-4 py-3 flex items-center gap-3">
        <button data-testid="store-back" onClick={() => nav(-1)} className="w-9 h-9 rounded-full bg-white/5 grid place-items-center">
          <ArrowLeft size={16} weight="bold" />
        </button>
        <Storefront size={20} weight="fill" className="text-[#FF2A9D]" />
        <h1 className="font-black text-lg flex-1">Store</h1>
        <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/40 border border-white/10">
          <Coin size={14} weight="fill" className="text-[#F59E0B]" />
          <span className="font-mono font-black">{user?.coins ?? 0}</span>
        </div>
      </header>

      <div className="px-4 pt-4 flex gap-2">
        {[
          ["avatar_frame", "Frames"],
          ["entry_effect", "Entry FX"],
        ].map(([k, label]) => (
          <button
            key={k}
            data-testid={`store-tab-${k}`}
            onClick={() => setTab(k)}
            className={`flex-1 h-10 rounded-full text-xs font-black ${tab === k ? "brand-gradient text-white" : "bg-white/5 text-white/60"}`}
          >{label}</button>
        ))}
      </div>

      <div className="p-4 grid grid-cols-2 gap-3">
        {items.map((item) => {
          const activeId = item.kind === "avatar_frame" ? activeFrameId : activeEffectId;
          const isEquipped = activeId === item.id;
          const isFrame = item.kind === "avatar_frame";
          const rentalLeft = item.owned_until ? Math.max(0, Math.round((new Date(item.owned_until).getTime() - Date.now()) / (86400 * 1000))) : null;
          return (
            <div key={item.id} data-testid={`store-item-${item.id}`} className={`relative rounded-2xl border p-3 bg-[#121217] rarity-${item.rarity}`}>
              <div className="flex items-center justify-between">
                <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border rarity-${item.rarity}`}>{item.rarity}</span>
                {item.owned && <CheckCircle size={16} weight="fill" className="text-[#00E676]" />}
              </div>

              {/* Preview area */}
              <div className="h-24 grid place-items-center my-3">
                {isFrame ? (
                  <AvatarWithFrame
                    src={user?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user?.email}`}
                    frameKey={item.asset_key}
                    size={64}
                  />
                ) : (
                  <button
                    data-testid={`store-preview-${item.id}`}
                    onClick={() => { setPreviewing(item); setTimeout(() => setPreviewing(null), 2400); }}
                    className="text-5xl active:scale-90 transition-transform"
                    title="Tap to preview"
                  >{item.emoji}</button>
                )}
              </div>

              <p className="font-black text-white text-sm truncate">{item.name}</p>
              {!isFrame && item.owned && rentalLeft !== null && (
                <p className="text-white/40 text-[10px]">
                  {rentalLeft > 0 ? `${rentalLeft}d left` : "expired"}
                </p>
              )}

              {item.owned && !(rentalLeft === 0) ? (
                <button
                  data-testid={`store-equip-${item.id}`}
                  onClick={() => equip(item)}
                  className={`mt-2 w-full h-8 rounded-full text-[11px] font-black ${isEquipped ? "bg-white text-black" : "bg-[#00E676] text-black"}`}
                >{isEquipped ? "Unequip" : "Equip"}</button>
              ) : (
                <button
                  data-testid={`store-buy-${item.id}`}
                  onClick={() => buy(item)}
                  disabled={(user?.coins ?? 0) < item.price_coins}
                  className="mt-2 w-full h-8 rounded-full brand-gradient text-white text-[11px] font-black disabled:opacity-50 inline-flex items-center justify-center gap-1"
                >
                  <Coin size={11} weight="fill" /> {item.price_coins.toLocaleString()}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {previewing && <GiftEffect gift={{ name: previewing.name, emoji: previewing.emoji }} />}
    </div>
  );
}
