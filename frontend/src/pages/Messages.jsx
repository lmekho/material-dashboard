import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { motion } from "framer-motion";
import { VideoCamera, ChatCircleDots, UserMinus } from "@phosphor-icons/react";
import { toast } from "sonner";

export default function Messages() {
  const [convs, setConvs] = useState([]);
  const [friends, setFriends] = useState([]);
  const [tab, setTab] = useState("messages");
  const nav = useNavigate();

  const loadData = () => {
    api.get("/messages/conversations").then((r) => setConvs(r.data));
    api.get("/friends").then((r) => setFriends(r.data));
  };

  useEffect(() => { loadData(); }, []);

  const removeFriend = async (modelId, name) => {
    await api.delete(`/friends/${modelId}`);
    setFriends((f) => f.filter((x) => x.model.id !== modelId));
    toast.success(`Removed ${name}`);
  };

  return (
    <div className="pb-24">
      {/* Tabs */}
      <div className="px-4 pt-4 flex items-center gap-6">
        <button
          data-testid="msg-tab-messages"
          onClick={() => setTab("messages")}
          className={`text-xl font-display font-bold pb-1 ${tab === "messages" ? "text-white border-b-2 border-[#FF2A9D]" : "text-white/40"}`}
        >Messages</button>
        <button
          data-testid="msg-tab-friends"
          onClick={() => setTab("friends")}
          className={`text-xl font-display font-bold pb-1 ${tab === "friends" ? "text-white border-b-2 border-[#FF2A9D]" : "text-white/40"}`}
        >
          Friends {friends.length > 0 && <span className="text-xs text-[#FF2A9D] ml-1">({friends.length})</span>}
        </button>
      </div>

      {/* Banner */}
      <div className="mx-4 mt-4 rounded-2xl overflow-hidden relative h-20 brand-gradient p-4 flex items-center">
        <div>
          <p className="font-display text-white font-black text-lg">Super New Stars ⭐</p>
          <p className="text-white/90 text-xs">Meet the hottest models this week</p>
        </div>
      </div>

      {tab === "messages" && (
        <div className="mt-4">
          {convs.length === 0 && (
            <p className="text-center text-white/50 py-10 px-6">
              No messages yet. Visit a model's profile and say hi 💬
            </p>
          )}
          {convs.map((c, i) => (
            <motion.button
              key={c.model_id}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 }}
              data-testid={`conv-${c.model_id}`}
              onClick={() => nav(`/app/chat/${c.model_id}`)}
              className="w-full flex items-center gap-3 px-4 py-3 hover:bg-white/[0.03] active:bg-white/[0.06]"
            >
              <img src={c.model.photo_url} alt={c.model.name} className="w-14 h-14 rounded-full object-cover ring-2 ring-[#00E676]/50" />
              <div className="flex-1 min-w-0 text-left">
                <div className="flex justify-between">
                  <p className="font-bold text-white truncate">{c.model.name}</p>
                  <p className="text-white/40 text-xs">{new Date(c.last_at).toLocaleDateString()}</p>
                </div>
                <p className="text-white/60 text-sm truncate">{c.last_message}</p>
              </div>
            </motion.button>
          ))}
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
                {f.model.is_online && (
                  <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-[#00E676] pulse-dot ring-2 ring-black/50" />
                )}
              </motion.div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
