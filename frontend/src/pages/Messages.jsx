import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { motion } from "framer-motion";

export default function Messages() {
  const [convs, setConvs] = useState([]);
  const [tab, setTab] = useState("messages");
  const nav = useNavigate();

  useEffect(() => {
    api.get("/messages/conversations").then((r) => setConvs(r.data));
  }, []);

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
        >Friends</button>
      </div>

      {/* Banner */}
      <div className="mx-4 mt-4 rounded-2xl overflow-hidden relative h-20 brand-gradient p-4 flex items-center">
        <div>
          <p className="font-display text-white font-black text-lg">Super New Stars ⭐</p>
          <p className="text-white/90 text-xs">Meet the hottest models this week</p>
        </div>
      </div>

      {tab === "messages" ? (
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
      ) : (
        <p className="text-center text-white/50 py-10 px-6">Add friends by matching or chatting.</p>
      )}
    </div>
  );
}
