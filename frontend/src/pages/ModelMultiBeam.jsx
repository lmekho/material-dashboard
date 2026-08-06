import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { joinAgoraChannel } from "@/lib/agora";
import { ArrowLeft, Broadcast, X } from "@phosphor-icons/react";

/**
 * Model-side multi-beam slot. Model claims a 60-s slot, we publish her camera
 * into the room's channel, count down, then auto-leave.
 */
export default function ModelMultiBeam() {
  const { roomId } = useParams();
  const nav = useNavigate();
  const [slot, setSlot] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [error, setError] = useState(null);
  const agoraRef = useRef(null);
  const localRef = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.post(`/multi_beam/rooms/${roomId}/claim`, { kind: "model" });
        setSlot(data);
        const session = await joinAgoraChannel({
          appId: data.agora.app_id,
          channel: data.agora.channel,
          token: data.agora.token,
          uid: data.agora.uid,
        });
        agoraRef.current = session;
        if (localRef.current && session.camTrack) {
          localRef.current.innerHTML = "";
          session.camTrack.play(localRef.current);
        }
      } catch (e) {
        setError(e.response?.data?.detail || "Could not claim a slot");
      }
    })();
    return () => { agoraRef.current?.cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // Countdown
  useEffect(() => {
    if (!slot?.expires_at) return;
    const t = setInterval(() => {
      const left = Math.max(0, Math.round((new Date(slot.expires_at).getTime() - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) { clearInterval(t); leave(); }
    }, 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot?.expires_at]);

  const leave = async () => {
    try { await api.post(`/multi_beam/rooms/${roomId}/leave`); } catch {}
    try { await agoraRef.current?.cleanup?.(); } catch {}
    nav("/model/dashboard");
  };

  if (error) {
    return (
      <div className="min-h-screen bg-[#0b0b12] text-white grid place-items-center p-6">
        <div className="text-center">
          <p className="text-red-400 font-black">{error}</p>
          <button
            data-testid="mb-model-back"
            onClick={() => nav("/model/dashboard")}
            className="mt-4 h-11 px-6 rounded-full bg-white/10 text-white font-bold"
          >Back to dashboard</button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black">
      <div ref={localRef} className="absolute inset-0 w-full h-full bg-[#1a1a22]" />
      <header className="absolute top-0 inset-x-0 z-10 flex items-center justify-between p-3 bg-gradient-to-b from-black/80 to-transparent">
        <button data-testid="mb-model-close" onClick={leave} className="w-10 h-10 rounded-full bg-black/60 grid place-items-center">
          <ArrowLeft size={18} className="text-white" />
        </button>
        <div className="flex items-center gap-2">
          <Broadcast size={16} weight="fill" className="text-[#FF2A9D]" />
          <span data-testid="mb-model-timer" className={`font-black text-lg ${secondsLeft <= 10 ? "text-red-400 animate-pulse" : "text-white"}`}>
            {secondsLeft}s
          </span>
        </div>
        <button
          data-testid="mb-model-leave"
          onClick={leave}
          className="h-10 px-4 rounded-full bg-red-600 text-white font-black text-sm inline-flex items-center gap-1"
        >
          <X size={14} weight="bold" /> Leave
        </button>
      </header>
      <div className="absolute bottom-6 inset-x-0 text-center">
        <p className="text-white/80 text-xs">
          You're on stage in Multi-beam. Slot expires in {secondsLeft}s — someone else can then claim it.
        </p>
      </div>
    </div>
  );
}
