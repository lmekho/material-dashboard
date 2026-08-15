import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { motion } from "framer-motion";
import { VideoCamera, ChatCircleDots, UserMinus, Sparkle } from "@phosphor-icons/react";
import { toast } from "sonner";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { useT } from "@/lib/i18n";
import StoryViewer from "@/components/StoryViewer";

export default function Messages() {
  const [convs, setConvs] = useState([]);
  const [friends, setFriends] = useState([]);
  const [stories, setStories] = useState([]);
  const [storyModel, setStoryModel] = useState(null); // model whose story is open
  const [tab, setTab] = useState("messages");
  const nav = useNavigate();
  const { t } = useT();

  const loadData = () => {
    api.get("/messages/conversations").then((r) => setConvs(r.data)).catch(() => {});
    api.get("/friends").then((r) => setFriends(r.data)).catch(() => {});
    api.get("/models/with_stories?limit=20").then((r) => setStories(r.data)).catch(() => {});
  };

  useEffect(() => { loadData(); }, []);

  // Msg 1085 fix — when Chat.jsx marks a thread read, immediately zero-out
  // the local unread count for that model instead of waiting for the tab to
  // remount. Also refetch in the background so any late incoming messages
  // are reflected.
  useEffect(() => {
    const onRead = (e) => {
      const modelId = e?.detail?.model_id;
      if (!modelId) return;
      setConvs((cs) => cs.map((c) => c.model_id === modelId ? { ...c, unread: 0 } : c));
      loadData();
    };
    window.addEventListener("gm:thread-read", onRead);
    return () => window.removeEventListener("gm:thread-read", onRead);
  }, []);

  // Real-time refresh on incoming messages / model presence
  useAppWebSocket((event) => {
    if (!event) return;
    if (
      event.type === "new_message" ||
      event.type === "busy_state" ||
      event.type === "call_ended" ||
      event.type === "presence"
    ) {
      loadData();
    }
  });

  const removeFriend = async (modelId, name) => {
    await api.delete(`/friends/${modelId}`);
    setFriends((f) => f.filter((x) => x.model.id !== modelId));
    toast.success(`Removed ${name}`);
  };

  const totalUnread = convs.reduce((s, c) => s + (c.unread || 0), 0);

  const statusRing = (m) =>
    m.is_busy ? "ring-red-500 animate-pulse"
    : m.is_live ? "ring-[#FF2A9D]"
    : m.is_online ? "ring-[#00E676]/60"
    : "ring-white/15";

  return (
    <div className="pb-24">
      {/* Tabs */}
      <div className="px-4 pt-4 flex items-center gap-6">
        <button
          data-testid="msg-tab-messages"
          onClick={() => setTab("messages")}
          className={`text-xl font-display font-bold pb-1 flex items-center gap-2 ${tab === "messages" ? "text-white border-b-2 border-[#FF2A9D]" : "text-white/40"}`}
        >
          {t("messages.title", "Messages")}
          {totalUnread > 0 && (
            <span data-testid="msg-unread-badge" className="min-w-[20px] h-5 px-1.5 grid place-items-center rounded-full bg-[#FF2A9D] text-white text-[10px] font-black">
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
        </button>
        <button
          data-testid="msg-tab-friends"
          onClick={() => setTab("friends")}
          className={`text-xl font-display font-bold pb-1 ${tab === "friends" ? "text-white border-b-2 border-[#FF2A9D]" : "text-white/40"}`}
        >
          Friends {friends.length > 0 && <span className="text-xs text-[#FF2A9D] ml-1">({friends.length})</span>}
        </button>
      </div>

      {/* 24-hour Stories rail — replaces the old Super-New-Stars row.
          Each avatar is wrapped in a story-ring; tapping opens the
          StoryViewer overlay for that model's last-24 h Moments. */}
      {stories.length > 0 && (
        <div className="mt-4">
          <div className="flex items-center justify-between px-4 mb-2">
            <p className="font-display text-white font-black text-lg flex items-center gap-1.5">
              <Sparkle size={18} weight="fill" className="text-[#FF2A9D]" />
              Stories
            </p>
            <p className="text-white/40 text-xs">Last 24h</p>
          </div>
          <div className="flex gap-3 overflow-x-auto no-scrollbar px-4 py-1">
            {stories.map((m) => (
              <button
                key={m.id}
                data-testid={`story-avatar-${m.id}`}
                onClick={() => setStoryModel(m)}
                className="shrink-0 w-20 flex flex-col items-center gap-1.5 active:scale-95 transition-transform"
              >
                <div className="relative p-[2px] rounded-full bg-gradient-to-tr from-[#FF2A9D] via-[#F59E0B] to-[#7C3AED]">
                  <img
                    src={m.photo_url}
                    alt={m.name}
                    className="w-16 h-16 rounded-full object-cover ring-2 ring-[#050507]"
                  />
                  {m.is_busy ? (
                    <span className="absolute -bottom-0.5 right-0 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[8px] font-black uppercase ring-2 ring-[#050507]">Busy</span>
                  ) : m.is_live ? (
                    <span className="absolute -bottom-0.5 right-0 px-1.5 py-0.5 rounded-full bg-[#FF2A9D] text-white text-[8px] font-black uppercase ring-2 ring-[#050507]">Live</span>
                  ) : null}
                </div>
                <p className="text-white text-xs font-semibold truncate w-full text-center">{m.name}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {storyModel && (
        <StoryViewer
          modelId={storyModel.id}
          modelName={storyModel.name}
          modelPhoto={storyModel.photo_url}
          onClose={() => setStoryModel(null)}
        />
      )}

      {tab === "messages" && (
        <div className="mt-4">
          {convs.length === 0 && (
            <p className="text-center text-white/50 py-10 px-6">
              No messages yet. Visit a model's profile and say hi 💬
            </p>
          )}
          {convs.map((c, i) => {
            const unread = c.unread || 0;
            return (
              <motion.div
                key={c.model_id}
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                data-testid={`conv-${c.model_id}`}
                onClick={() => nav(`/app/chat/${c.model_id}`)}
                role="button"
                tabIndex={0}
                className={`w-full flex items-center gap-3 px-4 py-3 cursor-pointer active:bg-white/[0.06] ${
                  unread > 0 ? "bg-white/[0.03]" : "hover:bg-white/[0.02]"
                }`}
              >
                <div
                  className="relative shrink-0"
                  data-testid={`conv-avatar-${c.model_id}`}
                  onClick={(e) => { e.stopPropagation(); nav(`/app/model/${c.model_id}`); }}
                >
                  <img
                    src={c.model.photo_url}
                    alt={c.model.name}
                    className={`w-14 h-14 rounded-full object-cover ring-2 ${statusRing(c.model)} cursor-pointer`}
                  />
                  {c.model.is_busy && (
                    <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-red-500 ring-2 ring-[#050507] animate-pulse" />
                  )}
                </div>
                <div className="flex-1 min-w-0 text-left">
                  <div className="flex justify-between gap-2">
                    <p data-testid={`conv-name-${c.model_id}`} className={`truncate ${unread > 0 ? "font-black text-white" : "font-bold text-white/80"}`}>
                      {c.model.name}
                      {c.model.is_busy && <span className="ml-2 text-[9px] font-black text-red-400 uppercase">Busy</span>}
                    </p>
                    <p className="text-white/40 text-xs shrink-0">{new Date(c.last_at).toLocaleDateString()}</p>
                  </div>
                  <p data-testid={`conv-last-${c.model_id}`} className={`truncate text-sm ${unread > 0 ? "text-white font-semibold" : "text-white/50"}`}>
                    {c.last_message}
                  </p>
                </div>
                {unread > 0 && (
                  <span data-testid={`conv-unread-${c.model_id}`} className="min-w-[22px] h-[22px] px-1.5 grid place-items-center rounded-full bg-[#FF2A9D] text-white text-[10px] font-black shrink-0">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </motion.div>
            );
          })}
        </div>
      )}

      {tab === "friends" && (
        <div className="mt-4">
          {friends.length === 0 && (
            <div className="text-center px-6 py-10">
              <p className="text-white/50">No friends yet.</p>
              <p className="text-white/40 text-sm mt-2">
                Open a model's profile and tap <span className="text-[#FF2A9D] font-bold">Add friend</span> to save her here.
              </p>
            </div>
          )}
          <div className="grid grid-cols-3 gap-3 px-3">
            {friends.map((f, i) => (
              <motion.div
                key={f.model.id}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.04 }}
                data-testid={`friend-${f.model.id}`}
                className="relative rounded-2xl overflow-hidden aspect-square bg-[#121217] border border-white/[0.06]"
              >
                <img
                  onClick={() => nav(`/app/model/${f.model.id}`)}
                  src={f.model.photo_url} alt={f.model.name}
                  className="w-full h-full object-cover cursor-pointer"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-2">
                  <p className="text-white font-bold text-xs truncate">{f.model.name}</p>
                  <div className="flex items-center gap-1 mt-1">
                    <button
                      data-testid={`friend-chat-${f.model.id}`}
                      onClick={(e) => { e.stopPropagation(); nav(`/app/chat/${f.model.id}`); }}
                      className="flex-1 h-7 rounded-full bg-white/15 grid place-items-center"
                    >
                      <ChatCircleDots size={14} weight="fill" className="text-white" />
                    </button>
                    <button
                      data-testid={`friend-call-${f.model.id}`}
                      onClick={(e) => { e.stopPropagation(); nav(`/app/call/new/${f.model.id}`); }}
                      className="flex-1 h-7 rounded-full brand-gradient grid place-items-center"
                    >
                      <VideoCamera size={14} weight="fill" className="text-white" />
                    </button>
                    <button
                      data-testid={`friend-remove-${f.model.id}`}
                      onClick={(e) => { e.stopPropagation(); removeFriend(f.model.id, f.model.name); }}
                      className="w-7 h-7 rounded-full bg-red-500/30 grid place-items-center"
                    >
                      <UserMinus size={12} weight="bold" className="text-red-300" />
                    </button>
                  </div>
                </div>
                {f.model.is_busy ? (
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-black uppercase ring-2 ring-black/40">Busy</span>
                ) : f.model.is_online ? (
                  <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-[#00E676] pulse-dot ring-2 ring-black/50" />
                ) : null}
              </motion.div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
