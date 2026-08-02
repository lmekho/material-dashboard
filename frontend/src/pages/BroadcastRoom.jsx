import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import {
  X, Broadcast, Users, Coins, Heart, PaperPlaneRight, Sparkle,
} from "@phosphor-icons/react";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { joinAgoraChannel } from "@/lib/agora";

/**
 * Model's live broadcasting page. Opens camera + mic, publishes as host on the
 * Agora channel created by /model/live/toggle. Receives live_message events and
 * shows the live chat feed + viewer count.
 *
 * Reached from ModelDashboard "Go Live" button, which passes agora config via
 * router state to avoid a second toggle.
 */
export default function BroadcastRoom() {
  const nav = useNavigate();
  const location = useLocation();
  const passed = location.state || {};

  const [session, setSession] = useState(passed); // { session_id, channel, agora, entry_price }
  const [feed, setFeed] = useState([]);
  const [viewers, setViewers] = useState({ count: 0, viewers: [] });
  const [text, setText] = useState("");
  const [flying, setFlying] = useState(null);
  const [earnings, setEarnings] = useState(0);
  const remoteRef = useRef(null); // not used, but keep ref for API symmetry
  const localRef = useRef(null);
  const agoraRef = useRef(null);
  const feedRef = useRef(null);
  const startedAtRef = useRef(Date.now());
  const endingRef = useRef(false);

  useEffect(() => {
    (async () => {
      let s = passed?.session_id ? passed : null;
      if (!s) {
        // Fallback: user landed on this page directly — toggle live now
        try {
          const { data } = await api.post("/model/live/toggle");
          if (!data.is_live) {
            toast.error("Couldn't start broadcast");
            nav("/model/dashboard");
            return;
          }
          s = data;
          setSession(data);
        } catch (e) {
          toast.error(e.response?.data?.detail || "Live broadcast failed to start");
          nav("/model/dashboard");
          return;
        }
      }
      // Publish camera to Agora
      if (s.agora?.app_id) {
        try {
          const rt = await joinAgoraChannel({
            appId: s.agora.app_id,
            channel: s.agora.channel,
            token: s.agora.token,
            uid: s.agora.uid,
          });
          agoraRef.current = rt;
          if (localRef.current) {
            localRef.current.innerHTML = "";
            rt.camTrack?.play(localRef.current);
          }
        } catch (e) {
          toast.error("Camera/mic permission needed to broadcast");
        }
      }
      loadViewers();
    })();
    return () => {
      // Fire-and-forget: cleanup Agora + end broadcast on unmount
      try { agoraRef.current?.cleanup?.(); } catch {}
      if (!endingRef.current) {
        api.post("/model/live/toggle").catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadViewers = async () => {
    try {
      const { data } = await api.get(`/live/${passed.model_id || ""}/viewers`);
      setViewers(data);
    } catch {}
  };

  useAppWebSocket((event) => {
    if (!event) return;
    if (event.type === "live_message") {
      setFeed((f) => [...f, event].slice(-100));
      if (event.gift) {
        setFlying({ emoji: event.gift.emoji, id: Date.now() });
        setEarnings((e) => e + Math.floor(event.gift.cost / 2));
        setTimeout(() => setFlying(null), 2000);
      }
    } else if (event.type === "live_viewer_joined") {
      setViewers((v) => ({ ...v, count: v.count + 1 }));
      setEarnings((e) => e + Math.floor((event.coins || 0) / 2));
      setFeed((f) => [...f, { system: true, text: `${event.user_name} entered the room 💫`, created_at: new Date().toISOString() }].slice(-100));
    } else if (event.type === "live_viewer_left") {
      setViewers((v) => ({ ...v, count: Math.max(0, v.count - 1) }));
    }
  });

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [feed]);

  const endBroadcast = async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    try {
      await agoraRef.current?.cleanup?.();
    } catch {}
    try {
      await api.post("/model/live/toggle");
    } catch {}
    toast.success(`Broadcast ended · +${earnings} coins earned`);
    nav("/model/dashboard");
  };

  const sendText = async () => {
    if (!text.trim()) return;
    // Model's own chat in the live room broadcasts as a system-styled message
    setFeed((f) => [...f, {
      user_name: "You",
      isHost: true,
      text,
      created_at: new Date().toISOString(),
    }]);
    setText("");
  };

  const uptime = () => {
    const s = Math.floor((Date.now() - startedAtRef.current) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  };
  const [, force] = useState(0);
  useEffect(() => {
    const i = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(i);
  }, []);

  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto bg-black overflow-hidden">
      <div ref={localRef} className="absolute inset-0 bg-black" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/70 pointer-events-none" />

      {/* Top bar */}
      <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-20">
        <button
          data-testid="broadcast-close"
          onClick={endBroadcast}
          className="w-10 h-10 rounded-full bg-red-600 grid place-items-center shadow-lg"
          title="End broadcast"
        >
          <X size={18} weight="bold" className="text-white" />
        </button>
        <div className="flex items-center gap-2">
          <div className="px-3 py-1.5 rounded-full bg-[#FF2A9D] flex items-center gap-1.5 shadow-lg">
            <Broadcast size={14} weight="fill" className="text-white" />
            <span className="text-xs font-black text-white uppercase">Broadcasting</span>
          </div>
          <div data-testid="broadcast-viewer-count" className="glass px-3 py-1.5 rounded-full flex items-center gap-1.5">
            <Users size={14} weight="fill" className="text-white" />
            <span className="text-xs font-bold text-white">{viewers.count}</span>
          </div>
          <div className="glass px-3 py-1.5 rounded-full flex items-center gap-1.5">
            <span className="text-[10px] text-white/50 font-mono">{uptime()}</span>
          </div>
        </div>
      </div>

      {/* Earnings pill */}
      <div className="absolute top-20 left-4 z-10 glass rounded-2xl px-3 py-2 flex items-center gap-2">
        <Coins size={16} weight="fill" className="text-[#F59E0B]" />
        <div>
          <p className="text-[9px] text-white/50 uppercase tracking-wider font-bold">Live earnings</p>
          <p className="font-mono font-black text-[#F59E0B]" data-testid="broadcast-earnings">{earnings} 🪙</p>
        </div>
      </div>

      {/* Flying gift */}
      <AnimatePresence>
        {flying && (
          <motion.div
            key={flying.id}
            initial={{ opacity: 0, scale: 0.5, y: 120 }}
            animate={{ opacity: 1, scale: 2.6, y: -260 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 2 }}
            className="absolute left-1/2 top-1/2 -translate-x-1/2 text-7xl pointer-events-none z-20"
          >
            {flying.emoji}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Chat feed */}
      <div
        ref={feedRef}
        className="absolute bottom-24 left-3 right-3 max-h-[45vh] overflow-y-auto z-10 space-y-1 pr-2"
        style={{ WebkitMaskImage: "linear-gradient(to bottom, transparent, black 30%)", maskImage: "linear-gradient(to bottom, transparent, black 30%)" }}
      >
        {feed.length === 0 && (
          <p className="text-white/40 text-xs">Waiting for viewers to say hi…</p>
        )}
        {feed.slice(-40).map((f, i) => (
          <div key={i} className="text-xs text-white">
            {f.system ? (
              <span className="glass rounded-full px-2 py-0.5 text-[#FF2A9D]">{f.text}</span>
            ) : f.gift ? (
              <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#FF2A9D]/70 to-[#F59E0B]/70 rounded-full px-2 py-0.5 backdrop-blur-sm">
                <span className="text-lg">{f.gift.emoji}</span>
                <span className="font-bold">{f.user_name}</span>
                <span className="text-white/80">sent a</span>
                <span className="font-black">{f.gift.name}</span>
              </span>
            ) : (
              <span className={`rounded-full px-2 py-0.5 backdrop-blur-sm inline-block max-w-full ${f.isHost ? "bg-[#7C3AED]/60" : "bg-black/40"}`}>
                <span className={`font-bold ${f.isHost ? "text-white" : "text-[#F59E0B]"}`}>{f.user_name}</span>
                <span className="ml-2">{f.text}</span>
              </span>
            )}
          </div>
        ))}
      </div>

      <div className="absolute bottom-4 left-3 right-3 z-20 flex items-center gap-2">
        <input
          data-testid="broadcast-chat-input"
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendText()}
          placeholder="Reply to your fans…"
          className="flex-1 h-12 bg-black/50 backdrop-blur-md border border-white/20 rounded-full px-4 text-white text-sm outline-none focus:border-[#FF2A9D]"
        />
        <button
          data-testid="broadcast-chat-send"
          onClick={sendText}
          className="w-12 h-12 rounded-full brand-gradient grid place-items-center"
        >
          <PaperPlaneRight size={18} weight="fill" className="text-white" />
        </button>
        <button
          data-testid="broadcast-end"
          onClick={endBroadcast}
          className="h-12 px-4 rounded-full bg-red-600 text-white font-black text-xs shadow-lg"
        >END</button>
      </div>
    </div>
  );
}
