import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import {
  ArrowLeft, PaperPlaneRight, Gift, Coins, Heart, Broadcast, Lock, Plus, Check, X, Eye,
} from "@phosphor-icons/react";
import { useAuth } from "@/context/AuthContext";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { joinAgoraAsAudience } from "@/lib/agora";
import GiftDrawer from "@/components/GiftDrawer";
import QuickTopUp from "@/components/QuickTopUp";
import GiftEffect from "@/components/GiftEffect";
import EntryBeamBanner from "@/components/EntryBeamBanner";
import TopViewersDrawer from "@/components/TopViewersDrawer";
import ConfirmDialog from "@/components/ConfirmDialog";
import PrivateCallConfirm from "@/components/PrivateCallConfirm";

/**
 * LiveRoom (viewer). Two states:
 *   1. Preview / paywall — show model card + entry price + Enter button.
 *   2. In room — Agora audience feed, chat overlay, gift button, viewer count.
 */
export default function LiveRoom() {
  const { modelId } = useParams();
  const nav = useNavigate();
  const { user, refreshWallet } = useAuth();

  const [session, setSession] = useState(null);
  const [entered, setEntered] = useState(false);
  const [feed, setFeed] = useState([]);
  const [text, setText] = useState("");
  const [showGift, setShowGift] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const [viewerCount, setViewerCount] = useState(0);
  const [viewerAvatars, setViewerAvatars] = useState([]);
  const [showTopViewers, setShowTopViewers] = useState(false);
  const [privateConfirm, setPrivateConfirm] = useState({ open: false });
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [flying, setFlying] = useState(null);
  const [entryBeam, setEntryBeam] = useState(null); // {userName, emoji, assetKey}
  const [hearts, setHearts] = useState([]);
  const [muted, setMuted] = useState(false);
  const [goalCoins, setGoalCoins] = useState(0);
  const [goalProgress, setGoalProgress] = useState(0);

  const remoteRef = useRef(null);
  const agoraRef = useRef(null);
  const feedRef = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get(`/live/${modelId}/session`);
        setSession(data);
        setViewerCount(data.viewer_count);
        setViewerAvatars(data.viewer_avatars || []);
        if (data.already_in) {
          await enterRoom(true);
        }
      } catch (e) {
        toast.error(e.response?.data?.detail || "This model isn't live");
        nav(-1);
      }
    })();
    return () => {
      agoraRef.current?.cleanup?.();
      // Best-effort leave
      api.post(`/live/${modelId}/leave`).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId]);

  const enterRoom = async (skipCharge = false) => {
    try {
      const { data } = await api.post(`/live/${modelId}/join`);
      if (!skipCharge) await refreshWallet();
      setEntered(true);
      setViewerCount(data.viewer_count);
      if (Array.isArray(data.viewer_avatars)) setViewerAvatars(data.viewer_avatars);
      setGoalCoins(session?.goal_coins || 0);
      setGoalProgress(session?.goal_progress || 0);
      if (data.charged > 0) toast.success(`Joined · −${data.charged} coins`);
      // Join Agora as audience
      if (data.agora?.app_id) {
        const sess = await joinAgoraAsAudience({
          appId: data.agora.app_id,
          channel: data.agora.channel,
          token: data.agora.token,
          uid: data.agora.uid,
          onRemoteVideo: (u) => {
            setRemoteConnected(true);
            if (remoteRef.current) {
              remoteRef.current.innerHTML = "";
              u.videoTrack?.play(remoteRef.current);
            }
          },
          onRemoteLeft: () => setRemoteConnected(false),
        });
        agoraRef.current = sess;
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Couldn't join live show");
    }
  };

  useAppWebSocket((event) => {
    if (!event) return;
    if (event.model_id && event.model_id !== modelId) return;
    if (event.type === "live_message") {
      // Skip echoing our own text messages back (we already added them optimistically)
      // Still receive our OWN gift events (server needs to render the flying animation).
      if (event.user_id && user?.id && event.user_id === user.id && !event.gift) return;
      setFeed((f) => [...f, event].slice(-100));
      if (event.gift) triggerFlyingGift(event.gift.emoji, event.gift.name);
    } else if (event.type === "live_viewer_joined") {
      // Use backend-authoritative count when present, fall back to increment
      if (typeof event.viewer_count === "number") setViewerCount(event.viewer_count);
      else setViewerCount((c) => c + 1);
      if (Array.isArray(event.viewer_avatars)) setViewerAvatars(event.viewer_avatars);
      setFeed((f) => [...f, { system: true, text: `${event.user_name} joined 💕`, created_at: new Date().toISOString() }].slice(-100));
      // Iter-26: play an entry effect if the joining user has one equipped
      if (event.entry_effect?.emoji) {
        triggerFlyingGift(event.entry_effect.emoji, event.entry_effect.name);
        // Iter-28: horizontal beam banner across the room
        setEntryBeam({
          userName: event.user_name || "Someone",
          emoji: event.entry_effect.emoji,
          assetKey: event.entry_effect.asset_key,
        });
        setTimeout(() => setEntryBeam(null), 6000);
      }
    } else if (event.type === "live_viewer_left") {
      if (typeof event.viewer_count === "number") setViewerCount(event.viewer_count);
      else setViewerCount((c) => Math.max(0, c - 1));
      if (Array.isArray(event.viewer_avatars)) setViewerAvatars(event.viewer_avatars);
    } else if (event.type === "live_ended") {
      toast.info("The model ended the broadcast");
      setTimeout(() => nav("/app/live"), 1500);
    } else if (event.type === "live_kicked" && event.model_id === modelId) {
      toast.error(`You were removed by the model: ${event.reason || ""}`);
      // Immediately kill the Agora session so the user can't keep watching
      try { agoraRef.current?.cleanup?.(); } catch {}
      agoraRef.current = null;
      setRemoteConnected(false);
      setEntered(false);
      nav("/app/live", { replace: true });
    } else if (event.type === "live_muted" && event.model_id === modelId) {
      setMuted(true);
      toast.warning("You've been muted by the model — gifts still work");
    } else if (event.type === "live_unmuted" && event.model_id === modelId) {
      // Bug fix Msg 1063 — clear the "You are muted" banner immediately when
      // the model unmutes the viewer, no refresh required.
      setMuted(false);
      toast.success("You've been unmuted — welcome back!");
    } else if (event.type === "live_goal_progress" && event.model_id === modelId) {
      setGoalCoins(event.goal_coins);
      setGoalProgress(event.goal_progress);
    } else if (event.type === "live_heart") {
      // Another viewer sent a heart — echo the floating animation on our side too
      const id = Date.now() + Math.random();
      setHearts((h) => [...h, { id, x: 40 + Math.random() * 20 }].slice(-40));
      setTimeout(() => setHearts((h) => h.filter((x) => x.id !== id)), 2400);
    }
  });

  useEffect(() => {
    if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [feed]);

  // ---------- Mobile safety net ----------
  // On mobile Chrome the WS often drops silently when the tab is briefly
  // backgrounded. Poll every 4s while we're in the room so a ban / broadcast-end
  // ALWAYS kicks the user out even when live_kicked never arrives.
  useEffect(() => {
    if (!entered) return undefined;
    const forceKick = (reason) => {
      try { agoraRef.current?.cleanup?.(); } catch {}
      agoraRef.current = null;
      setRemoteConnected(false);
      setEntered(false);
      toast.error(reason);
      nav("/app/live", { replace: true });
    };
    const t = setInterval(async () => {
      try {
        const { data } = await api.get(`/live/${modelId}/check`);
        if (data.banned) return forceKick("You were removed by the model");
        if (!data.active) return forceKick("The broadcast has ended");
        // Not banned & session still active but we're no longer in viewers?
        // Treat as a ghost session — leave silently.
        if (!data.allowed) return forceKick("You are no longer in this live show");
      } catch (e) {
        // Ignore transient network errors — next tick will retry
      }
    }, 4000);
    return () => clearInterval(t);
  }, [entered, modelId, nav]);

  const triggerFlyingGift = (emoji, name = "") => {
    setFlying({ emoji, name, id: Date.now() });
    setTimeout(() => setFlying(null), 2400);
  };

  const sendText = async () => {
    if (!text.trim()) return;
    const t = text; setText("");
    // Optimistically append so the sender sees their own message immediately
    const optimistic = {
      _id: `tmp-${Date.now()}`,
      user_id: user?.id,
      user_name: user?.display_name || (user?.email || "").split("@")[0] || "You",
      text: t,
      created_at: new Date().toISOString(),
      _pending: true,
    };
    setFeed((f) => [...f, optimistic].slice(-100));
    try {
      await api.post(`/live/${modelId}/message`, { text: t });
    } catch (e) {
      setFeed((f) => f.filter((m) => m._id !== optimistic._id));
      setText(t);
      toast.error(e.response?.data?.detail || "Send failed");
    }
  };

  const sendHeart = () => {
    const id = Date.now() + Math.random();
    setHearts((h) => [...h, { id, x: 40 + Math.random() * 20 }].slice(-40));
    setTimeout(() => setHearts((h) => h.filter((x) => x.id !== id)), 2400);
    // Broadcast animation-only heart to model + other viewers (no chat entry)
    api.post(`/live/${modelId}/heart`).catch(() => {});
  };

  if (!session) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-[#050507] text-white/70">
        <div className="text-center">
          <div className="w-12 h-12 rounded-full border-2 border-white/20 border-t-[#FF2A9D] animate-spin mx-auto mb-3" />
          Loading live room…
        </div>
      </div>
    );
  }

  // Paywall / preview state
  if (!entered) {
    return (
      <div className="fixed inset-0 max-w-[480px] mx-auto bg-[#050507] flex flex-col">
        <div className="relative flex-1 overflow-hidden">
          <img src={session.model.photo_url} alt="" className="absolute inset-0 w-full h-full object-cover blur-md scale-110" />
          <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/50 to-black" />
          <button
            data-testid="live-back"
            onClick={() => nav(-1)}
            className="absolute top-4 left-4 w-10 h-10 rounded-full glass grid place-items-center z-10"
          >
            <ArrowLeft size={20} className="text-white" />
          </button>
          <div className="absolute top-4 right-4 flex gap-2 z-10">
            <div className="px-3 py-1.5 rounded-full bg-[#FF2A9D] flex items-center gap-1.5">
              <Broadcast size={14} weight="fill" className="text-white" />
              <span className="text-xs font-black text-white uppercase">Live</span>
            </div>
            <button
              onClick={() => setShowTopViewers(true)}
              className="relative pl-1 pr-2.5 py-1 rounded-full flex items-center gap-1.5 bg-black/55 backdrop-blur-md border border-white/15 shadow-[0_0_18px_rgba(255,42,157,0.25)] active:scale-95 transition-transform"
              data-testid="live-viewers-preview"
            >
              <div className="flex -space-x-2">
                {(viewerAvatars.length ? viewerAvatars : [null, null]).slice(0, 2).map((v, i) => (
                  <div
                    key={v?.id || `pre-ph-${i}`}
                    className="relative w-6 h-6 rounded-full ring-2 ring-black overflow-hidden bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED]"
                    style={{ zIndex: 10 - i }}
                  >
                    <img
                      src={v?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${v?.id || `preph${i}`}`}
                      alt=""
                      className="w-full h-full object-cover"
                      onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${v?.id || `preph${i}`}`; }}
                    />
                    <span className="absolute -bottom-0.5 -right-0.5 text-[7px] font-black text-white leading-none px-1 rounded-full bg-gradient-to-r from-[#FF2A9D] to-[#7C3AED]">
                      {i + 1}
                    </span>
                  </div>
                ))}
              </div>
              <span className="text-xs font-black text-white tabular-nums pl-0.5">
                {viewerCount.toLocaleString()}
              </span>
            </button>
          </div>
          <div className="absolute inset-0 flex flex-col items-center justify-center px-8">
            <img
              src={session.model.photo_url}
              className="w-32 h-32 rounded-3xl object-cover shadow-2xl ring-4 ring-[#FF2A9D]/50"
              alt=""
            />
            <h1 className="font-display text-3xl font-black text-white mt-5 text-center">
              {session.model.name} is live
            </h1>
            <p className="text-white/70 text-sm mt-1">{session.model.country}</p>
            <div className="mt-8 w-full rounded-3xl glass p-5 border border-white/10">
              <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold">Entry fee</p>
              <p className="font-mono text-4xl font-black text-[#F59E0B] mt-1">
                {session.entry_price} <span className="text-lg">coins</span>
              </p>
              <p className="text-white/50 text-xs mt-1">One-time · Stay as long as she's live</p>
              <p className="text-white/40 text-[11px] mt-3">Your balance: <span className="font-mono text-white/80">{session.user_coins} 🪙</span></p>
              <button
                data-testid="live-enter"
                onClick={() => enterRoom(false)}
                disabled={session.user_coins < session.entry_price}
                className="w-full mt-4 h-14 rounded-full brand-gradient text-white font-black text-lg shadow-2xl disabled:opacity-40"
              >
                {session.user_coins < session.entry_price ? "Not enough coins" : `Enter live room · ${session.entry_price} 🪙`}
              </button>
              {session.user_coins < session.entry_price && (
                <button
                  onClick={() => nav("/app/wallet")}
                  className="w-full mt-2 h-11 rounded-full bg-white/10 border border-white/20 text-white text-sm font-bold"
                >Top up wallet</button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Live room in-session view
  return (
    <div className="fixed inset-0 max-w-[480px] mx-auto bg-black overflow-hidden">
      <div ref={remoteRef} className="absolute inset-0 bg-black" />
      {!remoteConnected && (
        <motion.img
          initial={{ scale: 1.15, filter: "blur(24px)" }}
          animate={{ scale: [1.05, 1.12, 1.05], filter: "blur(0px)" }}
          transition={{ scale: { duration: 12, repeat: Infinity, ease: "easeInOut" }, filter: { duration: 1 } }}
          src={session.model.photo_url}
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          alt=""
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/70 pointer-events-none" />

      {/* Top bar — TikTok-style: model card left + top viewers right */}
      <div className="absolute top-4 left-3 right-3 flex items-center justify-between gap-2 z-20">
        {/* Model card + follow */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 bg-black/55 backdrop-blur-md rounded-full pr-3 py-1 pl-1 border border-white/10 shadow-lg min-w-0">
            <img
              src={session.model.photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${session.model.id}`}
              alt=""
              className="w-9 h-9 rounded-full object-cover ring-2 ring-white/25"
              onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${session.model.id}`; }}
            />
            <div className="min-w-0 leading-tight">
              <p className="text-white font-black text-sm truncate max-w-[110px]" data-testid="live-model-name">
                {session.model.name}
              </p>
              <div className="flex items-center gap-1 text-white/80 text-[10px] font-bold">
                <Eye size={10} weight="fill" />
                <span className="tabular-nums">{viewerCount.toLocaleString()}</span>
              </div>
            </div>
          </div>
          <button
            data-testid="live-follow"
            onClick={async () => {
              try {
                const { data } = await api.post(`/models/${modelId}/follow`);
                setSession((s) => (s ? { ...s, model: { ...s.model, is_following: data.following } } : s));
                toast.success(data.following ? "Following ✓" : "Unfollowed");
              } catch {
                toast.error("Follow failed");
              }
            }}
            className={`w-9 h-9 rounded-full grid place-items-center shadow-lg active:scale-95 transition-transform ${
              session.model.is_following ? "bg-black/60 border border-white/20" : "bg-white"
            }`}
            title={session.model.is_following ? "Following" : "Follow"}
          >
            {session.model.is_following ? (
              <Check size={16} weight="bold" className="text-white" />
            ) : (
              <Plus size={16} weight="bold" className="text-[#FF2A9D]" />
            )}
          </button>
        </div>

        {/* Right cluster — top viewer avatars + X close */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowTopViewers(true)}
            className="flex items-center gap-1.5 active:scale-95 transition-transform"
            data-testid="live-viewers"
            aria-label="Open viewer rankings"
          >
            <div className="flex items-center gap-1">
              {(viewerAvatars.length ? viewerAvatars : [null, null, null])
                .slice(0, 3)
                .map((v, i) => {
                  const ring =
                    i === 0
                      ? "ring-[#FFD54F] shadow-[0_0_18px_rgba(255,213,79,0.65)]"
                      : i === 1
                      ? "ring-[#FF2A9D] shadow-[0_0_16px_rgba(255,42,157,0.6)]"
                      : "ring-white/25";
                  const seed = v?.id || `ph${i}`;
                  const frameKey = v?.frame_key;
                  const src = v?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`;
                  return (
                    <motion.div
                      key={seed}
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ delay: i * 0.06, type: "spring", stiffness: 400, damping: 20 }}
                      className="relative"
                    >
                      {frameKey ? (
                        // Frame wrapper: NO overflow-hidden so the animated
                        // ::before decoration (crown/glow) isn't clipped.
                        <span className={`avatar-frame frame-${frameKey} inline-block`} style={{ width: 32, height: 32 }}>
                          <img
                            src={src}
                            alt=""
                            className="rounded-full object-cover"
                            onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
                          />
                        </span>
                      ) : (
                        <div className={`w-8 h-8 rounded-full ring-2 ${ring} overflow-hidden bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED]`}>
                          <img
                            src={src}
                            alt=""
                            className="w-full h-full object-cover rounded-full"
                            onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
                          />
                        </div>
                      )}
                    </motion.div>
                  );
                })}
            </div>
            <motion.span
              key={viewerCount}
              initial={{ scale: 0.85, opacity: 0.6 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.2 }}
              className="text-white text-sm font-black tabular-nums bg-black/40 backdrop-blur-md rounded-full px-2 py-0.5 border border-white/10"
            >
              {viewerCount.toLocaleString()}
            </motion.span>
          </button>
          <button
            data-testid="live-close"
            onClick={() => nav(-1)}
            className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-md grid place-items-center border border-white/10"
            aria-label="Close"
          >
            <X size={16} weight="bold" className="text-white" />
          </button>
        </div>
      </div>

      {/* Country tag + goal bar */}
      <div className="absolute top-16 left-4 right-4 z-10 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-white/70 text-[11px] font-bold drop-shadow-lg truncate">{session.model.country}</p>
        </div>
        {/* Compact tipping goal on the right — doesn't cover the model name */}
        {goalCoins > 0 && (
          <div data-testid="live-goal-bar" className="w-[130px] rounded-xl px-2.5 py-1.5 shrink-0 bg-black/50 border border-[#F59E0B]/30 backdrop-blur-md shadow-[0_0_16px_rgba(245,158,11,0.25)]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[9px] uppercase tracking-widest font-black text-[#F59E0B]">🎯 Goal</span>
              <span className="text-[9px] text-[#FFD700] font-mono font-black">
                {Math.round(Math.min(100, (goalProgress / goalCoins) * 100))}%
              </span>
            </div>
            <div className="relative h-2 rounded-full bg-white/5 overflow-hidden ring-1 ring-inset ring-white/10">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, (goalProgress / goalCoins) * 100)}%`,
                  background: "linear-gradient(90deg, #FFD700, #FF2A9D 50%, #FFD700)",
                  backgroundSize: "200% 100%",
                  animation: "goalShine 2.4s linear infinite",
                  boxShadow: "0 0 10px rgba(255,215,0,0.6), 0 0 20px rgba(255,42,157,0.35)",
                }}
              />
            </div>
            <p className="text-[9px] text-white/70 mt-1 font-mono truncate">
              <span className="text-[#FFD700] font-black">{goalProgress}</span>/{goalCoins} 🪙
            </p>
          </div>
        )}
      </div>

      {/* Entry-effect beam banner (TikTok-style horizontal comet) */}
      <AnimatePresence>
        {entryBeam && <EntryBeamBanner {...entryBeam} />}
      </AnimatePresence>

      {/* Flying gift */}
      <AnimatePresence>
        {flying && <GiftEffect key={flying.id} gift={flying} />}
      </AnimatePresence>

      {/* Floating hearts */}
      <AnimatePresence>
        {hearts.map((h) => (
          <motion.div
            key={h.id}
            initial={{ opacity: 0, y: 0, scale: 0.5 }}
            animate={{ opacity: [0, 1, 0], y: -380, scale: 1 }}
            transition={{ duration: 2.4, ease: "easeOut" }}
            className="absolute bottom-24 pointer-events-none z-10"
            style={{ right: `${h.x}px` }}
          >
            <Heart size={26} weight="fill" className="text-[#FF2A9D]" />
          </motion.div>
        ))}
      </AnimatePresence>

      {/* Chat feed */}
      <div
        ref={feedRef}
        className="absolute bottom-24 left-3 right-3 max-h-[45vh] overflow-y-auto z-10 space-y-1 pr-2"
        style={{ WebkitMaskImage: "linear-gradient(to bottom, transparent, black 30%)", maskImage: "linear-gradient(to bottom, transparent, black 30%)" }}
      >
        {feed.slice(-40).map((f, i) => (
          <div key={i} className={`text-xs ${f.system ? "text-[#FF2A9D] font-semibold" : "text-white"}`}>
            {f.system ? (
              f.kind === "tip" ? (
                <span data-testid="live-tip-line" className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#F59E0B]/80 via-[#FF2A9D]/80 to-[#F59E0B]/80 rounded-full px-2.5 py-0.5 backdrop-blur-sm text-white font-black shadow-lg">
                  <span className="text-base">{f.emoji}</span>
                  <span>{f.from_user}</span>
                  <span className="opacity-70 font-normal">tipped</span>
                  <span>{f.to_user}</span>
                  <span className="text-[#FFD700]">· {f.coins}🪙</span>
                </span>
              ) : (
                <span className="glass rounded-full px-2 py-0.5">{f.text}</span>
              )
            ) : f.gift ? (
              <span className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#FF2A9D]/70 to-[#F59E0B]/70 rounded-full px-2 py-0.5 backdrop-blur-sm">
                <span className="text-lg">{f.gift.emoji}</span>
                <span className="font-bold">{f.user_name}</span>
                <span className="text-white/80">sent a</span>
                <span className="font-black">{f.gift.name}</span>
              </span>
            ) : (
              <span className={`rounded-full px-2 py-0.5 backdrop-blur-sm inline-block max-w-full ${f.is_host ? "bg-[#7C3AED]/60 border border-[#FF2A9D]/60" : "bg-black/40"}`}>
                <span className={`font-bold ${f.is_host ? "text-white" : "text-[#F59E0B]"}`}>{f.user_name}{f.is_host ? " · Host" : ""}</span>
                <span className="ml-2">{f.text}</span>
              </span>
            )}
          </div>
        ))}
      </div>

      {muted && (
        <div className="absolute top-32 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-full bg-red-500/80 text-white text-xs font-bold">
          🔇 You are muted by the model — you can still send gifts
        </div>
      )}

      {/* Composer + gift */}
      <div className="absolute bottom-4 left-3 right-3 z-20 flex items-center gap-2">
        <input
          data-testid="live-chat-input"
          value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendText()}
          placeholder="Say something…"
          className="flex-1 h-12 bg-black/50 backdrop-blur-md border border-white/20 rounded-full px-4 text-white text-sm outline-none focus:border-[#FF2A9D]"
        />
        <button
          data-testid="live-chat-send"
          onClick={sendText}
          className="w-12 h-12 rounded-full brand-gradient grid place-items-center"
        >
          <PaperPlaneRight size={18} weight="fill" className="text-white" />
        </button>
        <button
          data-testid="live-heart"
          onClick={sendHeart}
          className="w-12 h-12 rounded-full bg-[#FF2A9D]/25 backdrop-blur-md border border-[#FF2A9D]/50 grid place-items-center active:scale-90 transition-transform"
        >
          <Heart size={20} weight="fill" className="text-[#FF2A9D]" />
        </button>
        <button
          data-testid="live-gift"
          onClick={() => setShowGift(true)}
          className="w-12 h-12 rounded-full bg-[#F59E0B] grid place-items-center shadow-lg"
        >
          <Gift size={20} weight="fill" className="text-black" />
        </button>
        <button
          data-testid="live-topup"
          onClick={() => setShowTopUp(true)}
          className="w-12 h-12 rounded-full bg-white/10 border border-white/20 grid place-items-center shadow-lg"
          title="Top up coins"
        >
          <Coins size={20} weight="fill" className="text-[#F59E0B]" />
        </button>
      </div>

      {/* TikTok-style "Private" pill CTA — sits above the composer on the right */}
      <motion.button
        data-testid="live-take-private"
        onClick={() => setPrivateConfirm({ open: true })}
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{
          scale: [1, 1.04, 1],
          opacity: 1,
          boxShadow: [
            "0 0 0 0 rgba(255,42,157,0.6)",
            "0 0 0 12px rgba(255,42,157,0)",
            "0 0 0 0 rgba(255,42,157,0)",
          ],
        }}
        transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        whileTap={{ scale: 0.94 }}
        className="absolute right-3 bottom-20 z-30 h-11 pl-4 pr-2 rounded-full flex items-center gap-2 text-white font-black text-sm shadow-[0_10px_28px_rgba(124,58,237,0.55)] bg-[linear-gradient(90deg,#FF2A9D_0%,#B24BF3_55%,#7C3AED_100%)]"
        title="Take private"
      >
        <span className="tracking-wide">Private</span>
        <span className="relative w-7 h-7 grid place-items-center rounded-full bg-white/95 shadow-inner">
          <Heart size={16} weight="fill" className="text-[#FF2A9D]" />
          <Lock
            size={9}
            weight="fill"
            className="absolute -bottom-0.5 -right-0.5 text-white bg-[#FF2A9D] rounded-full p-[2px]"
          />
        </span>
        {(session.model?.take_private_fee || 0) > 0 && (
          <span className="absolute -top-2 -left-2 bg-black text-[9px] font-black text-white rounded-full px-1.5 py-0.5 ring-2 ring-black/40">
            {session.model.take_private_fee}🪙
          </span>
        )}
      </motion.button>

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        modelId={modelId}
        liveMode={true}
        onSent={async (emoji) => {
          triggerFlyingGift(emoji);
          await refreshWallet();
        }}
      />
      <QuickTopUp open={showTopUp} onClose={() => setShowTopUp(false)} />
      <TopViewersDrawer
        open={showTopViewers}
        onClose={() => setShowTopViewers(false)}
        modelId={modelId}
        onSendGift={() => setShowGift(true)}
      />
      <ConfirmDialog
        open={privateConfirm.open && !!privateConfirm.title}
        onClose={() => setPrivateConfirm({ open: false })}
        onConfirm={privateConfirm.onConfirm}
        title={privateConfirm.title}
        message={privateConfirm.message}
        confirmLabel={privateConfirm.confirmLabel}
        tone={privateConfirm.tone}
      />
      <PrivateCallConfirm
        open={privateConfirm.open && !privateConfirm.title}
        onClose={() => setPrivateConfirm({ open: false })}
        model={session?.model}
        takeFee={session?.model?.take_private_fee || 0}
        perMin={session?.model?.private_price_per_min || 240}
        onConfirm={async () => {
          try {
            const { data } = await api.post(`/live/${modelId}/private_request`);
            toast.success("Taking her private…");
            sessionStorage.setItem(`gm_agora_${data.id}`, JSON.stringify(data.agora));
            nav(`/app/call/${data.id}`);
          } catch (e) { toast.error(e.response?.data?.detail || "Failed to take private"); }
        }}
      />
    </div>
  );
}
