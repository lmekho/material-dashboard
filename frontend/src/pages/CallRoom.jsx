import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import {
  PhoneDisconnect, Gift, MicrophoneSlash, Microphone,
  VideoCamera, VideoCameraSlash, Lock, Sparkle, ArrowsClockwise,
  ChatCircleDots, X, PaperPlaneRight, UserPlus, UserMinus,
} from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";
import GiftDrawer from "@/components/GiftDrawer";
import FilterPicker, { CSS_FILTERS } from "@/components/FilterPicker";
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
  const [showChat, setShowChat] = useState(false);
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

  // Timer + billing tick
  useEffect(() => {
    if (!call) return;
    timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    tickRef.current = setInterval(async () => {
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
  }, [call?.id]);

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
    // Local preview: rely on CSS filter on the video container element (see JSX).
    // Nothing to do for Agora publishing on MVP — remote sees raw feed; local sees filter.
    // (Full canvas-track replacement is possible; kept lightweight for MVP.)
    if (filterKey === "none") {
      toast.info("Filter off");
    } else {
      const meta = CSS_FILTERS.find((f) => f.key === filterKey);
      toast.success(`Filter: ${meta?.label || filterKey}`);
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

  const flyGift = (emoji) => {
    setFlying({ emoji, id: Date.now() });
    setTimeout(() => setFlying(null), 2000);
  };

  // In-call chat
  const loadCallChat = async () => {
    if (!call) return;
    try {
      const { data } = await api.get(`/messages/${call.model_id}`);
      setChatMessages(data.messages || []);
    } catch {}
  };
  useEffect(() => { if (call && showChat) loadCallChat(); /* eslint-disable-next-line */ }, [call?.id, showChat]);

  useAppWebSocket((event) => {
    if (event?.type === "new_message" && call && event.from_model_id === call.model_id) {
      loadCallChat();
    }
    if (event?.type === "gift_sent") {
      flyGift(event.emoji);
    }
    if (event?.type === "call_ended" && call && event.call_id === call.id) {
      toast.info(`Call ended by ${event.by === "model" ? call.model?.name : "you"}`);
      endCall(true);
    }
    if (event?.type === "call_declined" && call && event.call_id === call.id) {
      toast.info(`${call.model?.name} declined the call. ${event.refund ? `${event.refund} coins refunded.` : ""}`);
      endCall(true);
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
    setCallChat((prev) => [...prev, optimistic]);
    try {
      await api.post(`/messages/${call.model_id}`, { text: t });
      loadCallChat();
    } catch (e) {
      setCallChat((prev) => prev.filter((m) => m.id !== optimistic.id));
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
        {/* Camera flip button on the self-view */}
        <button
          data-testid="call-flip-camera"
          onClick={flipCamera}
          disabled={flipping}
          className="absolute top-1.5 left-1.5 w-7 h-7 rounded-full bg-black/60 backdrop-blur-sm grid place-items-center border border-white/20 disabled:opacity-40"
          title="Flip camera"
        >
          <ArrowsClockwise size={12} weight="bold" className="text-white" />
        </button>
        {activeFilter !== "none" && (
          <div className="absolute bottom-1.5 left-1.5 right-1.5 text-center text-[9px] text-white font-bold bg-black/60 backdrop-blur-sm rounded-full px-1 py-0.5">
            {CSS_FILTERS.find((f) => f.key === activeFilter)?.label}
          </div>
        )}
      </div>

      <div ref={remoteVideoRef} className="absolute inset-0 w-full h-full bg-black" />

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
        {flying && (
          <motion.div
            key={flying.id}
            initial={{ opacity: 0, scale: 0.5, y: 100 }}
            animate={{ opacity: 1, scale: 2.5, y: -300 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 2 }}
            className="absolute left-1/2 top-1/2 -translate-x-1/2 text-7xl pointer-events-none z-20"
          >
            {flying.emoji}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="absolute bottom-6 left-4 right-4 flex items-center justify-center gap-3 z-10">
        <button
          data-testid="call-mute"
          onClick={toggleMute}
          className={`w-14 h-14 rounded-full grid place-items-center transition-all ${
            muted ? "bg-white text-black" : "bg-white/10 border border-white/20 text-white"
          }`}
        >
          {muted ? <MicrophoneSlash size={22} weight="fill" /> : <Microphone size={22} weight="fill" />}
        </button>
        <button
          data-testid="call-cam-toggle"
          onClick={toggleCam}
          className={`w-14 h-14 rounded-full grid place-items-center transition-all ${
            camOff ? "bg-white text-black" : "bg-white/10 border border-white/20 text-white"
          }`}
        >
          {camOff ? <VideoCameraSlash size={22} weight="fill" /> : <VideoCamera size={22} weight="fill" />}
        </button>
        <button
          data-testid="call-end"
          onClick={() => endCall(false)}
          className="w-16 h-16 rounded-full bg-red-600 grid place-items-center shadow-2xl active:scale-95"
        >
          <PhoneDisconnect size={26} weight="fill" className="text-white" />
        </button>
        <button
          data-testid="call-chat"
          onClick={() => setShowChat(true)}
          className="w-14 h-14 rounded-full bg-white/10 border border-white/20 text-white grid place-items-center"
        >
          <ChatCircleDots size={22} weight="fill" />
        </button>
        <button
          data-testid="call-gift"
          onClick={() => setShowGift(true)}
          className="w-14 h-14 rounded-full brand-gradient grid place-items-center"
        >
          <Gift size={22} weight="fill" className="text-white" />
        </button>
      </div>

      {showChat && (
        <motion.div
          initial={{ x: 320, opacity: 0 }} animate={{ x: 0, opacity: 1 }}
          transition={{ type: "spring", damping: 25 }}
          data-testid="call-chat-drawer"
          className="absolute right-0 top-32 bottom-28 z-30 flex flex-col rounded-l-2xl w-[75%] max-w-[300px] bg-black/25 backdrop-blur-md border border-white/10"
        >
          <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
            <p className="font-display font-bold text-white text-sm">Chat</p>
            <button data-testid="call-chat-close" onClick={() => setShowChat(false)} className="w-7 h-7 grid place-items-center rounded-full bg-white/10">
              <X size={14} className="text-white" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1.5">
            {chatMessages.slice(-30).map((m) => (
              <div key={m.id} className={`flex ${m.sender === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] px-3 py-1.5 rounded-2xl text-xs ${
                  m.sender === "user"
                    ? "bg-[#FF2A9D]/70 text-white"
                    : "bg-white/15 text-white"
                }`}>
                  {m.gift_emoji ? <><span className="text-base mr-1">{m.gift_emoji}</span>{m.gift_name}</> : m.text}
                </div>
              </div>
            ))}
            {chatMessages.length === 0 && <p className="text-white/40 text-center py-2 text-xs">Say hi</p>}
          </div>
          <div className="px-2 py-2 flex items-center gap-1.5 border-t border-white/10">
            <input
              data-testid="call-chat-input"
              value={chatText} onChange={(e) => setChatText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendCallMessage()}
              placeholder="Message…"
              className="flex-1 h-9 bg-white/10 border border-white/10 rounded-full px-3 text-white text-xs outline-none focus:border-[#FF2A9D]"
            />
            <button data-testid="call-chat-send" onClick={sendCallMessage} className="w-9 h-9 rounded-full brand-gradient grid place-items-center">
              <PaperPlaneRight size={14} weight="fill" className="text-white" />
            </button>
          </div>
        </motion.div>
      )}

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
    </div>
  );
}
