import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "@/lib/api";
import { X, MicrophoneSlash, Prohibit } from "@phosphor-icons/react";

/**
 * Shared drawer that lists everyone currently in a Multi-beam room, split by
 * "Users" and "Models" tabs. Fetches `/api/multi_beam/rooms/{room_id}/viewers`.
 *
 * If the caller passes `canModerate={true}` (i.e. the seated Multi-beam Admin),
 * each row exposes inline "mute" and "ban" buttons that invoke the provided
 * `onMuteUser` / `onBanUser` callbacks with `(id, displayName)`.
 */
export default function ViewerListDrawer({ open, onClose, roomId, canModerate = false, onMuteUser, onBanUser }) {
  const [tab, setTab] = useState("users");
  const [data, setData] = useState({ users: [], models: [] });

  useEffect(() => {
    if (!open || !roomId) return;
    api.get(`/multi_beam/rooms/${roomId}/viewers`).then((r) => setData(r.data)).catch(() => {});
  }, [open, roomId]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
            className="fixed inset-x-0 bottom-0 z-50 max-w-lg mx-auto bg-[#121217] rounded-t-3xl p-4"
            data-testid="mb-viewer-drawer"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-black text-white text-lg">In the room</h3>
              <button data-testid="mb-viewer-drawer-close" onClick={onClose} className="w-9 h-9 rounded-full bg-white/5 grid place-items-center">
                <X size={16} weight="bold" />
              </button>
            </div>
            <div className="flex gap-2 mb-3">
              {[
                ["users", `Users (${data.users.length})`],
                ["models", `Models (${data.models.length})`],
              ].map(([k, label]) => (
                <button
                  key={k}
                  data-testid={`mb-viewer-tab-${k}`}
                  onClick={() => setTab(k)}
                  className={`flex-1 h-9 rounded-full text-xs font-black ${tab === k ? "brand-gradient text-white" : "bg-white/5 text-white/60"}`}
                >{label}</button>
              ))}
            </div>
            <div className="max-h-[50vh] overflow-y-auto space-y-2 pb-4">
              {(tab === "users" ? data.users : data.models).length === 0 ? (
                <p className="text-white/40 text-sm text-center py-10">Nobody here yet.</p>
              ) : (
                (tab === "users" ? data.users : data.models).map((p) => (
                  <div key={p.id} className="flex items-center gap-3 bg-black/30 rounded-2xl p-2">
                    <img
                      src={p.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${p.id}`}
                      alt=""
                      className="w-10 h-10 rounded-full object-cover"
                    />
                    <p className="flex-1 font-bold text-white truncate">{p.display_name}</p>
                    {canModerate && (
                      <>
                        <button
                          data-testid={`mb-viewer-mute-${p.id}`}
                          onClick={() => onMuteUser?.(p.id, p.display_name)}
                          className="w-9 h-9 rounded-full bg-yellow-500 text-black grid place-items-center"
                          title={`Mute ${p.display_name}`}
                          aria-label={`Mute ${p.display_name}`}
                        ><MicrophoneSlash size={14} weight="fill" /></button>
                        <button
                          data-testid={`mb-viewer-ban-${p.id}`}
                          onClick={() => onBanUser?.(p.id, p.display_name)}
                          className="w-9 h-9 rounded-full bg-red-600 text-white grid place-items-center"
                          title={`Ban ${p.display_name}`}
                          aria-label={`Ban ${p.display_name}`}
                        ><Prohibit size={14} weight="fill" /></button>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
