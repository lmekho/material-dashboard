import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import {
  X, Broadcast, Users, Coins, Heart, PaperPlaneRight, Sparkle,
  Microphone, MicrophoneSlash, Prohibit, SpeakerSimpleSlash, SpeakerHigh, Target,
} from "@phosphor-icons/react";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { joinAgoraChannel } from "@/lib/agora";
import { useAuth } from "@/context/AuthContext";
import IncomingCallModal from "@/components/IncomingCallModal";
import { playRingtone } from "@/lib/ringtone";
import GiftEffect from "@/components/GiftEffect";
import EntryBeamBanner from "@/components/EntryBeamBanner";
import ConfirmDialog from "@/components/ConfirmDialog";

/**
 * Model's live broadcasting page.
 * Reactivity strategy:
 *   - Primary: WebSocket events (live_message, live_viewer_joined/left, live_goal_progress)
 *   - Safety net: periodic /model/live/state poll every 10s so nothing goes stale
 *   - On mount: hydrate state from /model/live/state so refresh works too
 */
export default function BroadcastRoom() {
  const nav = useNavigate();
  const location = useLocation();
  const passed = location.state || {};
  const { user } = useAuth();
  const myModelId = user?.id;

  const [session, setSession] = useState(passed);
  const [feed, setFeed] = useState([]);
  const [viewerCount, setViewerCount] = useState(0);
  const [viewers, setViewers] = useState([]);
  const [text, setText] = useState("");
  const [flying, setFlying] = useState(null);
  const [entryBeam, setEntryBeam] = useState(null);
  const [hearts, setHearts] = useState([]);
  const [earnings, setEarnings] = useState(0);
  const [muted, setMuted] = useState(false);
  const [goalCoins, setGoalCoins] = useState(0);
  const [goalProgress, setGoalProgress] = useState(0);
  const [showViewerMenu, setShowViewerMenu] = useState(null);
  const [showGoalEditor, setShowGoalEditor] = useState(false);
  const [goalDraft, setGoalDraft] = useState("");
  const [confirmState, setConfirmState] = useState({ open: false });
  const [incoming, setIncoming] = useState(null);        // pending private-show request
  const ringStopRef = useRef(null);

  const localRef = useRef(null);
  const agoraRef = useRef(null);
  const feedRef = useRef(null);
  const startedAtRef = useRef(Date.now());
  const endingRef = useRef(false);

  const hydrateState = async () => {
    try {
      const { data } = await api.get("/model/live/state");
      if (!data.is_live) return null;
      setViewerCount(data.viewer_count);
      setGoalCoins(data.goal_coins);
      setGoalProgress(data.goal_progress);
      setEarnings(data.session_earnings);
      if (data.started_at) {
        startedAtRef.current = new Date(data.started_at).getTime();
      }
      return data;
    } catch { return null; }
  };

  const loadViewers = async () => {
    if (!myModelId) return;
    try {
      const { data } = await api.get(`/live/${myModelId}/viewers`);
      setViewers(data.viewers || []);
      setViewerCount(data.count || 0);
    } catch {}
  };

  // Boot: publish camera, hydrate state, start polling safety net
  useEffect(() => {
    (async () => {
      let s = passed?.session_id ? passed : null;
      if (!s) {
        // Direct-land case: pull the current live session from backend
        const live = await hydrateState();
        if (!live) {
          toast.error("You're not broadcasting");
          nav("/model/dashboard", { replace: true });
          return;
        }
        s = { ...live, model_id: myModelId };
        setSession(s);
      } else {
        // Even when navigated from dashboard, hydrate to sync earnings/goal
        await hydrateState();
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
      try { agoraRef.current?.cleanup?.(); } catch {}
      if (!endingRef.current) {
        api.post("/model/live/toggle").catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Safety-net polling: every 10s reconcile viewers/earnings/goal from source of truth
  useEffect(() => {
    const t = setInterval(() => { hydrateState(); loadViewers(); }, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myModelId]);

  // Polling safety net for missed incoming_call events while broadcasting
  // (mobile Chrome may drop the WS silently when the tab is briefly backgrounded).
  useEffect(() => {
    const t = setInterval(async () => {
      if (incoming) return;
      try {
        const { data } = await api.get("/model/incoming_calls");
        const now = Date.now();
        const fresh = (data || []).find((c) => {
          const started = new Date(c.started_at).getTime();
          return now - started < 45000;
        });
        if (fresh) {
          setIncoming({
            type: "incoming_call",
            call_id: fresh.id,
            channel: fresh.channel,
            kind: fresh.kind,
            rate_per_min: fresh.rate_per_min,
            caller: fresh.caller,
          });
          try { ringStopRef.current?.(); } catch {}
          ringStopRef.current = playRingtone();
        }
      } catch {}
    }, 5000);
    return () => clearInterval(t);
  }, [incoming]);

  // WebSocket real-time updates (primary path)
  useAppWebSocket((event) => {
    if (!event) return;
    // Only care about events for OUR model (or events without a model_id field)
    if (event.model_id && myModelId && event.model_id !== myModelId) return;

    if (event.type === "live_message") {
      // Skip echo of our own text messages (already appended optimistically)
      if (event.user_id === myModelId && !event.gift) return;
      setFeed((f) => [...f, event].slice(-100));
      if (event.gift) {
        setFlying({ emoji: event.gift.emoji, name: event.gift.name, id: Date.now() });
        setEarnings((e) => e + Math.floor((event.gift.cost || 0) / 2));
        setTimeout(() => setFlying(null), 2400);
      }
    } else if (event.type === "live_heart") {
      // Show a floating heart on the model's side too so she sees the love
      const id = Date.now() + Math.random();
      setHearts((h) => [...h, { id, x: 40 + Math.random() * 20 }].slice(-40));
      setTimeout(() => setHearts((h) => h.filter((x) => x.id !== id)), 2400);
    } else if (event.type === "live_viewer_joined") {
      if (typeof event.viewer_count === "number") setViewerCount(event.viewer_count);
      else setViewerCount((c) => c + 1);
      setEarnings((e) => e + Math.floor((event.coins || 0) / 2));
      setFeed((f) => [...f, { system: true, text: `${event.user_name} entered the room 💫`, created_at: new Date().toISOString() }].slice(-100));
      // Iter-26: entry effect splash
      if (event.entry_effect?.emoji) {
        setFlying({ emoji: event.entry_effect.emoji, name: event.entry_effect.name, id: Date.now() });
        setTimeout(() => setFlying(null), 2400);
        setEntryBeam({ userName: event.user_name || "Someone", emoji: event.entry_effect.emoji, assetKey: event.entry_effect.asset_key });
        setTimeout(() => setEntryBeam(null), 6000);
      }
      loadViewers();
    } else if (event.type === "live_viewer_left") {
      if (typeof event.viewer_count === "number") setViewerCount(event.viewer_count);
      else setViewerCount((c) => Math.max(0, c - 1));
      loadViewers();
    } else if (event.type === "live_goal_progress") {
      setGoalCoins(event.goal_coins);
      setGoalProgress(event.goal_progress);
    } else if (event.type === "__ws_open__") {
      // On reconnect, force a hard sync
      hydrateState();
      loadViewers();
    } else if (event.type === "incoming_call") {
      // A viewer requested a private show while we're broadcasting → show accept modal
      setIncoming(event);
      try { ringStopRef.current?.(); } catch {}
      ringStopRef.current = playRingtone();
    } else if (event.type === "call_cancelled" || event.type === "call_ended") {
      if (incoming && event.call_id === incoming.call_id) {
        try { ringStopRef.current?.(); } catch {}
        setIncoming(null);
        toast.info("Viewer cancelled the private show request");
      }
    }
  });

  const acceptIncoming = async () => {
    if (!incoming) return;
    try { ringStopRef.current?.(); } catch {}
    try {
      // Fetch fresh Agora creds for THIS call before leaving the broadcast
      const { data: calls } = await api.get("/model/incoming_calls");
      const c = calls.find((x) => x.id === incoming.call_id);
      if (!c) { toast.error("Call no longer active"); setIncoming(null); return; }
      sessionStorage.setItem(`gm_agora_${c.id}`, JSON.stringify(c.agora));
      // Prevent BroadcastRoom's default cleanup from toggling live off — we're going to
      // /model/call/ which needs the broadcast to be gracefully torn down.
      endingRef.current = true;
      try { await agoraRef.current?.cleanup?.(); } catch {}
      // Explicitly end the live session so viewers get live_ended
      await api.post("/model/live/toggle").catch(() => {});
      setIncoming(null);
      nav(`/model/call/${c.id}`);
    } catch (e) {
      toast.error("Failed to join private show");
      setIncoming(null);
    }
  };

  const declineIncoming = async () => {
    if (!incoming) return;
    try { ringStopRef.current?.(); } catch {}
    try { await api.post(`/model/calls/${incoming.call_id}/decline`); } catch {}
    setIncoming(null);
  };

  const toggleMute = async () => {
    const next = !muted;
    setMuted(next);
    await agoraRef.current?.micTrack?.setEnabled(!next);
    toast.info(next ? "🔇 Mic muted" : "🎙️ Mic on");
  };

  const openGoalEditor = () => {
    setGoalDraft(String(goalCoins || 5000));
    setShowGoalEditor(true);
  };

  const saveGoal = async () => {
    const g = parseInt(goalDraft);
    if (isNaN(g) || g < 0) return;
    try {
      await api.post("/model/live/goal", { goal_coins: g });
      setGoalCoins(g);
      setShowGoalEditor(false);
      toast.success(`🎯 Goal set to ${g.toLocaleString()} coins`);
    } catch (e) { toast.error("Failed"); }
  };

  const banViewer = (uid, name) => {
    setConfirmState({
      open: true,
      title: `Ban ${name} from this live?`,
      message: "They won't be able to rejoin this session until you unban them.",
      confirmLabel: "Ban",
      tone: "danger",
      onConfirm: async () => {
        try {
          await api.post(`/model/live/ban_user/${uid}`);
          toast.success(`Banned ${name}`);
          loadViewers();
          setShowViewerMenu(null);
        } catch { toast.error("Ban failed"); }
      },
    });
  };

  const muteViewer = async (uid, name) => {
    await api.post(`/model/live/mute_user/${uid}`);
    toast.info(`Muted ${name}`);
    setShowViewerMenu(null);
  };

  const unmuteViewer = async (uid, name) => {
    try {
      await api.post(`/model/live/unmute_user/${uid}`);
      toast.success(`Unmuted ${name}`);
      setShowViewerMenu(null);
    } catch (e) { toast.error(e?.response?.data?.detail || "Failed"); }
  };

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [feed]);

  const endBroadcast = async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    try { await agoraRef.current?.cleanup?.(); } catch {}
    try { await api.post("/model/live/toggle"); } catch {}
    toast.success(`Broadcast ended · +${earnings} coins earned`);
    // replace:true so the ended live route is REMOVED from history —
    // otherwise Android/back from a subsequent chat re-opens the closed
    // live room (reported bug from Msg 1019).
    nav("/model/dashboard", { replace: true });
  };

  const sendText = async () => {
    if (!text.trim()) return;
    const t = text; setText("");
    // Optimistic append so the model sees her message instantly
    const optimistic = {
      _id: `tmp-${Date.now()}`,
      user_name: "You",
      isHost: true,
      is_host: true,
      user_id: myModelId,
      text: t,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setFeed((f) => [...f, optimistic].slice(-100));
    try {
      await api.post(`/model/live/message`, { text: t });
    } catch (e) {
      setFeed((f) => f.filter((m) => m._id !== optimistic._id));
      setText(t);
      toast.error(e.response?.data?.detail || "Send failed");
    }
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

  const goalPct = goalCoins > 0 ? Math.min(100, (goalProgress / goalCoins) * 100) : 0;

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
            <span className="text-xs font-bold text-white">{viewerCount}</span>
          </div>
          <div className="glass px-3 py-1.5 rounded-full flex items-center gap-1.5">
            <span className="text-[10px] text-white/50 font-mono">{uptime()}</span>
          </div>
        </div>
      </div>

      {/* Earnings pill (top-left, under close btn) */}
      <div className="absolute top-20 left-4 z-10 glass rounded-2xl px-3 py-2 flex items-center gap-2">
        <Coins size={16} weight="fill" className="text-[#F59E0B]" />
        <div>
          <p className="text-[9px] text-white/50 uppercase tracking-wider font-bold">Live earnings</p>
          <p className="font-mono font-black text-[#F59E0B]" data-testid="broadcast-earnings">{earnings} 🪙</p>
        </div>
      </div>

      {/* Compact tipping goal — top RIGHT so it doesn't cover chat */}
      <button
        data-testid="broadcast-goal"
        onClick={openGoalEditor}
        className="absolute top-[74px] right-3 z-10 w-[130px] glass rounded-xl px-2.5 py-2 active:scale-95 text-left"
        title={goalCoins > 0 ? "Tap to change goal" : "Set tipping goal"}
      >
        <div className="flex items-center justify-between mb-1">
          <span className="text-[9px] uppercase tracking-widest font-black text-white/70 flex items-center gap-1">
            <Target size={10} weight="fill" className="text-[#F59E0B]" /> Goal
          </span>
          <span className="text-[9px] text-[#F59E0B] font-mono font-black">{Math.round(goalPct)}%</span>
        </div>
        <div className="h-1 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full brand-gradient transition-all" style={{ width: `${goalPct}%` }} />
        </div>
        <p className="text-[9px] text-white/60 mt-1 font-mono truncate">
          {goalCoins > 0
            ? <><span className="text-[#F59E0B] font-black">{goalProgress}</span>/{goalCoins} 🪙</>
            : "Tap to set 🪙 goal"}
        </p>
      </button>

      {/* Entry-effect beam banner */}
      <AnimatePresence>
        {entryBeam && <EntryBeamBanner {...entryBeam} />}
      </AnimatePresence>
      {/* Flying gift */}
      <AnimatePresence>
        {flying && <GiftEffect key={flying.id} gift={flying} />}
      </AnimatePresence>

      {/* Floating hearts from viewers */}
      <div className="absolute inset-0 pointer-events-none z-20">
        {hearts.map((h) => (
          <motion.div
            key={h.id}
            initial={{ opacity: 0, scale: 0.6, y: 40 }}
            animate={{ opacity: [0.9, 1, 0], scale: [0.9, 1.2, 1], y: -320 }}
            transition={{ duration: 2.4, ease: "easeOut" }}
            style={{ right: `${h.x}%`, bottom: "10%" }}
            className="absolute"
          >
            <Heart size={26} weight="fill" className="text-[#FF2A9D]" />
          </motion.div>
        ))}
      </div>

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
              f.kind === "tip" ? (
                <span data-testid="broadcast-tip-line" className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#F59E0B]/80 via-[#FF2A9D]/80 to-[#F59E0B]/80 rounded-full px-2.5 py-0.5 backdrop-blur-sm text-white font-black shadow-lg">
                  <span className="text-base">{f.emoji}</span>
                  <span>{f.from_user}</span>
                  <span className="opacity-70 font-normal">tipped</span>
                  <span>{f.to_user}</span>
                  <span className="text-[#FFD700]">· {f.coins}🪙</span>
                </span>
              ) : (
                <span className="glass rounded-full px-2 py-0.5 text-[#FF2A9D]">{f.text}</span>
              )
            ) : f.gift ? (
              <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#FF2A9D]/70 to-[#F59E0B]/70 rounded-full px-2 py-0.5 backdrop-blur-sm">
                <span className="text-lg">{f.gift.emoji}</span>
                <span className="font-bold">{f.user_name}</span>
                <span className="text-white/80">sent a</span>
                <span className="font-black">{f.gift.name}</span>
              </span>
            ) : (
              <span className={`rounded-full px-2 py-0.5 backdrop-blur-sm inline-block max-w-full ${(f.isHost || f.is_host) ? "bg-[#7C3AED]/60" : "bg-black/40"}`}>
                <span className={`font-bold ${(f.isHost || f.is_host) ? "text-white" : "text-[#F59E0B]"}`}>{f.user_name}</span>
                <span className="ml-2">{f.text}</span>
              </span>
            )}
          </div>
        ))}
      </div>

      <div className="absolute bottom-4 left-3 right-3 z-20 flex items-center gap-2">
        <button
          data-testid="broadcast-mute"
          onClick={toggleMute}
          className={`w-12 h-12 rounded-full grid place-items-center backdrop-blur-md border shadow-lg ${
            muted ? "bg-red-600 border-red-500 text-white" : "bg-black/40 border-white/20 text-white"
          }`}
          title={muted ? "Unmute mic" : "Mute mic"}
        >
          {muted ? <MicrophoneSlash size={20} weight="fill" /> : <Microphone size={20} weight="fill" />}
        </button>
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

      {/* Manage viewers button */}
      <button
        data-testid="broadcast-manage-viewers"
        onClick={() => setShowViewerMenu(showViewerMenu ? null : "list")}
        className="absolute top-40 left-4 z-10 glass rounded-2xl px-3 py-2 flex items-center gap-2 active:scale-95"
      >
        <Prohibit size={16} weight="fill" className="text-red-400" />
        <span className="text-white text-xs font-bold">Manage viewers</span>
      </button>

      {showViewerMenu === "list" && (
        <>
          <div
            className="fixed inset-0 z-30 bg-black/70 backdrop-blur-sm"
            onClick={() => setShowViewerMenu(null)}
            data-testid="viewer-mod-scrim"
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            data-testid="viewer-moderation-list"
            className="fixed inset-x-0 bottom-0 z-40 max-w-lg mx-auto bg-white rounded-t-3xl overflow-hidden shadow-[0_-20px_60px_rgba(0,0,0,0.4)]"
          >
            <div className="flex items-center justify-center pt-3 pb-2 relative">
              <span className="absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-black/10" />
              <h3 className="font-black text-neutral-900 text-lg mt-2 flex items-center gap-1.5">
                <Prohibit size={18} weight="fill" className="text-red-500" />
                Manage viewers · {viewerCount}
              </h3>
              <button
                onClick={() => setShowViewerMenu(null)}
                className="absolute right-3 top-3 w-8 h-8 rounded-full grid place-items-center text-neutral-400"
                aria-label="Close"
              >
                <X size={16} weight="bold" />
              </button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto px-4 pb-6">
              {viewers.length === 0 && (
                <p className="text-neutral-400 text-sm text-center py-10">No viewers yet</p>
              )}
              {viewers.map((v) => (
                <div key={v.id} className="flex items-center gap-3 py-3 border-b border-neutral-100 last:border-0">
                  {v.frame_key ? (
                    <span className={`avatar-frame frame-${v.frame_key} inline-block`} style={{ width: 48, height: 48 }}>
                      <img
                        src={v.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`}
                        alt=""
                        className="rounded-full object-cover"
                        onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`; }}
                      />
                    </span>
                  ) : (
                    <img
                      src={v.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`}
                      alt=""
                      className="w-12 h-12 rounded-full object-cover ring-2 ring-neutral-100"
                      onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${v.id}`; }}
                    />
                  )}
                  <p className="text-neutral-900 font-black flex-1 min-w-0 truncate">
                    {v.display_name || v.email}
                  </p>
                  <button
                    data-testid={`mute-viewer-${v.id}`}
                    onClick={() => muteViewer(v.id, v.display_name || v.email)}
                    className="h-9 px-3 rounded-full bg-neutral-100 text-neutral-700 text-xs font-black inline-flex items-center gap-1"
                  ><SpeakerSimpleSlash size={12} weight="fill" /> Mute</button>
                  <button
                    data-testid={`unmute-viewer-${v.id}`}
                    onClick={() => unmuteViewer(v.id, v.display_name || v.email)}
                    className="h-9 px-3 rounded-full bg-neutral-200 text-neutral-800 text-xs font-black inline-flex items-center gap-1"
                  ><SpeakerHigh size={12} weight="fill" /> Unmute</button>
                  <button
                    data-testid={`ban-viewer-${v.id}`}
                    onClick={() => banViewer(v.id, v.display_name || v.email)}
                    className="h-9 px-3 rounded-full bg-red-500 text-white text-xs font-black inline-flex items-center gap-1 active:scale-95 transition-transform"
                  ><Prohibit size={12} weight="bold" /> Ban</button>
                </div>
              ))}
            </div>
          </motion.div>
        </>
      )}

      {/* Goal editor dialog */}
      {showGoalEditor && (
        <div className="absolute inset-0 z-40 grid place-items-center bg-black/70 backdrop-blur-sm" onClick={() => setShowGoalEditor(false)}>
          <div className="w-[85%] max-w-[360px] bg-[#121217] border border-white/10 rounded-3xl p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-3">
              <Target size={22} weight="fill" className="text-[#F59E0B]" />
              <h3 className="font-display font-black text-white text-lg">Set tipping goal</h3>
            </div>
            <p className="text-white/60 text-xs mb-3">How many coins do you want your fans to tip together this stream?</p>
            <input
              autoFocus
              data-testid="broadcast-goal-input"
              type="number"
              value={goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveGoal()}
              className="w-full h-12 bg-black/50 border border-white/20 rounded-2xl px-4 text-white font-mono text-lg outline-none focus:border-[#FF2A9D]"
              placeholder="5000"
            />
            <div className="flex gap-2 mt-4">
              <button onClick={() => setShowGoalEditor(false)} className="flex-1 h-11 rounded-full bg-white/10 text-white font-bold text-sm">Cancel</button>
              <button data-testid="broadcast-goal-save" onClick={saveGoal} className="flex-1 h-11 rounded-full brand-gradient text-white font-black text-sm">Set goal</button>
            </div>
          </div>
        </div>
      )}

      {/* Incoming private-show request modal (from viewers while we're broadcasting) */}
      <IncomingCallModal call={incoming} onAccept={acceptIncoming} onDecline={declineIncoming} />
      <ConfirmDialog
        open={confirmState.open}
        onClose={() => setConfirmState({ open: false })}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        tone={confirmState.tone}
      />
    </div>
  );
}
