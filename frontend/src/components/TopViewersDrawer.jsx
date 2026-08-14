import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "@/lib/api";
import { X, Gift, Trophy, Question } from "@phosphor-icons/react";

/**
 * TikTok-style "Viewer rankings" drawer for a live room.
 * Pulls `/live/{modelId}/top_viewers` -> returns `{ viewers: [{id, display_name, avatar_url, gift_coins}] }`.
 * Rows are ranked by lifetime gift spend to this model (top spenders first).
 */
export default function TopViewersDrawer({ open, onClose, modelId, endpoint, onSendGift, modMode = false, onMute, onUnmute, onBan }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("all"); // 'all' | 'weekly' (Guardian)

  useEffect(() => {
    if (!open) return;
    const base = endpoint || (modelId ? `/live/${modelId}/top_viewers` : null);
    if (!base) return;
    const url = `${base}${base.includes("?") ? "&" : "?"}period=${tab}`;
    setLoading(true);
    api
      .get(url)
      .then((r) => setRows(r.data?.viewers || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [open, modelId, endpoint, tab]);

  const rankBadge = (idx) => {
    if (idx === 0) return "bg-gradient-to-br from-[#FFD54F] to-[#F59E0B] text-black";
    if (idx === 1) return "bg-gradient-to-br from-slate-200 to-slate-400 text-slate-900";
    if (idx === 2) return "bg-gradient-to-br from-[#F59E0B] to-[#7C3AED] text-white";
    return "bg-white/8 text-white/70";
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm"
            onClick={onClose}
            data-testid="top-viewers-scrim"
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="fixed inset-x-0 bottom-0 z-[71] max-w-lg mx-auto bg-white rounded-t-3xl overflow-hidden shadow-[0_-20px_60px_rgba(0,0,0,0.4)]"
            data-testid="top-viewers-drawer"
          >
            {/* Header */}
            <div className="flex items-center justify-center pt-3 pb-2 relative">
              <span className="absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-black/10" />
              <h3 className="font-black text-neutral-900 text-lg mt-2 flex items-center gap-1.5">
                <Trophy size={18} weight="fill" className="text-[#F59E0B]" />
                {tab === "weekly" ? "Guardian" : "Viewer rankings"}
              </h3>
              <button
                data-testid="top-viewers-close"
                onClick={onClose}
                className="absolute right-3 top-3 w-8 h-8 rounded-full grid place-items-center text-neutral-400"
                aria-label="Close"
              >
                <X size={16} weight="bold" />
              </button>
            </div>

            {/* Tabs (Top viewers / Guardian) */}
            <div className="px-4 pt-2 pb-3 flex items-center gap-2">
              <button
                onClick={() => setTab("all")}
                className={`h-9 px-4 rounded-full text-sm font-black transition-colors ${
                  tab === "all" ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-500"
                }`}
                data-testid="top-viewers-tab-top"
              >
                Top viewers
              </button>
              <button
                onClick={() => setTab("weekly")}
                className={`h-9 px-4 rounded-full text-sm font-black transition-colors relative ${
                  tab === "weekly" ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-500"
                }`}
                data-testid="top-viewers-tab-guardian"
              >
                Guardian
                {tab !== "weekly" && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#FF2A9D]" />
                )}
              </button>
              <span className="ml-auto text-neutral-400" title="Guardians are the week's top spenders. Weekly reset every Monday.">
                <Question size={20} weight="regular" />
              </span>
            </div>

            {/* Rows */}
            <div className="max-h-[52vh] overflow-y-auto px-4 pb-24">
              {loading ? (
                <p className="text-neutral-400 text-sm text-center py-10">Loading…</p>
              ) : rows.length === 0 ? (
                <p className="text-neutral-400 text-sm text-center py-10">
                  {tab === "weekly"
                    ? "No Guardian activity this week yet — be the first to tip and claim the crown!"
                    : "No viewers yet. Be the first to tip!"}
                </p>
              ) : (
                rows.map((v, i) => (
                  <div
                    key={v.id}
                    className="flex items-center gap-3 py-3 border-b border-neutral-100 last:border-0"
                    data-testid={`top-viewer-row-${v.id}`}
                  >
                    <span
                      className={`w-5 text-right font-black text-sm ${
                        i < 3 ? "text-[#FF2A9D]" : "text-neutral-300"
                      }`}
                    >
                      {i + 1}
                    </span>
                    {v.frame_key ? (
                      <span
                        className={`avatar-frame frame-${v.frame_key} inline-block`}
                        style={{ width: 48, height: 48 }}
                      >
                        <img
                          src={v.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`}
                          alt=""
                          className="rounded-full object-cover"
                          style={{ width: 48, height: 48 }}
                          onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`; }}
                        />
                      </span>
                    ) : (
                      <img
                        src={v.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`}
                        alt=""
                        className="w-12 h-12 rounded-full object-cover ring-2 ring-neutral-100"
                        onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`; }}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-neutral-900 truncate">
                        {v.display_name}
                        {v.on_stage && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-black bg-[#FF2A9D] text-white uppercase tracking-wide">
                            On stage
                          </span>
                        )}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${rankBadge(
                            i
                          )}`}
                        >
                          No. {i + 1}
                        </span>
                        {v.gift_coins > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-[#FFF1F5] text-[#FF2A9D] inline-flex items-center gap-1">
                            <Gift size={10} weight="fill" /> {v.gift_coins.toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-black text-neutral-500 text-sm tabular-nums">
                      {v.gift_coins.toLocaleString()}
                    </span>
                    {modMode && (onMute || onUnmute || onBan) && (
                      <div className="flex items-center gap-1 ml-2">
                        {onMute && (
                          <button
                            data-testid={`mod-mute-${v.id}`}
                            onClick={() => onMute?.(v)}
                            className="h-8 px-2 rounded-full bg-neutral-100 text-neutral-700 text-[11px] font-black"
                          >Mute</button>
                        )}
                        {onUnmute && (
                          <button
                            data-testid={`mod-unmute-${v.id}`}
                            onClick={() => onUnmute?.(v)}
                            className="h-8 px-2 rounded-full bg-neutral-200 text-neutral-800 text-[11px] font-black"
                          >Unmute</button>
                        )}
                        {onBan && (
                          <button
                            data-testid={`mod-ban-${v.id}`}
                            onClick={() => onBan?.(v)}
                            className="h-8 px-2 rounded-full bg-red-500 text-white text-[11px] font-black active:scale-95 transition-transform"
                          >Ban</button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Sticky send-gift CTA — hidden for models (mod mode) */}
            {!modMode && (
              <div className="absolute bottom-0 inset-x-0 bg-white border-t border-neutral-100 px-4 py-3 flex items-center gap-3 shadow-[0_-10px_28px_rgba(0,0,0,0.06)]">
              <Gift size={20} weight="fill" className="text-[#FF2A9D]" />
              <p className="flex-1 text-neutral-800 text-sm font-bold leading-tight">
                Send a Gift to be a top viewer
              </p>
              <button
                data-testid="top-viewers-send-gift"
                onClick={() => {
                  onClose?.();
                  onSendGift?.();
                }}
                className="h-10 px-5 rounded-full bg-[#FF2A9D] text-white font-black text-sm active:scale-95 transition-transform"
              >
                Send Gift
              </button>
            </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
