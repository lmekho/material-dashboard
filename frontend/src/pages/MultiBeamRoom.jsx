import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { joinAgoraAsAudience, joinAgoraChannel } from "@/lib/agora";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import {
  Gift, VideoCamera, Crown, Star, Microphone, MicrophoneSlash,
  Camera, CameraSlash, PaperPlaneRight, SignOut, X,
} from "@phosphor-icons/react";
import GiftDrawer from "@/components/GiftDrawer";
import QuickTopUp from "@/components/QuickTopUp";
import GiftEffect from "@/components/GiftEffect";
import EntryBeamBanner from "@/components/EntryBeamBanner";
import TopViewersDrawer from "@/components/TopViewersDrawer";
import ConfirmDialog from "@/components/ConfirmDialog";

/**
 * Multi-beam room — chromeless full-screen page.
 * • Compact host + admin tiles at top (2×5 rem-ish)
 * • 6 model tiles in a 3×2 grid
 * • Transparent chat overlay (matches Live/Private-call style)
 * • Users can gift models AND the seated mb-admin
 * • Host user can publish local cam + toggle mic/cam + step down
 */
export default function MultiBeamRoom() {
  const { roomId } = useParams();
  const nav = useNavigate();
  const { user, setUser } = useAuth();
  const [room, setRoom] = useState(null);
  const [selected, setSelected] = useState(null);
  const [selectedKind, setSelectedKind] = useState("model"); // 'model' | 'admin'
  const [showGift, setShowGift] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const [gifts, setGifts] = useState([]);
  const [chatMsgs, setChatMsgs] = useState([]);
  const [chatText, setChatText] = useState("");
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [camOffUids, setCamOffUids] = useState({}); // { uid: true } — remotes whose camera is off
  const [flyingGift, setFlyingGift] = useState(null); // { emoji, id }
  const [entryBeam, setEntryBeam] = useState(null);   // {userName, emoji, assetKey}
  const [flyIn, setFlyIn] = useState(null); // {key, avatar, targetRect} — newly-occupied slot animation
  const prevSlotIdsRef = useRef({});
  const [showViewers, setShowViewers] = useState(false);
  const [showGiftPicker, setShowGiftPicker] = useState(false); // model target picker from viewer ranking
  const [confirmState, setConfirmState] = useState({ open: false });
  const [nowTick, setNowTick] = useState(Date.now()); // for client-side slot expiry
  const [banned, setBanned] = useState(null);          // set if backend banned us
  const [textMuted, setTextMuted] = useState(false);
  const agoraRef = useRef(null);
  const tilesRef = useRef({});
  const chatFeedRef = useRef(null);
  const roomRef = useRef(null);
  const remoteTracksRef = useRef({}); // uid → remote user (persists across room state updates)
  const sessionIdRef = useRef(null);
  if (!sessionIdRef.current) sessionIdRef.current = `sess-${Math.random().toString(36).slice(2)}`;

  // Client-side expiry filter — hide any slot whose expires_at has passed even if the
  // server sweep hasn't fanned out the delete yet (belt-and-braces UX).
  const now = nowTick;
  const isExpired = (s) => s && s.expires_at && new Date(s.expires_at).getTime() <= now;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const liveSlots = useMemo(() => (room?.slots || []).filter((s) => !(s.kind === "model" && isExpired(s))), [room, nowTick]);
  const hostSlot = useMemo(() => liveSlots.find((s) => s.kind === "host"), [liveSlots]);
  const adminSlot = useMemo(() => liveSlots.find((s) => s.kind === "admin"), [liveSlots]);
  const modelSlots = useMemo(
    () => Array.from({ length: 6 }, (_, i) => liveSlots.find((s) => s.kind === "model" && s.slot_index === i)),
    [liveSlots]
  );
  const isUserHost = !!user && !!hostSlot && hostSlot.occupant_id === user.id;

  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 500); return () => clearInterval(t); }, []);
  useEffect(() => { api.get("/gifts").then((r) => setGifts(r.data)); }, []);
  useEffect(() => {
    api.get(`/multi_beam/rooms/${roomId}/chat`).then((r) => setChatMsgs(r.data || [])).catch(() => {});
  }, [roomId]);

  useEffect(() => {
    if (chatFeedRef.current) chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
  }, [chatMsgs]);

  // Presence heartbeat
  useEffect(() => {
    const beat = () => api.post(`/multi_beam/rooms/${roomId}/heartbeat`, { session_id: sessionIdRef.current }).catch(() => {});
    beat();
    const t = setInterval(beat, 15000);
    const sid = sessionIdRef.current;
    return () => {
      clearInterval(t);
      api.post(`/multi_beam/rooms/${roomId}/leave_viewer`, { session_id: sid }).catch(() => {});
      api.post(`/multi_beam/rooms/${roomId}/leave?kind=host`).catch(() => {});
    };
  }, [roomId]);

  const load = async () => {
    const { data } = await api.get(`/multi_beam/rooms/${roomId}`);
    setRoom(data);
    roomRef.current = data;
    return data;
  };

  useEffect(() => {
    // 🔑 Reset all per-room state when switching rooms (fixes chat leaking
    //     from a previous Multi-beam room into a newly-opened one).
    setChatMsgs([]);
    setCamOffUids({});
    setRoom(null);
    roomRef.current = null;
    remoteTracksRef.current = {};
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // Re-play stored remote video tracks whenever the room state changes (new slot arrivals)
  useEffect(() => {
    if (!room) return;
    // 🔑 Seed cam-off state from server slot data so late-joiners immediately
    //     see the profile-picture placeholder instead of a black tile.
    setCamOffUids((prev) => {
      const next = { ...prev };
      for (const s of room.slots || []) {
        if (!s.agora_uid) continue;
        if (s.cam_off) next[s.agora_uid] = true;
        // Don't automatically clear here — remote Agora events remain the
        // primary source of truth for turn-on, but the WS `mb_cam_state`
        // handler will clear stale entries when a peer flips back on.
      }
      return next;
    });
    // 🔑 Fly-in animation on newly-occupied slots
    const newIds = {};
    for (const s of room.slots || []) {
      const key = s.kind === "model" ? `m-${s.slot_index}` : s.kind;
      newIds[key] = s.occupant?.id || null;
      const prev = prevSlotIdsRef.current[key];
      if (!prev && s.occupant?.id) {
        const avatar = s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant.id}`;
        const tileKey = s.kind === "model" ? s.slot_index : s.kind;
        setTimeout(() => {
          const el = tilesRef.current[tileKey];
          const rect = el?.getBoundingClientRect?.();
          if (rect) setFlyIn({ key: `${key}-${s.occupant.id}-${Date.now()}`, avatar, targetRect: rect });
          setTimeout(() => setFlyIn(null), 2400);
        }, 50);
      }
    }
    prevSlotIdsRef.current = newIds;
    for (const [uid, remote] of Object.entries(remoteTracksRef.current)) {
      const slot = (room.slots || []).find((s) => String(s.agora_uid) === String(uid));
      if (!slot || !remote?.videoTrack) continue;
      const key = slot.kind === "model" ? slot.slot_index : slot.kind;
      const el = tilesRef.current[key];
      if (el && !el.querySelector("video")) {
        try {
          el.querySelectorAll("video").forEach((v) => { try { v.pause(); v.srcObject = null; } catch {} });
        } catch {}
        try { el.innerHTML = ""; remote.videoTrack.play(el); } catch {}
      }
    }
  }, [room]);

  // Agora — publisher when host, audience otherwise
  useEffect(() => {
    if (!room) return;
    let session;
    let cancelled = false;
    (async () => {
      try { await agoraRef.current?.cleanup?.(); } catch {}
      agoraRef.current = null;
      const playRemoteIntoTile = (remote) => {
        // Always cache the remote — even if we can't place it yet, we'll
        // retry as room state / tile refs settle.
        remoteTracksRef.current[remote.uid] = remote;
        const tryPlay = (attempt = 0) => {
          const slot = (roomRef.current?.slots || []).find((s) => String(s.agora_uid) === String(remote.uid));
          if (slot) {
            const key = slot.kind === "model" ? slot.slot_index : slot.kind;
            const el = tilesRef.current[key];
            if (el && remote.videoTrack) {
              // Clear stale <video> elements before replaying — prevents
              // ghost/frozen frames from a previous mount.
              try {
                el.querySelectorAll("video").forEach((v) => { try { v.pause(); v.srcObject = null; } catch {} });
              } catch {}
              el.innerHTML = "";
              try { remote.videoTrack.play(el); return; }
              catch (e) { console.warn("[mb] videoTrack.play failed", e); }
            }
          }
          // Room state or tile DOM not ready yet — retry with backoff.
          if (attempt < 8) setTimeout(() => tryPlay(attempt + 1), 250 + attempt * 200);
        };
        tryPlay();
      };
      const onRemoteLeft = (remote) => {
        delete remoteTracksRef.current[remote.uid];
      };
      const onRemoteVideoOff = (remote) => {
        setCamOffUids((s) => ({ ...s, [remote.uid]: true }));
      };
      const onRemoteVideoOn = (remote) => {
        setCamOffUids((s) => { const n = { ...s }; delete n[remote.uid]; return n; });
      };
      try {
        if (isUserHost) {
          // 🔑 Publish using the HOST SLOT's agora creds (slot-specific uid),
          //    NOT the room-level random uid. Remote viewers subscribe to
          //    tracks keyed by `slot.agora_uid`, so publishing under any other
          //    uid makes the host feed invisible to models & mb-admins.
          const hostAgora = hostSlot?.agora || room.agora;
          session = await joinAgoraChannel({
            appId: hostAgora.app_id, channel: hostAgora.channel,
            token: hostAgora.token, uid: hostAgora.uid,
            onRemoteVideo: playRemoteIntoTile,
            onRemoteLeft, onRemoteVideoOff, onRemoteVideoOn,
          });
          if (cancelled) { await session.cleanup?.(); return; }
          const hostEl = tilesRef.current["host"];
          const track = session.publishedTrack || session.camTrack;
          if (hostEl && track) { hostEl.innerHTML = ""; track.play(hostEl); }
        } else {
          session = await joinAgoraAsAudience({
            appId: room.agora.app_id, channel: room.agora.channel,
            token: room.agora.token, uid: room.agora.uid,
            onRemoteVideo: playRemoteIntoTile,
            onRemoteLeft, onRemoteVideoOff, onRemoteVideoOn,
          });
        }
        agoraRef.current = session;
      } catch (e) { console.warn("[mb] agora join failed", e); }
    })();
    return () => { cancelled = true; session?.cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, isUserHost, room?.agora?.channel]);

  useAppWebSocket((ev) => {
    if (!ev || !ev.type) return;
    if (ev.type === "mb_chat" && ev.room_id === roomId) {
      setChatMsgs((s) => [...s, ev].slice(-100));
      return;
    }
    if (ev.type === "mb_banned" && ev.room_id === roomId) {
      setBanned(ev.reason || "You've been banned by the Multi-beam Admin");
      return;
    }
    if (ev.type === "mb_muted" && ev.room_id === roomId) {
      setTextMuted(true);
      toast.warning("You've been muted by the Multi-beam Admin");
      return;
    }
    if (ev.type === "mb_unmuted" && ev.room_id === roomId) {
      // Bug fix Msg 1063 — clear the muted banner instantly on unmute.
      setTextMuted(false);
      toast.success("You've been unmuted");
      return;
    }
    if (ev.type === "mb_room_ended" && ev.room_id === roomId) {
      toast("This Multi-beam room has ended");
      setTimeout(() => nav("/app/live"), 1500);
      return;
    }
    if (ev.type === "mb_viewer_count" && ev.room_id === roomId) {
      setRoom((r) => (r ? { ...r, viewer_count: ev.viewer_count, viewer_avatars: Array.isArray(ev.viewer_avatars) ? ev.viewer_avatars : r.viewer_avatars } : r));
      return;
    }
    if (ev.type === "mb_cam_state" && ev.room_id === roomId) {
      // Server-authoritative cam-off signal — patches state for late-joiners
      // (who never saw the initial `user-unpublished` from Agora).
      if (ev.agora_uid) {
        setCamOffUids((s) => {
          const n = { ...s };
          if (ev.cam_off) n[ev.agora_uid] = true; else delete n[ev.agora_uid];
          return n;
        });
      }
      return;
    }
    if (ev.type === "mb_gift" && ev.room_id === roomId && ev.emoji) {
      setFlyingGift({ emoji: ev.emoji, name: ev.gift, id: Date.now() });
      setTimeout(() => setFlyingGift(null), 2400);
      return;
    }
    if (ev.type === "mb_entry_effect" && ev.room_id === roomId && ev.emoji) {
      // Iter-26: entry effect splash on join
      setFlyingGift({ emoji: ev.emoji, name: ev.name, id: Date.now() });
      setTimeout(() => setFlyingGift(null), 2400);
      // Iter-28: TikTok-style beam banner
      setEntryBeam({ userName: ev.user_name || "Someone", emoji: ev.emoji, assetKey: ev.asset_key });
      setTimeout(() => setEntryBeam(null), 6000);
      return;
    }
    if (!ev.type.startsWith("mb_")) return;
    if (ev.room_id === roomId) load();
  });

  const sendChat = async () => {
    const t = chatText.trim(); if (!t) return;
    setChatText("");
    try { await api.post(`/multi_beam/rooms/${roomId}/chat`, { text: t }); }
    catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };

  const claimHost = async () => {
    setConfirmState({
      open: true,
      title: "Become host?",
      message: "Take the host seat and go on-camera for 200 🪙.",
      confirmLabel: "Become host",
      tone: "primary",
      onConfirm: async () => {
        try {
          await api.post(`/multi_beam/rooms/${roomId}/claim`, { kind: "host" });
          toast.success("You're the host! Camera going live now.");
          await load();
          if (user) setUser({ ...user, coins: (user.coins || 0) - 200 });
        } catch (e) { toast.error(e.response?.data?.detail || "Could not become host"); }
      },
    });
  };
  const stepDownHost = async () => {
    setConfirmState({
      open: true,
      title: "Leave the host seat?",
      message: "Your camera will stop and the seat will open for someone else.",
      confirmLabel: "Leave seat",
      tone: "warning",
      onConfirm: async () => {
        try { await api.post(`/multi_beam/rooms/${roomId}/leave?kind=host`); toast.success("You're no longer the host"); }
        catch (e) { toast.error(e.response?.data?.detail || "Failed"); return; }
        try { await agoraRef.current?.cleanup?.(); } catch {}
        agoraRef.current = null;
        await load();
      },
    });
  };
  const toggleMute = async () => {
    const s = agoraRef.current;
    if (!s?.micTrack) return;
    try { await s.micTrack.setEnabled(muted); } catch {}
    setMuted(!muted);
  };
  const toggleCam = async () => {
    const s = agoraRef.current;
    if (!s?.setCameraOn) return;
    const turningOn = camOff; // camOff=true → we're turning ON
    try {
      await s.setCameraOn(turningOn);
      if (turningOn) {
        // Repaint local preview from the raw camera (the tile mirrors the
        // camera, not the published canvas)
        const hostEl = tilesRef.current["host"];
        if (hostEl && s.camTrack) { hostEl.innerHTML = ""; s.camTrack.play(hostEl); }
      }
      // Broadcast cam state via backend so late-joining peers instantly see
      // the profile-picture placeholder instead of a black tile.
      api.post(`/multi_beam/rooms/${roomId}/cam_state`, { cam_off: !turningOn }).catch(() => {});
    } catch (e) { console.warn("[mb] toggleCam failed", e); }
    setCamOff(!camOff);
  };

  const invitePrivate = async (modelId, modelName) => {
    setConfirmState({
      open: true,
      title: `Take ${modelName || "her"} private?`,
      message:
        "• 40 🪙/min for the first 3 minutes\n• Then 120 🪙/min\n\nYou'll be charged 40 🪙 now to start the call.",
      confirmLabel: "Start private call",
      tone: "primary",
      onConfirm: async () => {
        try {
          const { data } = await api.post(`/multi_beam/rooms/${roomId}/invite_private/${modelId}`);
          toast.success("Invite sent — jumping into the call…");
          sessionStorage.setItem(`gm_agora_${data.call_id}`, JSON.stringify(data.agora));
          nav(`/app/call/${data.call_id}`);
        } catch (e) { toast.error(e.response?.data?.detail || "Failed to invite"); }
      },
    });
  };

  const doGift = async (gift) => {
    if (!selected) return;
    // GiftDrawer handles the success toast + closes itself. We just clear selection.
    await api.post(`/multi_beam/rooms/${roomId}/gift`, { gift_id: gift.id, to_model_id: selected.occupant_id });
    setSelected(null);
  };

  const selectSlot = (slot, kind) => {
    if (!slot) return;
    setSelected(slot);
    setSelectedKind(kind);
  };

  if (banned) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#0b0b12] text-white px-6 text-center">
        <div>
          <p className="text-red-400 text-6xl mb-2">⛔</p>
          <p className="font-black text-xl mb-1">You are banned from this room</p>
          {banned && <p className="text-white/60 text-sm mb-4">{banned}</p>}
          <button data-testid="mb-banned-leave" onClick={() => nav("/app/live")} className="h-11 px-6 rounded-full brand-gradient text-white font-black text-sm">Back to Live</button>
        </div>
      </div>
    );
  }
  if (!room) return <div className="p-6 text-white/60">Loading…</div>;

  return (
    <div className="fixed inset-0 bg-black text-white overflow-hidden">
      {/* Phone-shaped stage — keeps the mobile-first UI intact but stops
          tiles from stretching across a 1080p desktop viewport. */}
      <div className="relative h-full mx-auto max-w-md sm:max-w-lg bg-[#0b0b12] sm:border-x sm:border-white/5 sm:shadow-[0_0_120px_rgba(255,42,157,0.15)]">
      {/* Own compact header — TikTok-style */}
      <header className="absolute top-3 inset-x-3 z-30 flex items-center justify-between gap-2">
        {(() => {
          const adminSlot = (room.slots || []).find((s) => s.kind === "admin");
          const admin = adminSlot?.occupant;
          const avatarUrl = admin?.avatar_url;
          const displayName = admin?.display_name || room.name;
          const seed = admin?.id || room.id;
          return (
            <div className="flex items-center gap-2 min-w-0 bg-black/55 backdrop-blur-md rounded-full pr-3 py-1 pl-1 border border-white/10 shadow-lg">
              <img
                src={avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`}
                alt=""
                className="w-9 h-9 rounded-full object-cover ring-2 ring-white/25 bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED]"
                onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
              />
              <div className="min-w-0 leading-tight">
                <p className="text-white font-black text-sm truncate max-w-[140px]" data-testid="mb-admin-name">
                  {displayName}
                </p>
                <div className="flex items-center gap-1 text-white/80 text-[10px] font-bold">
                  {admin ? (
                    <>
                      <Crown size={10} weight="fill" className="text-[#F59E0B]" />
                      <span>MB-Admin</span>
                    </>
                  ) : (
                    <>
                      <VideoCamera size={10} weight="fill" />
                      <span>Multi-beam</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        <div className="flex items-center gap-2">
          <button
            data-testid="mb-viewer-count"
            onClick={() => setShowViewers(true)}
            className="flex items-center gap-1.5 active:scale-95 transition-transform"
            aria-label="Open viewer rankings"
          >
            <div className="flex items-center gap-1">
              {((room.viewer_avatars || []).length ? room.viewer_avatars : [null, null, null])
                .slice(0, 3)
                .map((v, i) => {
                  const ring =
                    i === 0
                      ? "ring-[#FFD54F] shadow-[0_0_18px_rgba(255,213,79,0.65)]"
                      : i === 1
                      ? "ring-[#FF2A9D] shadow-[0_0_16px_rgba(255,42,157,0.6)]"
                      : "ring-white/25";
                  const seed = v?.id || `mbph${i}`;
                  const frameKey = v?.frame_key;
                  const src = v?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`;
                  if (frameKey) {
                    return (
                      <span key={seed} className={`avatar-frame frame-${frameKey} inline-block`} style={{ width: 32, height: 32 }}>
                        <img
                          src={src}
                          alt=""
                          className="rounded-full object-cover"
                          onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
                        />
                      </span>
                    );
                  }
                  return (
                    <div
                      key={seed}
                      className={`relative w-8 h-8 rounded-full ring-2 ${ring} overflow-hidden bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED]`}
                    >
                      <img
                        src={src}
                        alt=""
                        className="w-full h-full object-cover rounded-full"
                        onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
                      />
                    </div>
                  );
                })}
            </div>
            <span className="text-white text-sm font-black tabular-nums bg-black/40 backdrop-blur-md rounded-full px-2 py-0.5 border border-white/10">
              {room.viewer_count}
            </span>
          </button>
          <button
            data-testid="mb-back"
            onClick={() => nav("/app/live")}
            className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-md grid place-items-center border border-white/10"
            aria-label="Close"
          >
            <X size={16} weight="bold" className="text-white" />
          </button>
        </div>
      </header>

      {/* Video grid — scrollable region */}
      <div className="absolute inset-0 pt-16 pb-40 overflow-y-auto">
        {/* Host + Admin row (2 tiles above the model grid) */}
        <div className="grid grid-cols-2 gap-2 p-2 pb-0">
          {/* Host tile */}
          {(() => {
            const kind = "host";
            const label = "Boss";
            const Icon = Crown;
            const color = "from-[#F59E0B] to-[#B45309]";
            const s = hostSlot;
            return (
            <div
              key="host"
              data-testid="mb-host-tile"
              className={`aspect-square rounded-2xl bg-gradient-to-b ${color} p-1.5 relative overflow-hidden`}
            >
              {s ? (
                <>
                  <div ref={(el) => { if (el) tilesRef.current[kind] = el; }} className="absolute inset-0 rounded-2xl bg-black overflow-hidden" />
                  {((isUserHost && camOff) || (s.agora_uid && camOffUids[s.agora_uid])) && (
                    <div data-testid={`mb-${kind}-camoff`} className="absolute inset-0 z-10 bg-black grid place-items-center">
                      <img
                        src={s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant?.id}`}
                        alt=""
                        className="w-16 h-16 rounded-full object-cover border-2 border-white/20"
                      />
                    </div>
                  )}
                  <div className="absolute top-1 left-1 flex items-center gap-1 bg-black/70 rounded-full px-1.5 py-0.5 z-20">
                    <Icon size={9} weight="fill" className="text-white" />
                    <span className="text-[9px] font-black">{label}</span>
                  </div>
                  <div className="absolute bottom-1 left-1 right-1 text-[10px] text-white text-center bg-black/60 rounded z-20 truncate px-1">
                    {s.occupant?.display_name || s.occupant?.name || "…"}
                  </div>
                </>
              ) : (
                <button data-testid="mb-claim-host" onClick={claimHost} className="absolute inset-0 grid place-items-center bg-black/40 hover:bg-black/25">
                  <div className="text-center">
                    <Crown size={22} weight="fill" className="text-white mx-auto" />
                    <p className="text-white text-[11px] font-black mt-0.5">Be Host</p>
                    <p className="text-white/80 text-[9px]">200 🪙</p>
                  </div>
                </button>
              )}
            </div>
            );
          })()}

          {/* Admin tile */}
          {(() => {
            const s = adminSlot;
            const kind = "admin";
            const label = "Admin";
            const Icon = Star;
            const color = "from-[#FF2A9D] to-[#7A1FA2]";
            return (
            <div
              key="admin"
              data-testid="mb-admin-tile"
              onClick={() => s ? selectSlot(s, "admin") : null}
              className={`aspect-square rounded-2xl bg-gradient-to-b ${color} p-1.5 relative overflow-hidden ${s ? "cursor-pointer" : ""}`}
            >
              {s ? (
                <>
                  <div ref={(el) => { if (el) tilesRef.current[kind] = el; }} className="absolute inset-0 rounded-2xl bg-black overflow-hidden" />
                  {s.agora_uid && camOffUids[s.agora_uid] && (
                    <div data-testid={`mb-${kind}-camoff`} className="absolute inset-0 z-10 bg-black grid place-items-center">
                      <img
                        src={s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant?.id}`}
                        alt=""
                        className="w-16 h-16 rounded-full object-cover border-2 border-white/20"
                      />
                    </div>
                  )}
                  <div className="absolute top-1 left-1 flex items-center gap-1 bg-black/70 rounded-full px-1.5 py-0.5 z-20">
                    <Icon size={9} weight="fill" className="text-white" />
                    <span className="text-[9px] font-black">{label}</span>
                  </div>
                  <div className="absolute bottom-1 left-1 right-1 text-[10px] text-white text-center bg-black/60 rounded z-20 truncate px-1">
                    {s.occupant?.display_name || s.occupant?.name || "…"}
                  </div>
                </>
              ) : (
                <div data-testid="mb-admin-empty" className="absolute inset-0 grid place-items-center bg-black/40 text-center px-2">
                  <div>
                    <Star size={18} weight="fill" className="text-white/40 mx-auto" />
                    <p className="text-white/70 text-[10px] font-black mt-0.5">No admin host</p>
                  </div>
                </div>
              )}
            </div>
            );
          })()}

          {/* 6 model tiles */}
        </div>
        <div className="grid grid-cols-3 gap-2 p-2">
          {modelSlots.map((s, i) => (
            <div
              key={i}
              data-testid={`mb-slot-${i}`}
              onClick={() => selectSlot(s, "model")}
              className={`aspect-square rounded-2xl overflow-hidden relative border ${s ? "border-[#FF2A9D]/40 bg-[#1a1a22]" : "border-white/10 bg-[#141420]"}`}
            >
              {s ? (
                <>
                  <div ref={(el) => { if (el) tilesRef.current[i] = el; }} className="absolute inset-0 bg-black" />
                  {s.agora_uid && camOffUids[s.agora_uid] && (
                    <div data-testid={`mb-slot-${i}-camoff`} className="absolute inset-0 z-10 bg-black grid place-items-center">
                      {s.occupant?.frame_key ? (
                        <span className={`avatar-frame frame-${s.occupant.frame_key} inline-block`} style={{ width: 64, height: 64 }}>
                          <img
                            src={s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant?.id}`}
                            alt=""
                            className="rounded-full object-cover"
                            style={{ width: 64, height: 64 }}
                          />
                        </span>
                      ) : (
                        <img
                          src={s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant?.id}`}
                          alt=""
                          className="w-16 h-16 rounded-full object-cover border-2 border-white/20"
                        />
                      )}
                    </div>
                  )}
                  <div className="absolute top-1 left-1 right-1 flex items-center justify-between z-20">
                    <span className="bg-black/60 text-white text-[9px] font-bold px-1 rounded truncate max-w-[70%]">
                      {s.occupant?.name || "…"}
                    </span>
                    <SlotTimer expires={s.expires_at} nowTick={nowTick} />
                  </div>
                </>
              ) : (
                <div className="absolute inset-0 grid place-items-center text-white/30 text-3xl">＋</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Transparent chat overlay + composer */}
      <div
        ref={chatFeedRef}
        className="absolute bottom-24 left-3 right-3 max-h-[35vh] overflow-y-auto z-10 space-y-1 pr-2 pointer-events-auto"
        style={{ WebkitMaskImage: "linear-gradient(to bottom, transparent, black 30%)", maskImage: "linear-gradient(to bottom, transparent, black 30%)" }}
        data-testid="mb-chat-feed"
      >
        {chatMsgs.length === 0 ? null : chatMsgs.slice(-40).map((m) => (
          m.kind === "system_join" ? (
            <div key={m.id} className="text-xs">
              <span className="inline-block rounded-full px-2 py-0.5 backdrop-blur-sm bg-[#00E676]/20 text-[#00E676] font-bold">
                👋 {m.from_name} joined
              </span>
            </div>
          ) : m.kind === "tip" ? (
            <div key={m.id} className="text-xs">
              <span data-testid="mb-tip-line" className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 backdrop-blur-sm bg-gradient-to-r from-[#F59E0B]/80 via-[#FF2A9D]/80 to-[#F59E0B]/80 text-white font-black shadow-lg">
                <span className="text-base">{m.emoji}</span>
                <span>{m.from_user}</span>
                <span className="opacity-70 font-normal">tipped</span>
                <span>{m.to_user}</span>
                <span className="text-[#FFD700]">· {m.coins}🪙</span>
              </span>
            </div>
          ) : (
            <div key={m.id} className="text-xs">
              <span className={`inline-block max-w-full rounded-full px-2 py-0.5 backdrop-blur-sm bg-black/40`}>
                <span className={`font-bold ${m.from_role === "model" ? "text-[#FF2A9D]" : "text-[#F59E0B]"}`}>{m.from_name}</span>
                <span className="text-white/90 ml-2 break-words">{m.text}</span>
              </span>
            </div>
          )
        ))}
      </div>

      <div className="absolute bottom-4 left-3 right-3 z-20 flex items-center gap-1.5">
        <input
          data-testid="mb-chat-input"
          value={chatText}
          onChange={(e) => setChatText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendChat()}
          placeholder={textMuted ? "You're muted…" : "Say…"}
          disabled={textMuted}
          className="flex-1 min-w-0 h-10 bg-black/50 backdrop-blur-md border border-white/20 rounded-full px-3 text-white text-sm outline-none focus:border-[#FF2A9D] disabled:opacity-50"
        />
        {isUserHost && (
          <>
            <button
              data-testid="mb-host-mute"
              onClick={toggleMute}
              className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${muted ? "bg-white text-black" : "bg-black/60 backdrop-blur-md border border-white/20 text-white"}`}
              aria-label={muted ? "Unmute mic" : "Mute mic"}
            >{muted ? <MicrophoneSlash size={14} weight="fill" /> : <Microphone size={14} weight="fill" />}</button>
            <button
              data-testid="mb-host-cam"
              onClick={toggleCam}
              className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${camOff ? "bg-white text-black" : "bg-black/60 backdrop-blur-md border border-white/20 text-white"}`}
              aria-label={camOff ? "Turn camera on" : "Turn camera off"}
            >{camOff ? <CameraSlash size={14} weight="fill" /> : <Camera size={14} weight="fill" />}</button>
            <button
              data-testid="mb-host-stepdown"
              onClick={stepDownHost}
              className="w-10 h-10 rounded-full grid place-items-center shrink-0 bg-red-600 text-white"
              aria-label="Leave host seat"
              title="Leave host seat"
            ><SignOut size={14} weight="fill" /></button>
          </>
        )}
        <button
          data-testid="mb-chat-send"
          onClick={sendChat}
          disabled={textMuted}
          className="w-10 h-10 rounded-full brand-gradient grid place-items-center disabled:opacity-50 shrink-0"
        >
          <PaperPlaneRight size={14} weight="fill" className="text-white" />
        </button>
      </div>

      {textMuted && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-full bg-red-500/80 text-white text-xs font-bold">
          🔇 Muted by the Multi-beam Admin
        </div>
      )}

      {/* Selected occupant action sheet */}
      {selected && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-[#121217] border-t border-white/10 rounded-t-3xl p-4 space-y-2 max-w-lg mx-auto">
          <div className="flex items-center gap-3">
            <img
              src={
                selected.occupant?.photo_url ||
                selected.occupant?.avatar_url ||
                `https://api.dicebear.com/7.x/avataaars/svg?seed=${selected.occupant?.id}`
              }
              alt=""
              className="w-12 h-12 rounded-full object-cover"
            />
            <div className="flex-1 min-w-0">
              <p className="font-black text-white truncate">{selected.occupant?.display_name || selected.occupant?.name}</p>
              <p className="text-white/40 text-xs">
                {selectedKind === "admin" ? "Multi-beam Admin" : `On stage · slot #${selected.slot_index + 1}`}
              </p>
            </div>
            <button data-testid="mb-close-sheet" onClick={() => setSelected(null)} className="w-9 h-9 rounded-full bg-white/5 grid place-items-center">✕</button>
          </div>
          <div className={`grid ${selectedKind === "model" ? "grid-cols-2" : "grid-cols-2"} gap-2`}>
            <button
              data-testid="mb-gift"
              onClick={() => setShowGift(true)}
              className="h-12 rounded-full brand-gradient text-white font-black inline-flex items-center justify-center gap-2"
            ><Gift size={16} weight="fill" /> {selectedKind === "admin" ? "Tip Admin" : "Send gift"}</button>
            {selectedKind === "model" ? (
              <button
                data-testid="mb-invite-private"
                onClick={() => invitePrivate(selected.occupant_id, selected.occupant?.name || selected.occupant?.display_name)}
                className="h-12 rounded-full bg-[#00E676] text-black font-black inline-flex flex-col items-center justify-center gap-0"
              >
                <span className="inline-flex items-center gap-1"><VideoCamera size={16} weight="fill" /> Private call</span>
                <span className="text-[9px] font-bold opacity-80">40 🪙/min · 3 min discount</span>
              </button>
            ) : (
              <button
                data-testid="mb-topup"
                onClick={() => { setSelected(null); setShowTopUp(true); }}
                className="h-12 rounded-full bg-white/10 border border-white/20 text-white font-black inline-flex items-center justify-center gap-2"
              >⚡ Top up coins</button>
            )}
          </div>
        </div>
      )}

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        gifts={gifts}
        onSend={doGift}
      />
      <QuickTopUp open={showTopUp} onClose={() => setShowTopUp(false)} />

      <TopViewersDrawer
        open={showViewers}
        onClose={() => setShowViewers(false)}
        endpoint={`/multi_beam/rooms/${roomId}/top_viewers`}
        onSendGift={() => {
          // Msg 1085 — surface a picker so the sender chooses which model on
          // stage receives the gift. If only ONE model is up we auto-select
          // for convenience (previous behaviour). If none, show a toast.
          const seated = [
            ...(hostSlot?.occupant_id ? [hostSlot] : []),
            ...modelSlots.filter((s) => s?.occupant_id),
          ];
          if (seated.length === 0) {
            toast.info("No one on stage yet — invite a model first!");
            return;
          }
          if (seated.length === 1) {
            setSelected(seated[0]);
            setSelectedKind(seated[0].kind);
            setShowGift(true);
            return;
          }
          setShowGiftPicker(true);
        }}
      />
      <ConfirmDialog
        open={confirmState.open}
        onClose={() => setConfirmState({ open: false })}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        tone={confirmState.tone}
      />

      {/* Model target picker — opens from Viewer-Ranking → Send Gift when 2+
          models are on stage (Msg 1085). Tap any tile to pick, or press Cancel. */}
      <AnimatePresence>
        {showGiftPicker && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm"
              onClick={() => setShowGiftPicker(false)}
              data-testid="mb-gift-picker-scrim"
            />
            <motion.div
              initial={{ y: 40, opacity: 0, scale: 0.95 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 20, opacity: 0, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 300, damping: 26 }}
              className="fixed inset-x-0 bottom-0 z-[111] max-w-md mx-auto rounded-t-3xl bg-[#121217] border-t border-white/[0.08] p-4 pb-8"
              data-testid="mb-gift-picker"
            >
              <p className="text-white font-black text-base mb-1">Choose a recipient</p>
              <p className="text-white/50 text-[11px] mb-4">Tap the model you want to gift.</p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  ...(hostSlot?.occupant_id ? [hostSlot] : []),
                  ...modelSlots.filter((s) => s?.occupant_id),
                ].map((s) => (
                  <button
                    key={s.id || s.slot_index}
                    data-testid={`mb-gift-target-${s.slot_index}`}
                    onClick={() => {
                      setSelected(s);
                      setSelectedKind(s.kind);
                      setShowGiftPicker(false);
                      setShowGift(true);
                    }}
                    className="flex flex-col items-center gap-1.5 p-2 rounded-2xl bg-black/40 border border-white/10 hover:border-[#FF2A9D]/60 active:scale-95 transition-transform"
                  >
                    <img
                      src={s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant?.id}`}
                      alt=""
                      className="w-14 h-14 rounded-full object-cover ring-2 ring-white/20"
                      onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant?.id || s.slot_index}`; }}
                    />
                    <span className="text-white text-[11px] font-black truncate max-w-full">
                      {s.occupant?.name || s.occupant?.display_name || "Model"}
                    </span>
                    <span className="text-[9px] font-bold text-white/40 uppercase tracking-widest">
                      {s.kind === "host" ? "Host" : "Model"}
                    </span>
                  </button>
                ))}
              </div>
              <button
                onClick={() => setShowGiftPicker(false)}
                className="mt-4 w-full h-11 rounded-full bg-white/5 text-white/70 font-black text-sm"
                data-testid="mb-gift-picker-cancel"
              >Cancel</button>
            </motion.div>
          </>
        )}
      </AnimatePresence>
      {/* Fly-in avatar when a slot becomes newly occupied */}
      <AnimatePresence>
        {flyIn && (
          <motion.img
            key={flyIn.key}
            src={flyIn.avatar}
            alt=""
            data-testid="mb-fly-in"
            initial={{
              position: "fixed",
              left: window.innerWidth / 2 - 40,
              top: window.innerHeight / 2 - 40,
              width: 80, height: 80,
              opacity: 0, scale: 0.3, rotate: -30,
              borderRadius: 9999,
              zIndex: 60, pointerEvents: "none",
            }}
            animate={{
              left: flyIn.targetRect.left + flyIn.targetRect.width / 2 - 24,
              top: flyIn.targetRect.top + flyIn.targetRect.height / 2 - 24,
              width: 48, height: 48,
              opacity: 1, scale: 1, rotate: 720,
            }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 2.2, ease: [0.34, 1.56, 0.64, 1] }}
            style={{ boxShadow: "0 0 40px rgba(255,42,157,0.9), 0 0 80px rgba(245,158,11,0.6)", border: "3px solid #FF2A9D" }}
          />
        )}
      </AnimatePresence>
      {/* Entry-effect beam banner */}
      <AnimatePresence>
        {entryBeam && <EntryBeamBanner {...entryBeam} />}
      </AnimatePresence>
      {/* Flying gift animation — matches Live/Private-call rooms */}
      <AnimatePresence>
        {flyingGift && <GiftEffect key={flyingGift.id} gift={flyingGift} />}
      </AnimatePresence>
      </div>
    </div>
  );
}

function SlotTimer({ expires, nowTick }) {
  const left = Math.max(0, Math.round((new Date(expires).getTime() - nowTick) / 1000));
  const warn = left <= 10;
  return (
    <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${warn ? "bg-red-600 text-white animate-pulse" : "bg-black/70 text-[#F59E0B]"}`}>
      {left}s
    </span>
  );
}
