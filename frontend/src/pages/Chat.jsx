import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { ArrowLeft, PaperPlaneRight, Gift, VideoCamera, ImageSquare, Smiley } from "@phosphor-icons/react";
import { motion } from "framer-motion";
import GiftDrawer from "@/components/GiftDrawer";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

export default function Chat() {
  const { modelId } = useParams();
  const nav = useNavigate();
  const [thread, setThread] = useState({ model: null, messages: [] });
  const [text, setText] = useState("");
  const [showGift, setShowGift] = useState(false);
  const scrollRef = useRef(null);
  const { refreshWallet } = useAuth();

  const load = async () => {
    const { data } = await api.get(`/messages/${modelId}`);
    setThread(data);
    setTimeout(() => scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight), 50);
  };

  useEffect(() => { load(); }, [modelId]);

  const send = async () => {
    if (!text.trim()) return;
    const t = text; setText("");
    try {
      await api.post(`/messages/${modelId}`, { text: t });
      await load();
    } catch (e) {
      toast.error("Could not send");
    }
  };

  if (!thread.model) return <div className="p-6 text-white/60">Loading…</div>;

  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto flex flex-col bg-[#050507]">
      {/* Header */}
      <header className="glass px-4 py-3 flex items-center gap-3 z-10">
        <button data-testid="chat-back" onClick={() => nav(-1)} className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10">
          <ArrowLeft size={20} className="text-white" />
        </button>
        <img src={thread.model.photo_url} alt={thread.model.name} className="w-10 h-10 rounded-full object-cover ring-2 ring-[#00E676]/60" />
        <div className="flex-1">
          <p className="font-display font-bold text-white">{thread.model.name}</p>
          <p className="text-[10px] text-[#00E676] font-semibold">Online</p>
        </div>
        <button
          data-testid="chat-call"
          onClick={() => nav(`/app/call/new/${modelId}`)}
          className="w-10 h-10 grid place-items-center rounded-full brand-gradient"
        >
          <VideoCamera size={20} weight="fill" className="text-white" />
        </button>
      </header>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
        {thread.messages.map((m) => (
          <motion.div
            key={m.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className={`flex ${m.sender === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[75%] px-4 py-2.5 rounded-2xl ${
                m.sender === "user"
                  ? "bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED] text-white rounded-tr-sm"
                  : "bg-[#1a1a22] border border-white/[0.06] text-white rounded-tl-sm"
              }`}
            >
              {m.gift_emoji ? (
                <span className="text-2xl mr-1">{m.gift_emoji}</span>
              ) : null}
              <span>{m.text || m.gift_name}</span>
            </div>
          </motion.div>
        ))}
        {thread.messages.length === 0 && (
          <p className="text-white/40 text-center py-8">Say hi to {thread.model.name} 💕</p>
        )}
      </div>

      {/* Composer */}
      <div className="glass px-3 py-3 flex items-center gap-2">
        <input
          data-testid="chat-input"
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="Type a message…"
          className="flex-1 h-11 bg-[#1a1a22] border border-white/10 rounded-full px-4 text-white outline-none focus:border-[#FF2A9D]"
        />
        {text.trim() ? (
          <button
            data-testid="chat-send"
            onClick={send}
            className="w-11 h-11 rounded-full brand-gradient grid place-items-center"
          >
            <PaperPlaneRight size={18} weight="fill" className="text-white" />
          </button>
        ) : (
          <button
            data-testid="chat-gift"
            onClick={() => setShowGift(true)}
            className="w-11 h-11 rounded-full bg-[#FF2A9D] grid place-items-center"
          >
            <Gift size={20} weight="fill" className="text-white" />
          </button>
        )}
      </div>

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        modelId={modelId}
        inCall={false}
      />
    </div>
  );
}
