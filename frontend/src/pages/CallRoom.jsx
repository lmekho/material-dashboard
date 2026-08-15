import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import {
  PhoneDisconnect, Gift, MicrophoneSlash, Microphone,
  VideoCamera, VideoCameraSlash, Lock, Sparkle, ArrowsClockwise,
  PaperPlaneRight, UserPlus, UserMinus,
} from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";
import GiftDrawer from "@/components/GiftDrawer";
import GiftEffect from "@/components/GiftEffect";
import FilterPicker, { CSS_FILTERS } from "@/components/FilterPicker";
import QuickTopUp from "@/components/QuickTopUp";
import RateCallModal from "@/components/RateCallModal";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { joinAgoraChannel, createCameraTrack, createCustomTrack } from "@/lib/agora";
import { useAppWebSocket } from "@/lib/useAppWebSocket";

export default function CallRoom() {
  const { callId, modelId } = useParams();
  const nav = useNavigate();
  const { refreshWallet, user } = useAuth();

  const [call, setCall] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [showGift, setShowGift] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilter, setActiveFilter] = useState("none");
  const [facingMode, setFacingMode] = useState("user");
  const [chatText, setChatText] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [flying, setFlying] = useState(null);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [connectError, setConnectError] = useState(null);
  const [isFriend, setIsFriend] = useState(false);
  const [flipping, setFlipping] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const [showRate, setShowRate] = useState(false);

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const agoraRef = useRef(null);
  const timerRef = useRef(null);
  const tickRef = useRef(null);
  const endedRef = useRef(false);
  const filterCanvasRef = useRef(null);
  const filterRafRef = useRef(null);
  const rawVideoElRef = useRef(null);
  const callIdRef = useRef(null);

  // Boot: create/get the call, then join Agora channel
  useEffect(() => {
    (async () => {
      let c;
      try {
        if (modelId) {
          const { data } = await api.post("/calls/start", { model_id: modelId, kind: "standard" });
          c = data;
        } else {
          const { data } = await api.get(`/calls/${callId}`);
          c = data;
        }
        if (!c.model) {
          const { data: m } = await api.get(`/models/${c.model_id}`);
          c.model = m;
        }
        callIdRef.current = c?.id || null;
        setCall(c);
        await refreshWallet();
      } catch (e) {
        toast.error(e.response?.data?.detail || "Could not start call");
        setTimeout(() => nav("/app/discover", { replace: true }), 1400);
        return;
      }

      // Join Agora channel
      if (c.agora?.app_id && c.agora?.token) {
        try {
          const session = await joinAgoraChannel({
            appId: c.agora.app_id,
            channel: c.agora.channel,
            token: c.agora.token,
            uid: c.agora.uid,
            onRemoteVideo: (user) => {
              setRemoteConnected(true);
              if (remoteVideoRef.current) {
                remoteVideoRef.current.innerHTML = "";
                user.videoTrack?.play(remoteVideoRef.current);
              }
            },
            onRemoteLeft: () => {
              setRemoteConnected(false);
              if (remoteVideoRef.current) remoteVideoRef.current.innerHTML = "";
            },
          });
          agoraRef.current = session;
          if (localVideoRef.current) {
            localVideoRef.current.innerHTML = "";
            session.camTrack?.play(localVideoRef.current);
          }
        } catch (e) {
          console.error("Agora join failed", e);
          setConnectError(e.message || "Could not access camera/microphone");
          toast.error("Camera/mic permission needed to start the call");
        }
      } else {
        setConnectError("Agora keys not configured on server");
      }
    })();

    return () => {
      clearInterval(timerRef.current);
      clearInterval(tickRef.current);
      agoraRef.current?.cleanup?.();
      // Safety: if a call was created but never explicitly ended, tell the server
      // so the model doesn't stay marked "busy" forever.
      if (callIdRef.current && !endedRef.current) {
        api.post(`/calls/${callIdRef.current}/end`).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Timer + billing tick — the tick is PAUSED while a top-up drawer is open so
  // a mid-call recharge (which happens over 30-60 s in a Stripe Checkout tab)
  // can't accidentally end the call before the webhook credits the coins.
  useEffect(() => {
    if (!call) return;
    timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    tickRef.current = setInterval(async () => {
      if (showTopUp) return;   // <— paused during recharge (Msg 1085 fix)
      try {
        const { data } = await api.post(`/calls/${call.id}/tick`);
        if (data.ended) {
          toast.error("Call ended: insufficient coins");
          endCall(true);
        } else if (data.billed > 0) {
          await refreshWallet();
        }
      } catch {}
    }, 15000);
    return () => { clearInterval(timerRef.current); clearInterval(tickRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call?.id, showTopUp]);

  const endCall = (auto = false) => {
    if (endedRef.current) return;
    endedRef.current = true;
    clearInterval(timerRef.current); clearInterval(tickRef.current);
    // Always fire /end when we have a call id so busy state is cleared server-side
    const cid = callIdRef.current || call?.id;
    if (cid && !auto) {
      api.post(`/calls/${cid}/end`).catch(() => {});
    }
    try { Promise.resolve(agoraRef.current?.cleanup?.()).catch(() => {}); } catch {}
    refreshWallet().catch(() => {});
    // Show the rating modal in-place instead of navigating away instantly.
    // We keep it on the same screen so the fan sees who they're rating.
    if (call?.model_id) setShowRate(true);
    else nav("/app/discover", { replace: true });
  };

  const closeRateAndLeave = () => {
    setShowRate(false);
    nav("/app/discover", { replace: true });
  };

  const toggleMute = async () => {
    const next = !muted;
    setMuted(next);
    await agoraRef.current?.micTrack?.setEnabled(!next);
  };

  const toggleCam = async () => {
    const next = !camOff;
    setCamOff(next);
    await agoraRef.current?.camTrack?.setEnabled(!next);
  };

  // ---------- Camera flip (front <-> back) ----------
  const flipCamera = async () => {
    if (flipping || !agoraRef.current) return;
    setFlipping(true);
    const next = facingMode === "user" ? "environment" : "user";
    try {
      // Grab the currently-active camera deviceId so we can force a DIFFERENT one
      const curDev = agoraRef.current?.camTrack?.getMediaStreamTrack?.().getSettings?.().deviceId;
      const newTrack = await createCameraTrack(next, curDev);
      await agoraRef.current.replaceVideoTrack(newTrack);
      if (localVideoRef.current) {
        localVideoRef.current.innerHTML = "";
        newTrack.play(localVideoRef.current);
      }
      setFacingMode(next);
      toast.success(next === "environment" ? "📷 Back camera" : "📷 Front camera");
    } catch (e) {
      console.warn("camera flip failed", e);
      toast.error(e?.message || "Couldn't switch camera");
    } finally {
      setFlipping(false);
    }
  };

  // ---------- Face filters ----------
  const applyFilter = async (filterKey) => {
    setActiveFilter(filterKey);
    setShowFilters(false);
    // Publish the filter over Agora so the model sees it too
    const meta = CSS_FILTERS.find((f) => f.key === filterKey);
    try {
      await agoraRef.current?.setPublishedFilter?.(filterKey === "none" ? null : meta?.css);
    } catch (e) {
      console.warn("[filter] setPublishedFilter failed", e);
    }
  };

  // ---------- Friends ----------
  useEffect(() => {
    if (!call?.model_id) return;
    api.get(`/friends/${call.model_id}/status`).then((r) => setIsFriend(!!r.data?.is_friend)).catch(() => {});
  }, [call?.model_id]);

  const toggleFriend = async () => {
    if (!call?.model_id) return;
    try {
      if (isFriend) {
        await api.delete(`/friends/${call.model_id}`);
        setIsFriend(false);
        toast.info(`Removed ${call.model?.name} from friends`);
      } else {
        await api.post(`/friends/${call.model_id}`);
        setIsFriend(true);
        toast.success(`Added ${call.model?.name} to friends 💕`);
      }
    } catch (e) {
      toast.error("Failed");
    }
  };

  const flyGift = (emoji, name = "") => {
    setFlying({ emoji, name, id: Date.now() });
    setTimeout(() => setFlying(null), 2400);
  };

  // In-call chat — only show messages sent DURING this call session (no history leak)
  const loadCallChat = async () => {
    if (!call) return;
    try {
      const { data } = await api.get(`/messages/${call.model_id}?call_id=${call.id}`);
      setChatMessages(data.messages || []);
    } catch {}
  };

  // Only load once on mount (server messages sent DURING this call)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (call) loadCallChat(); }, [call?.id]);

  useAppWebSocket((event) => {
    if (event?.type === "new_message" && call && event.from_model_id === call.model_id) {
      loadCallChat();
    }
    if (event?.type === "gift_sent") {
      flyGift(event.emoji, event.gift_name || event.name);
    }
    if (event?.type === "call_ended" && call && event.call_id === call.id) {
      toast.info(`Call ended by ${event.by === "model" ? call.model?.name : "you"}`);
      endCall(true);
    }
    if (event?.type === "call_declined" && call && event.call_id === call.id) {
      toast.info(`${call.model?.name} declined the call. ${event.refund ? `${event.refund} coins refunded.` : ""}`);
      endCall(true);
    }
    if (event?.type === "wallet_topup") {
      // Msg 1085 — mid-call recharge landed. Refresh balance so the next tick
      // sees the new coins immediately.
      refreshWallet();
      toast.success(`+${event.coins} coins landed — call continues`);
    }
  });

  const sendCallMessage = async () => {
    if (!chatText.trim() || !call) return;
    const t = chatText; setChatText("");
    // Optimistic append so the caller sees their message instantly
    const optimistic = {
      id: `tmp-${Date.now()}`,
      sender: "user",
      text: t,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setChatMessages((prev) => [...prev, optimistic]);
    try {
      await api.post(`/messages/${call.model_id}`, { text: t, call_id: call.id });
      loadCallChat();
    } catch (e) {
      setChatMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setChatText(t);
      toast.error("Send failed");
    }
  };

  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;

  if (!call) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-[#050507]">
        <div className="text-white/70 text-center">
          <div className="w-12 h-12 rounded-full border-2 border-white/20 border-t-[#FF2A9D] animate-spin mx-auto mb-3" />
          <p>Connecting…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto bg-black overflow-hidden">
      {/* Remote (model) video container — real Agora feed OR animated portrait fallback */}
      <div ref={remoteVideoRef} className="absolute inset-0 w-full h-full bg-black" />
      {!remoteConnected && (
        <motion.img
          initial={{ scale: 1.15, filter: "blur(20px)" }}
          animate={{ scale: [1.05, 1.12, 1.05], filter: "blur(0px)" }}
          transition={{ scale: { duration: 12, repeat: Infinity, ease: "easeInOut" }, filter: { duration: 1.2 } }}
          src={call.model?.photo_url}
          alt=""
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/70 pointer-events-none" />

      {/* Top bar */}
      <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-10">
        <div className="glass px-3 py-1.5 rounded-full flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full pulse-dot ${remoteConnected ? "bg-[#00E676]" : "bg-[#F59E0B]"}`} />
          {call.model?.country_code && (
            <img
              data-testid="call-model-flag"
              src={`https://flagcdn.com/w20/${call.model.country_code}.png`}
              alt={call.model.country || call.model.country_code}
              title={call.model.country || call.model.country_code}
              className="w-4 h-3 rounded-[2px] shrink-0"
            />
          )}
          <span className="text-xs font-bold text-white">
            {call.model?.name}{" "}
            {!remoteConnected && <span className="text-white/60 font-normal">· waiting…</span>}
          </span>
          {call.kind === "private" && <Lock size={12} className="text-[#FF2A9D]" />}
        </div>
        <div className="glass px-3 py-1.5 rounded-full flex items-center gap-2 font-mono">
          <span className="text-white font-bold text-sm" data-testid="call-timer">
            {String(min).padStart(2, "0")}:{String(sec).padStart(2, "0")}
          </span>
          <span className="text-white/40">·</span>
          <span className="text-[#F59E0B] font-bold text-sm" data-testid="call-coins">
            {user?.coins ?? 0} 🪙
          </span>
        </div>
      </div>

      {/* Local self-view */}
      <div className="absolute top-16 right-4 w-28 h-40 rounded-2xl bg-[#1a1a22] border border-white/25 shadow-2xl overflow-hidden z-10">
        <div
          ref={localVideoRef}
          data-testid="call-local-video"
          className={`w-full h-full ${camOff ? "opacity-0" : "opacity-100"}`}
          style={{ filter: CSS_FILTERS.find((f) => f.key === activeFilter)?.css || "none" }}
        />
        {(camOff || connectError) && (
          <div className="absolute inset-0 grid place-items-center bg-[#1a1a22] text-white/60 text-[10px] p-2 text-center">
            {connectError ? "Camera off" : <VideoCameraSlash size={22} weight="duotone" />}
          </div>
        )}
        {activeFilter !== "none" && (
          <div className="absolute bottom-1.5 left-1.5 right-1.5 text-center text-[9px] text-white font-bold bg-black/60 backdrop-blur-sm rounded-full px-1 py-0.5">
            {CSS_FILTERS.find((f) => f.key === activeFilter)?.label}
          </div>
        )}
      </div>

      {/* Secondary action row (friend + filter) */}
      <div className="absolute top-16 left-4 z-10 flex flex-col gap-2">
        <button
          data-testid="call-add-friend"
          onClick={toggleFriend}
          className={`w-11 h-11 rounded-full grid place-items-center backdrop-blur-md border shadow-lg transition-all ${
            isFriend ? "bg-white/10 border-white/30 text-white" : "bg-[#7C3AED]/90 border-[#7C3AED] text-white"
          }`}
          title={isFriend ? "Remove friend" : "Add as friend"}
        >
          {isFriend ? <UserMinus size={18} weight="bold" /> : <UserPlus size={18} weight="bold" />}
        </button>
        <button
          data-testid="call-filter-toggle"
          onClick={() => setShowFilters((v) => !v)}
          className={`w-11 h-11 rounded-full grid place-items-center backdrop-blur-md border shadow-lg ${
            activeFilter !== "none" ? "bg-[#FF2A9D] border-[#FF2A9D] text-white" : "bg-black/40 border-white/20 text-white"
          }`}
          title="Face filters"
        >
          <Sparkle size={18} weight="fill" />
        </button>
      </div>

      <AnimatePresence>
        {flying && <GiftEffect key={flying.id} gift={flying} />}
      </AnimatePresence>

      {/* Chat + inline call controls (mic, gift, hangup) — one compact row */}
      <div className="absolute left-3 right-3 bottom-6 z-20 flex items-center gap-2">
        <input
          data-testid="call-chat-input"
          value={chatText} onChange={(e) => setChatText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendCallMessage()}
          placeholder={`Message ${call.model?.name || "her"}…`}
          className="flex-1 min-w-0 h-11 bg-black/50 backdrop-blur-md border border-white/20 rounded-full px-4 text-white text-sm outline-none focus:border-[#FF2A9D]"
        />
        <button
          data-testid="call-chat-send"
          onClick={sendCallMessage}
          className="w-11 h-11 rounded-full brand-gradient grid place-items-center active:scale-95 shrink-0"
          title="Send"
        >
          <PaperPlaneRight size={16} weight="fill" className="text-white" />
        </button>
        <button
          data-testid="call-mute"
          onClick={toggleMute}
          className={`w-9 h-9 rounded-full grid place-items-center shrink-0 backdrop-blur-md border ${muted ? "bg-white text-black border-white" : "bg-black/50 border-white/20 text-white"}`}
          title={muted ? "Unmute" : "Mute"}
        >
          {muted ? <MicrophoneSlash size={16} weight="fill" /> : <Microphone size={16} weight="fill" />}
        </button>
        <button
          data-testid="call-gift"
          onClick={() => setShowGift(true)}
          className="w-9 h-9 rounded-full brand-gradient grid place-items-center shrink-0"
          title="Send a gift"
        >
          <Gift size={16} weight="fill" className="text-white" />
        </button>
        <button
          data-testid="call-topup"
          onClick={() => setShowTopUp(true)}
          className="w-9 h-9 rounded-full bg-[#F59E0B] grid place-items-center shrink-0"
          title="Top up coins"
        >
          <Sparkle size={16} weight="fill" className="text-black" />
        </button>
        <button
          data-testid="call-end"
          onClick={() => endCall(false)}
          className="w-9 h-9 rounded-full bg-red-600 grid place-items-center shadow-2xl active:scale-95 shrink-0"
          title="End call"
        >
          <PhoneDisconnect size={16} weight="fill" className="text-white" />
        </button>
      </div>

      {/* ---------- Live-broadcast style chat overlay (LEFT SIDE only) ---------- */}
      {/* Feed sits above the input bar, faded at the top so it doesn't fight
          the model's face. Messages auto-translate via translated_text. */}
      <div
        data-testid="call-chat-feed"
        className="absolute left-3 bottom-[92px] z-10 w-[65%] max-w-[280px] max-h-[38vh] overflow-y-auto space-y-1 pr-1"
        style={{ WebkitMaskImage: "linear-gradient(to bottom, transparent, black 30%)", maskImage: "linear-gradient(to bottom, transparent, black 30%)" }}
      >
        {chatMessages.slice(-25).map((m) => {
          const isMine = m.sender === "user";
          const showTranslation = !isMine && m.translated_text && m.translated_text !== m.text;
          return (
            <div key={m.id} className="text-xs text-left">
              {m.gift_emoji ? (
                <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#FF2A9D]/70 to-[#F59E0B]/70 rounded-full px-2 py-0.5 backdrop-blur-sm">
                  <span className="text-base">{m.gift_emoji}</span>
                  <span className="font-bold text-white">{isMine ? "You" : (call.model?.name || "Model")}</span>
                  <span className="text-white/80">sent</span>
                  <span className="font-black text-white">{m.gift_name}</span>
                </span>
              ) : (
                <span
                  className={`rounded-full px-2.5 py-1 backdrop-blur-sm inline-block max-w-full break-words ${
                    isMine ? "bg-[#7C3AED]/60 text-white" : "bg-black/45 text-white"
                  }`}
                >
                  <span className={`font-bold mr-1.5 ${isMine ? "text-white" : "text-[#F59E0B]"}`}>
                    {isMine ? "You" : (call.model?.name || "Model")}
                  </span>
                  {showTranslation ? m.translated_text : m.text}
                  {showTranslation && (
                    <span className="ml-1.5 text-[9px] text-white/50 italic">· translated</span>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* ---------------------------------------------------------------------- */}

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        modelId={call.model_id}
        inCall={true}
        callId={call.id}
        onSent={flyGift}
      />
      <FilterPicker
        open={showFilters}
        active={activeFilter}
        onClose={() => setShowFilters(false)}
        onPick={applyFilter}
      />
      <QuickTopUp open={showTopUp} onClose={() => setShowTopUp(false)} />
      <RateCallModal
        open={showRate}
        modelId={call.model_id}
        modelName={call.model?.name}
        modelPhoto={call.model?.photo_url}
        callId={call.id}
        onClose={closeRateAndLeave}
      />
    </div>
  );
}
