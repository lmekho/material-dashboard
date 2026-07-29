import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import {
  PhoneDisconnect, Gift, MicrophoneSlash, Microphone,
  VideoCamera, VideoCameraSlash, Lock, CameraRotate,
} from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";
import GiftDrawer from "@/components/GiftDrawer";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

/**
 * Video call room with REAL local webcam via getUserMedia().
 * "Remote" (model) side plays a Ken-Burns animated model photo since
 * seed models are not real participants. When Agora keys are provided in
 * backend .env (AGORA_APP_ID / AGORA_APP_CERTIFICATE), the /api/agora/token
 * endpoint returns real tokens — the swap-in to Agora SDK can happen there.
 */
export default function CallRoom() {
  const { callId, modelId } = useParams();
  const nav = useNavigate();
  const { refreshWallet, user } = useAuth();

  const [call, setCall] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [showGift, setShowGift] = useState(false);
  const [flying, setFlying] = useState(null);
  const [camError, setCamError] = useState(null);

  const localVideoRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const tickRef = useRef(null);
  const endedRef = useRef(false);

  // 1) start call + acquire camera
  useEffect(() => {
    (async () => {
      // acquire mic + camera first (browser will prompt)
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
          audio: true,
        });
        streamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      } catch (e) {
        setCamError(e.message || "Camera/microphone permission denied");
        toast.error("Please allow camera access to start the call");
      }

      try {
        let c;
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
        setCall(c);
        await refreshWallet();
      } catch (e) {
        toast.error(e.response?.data?.detail || "Could not start call");
        cleanup();
        nav(-1);
      }
    })();

    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cleanup = () => {
    clearInterval(timerRef.current);
    clearInterval(tickRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  // 2) run timer + billing tick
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

  const endCall = async (auto = false) => {
    if (endedRef.current) return;
    endedRef.current = true;
    if (call && !auto) {
      try { await api.post(`/calls/${call.id}/end`); } catch {}
    }
    cleanup();
    await refreshWallet();
    nav("/app/discover");
  };

  const toggleMute = () => {
    setMuted((m) => {
      const next = !m;
      streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
      return next;
    });
  };

  const toggleCam = () => {
    setCamOff((c) => {
      const next = !c;
      streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
      return next;
    });
  };

  const flyGift = (emoji) => {
    setFlying({ emoji, id: Date.now() });
    setTimeout(() => setFlying(null), 2000);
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
      {/* Remote (model) feed – animated portrait */}
      <motion.img
        initial={{ scale: 1.15, filter: "blur(20px)" }}
        animate={{ scale: [1.05, 1.12, 1.05], filter: "blur(0px)" }}
        transition={{
          scale: { duration: 12, repeat: Infinity, ease: "easeInOut" },
          filter: { duration: 1.2 },
        }}
        src={call.model?.photo_url}
        alt=""
        className="absolute inset-0 w-full h-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/70" />

      {/* Top bar */}
      <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-10">
        <div className="glass px-3 py-1.5 rounded-full flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#00E676] pulse-dot" />
          <span className="text-xs font-bold text-white">{call.model?.name}</span>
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

      {/* Local self-view (real webcam) */}
      <div className="absolute top-16 right-4 w-28 h-40 rounded-2xl bg-[#1a1a22] border border-white/25 shadow-2xl overflow-hidden z-10">
        {camError ? (
          <div className="w-full h-full grid place-items-center text-white/60 text-[10px] text-center p-2">
            Camera off<br/>(permission denied)
          </div>
        ) : (
          <>
            <video
              ref={localVideoRef}
              data-testid="call-local-video"
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover transition-opacity ${camOff ? "opacity-0" : "opacity-100"}`}
              style={{ transform: "scaleX(-1)" }}
            />
            {camOff && (
              <div className="absolute inset-0 grid place-items-center bg-[#1a1a22]">
                <VideoCameraSlash size={22} weight="duotone" className="text-white/60" />
              </div>
            )}
          </>
        )}
      </div>

      {/* Rate hint */}
      <div className="absolute top-60 left-1/2 -translate-x-1/2 glass px-3 py-1.5 rounded-full">
        <span className="text-xs font-bold text-white/80">{call.rate_per_min} coins/min</span>
      </div>

      {/* Flying gift */}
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

      {/* Bottom actions */}
      <div className="absolute bottom-6 left-4 right-4 flex items-center justify-center gap-3 z-10">
        <button
          data-testid="call-mute"
          onClick={toggleMute}
          className={`w-13 h-13 w-14 h-14 rounded-full grid place-items-center transition-all ${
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
          data-testid="call-gift"
          onClick={() => setShowGift(true)}
          className="w-14 h-14 rounded-full brand-gradient grid place-items-center"
        >
          <Gift size={22} weight="fill" className="text-white" />
        </button>
      </div>

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        modelId={call.model_id}
        inCall={true}
        callId={call.id}
        onSent={flyGift}
      />
    </div>
  );
}
