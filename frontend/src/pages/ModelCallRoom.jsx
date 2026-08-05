import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import {
  PhoneDisconnect, MicrophoneSlash, Microphone,
  VideoCamera, VideoCameraSlash, Lock, PaperPlaneRight, Gift,
  Sparkle, ArrowsClockwise, UserPlus, UserMinus,
} from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { joinAgoraChannel, createCameraTrack } from "@/lib/agora";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import FilterPicker, { CSS_FILTERS } from "@/components/FilterPicker";

export default function ModelCallRoom() {
  const { callId } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();

  const [call, setCall] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [peerJoined, setPeerJoined] = useState(false);
  const [flying, setFlying] = useState(null);
  const [connectError, setConnectError] = useState(null);
  const [chatText, setChatText] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilter, setActiveFilter] = useState("none");
  const [facingMode, setFacingMode] = useState("user");
  const [flipping, setFlipping] = useState(false);
  const [isFriend, setIsFriend] = useState(false);

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const agoraRef = useRef(null);
  const timerRef = useRef(null);
  const endedRef = useRef(false);

  useEffect(() => {
    (async () => {
      const raw = sessionStorage.getItem(`gm_agora_${callId}`);
      if (!raw) { toast.error("No call credentials"); nav("/model/dashboard"); return; }
      const agora = JSON.parse(raw);
      let callData = null;
      try {
        const { data } = await api.get("/model/incoming_calls");
        callData = data.find((c) => c.id === callId) || null;
      } catch {}
      // Fallback: fetch the call directly (needed for caller.country_code + user_id)
      if (!callData) {
        try {
          const { data } = await api.get(`/model/calls/${callId}`);
          callData = data;
        } catch {}
      }
      setCall(callData || { id: callId, kind: "standard", rate_per_min: 120, caller: {}, model_id: user?.id });

      // Give mobile Chrome ~600ms breathing room to release the camera from the
      // previous broadcast session before we re-acquire it. Without this, some
      // Android WebView / Chrome versions return a black video frame.
      await new Promise((r) => setTimeout(r, 600));

      try {
        const session = await joinAgoraChannel({
          appId: agora.app_id, channel: agora.channel, token: agora.token, uid: agora.uid,
          onRemoteVideo: (u) => {
            setRemoteConnected(true);
            setPeerJoined(true);
            if (remoteVideoRef.current) {
              remoteVideoRef.current.innerHTML = "";
              u.videoTrack?.play(remoteVideoRef.current);
            }
          },
          onRemoteLeft: () => {
            setRemoteConnected(false);
            if (remoteVideoRef.current) remoteVideoRef.current.innerHTML = "";
          },
          onPeerJoined: () => setPeerJoined(true),
        });
        agoraRef.current = session;
        if (localVideoRef.current) {
          localVideoRef.current.innerHTML = "";
          session.camTrack?.play(localVideoRef.current);
        }
      } catch (e) {
        console.error("[ModelCallRoom] Agora join failed", e);
        setConnectError(e.message || "Camera/mic permission denied");
        toast.error(`Camera/mic error: ${e.message || "please allow permissions"}`, { duration: 6000 });
      }
    })();

    return () => { clearInterval(timerRef.current); agoraRef.current?.cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timerRef.current);
  }, []);

  const loadCallChat = async () => {
    if (!call) return;
    try {
      const startedAt = new Date(call.started_at || Date.now()).getTime();
      const { data } = await api.get(`/model/messages/${call.user_id}`);
      // Only show messages from THIS call session — no history leak
      const fresh = (data.messages || []).filter((m) => {
        const t = new Date(m.created_at).getTime();
        return t >= startedAt - 2000;
      });
      setChatMessages(fresh);
    } catch {}
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (call) loadCallChat(); }, [call?.id]);

  useAppWebSocket((event) => {
    if (event?.type === "new_message" && call && event.from_user_id === call.user_id) {
      loadCallChat();
    }
    if (event?.type === "gift_sent") {
      setFlying({ emoji: event.emoji, id: Date.now() });
      setTimeout(() => setFlying(null), 2000);
    }
    if (event?.type === "call_ended" && call && event.call_id === call.id) {
      toast.info(`Call ended by ${event.by === "user" ? call?.caller?.display_name || "viewer" : "you"}`);
      endCall(true);
    }
  });

  const endCall = (auto = false) => {
    if (endedRef.current) return;
    endedRef.current = true;
    clearInterval(timerRef.current);
    if (call && !auto) {
      api.post(`/model/calls/${call.id}/end`).catch(() => {});
    }
    try { Promise.resolve(agoraRef.current?.cleanup?.()).catch(() => {}); } catch {}
    sessionStorage.removeItem(`gm_agora_${callId}`);
    nav("/model/dashboard", { replace: true });
  };

  const decline = () => {
    if (!call) return;
    api.post(`/model/calls/${call.id}/decline`).catch(() => {});
    endCall(true);
  };

  const sendCallMessage = async () => {
    if (!chatText.trim() || !call) return;
    const t = chatText; setChatText("");
    // Optimistic append so the model sees her message instantly
    const optimistic = {
      id: `tmp-${Date.now()}`,
      sender: "model",
      text: t,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setChatMessages((prev) => [...prev, optimistic]);
    try {
      await api.post(`/model/messages/${call.user_id}`, { text: t });
      loadCallChat();
    } catch (e) {
      setChatMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setChatText(t);
      toast.error("Send failed");
    }
  };

  const toggleMute = async () => { const n = !muted; setMuted(n); await agoraRef.current?.micTrack?.setEnabled(!n); };
  const toggleCam = async () => { const n = !camOff; setCamOff(n); await agoraRef.current?.camTrack?.setEnabled(!n); };

  const flipCamera = async () => {
    if (flipping || !agoraRef.current) return;
    setFlipping(true);
    const next = facingMode === "user" ? "environment" : "user";
    try {
      const curDev = agoraRef.current?.camTrack?.getMediaStreamTrack?.().getSettings?.().deviceId;
      const newTrack = await createCameraTrack(next, curDev);
      await agoraRef.current.replaceVideoTrack(newTrack);
      if (localVideoRef.current) { localVideoRef.current.innerHTML = ""; newTrack.play(localVideoRef.current); }
      setFacingMode(next);
      toast.success(next === "environment" ? "📷 Back camera" : "📷 Front camera");
    } catch (e) {
      console.warn("camera flip failed", e);
      toast.error(e?.message || "Couldn't switch camera");
    }
    finally { setFlipping(false); }
  };

  const applyFilter = async (k) => {
    setActiveFilter(k);
    setShowFilters(false);
    // Publish the filter over Agora so the viewer sees it too
    const cssFilter = CSS_FILTERS.find((f) => f.key === k)?.css;
    try {
      await agoraRef.current?.setPublishedFilter?.(k === "none" ? null : cssFilter);
    } catch (e) {
      console.warn("[filter] setPublishedFilter failed", e);
    }
  };

  // Friend request (model → user) — uses dedicated model-side endpoints
  useEffect(() => {
    if (!call?.user_id) return;
    api.get(`/model/friends/${call.user_id}/status`).then((r) => setIsFriend(!!r.data?.is_friend)).catch(() => {});
  }, [call?.user_id]);

  const toggleFriend = async () => {
    if (!call?.user_id) return;
    try {
      if (isFriend) {
        await api.delete(`/model/friends/${call.user_id}`);
        setIsFriend(false);
        toast.info("Removed from friends");
      } else {
        await api.post(`/model/friends/${call.user_id}`);
        setIsFriend(true);
        toast.success(`Sent friend request 💕`);
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    }
  };

  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;

  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto bg-black overflow-hidden">
      {/* Remote (viewer) video — full screen when connected */}
      <div
        ref={remoteVideoRef}
        className={`absolute inset-0 w-full h-full bg-black transition-opacity duration-300 ${
          remoteConnected ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Waiting-for-viewer overlay: caller avatar + spinner (shown over model's own full-screen camera) */}
      {!remoteConnected && (
        <div className="absolute inset-0 z-[5] pointer-events-none">
          <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/25 to-black/80" />
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 grid place-items-center px-6">
            {call?.caller?.avatar_url ? (
              <img
                src={call.caller.avatar_url}
                alt=""
                className="w-28 h-28 rounded-full object-cover border-4 border-white/25 shadow-2xl mb-4"
              />
            ) : (
              <div className="w-28 h-28 rounded-full bg-white/10 border-4 border-white/25 grid place-items-center text-4xl mb-4">
                💫
              </div>
            )}
            <div className="w-14 h-14 rounded-full border-2 border-white/20 border-t-[#FF2A9D] animate-spin mb-3" />
            <p className="text-white font-black text-lg text-center">
              {peerJoined
                ? `${call?.caller?.display_name || "Your fan"} joined · waiting for their camera…`
                : `Connecting ${call?.caller?.display_name || "your fan"}…`}
            </p>
            <p className="text-white/70 text-xs mt-1 text-center">
              {peerJoined
                ? "Their camera may still be loading or off"
                : "Your camera is live · they'll see you shortly"}
            </p>
            {connectError && (
              <div className="mt-4 mx-2 px-4 py-3 rounded-2xl bg-red-500/20 border border-red-500/60 pointer-events-auto">
                <p className="text-red-300 font-bold text-xs">⚠️ Camera / mic problem</p>
                <p className="text-white/80 text-[11px] mt-1 break-words">{connectError}</p>
                <p className="text-white/50 text-[10px] mt-2">Allow camera & mic permissions in your browser settings, then rejoin.</p>
              </div>
            )}
            <button
              data-testid="model-call-decline"
              onClick={decline}
              className="mt-5 h-11 px-6 rounded-full bg-red-600 text-white font-black text-sm pointer-events-auto shadow-2xl active:scale-95"
            >Decline call</button>
          </div>
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/70 pointer-events-none" />

      <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-10">
        <div className="glass px-3 py-1.5 rounded-full flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full pulse-dot ${remoteConnected ? "bg-[#00E676]" : "bg-[#F59E0B]"}`} />
          {call?.caller?.country_code && (
            <img
              data-testid="model-call-caller-flag"
              src={`https://flagcdn.com/w20/${call.caller.country_code}.png`}
              alt={call.caller.country || call.caller.country_code}
              title={call.caller.country || call.caller.country_code}
              className="w-4 h-3 rounded-[2px]"
            />
          )}
          <span className="text-xs font-bold text-white">
            {call?.caller?.display_name || "Viewer"}
            {call?.caller?.country && <span className="text-white/60 font-normal ml-1">· {call.caller.country}</span>}
          </span>
          {call?.kind === "private" && <Lock size={12} className="text-[#FF2A9D]" />}
        </div>
        <div className="glass px-3 py-1.5 rounded-full font-mono">
          <span className="text-white font-bold text-sm">
            {String(min).padStart(2, "0")}:{String(sec).padStart(2, "0")}
          </span>
        </div>
      </div>

      {/* Secondary action column (friend + filter) */}
      <div className="absolute top-16 left-4 z-10 flex flex-col gap-2">
        <button
          data-testid="model-call-add-friend"
          onClick={toggleFriend}
          className={`w-11 h-11 rounded-full grid place-items-center backdrop-blur-md border shadow-lg transition-all ${
            isFriend ? "bg-white/10 border-white/30 text-white" : "bg-[#7C3AED]/90 border-[#7C3AED] text-white"
          }`}
          title={isFriend ? "Remove friend" : "Add as friend"}
        >
          {isFriend ? <UserMinus size={18} weight="bold" /> : <UserPlus size={18} weight="bold" />}
        </button>
        <button
          data-testid="model-call-filter"
          onClick={() => setShowFilters(true)}
          className={`w-11 h-11 rounded-full grid place-items-center backdrop-blur-md border shadow-lg ${
            activeFilter !== "none" ? "bg-[#FF2A9D] border-[#FF2A9D] text-white" : "bg-black/40 border-white/20 text-white"
          }`}
          title="Face filters"
        >
          <Sparkle size={18} weight="fill" />
        </button>
      </div>

      <div
        className={`absolute rounded-2xl bg-[#1a1a22] overflow-hidden z-[3] transition-all duration-500 ${
          remoteConnected
            ? "top-16 right-4 w-32 h-44 border border-white/25 shadow-2xl"
            : "inset-0 w-full h-full rounded-none"
        }`}
      >
        <div
          ref={localVideoRef}
          className={`w-full h-full ${camOff ? "opacity-0" : "opacity-100"}`}
          style={{ filter: CSS_FILTERS.find((f) => f.key === activeFilter)?.css || "none" }}
        />
        {(camOff || connectError) && (
          <div className="absolute inset-0 grid place-items-center bg-[#1a1a22] text-white/60 text-[10px] p-2 text-center">
            {connectError ? "Camera denied" : <VideoCameraSlash size={22} weight="duotone" />}
          </div>
        )}
        <button
          data-testid="model-call-flip"
          onClick={flipCamera}
          disabled={flipping}
          className={`absolute rounded-full bg-black/60 backdrop-blur-sm grid place-items-center border border-white/20 disabled:opacity-40 ${
            remoteConnected ? "top-1.5 left-1.5 w-7 h-7" : "top-4 left-4 w-10 h-10"
          }`}
          title="Flip camera"
        >
          <ArrowsClockwise size={remoteConnected ? 12 : 16} weight="bold" className="text-white" />
        </button>
        {activeFilter !== "none" && remoteConnected && (
          <div className="absolute bottom-1.5 left-1.5 right-1.5 text-center text-[9px] text-white font-bold bg-black/60 rounded-full px-1 py-0.5">
            {CSS_FILTERS.find((f) => f.key === activeFilter)?.label}
          </div>
        )}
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
          >{flying.emoji}</motion.div>
        )}
      </AnimatePresence>

      <div className="absolute bottom-6 left-4 right-4 flex items-center justify-center gap-3 z-10">
        <button data-testid="model-call-mute" onClick={toggleMute}
          className={`w-14 h-14 rounded-full grid place-items-center ${muted ? "bg-white text-black" : "bg-white/10 border border-white/20 text-white"}`}
        >{muted ? <MicrophoneSlash size={22} weight="fill" /> : <Microphone size={22} weight="fill" />}</button>
        <button data-testid="model-call-cam" onClick={toggleCam}
          className={`w-14 h-14 rounded-full grid place-items-center ${camOff ? "bg-white text-black" : "bg-white/10 border border-white/20 text-white"}`}
        >{camOff ? <VideoCameraSlash size={22} weight="fill" /> : <VideoCamera size={22} weight="fill" />}</button>
        <button data-testid="model-call-end" onClick={() => endCall(false)}
          className="w-16 h-16 rounded-full bg-red-600 grid place-items-center shadow-2xl active:scale-95"
        ><PhoneDisconnect size={26} weight="fill" className="text-white" /></button>
      </div>

      {/* ---------- Live-broadcast style chat overlay (LEFT SIDE only) ---------- */}
      <div
        data-testid="model-call-chat-feed"
        className="absolute left-3 bottom-[148px] z-10 w-[65%] max-w-[280px] max-h-[38vh] overflow-y-auto space-y-1 pr-1"
        style={{ WebkitMaskImage: "linear-gradient(to bottom, transparent, black 30%)", maskImage: "linear-gradient(to bottom, transparent, black 30%)" }}
      >
        {chatMessages.slice(-25).map((m) => {
          const isMine = m.sender === "model";
          const showTranslation = !isMine && m.translated_text && m.translated_text !== m.text;
          return (
            <div key={m.id} className="text-xs text-left">
              {m.gift_emoji ? (
                <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#FF2A9D]/70 to-[#F59E0B]/70 rounded-full px-2 py-0.5 backdrop-blur-sm">
                  <span className="text-base">{m.gift_emoji}</span>
                  <span className="font-bold text-white">{isMine ? "You" : (call?.caller?.display_name || "Fan")}</span>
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
                    {isMine ? "You" : (call?.caller?.display_name || "Fan")}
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

      <div className="absolute left-3 bottom-[92px] z-20 w-[65%] max-w-[280px] flex items-center gap-2">
        <input
          data-testid="model-call-chat-input"
          value={chatText} onChange={(e) => setChatText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendCallMessage()}
          placeholder={`Reply to ${call?.caller?.display_name || "your fan"}…`}
          className="flex-1 h-11 bg-black/50 backdrop-blur-md border border-white/20 rounded-full px-4 text-white text-sm outline-none focus:border-[#FF2A9D]"
        />
        <button
          data-testid="model-call-chat-send"
          onClick={sendCallMessage}
          className="w-11 h-11 rounded-full brand-gradient grid place-items-center active:scale-95 shrink-0"
        >
          <PaperPlaneRight size={16} weight="fill" className="text-white" />
        </button>
      </div>
      {/* ---------------------------------------------------------------------- */}
      <FilterPicker
        open={showFilters}
        active={activeFilter}
        onClose={() => setShowFilters(false)}
        onPick={applyFilter}
      />
    </div>
  );
}
