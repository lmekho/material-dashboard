import React, { useEffect, useState, useRef } from "react";
import { motion } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import {
  PaperPlaneRight, VideoCamera, ArrowLeft, ChatCircleDots, Prohibit, Flag, Warning, Lock,
} from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import ReportDialog from "@/components/ReportDialog";
import MessageBubble from "@/components/MessageBubble";
import LockedMediaBubble from "@/components/LockedMediaBubble";
import LockedMediaComposer from "@/components/LockedMediaComposer";

/**
 * Model's conversations view: list of users + active thread + free video-call button.
 * Consumed inside ModelDashboard when the "messages" tab is selected.
 */
export default function ModelMessagesTab({ wsEvent, adminMessages = [] }) {
  const nav = useNavigate();
  const [conversations, setConversations] = useState([]);
  const [active, setActive] = useState(null);
  const [thread, setThread] = useState({ user: null, messages: [] });
  const [text, setText] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [lockedOpen, setLockedOpen] = useState(false);
  const scrollRef = useRef(null);
  const endRef = useRef(null);
  const threadTokenRef = useRef(0);
  const unreadAdmin = adminMessages.filter((m) => !m.read).length;

  const scrollToBottom = (smooth = false) => {
    // Robust scroll — sentinel scrollIntoView + late-image reflow passes.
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

  const loadConversations = async () => {
    const { data } = await api.get("/model/messages");
    setConversations(data);
  };

  const loadThread = async (userId) => {
    // Stale-response guard — protects against out-of-order loads racing
    // with the model's own optimistic UI (was wiping just-typed replies).
    const myToken = ++threadTokenRef.current;
    const { data } = await api.get(`/model/messages/${userId}`);
    if (myToken !== threadTokenRef.current) return;
    setThread(data);
  };

  useEffect(() => { loadConversations(); }, []);

  // Auto-scroll whenever the active thread's message count changes
  // (first open, incoming WS, our optimistic send).
  useEffect(() => {
    if (active) scrollToBottom(false);
  }, [thread.messages?.length, active]);

  // React to incoming user→model messages OR user presence changes from WebSocket
  useEffect(() => {
    if (!wsEvent) return;
    if (wsEvent.type === "new_message") {
      loadConversations();
      if (active && active.user_id === wsEvent.from_user_id) {
        loadThread(active.user_id);
      }
    } else if (wsEvent.type === "user_presence") {
      // A user just went online/offline — refresh the list so dots update instantly.
      // Also patch the currently-open thread's user online flag to match.
      loadConversations();
      if (active && active.user_id === wsEvent.user_id) {
        setThread((prev) => prev.user
          ? { ...prev, user: { ...prev.user, is_online: !!wsEvent.is_online } }
          : prev);
      }
    } else if (wsEvent.type === "locked_media_unlocked") {
      // A fan just paid to open a paid photo/video. Refresh the open thread
      // so the "Opened ✓" seal appears on the corresponding bubble, and
      // refresh conversations so the earnings counter ticks up.
      toast.success(`${wsEvent.buyer_name || "A fan"} unlocked your paid ${wsEvent.media_type || "media"} · +${wsEvent.model_share || 0} 🪙`);
      loadConversations();
      if (active && active.user_id === wsEvent.buyer_id) loadThread(active.user_id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsEvent]);

  const openThread = async (conv) => {
    setActive(conv);
    // Push a history state so the Android back button on the model side
    // returns to the conversation LIST (matches user-side chat semantics).
    // The listener below intercepts popstate and calls setActive(null).
    try { window.history.pushState({ modelThread: conv.user_id }, ""); } catch {}
    await loadThread(conv.user_id);
    // Mark thread as read on the server so the badge / bold state clears
    try {
      await api.post(`/model/messages/${conv.user_id}/read`);
      setConversations((cs) => cs.map((c) => c.user_id === conv.user_id ? { ...c, unread: 0 } : c));
      // Msg 1085 — clear the tab-bar "Messages" badge without waiting for a
      // tab re-mount. ModelDashboard listens for this custom event.
      window.dispatchEvent(new CustomEvent("gm:model-thread-read", { detail: { user_id: conv.user_id } }));
    } catch {}
  };

  // Model-side chat threads live inside /model/dashboard as internal state
  // (no router route), so useBackGuard can't help — we hook popstate directly.
  // When the model taps hardware back with an open thread, close the thread
  // instead of navigating away from the dashboard.
  useEffect(() => {
    if (!active) return;
    const onPop = () => setActive(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [active]);

  const send = async () => {
    if (!text.trim() || !active) return;
    const message = text; setText("");
    // Optimistic append
    const optimistic = {
      id: `tmp-${Date.now()}`,
      sender: "model",
      text: message,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setThread((prev) => ({ ...prev, messages: [...prev.messages, optimistic] }));
    setTimeout(() => scrollRef.current?.scrollTo(0, scrollRef.current?.scrollHeight || 0), 60);
    try {
      await api.post(`/model/messages/${active.user_id}`, { text: message });
      loadThread(active.user_id);
      loadConversations();
    } catch (e) {
      setThread((prev) => ({ ...prev, messages: prev.messages.filter((m) => m.id !== optimistic.id) }));
      setText(message);
      toast.error("Send failed");
    }
  };

  const startFreeCall = async () => {
    if (!active) return;
    try {
      const { data } = await api.post("/model/calls/start_free", { user_id: active.user_id });
      sessionStorage.setItem(`gm_agora_${data.id}`, JSON.stringify(data.agora));
      nav(`/model/call/${data.id}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not start free call");
    }
  };

  const blockUser = async () => {
    if (!active) return;
    if (!window.confirm(`Block ${thread.user?.display_name || "this user"}? They won't be able to message or call you.`)) return;
    try {
      await api.post(`/model/block/${active.user_id}`);
      toast.success("User blocked");
      setActive(null);
      loadConversations();
    } catch (e) {
      toast.error("Failed to block");
    }
  };

  // Detail view — full-height chat panel (no floating popup look)
  if (active) {
    return (
      <div className="fixed inset-x-0 top-0 bottom-16 z-30 bg-[#0b0b12] flex flex-col max-w-[480px] mx-auto">
        <header className="flex items-center gap-2 px-3 py-3 border-b border-white/10 bg-[#121217] shrink-0">
          <button data-testid="model-thread-back" onClick={() => setActive(null)} className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10 shrink-0">
            <ArrowLeft size={18} className="text-white" />
          </button>
          {thread.user && (
            <>
              <img
                src={thread.user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${thread.user.email}`}
                alt="" className="w-9 h-9 rounded-full object-cover shrink-0"
              />
              <div className="flex-1 min-w-0">
                <p className="font-display font-bold text-white truncate flex items-center gap-1.5">
                  <span className="truncate">{thread.user.display_name || thread.user.email}</span>
                  {thread.user.is_online ? (
                    <span data-testid="user-status-online" className="inline-flex items-center gap-1 text-[9px] text-[#00E676] font-bold uppercase shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#00E676] animate-pulse" /> Online
                    </span>
                  ) : (
                    <span data-testid="user-status-offline" className="inline-flex items-center gap-1 text-[9px] text-white/40 font-bold uppercase shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-white/30" /> Offline
                    </span>
                  )}
                </p>
                <p className="text-[10px] text-white/60 flex items-center gap-1 truncate">
                  {thread.user.country_code && (
                    <img src={`https://flagcdn.com/w20/${thread.user.country_code}.png`} alt="" className="w-3 h-2 shrink-0" />
                  )}
                  <span className="truncate">{thread.user.country || "—"}</span>
                  <span className="text-white/30 shrink-0">·</span>
                  <span className="text-[#F59E0B] font-mono shrink-0">{thread.user.coins ?? 0} 🪙</span>
                </p>
              </div>
            </>
          )}
          <button
            data-testid="model-free-call"
            onClick={startFreeCall}
            className="h-9 px-2.5 rounded-full bg-[#00E676] text-black font-black text-[11px] inline-flex items-center gap-1 shadow-lg shrink-0"
          >
            <VideoCamera size={12} weight="fill" /> FREE
          </button>
          <button
            data-testid="model-report-user"
            onClick={() => setReportOpen(true)}
            className="w-9 h-9 grid place-items-center rounded-full bg-[#F59E0B]/20 border border-[#F59E0B]/30 text-[#F59E0B] shrink-0"
            title="Report user"
          >
            <Flag size={14} weight="bold" />
          </button>
          <button
            data-testid="model-block-user"
            onClick={blockUser}
            className="w-9 h-9 grid place-items-center rounded-full bg-red-600/20 border border-red-500/30 text-red-400 shrink-0"
            title="Block user"
          >
            <Prohibit size={14} weight="bold" />
          </button>
        </header>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
          {thread.messages.map((m) => {
            const isCall = m.is_call || m.sender === "system";
            return (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              className={`flex ${isCall ? "justify-center" : m.sender === "model" ? "justify-end" : "justify-start"}`}
            >
              {m.gift_emoji ? (
                <div className={`max-w-[75%] px-4 py-2.5 rounded-2xl ${
                  m.sender === "model"
                    ? "bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED] text-white rounded-tr-sm"
                    : "bg-black/40 border border-white/10 text-white rounded-tl-sm"
                }`}>
                  <span className="text-xl mr-1">{m.gift_emoji}</span>
                  <span className="text-sm">{m.gift_name}</span>
                </div>
              ) : m.locked_media_id ? (
                <LockedMediaBubble mediaId={m.locked_media_id} isMine={m.sender === "model"} />
              ) : (
                <MessageBubble m={m} isMine={m.sender === "model"} perspective="model" />
              )}
            </motion.div>
            );
          })}
          {thread.messages.length === 0 && <p className="text-center text-white/40 py-8">Say hi 💬</p>}
          <div ref={endRef} data-testid="model-chat-bottom-sentinel" />
        </div>

        <div className="px-3 py-3 border-t border-white/10 flex items-center gap-2">
          <button
            data-testid="model-msg-locked-media"
            onClick={() => setLockedOpen(true)}
            className="w-11 h-11 rounded-full bg-gradient-to-br from-[#FF2A9D] to-[#F59E0B] grid place-items-center shrink-0"
            title="Send paid photo / video"
          >
            <Lock size={16} weight="fill" className="text-white" />
          </button>
          <input
            data-testid="model-msg-input"
            value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder="Reply to fan…"
            className="flex-1 h-11 bg-black/40 border border-white/10 rounded-full px-4 text-white outline-none focus:border-[#FF2A9D]"
          />
          <button data-testid="model-msg-send" onClick={send} className="w-11 h-11 rounded-full brand-gradient grid place-items-center">
            <PaperPlaneRight size={18} weight="fill" className="text-white" />
          </button>
        </div>
        <LockedMediaComposer
          open={lockedOpen}
          onClose={() => setLockedOpen(false)}
          targetUserId={active.user_id}
          onSent={(msg) => { setThread((th) => ({ ...th, messages: [...(th.messages || []), msg] })); }}
        />
        <ReportDialog
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          targetKind="user"
          targetId={active.user_id}
          targetName={thread.user?.display_name || thread.user?.email || "this user"}
        />
      </div>
    );
  }

  // List view
  return (
    <div className="mt-4 rounded-2xl bg-[#121217] border border-white/[0.06] overflow-hidden">
      {unreadAdmin > 0 && (
        <div className="px-5 py-3 bg-[#F59E0B]/10 border-b border-[#F59E0B]/30 flex items-center gap-2">
          <Warning size={16} weight="fill" className="text-[#F59E0B]" />
          <span className="text-[#F59E0B] text-sm font-semibold">
            {unreadAdmin} new admin notice{unreadAdmin > 1 ? "s" : ""} — check the Notices tab
          </span>
        </div>
      )}
      <div className="p-5 border-b border-white/10">
        <h3 className="font-display font-bold text-lg text-white flex items-center gap-2">
          <ChatCircleDots size={20} weight="duotone" className="text-[#FF2A9D]" />
          Your fans
        </h3>
        <p className="text-white/50 text-xs mt-0.5">
          Chat with viewers. Tap <span className="text-[#00E676] font-bold">Call FREE</span> inside a thread to video-call a fan on the house.
        </p>
      </div>
      {conversations.length === 0 && (
        <p className="text-center py-14 text-white/50">
          No messages yet. Fans that message you will appear here.
        </p>
      )}
      {conversations.map((c) => {
        const unread = c.unread || 0;
        return (
        <button
          key={c.user_id}
          data-testid={`model-conv-${c.user_id}`}
          onClick={() => openThread(c)}
          className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-white/[0.03] border-b border-white/[0.03] last:border-0 ${unread > 0 ? "bg-white/[0.03]" : ""}`}
        >
          <div className="relative shrink-0">
            <img
              src={c.user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${c.user.email}`}
              className={`w-12 h-12 rounded-full object-cover ring-2 ${c.user.is_online ? "ring-[#00E676]/70" : "ring-white/15"}`}
              alt=""
            />
            {c.user.is_online && (
              <span data-testid={`user-online-dot-${c.user.id}`} className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#00E676] ring-2 ring-[#050507] animate-pulse" />
            )}
          </div>
          <div className="flex-1 min-w-0 text-left">
            <div className="flex justify-between">
              <p className={`truncate flex items-center gap-1 ${unread > 0 ? "font-black text-white" : "font-bold text-white/85"}`}>
                {c.user.display_name || c.user.email}
                {c.user.country_code && (
                  <img src={`https://flagcdn.com/w20/${c.user.country_code}.png`} alt="" className="w-3.5 h-2.5 ml-1" />
                )}
                {c.user.is_online ? (
                  <span data-testid={`user-online-label-${c.user.id}`} className="text-[9px] font-bold text-[#00E676] uppercase ml-1">Online</span>
                ) : (
                  <span data-testid={`user-offline-label-${c.user.id}`} className="text-[9px] font-bold text-white/40 uppercase ml-1">Offline</span>
                )}
              </p>
              <p className="text-white/40 text-xs shrink-0">{new Date(c.last_at).toLocaleDateString()}</p>
            </div>
            <p className={`truncate text-sm ${unread > 0 ? "text-white font-semibold" : "text-white/60"}`}>{c.last_message}</p>
          </div>
          {unread > 0 && (
            <span data-testid={`model-conv-unread-${c.user_id}`} className="min-w-[22px] h-[22px] px-1.5 grid place-items-center rounded-full bg-[#FF2A9D] text-white text-[10px] font-black shrink-0">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
        );
      })}
    </div>
  );
}
