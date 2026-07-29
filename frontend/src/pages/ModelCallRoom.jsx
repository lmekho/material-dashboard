import React, { useEffect, useState, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import {
  PhoneDisconnect, MicrophoneSlash, Microphone,
  VideoCamera, VideoCameraSlash, Lock,
} from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { joinAgoraChannel } from "@/lib/agora";

/**
 * Model side of a video call.
 * Model has already gotten Agora creds from /api/model/incoming_calls.
 * They're passed via sessionStorage: gm_agora_<callId>.
 */
export default function ModelCallRoom() {
  const { callId } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();

  const [call, setCall] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [flying, setFlying] = useState(null);
  const [connectError, setConnectError] = useState(null);

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const agoraRef = useRef(null);
  const timerRef = useRef(null);
  const endedRef = useRef(false);

  useEffect(() => {
    (async () => {
      const raw = sessionStorage.getItem(`gm_agora_${callId}`);
      if (!raw) {
        toast.error("No call credentials — go back to dashboard");
        nav("/model/dashboard");
        return;
      }
      const agora = JSON.parse(raw);

      // fetch caller/call info
      let callData = null;
      try {
        const { data } = await api.get("/model/incoming_calls");
        callData = data.find((c) => c.id === callId) || null;
      } catch {}
      setCall(callData || { id: callId, kind: "standard", rate_per_min: 120, caller: {}, model_id: user?.id });

      try {
        const session = await joinAgoraChannel({
          appId: agora.app_id,
          channel: agora.channel,
          token: agora.token,
          uid: agora.uid,
          onRemoteVideo: (u) => {
            setRemoteConnected(true);
            if (remoteVideoRef.current) {
              remoteVideoRef.current.innerHTML = "";
              u.videoTrack?.play(remoteVideoRef.current);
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
        console.error(e);
        setConnectError(e.message || "Camera/microphone permission denied");
        toast.error("Please allow camera & microphone");
      }
    })();

    return () => {
      clearInterval(timerRef.current);
      agoraRef.current?.cleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timerRef.current);
  }, []);

  const endCall = async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    await agoraRef.current?.cleanup?.();
    sessionStorage.removeItem(`gm_agora_${callId}`);
    nav("/model/dashboard");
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

  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;

  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto bg-black overflow-hidden">
      {/* Remote (viewer) feed */}
      <div ref={remoteVideoRef} className="absolute inset-0 w-full h-full bg-black" />
      {!remoteConnected && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="text-center">
            <div className="w-16 h-16 rounded-full border-2 border-white/20 border-t-[#FF2A9D] animate-spin mx-auto mb-3" />
            <p className="text-white/70">Waiting for viewer…</p>
          </div>
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/70 pointer-events-none" />

      {/* Top bar */}
      <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-10">
        <div className="glass px-3 py-1.5 rounded-full flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full pulse-dot ${remoteConnected ? "bg-[#00E676]" : "bg-[#F59E0B]"}`} />
          <span className="text-xs font-bold text-white">
            {call?.caller?.display_name || "Viewer"}
          </span>
          {call?.kind === "private" && <Lock size={12} className="text-[#FF2A9D]" />}
        </div>
        <div className="glass px-3 py-1.5 rounded-full font-mono">
          <span className="text-white font-bold text-sm">
            {String(min).padStart(2, "0")}:{String(sec).padStart(2, "0")}
          </span>
        </div>
      </div>

      {/* Local (model) self view */}
      <div className="absolute top-16 right-4 w-32 h-44 rounded-2xl bg-[#1a1a22] border border-white/25 shadow-2xl overflow-hidden z-10">
        <div ref={localVideoRef} className={`w-full h-full ${camOff ? "opacity-0" : "opacity-100"}`} />
        {(camOff || connectError) && (
          <div className="absolute inset-0 grid place-items-center bg-[#1a1a22] text-white/60 text-[10px] p-2 text-center">
            {connectError ? "Camera denied" : <VideoCameraSlash size={22} weight="duotone" />}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="absolute bottom-6 left-4 right-4 flex items-center justify-center gap-3 z-10">
        <button
          data-testid="model-call-mute"
          onClick={toggleMute}
          className={`w-14 h-14 rounded-full grid place-items-center ${muted ? "bg-white text-black" : "bg-white/10 border border-white/20 text-white"}`}
        >
          {muted ? <MicrophoneSlash size={22} weight="fill" /> : <Microphone size={22} weight="fill" />}
        </button>
        <button
          data-testid="model-call-cam"
          onClick={toggleCam}
          className={`w-14 h-14 rounded-full grid place-items-center ${camOff ? "bg-white text-black" : "bg-white/10 border border-white/20 text-white"}`}
        >
          {camOff ? <VideoCameraSlash size={22} weight="fill" /> : <VideoCamera size={22} weight="fill" />}
        </button>
        <button
          data-testid="model-call-end"
          onClick={endCall}
          className="w-16 h-16 rounded-full bg-red-600 grid place-items-center shadow-2xl active:scale-95"
        >
          <PhoneDisconnect size={26} weight="fill" className="text-white" />
        </button>
      </div>
    </div>
  );
}
