import React, { useEffect, useState, useRef, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { ArrowLeft, PaperPlaneRight, Gift, VideoCamera, UserPlus, UserMinus, Flag, Camera } from "@phosphor-icons/react";
import { motion } from "framer-motion";
import GiftDrawer from "@/components/GiftDrawer";
import ReportDialog from "@/components/ReportDialog";
import MessageBubble from "@/components/MessageBubble";
import LockedMediaBubble from "@/components/LockedMediaBubble";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { useUnread } from "@/context/UnreadContext";

export default function Chat() {
  const { modelId } = useParams();
  const nav = useNavigate();
  const [thread, setThread] = useState({ model: null, messages: [] });
  const [text, setText] = useState("");
  const [showGift, setShowGift] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [isFriend, setIsFriend] = useState(false);
  const scrollRef = useRef(null);
  const endRef = useRef(null);
  const fileRef = useRef(null);
  const { refreshWallet } = useAuth();
  const { refresh: refreshUnread } = useUnread();

  const loadTokenRef = useRef(0);
  const scrollToBottom = (smooth = false) => {
    // Robust scroll-to-bottom (Msg 1019 recurring bug):
    // 1. Prefer scrollIntoView on a bottom sentinel — works even when
    //    intermediate image/locked-media bubbles are still loading and
    //    haven't updated scrollHeight yet.
    // 2. Additional passes at 250ms & 700ms catch the LATE image-load layout
    //    reflows without relying on individual img.onLoad handlers.
    const doScroll = () => {
      if (endRef.current) {
        try { endRef.current.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "end" }); return; } catch {}
      }
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    };
    requestAnimationFrame(() => requestAnimationFrame(doScroll));
    setTimeout(doScroll, 250);
    setTimeout(doScroll, 700);
  };

  const load = useCallback(async () => {
    const myToken = ++loadTokenRef.current;
    const { data } = await api.get(`/messages/${modelId}`);
    // Stale-response guard: if a newer load() has fired while this request
    // was in flight, drop the old response so it can't overwrite fresh state
    // (this was flashing user messages that had just been typed).
    if (myToken !== loadTokenRef.current) return;
    setThread(data);
    refreshUnread?.();
    // Msg 1085 fix — the conversation-tab list caches its own per-thread
    // unread count. Notify it that we've now read this thread so the pink
    // "1" badge next to the model's name clears the moment the user
    // navigates back to the Chat tab (previously they had to leave to
    // another tab and come back to force a remount + refetch).
    try {
      window.dispatchEvent(new CustomEvent("gm:thread-read", { detail: { model_id: modelId } }));
    } catch {}
  }, [modelId, refreshUnread]);

  useEffect(() => {
    load();
    api.get(`/friends/${modelId}/status`).then((r) => setIsFriend(r.data.is_friend));
  }, [modelId, load]);

  // Auto-scroll to bottom whenever the message count changes — covers
  // (1) first thread open, (2) incoming WS message, (3) our own optimistic send.
  useEffect(() => {
    scrollToBottom(false);
  }, [thread.messages?.length]);

  // Real-time: reload thread when THIS model sends us a new message or the
  // model's own presence/busy state changes. We deliberately require
  // event.model_id === modelId (no broad "any presence event") so unrelated
  // WS chatter can't race with our own optimistic UI and wipe messages
  // that were just typed.
  useAppWebSocket((event) => {
    if (!event) return;
    if (event.type === "new_message" && event.from_model_id === modelId) {
      load();
    } else if (
      (event.type === "busy_state" || event.type === "presence" || event.type === "call_ended") &&
      event.model_id === modelId
    ) {
      // Refresh model presence chip in the chat header
      load();
    } else if (event.type === "call_declined" && event.from_model_id === modelId) {
      load();
    }
  });

  const send = async () => {
    if (!text.trim()) return;
    const t = text; setText("");
    // Optimistically append the message so it's visible instantly
    const optimistic = {
      id: `tmp-${Date.now()}`,
      sender: "user",
      text: t,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setThread((prev) => ({ ...prev, messages: [...prev.messages, optimistic] }));
    scrollToBottom();
    try {
      await api.post(`/messages/${modelId}`, { text: t });
      // Silently reconcile with server (removes the _pending flag)
      load();
    } catch (e) {
      // Roll back the optimistic message
      setThread((prev) => ({ ...prev, messages: prev.messages.filter((m) => m.id !== optimistic.id) }));
      setText(t);
      toast.error(e.response?.data?.detail || "Could not send");
    }
  };

  const sendPicture = async (file) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { toast.error("Max 15 MB per picture"); return; }
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { data: uploaded } = await api.post("/upload/image", fd, { headers: { "Content-Type": "multipart/form-data" } });
      const image_url = uploaded.url || `${process.env.REACT_APP_BACKEND_URL}/api/files/${uploaded.path}`;
      await api.post(`/messages/${modelId}`, { image_url });
      await load();
    } catch (e) { toast.error(e?.response?.data?.detail || "Picture upload failed"); }
  };

  const toggleFriend = async () => {
    if (isFriend) {
      await api.delete(`/friends/${modelId}`);
      setIsFriend(false);
      toast.success("Removed from friends");
    } else {
      await api.post(`/friends/${modelId}`);
      setIsFriend(true);
      toast.success("Added to friends");
    }
  };

  if (!thread.model) return <div className="p-6 text-white/60">Loading…</div>;

  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto flex flex-col bg-[#050507]">
      {/* Header */}
      <header className="glass px-3 py-3 flex items-center gap-2 z-10">
        <button
          data-testid="chat-back"
          onClick={() => nav("/app/messages", { replace: true })}
          className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10"
          aria-label="Back to messages"
          title="Messages"
        >
          <ArrowLeft size={20} className="text-white" />
        </button>
        <img src={thread.model.photo_url} alt={thread.model.name} className={`w-10 h-10 rounded-full object-cover ring-2 ${thread.model.is_online ? "ring-[#00E676]/70" : "ring-white/20"}`} />
        <div className="flex-1 min-w-0">
          <p className="font-display font-bold text-white truncate">{thread.model.name}</p>
          {thread.model.is_live ? (
            <p data-testid="chat-status-live" className="text-[10px] text-[#FF2A9D] font-semibold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF2A9D] animate-pulse" /> LIVE
            </p>
          ) : thread.model.is_online ? (
            <p data-testid="chat-status-online" className="text-[10px] text-[#00E676] font-semibold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#00E676]" /> Online
            </p>
          ) : (
            <p data-testid="chat-status-offline" className="text-[10px] text-white/40 font-semibold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white/30" /> Offline
            </p>
          )}
        </div>
        <button
          data-testid="chat-add-friend"
          onClick={toggleFriend}
          className={`w-10 h-10 grid place-items-center rounded-full ${
            isFriend ? "bg-white/10 border border-white/20 text-white" : "bg-[#7C3AED] text-white"
          }`}
          title={isFriend ? "Remove friend" : "Add friend"}
        >
          {isFriend ? <UserMinus size={18} weight="bold" /> : <UserPlus size={18} weight="bold" />}
        </button>
        <button
          data-testid="chat-report"
          onClick={() => setShowReport(true)}
          className="w-10 h-10 grid place-items-center rounded-full bg-[#F59E0B]/20 border border-[#F59E0B]/30 text-[#F59E0B]"
          title="Report"
        >
          <Flag size={16} weight="bold" />
        </button>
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
        {thread.messages.map((m) => {
          const isGift = !!m.gift_emoji;
          const isCall = m.is_call || m.sender === "system";
          return (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`flex ${isCall ? "justify-center" : m.sender === "user" ? "justify-end" : "justify-start"}`}
            >
              {m.locked_media_id ? (
                <LockedMediaBubble mediaId={m.locked_media_id} isMine={m.sender === "user"} />
              ) : isGift ? (
                <div
                  data-testid={`chat-gift-${m.id}`}
                  className={`px-4 py-3 rounded-2xl ${
                    m.sender === "user"
                      ? "bg-gradient-to-br from-[#FF2A9D] to-[#F59E0B] rounded-tr-sm"
                      : "bg-gradient-to-br from-[#7C3AED] to-[#FF2A9D] rounded-tl-sm"
                  } shadow-lg`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-4xl">{m.gift_emoji}</span>
                    <div>
                      <p className="font-black text-white text-sm">{m.gift_name}</p>
                      <p className="text-white/80 text-[10px] font-mono">{m.gift_cost} coins</p>
                    </div>
                  </div>
                </div>
              ) : (
                <MessageBubble m={m} isMine={m.sender === "user"} />
              )}
            </motion.div>
          );
        })}
        {thread.messages.length === 0 && (
          <p className="text-white/40 text-center py-8">Say hi to {thread.model.name} 💕</p>
        )}
        {/* Bottom sentinel — scrollIntoView anchor for auto-scroll-to-latest. */}
        <div ref={endRef} data-testid="chat-bottom-sentinel" />
      </div>

      {/* Composer */}
      <div className="glass px-3 py-3 flex items-center gap-2">
        <button
          data-testid="chat-gift"
          onClick={() => setShowGift(true)}
          className="w-10 h-10 grid place-items-center rounded-full bg-[#FF2A9D]/20 border border-[#FF2A9D]/40"
        >
          <Gift size={18} weight="fill" className="text-[#FF2A9D]" />
        </button>
        <button
          data-testid="chat-attach"
          onClick={() => fileRef.current?.click()}
          className="w-10 h-10 grid place-items-center rounded-full bg-white/5 border border-white/15"
          title="Send a photo"
        >
          <Camera size={18} weight="regular" className="text-white/80" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => sendPicture(e.target.files?.[0])}
        />
        <input
          data-testid="chat-input"
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="Type a message…"
          className="flex-1 h-11 bg-[#1a1a22] border border-white/10 rounded-full px-4 text-white outline-none focus:border-[#FF2A9D]"
        />
        <button
          data-testid="chat-send"
          onClick={send}
          disabled={!text.trim()}
          className="w-11 h-11 rounded-full brand-gradient grid place-items-center disabled:opacity-40"
        >
          <PaperPlaneRight size={18} weight="fill" className="text-white" />
        </button>
      </div>

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        modelId={modelId}
        onSent={async () => { await load(); await refreshWallet(); }}
      />
      <ReportDialog
        open={showReport}
        onClose={() => setShowReport(false)}
        targetKind="model"
        targetId={modelId}
        targetName={thread.model?.name || "this model"}
      />
    </div>
  );
}
