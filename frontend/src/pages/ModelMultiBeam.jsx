import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { joinAgoraAsAudience, joinAgoraChannel } from "@/lib/agora";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import IncomingCallModal from "@/components/IncomingCallModal";
import { playRingtone } from "@/lib/ringtone";
import ViewerListDrawer from "@/components/ViewerListDrawer";
import GiftEffect from "@/components/GiftEffect";
import EntryBeamBanner from "@/components/EntryBeamBanner";
import ConfirmDialog from "@/components/ConfirmDialog";
import TopViewersDrawer from "@/components/TopViewersDrawer";
import StageRequestModal from "@/components/StageRequestModal";
import {
  Crown, Star, Microphone, MicrophoneSlash,
  Camera, CameraSlash, Check, X, HandWaving, SignOut, PaperPlaneRight,
} from "@phosphor-icons/react";

/**
 * Model-side Multi-beam room.
 * • Model enters as a VIEWER (sees the same 8-tile grid + chat as regular users).
 * • Can REQUEST a slot; if a Multi-beam Admin is seated they approve/reject.
 * • If no admin is seated, request auto-seats her (fallback).
 * • When approved, she publishes her camera for 60 seconds.
 * • The seated Multi-beam Admin sees a Pending Requests panel with Approve/Reject.
 */
export default function ModelMultiBeam() {
  const { roomId } = useParams();
  const nav = useNavigate();

  const [me, setMe] = useState(null);
  const [room, setRoom] = useState(null);
  const prevSlotIdsRef = useRef({}); // {slot-key: occupant_id} — used to detect newly-filled slots for fly-in animation
  const [flyIn, setFlyIn] = useState(null); // { key, avatar, targetRect }
  const [chatMsgs, setChatMsgs] = useState([]);
  const chatFeedRef = useRef(null);
  useEffect(() => {
    if (chatFeedRef.current) chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
  }, [chatMsgs]);
  const [chatText, setChatText] = useState("");
  const [pendingReq, setPendingReq] = useState(null);   // my own pending slot request
  const [adminReqs, setAdminReqs] = useState([]);       // requests visible to seated mb-admin
  const [popupReq, setPopupReq] = useState(null);       // friendly popup for a single incoming request
  const [mySlot, setMySlot] = useState(null);           // slot doc when I'm on stage
  const [textMuted, setTextMuted] = useState(false);    // MB-Admin muted my chat in this room
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [camOffUids, setCamOffUids] = useState({}); // remote uid → true when their camera is off
  const [flyingGift, setFlyingGift] = useState(null); // { emoji, id }
  const [entryBeam, setEntryBeam] = useState(null);   // {userName, emoji, assetKey}

  const agoraRef = useRef(null);
  const localTileRef = useRef(null);
  const tilesRef = useRef({});
  const roomRef = useRef(null);
  const remoteTracksRef = useRef({});
  const onStageRef = useRef(false);
  const ringStopRef = useRef(null);
  const [incoming, setIncoming] = useState(null);
  const [showViewers, setShowViewers] = useState(false);
  const [confirmState, setConfirmState] = useState({ open: false });
  const sessionIdRef = useRef(`mbmod-${Math.random().toString(36).slice(2)}`);

  const hostSlot = useMemo(() => (room?.slots || []).find((s) => s.kind === "host"), [room]);
  const adminSlot = useMemo(() => (room?.slots || []).find((s) => s.kind === "admin"), [room]);
  const isSeatedAdmin = !!me && adminSlot?.occupant_id === me.id;
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 500); return () => clearInterval(t); }, []);
  const isSlotLive = (s) => !s || s.kind !== "model" || (s.expires_at && new Date(s.expires_at).getTime() > nowTick);
  const modelSlots = useMemo(
    () => Array.from({ length: 6 }, (_, i) => {
      const s = (room?.slots || []).find((x) => x.kind === "model" && x.slot_index === i);
      return isSlotLive(s) ? s : undefined;
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [room, nowTick]
  );
  const isOnStage = !!me && !!mySlot;
  useEffect(() => { onStageRef.current = isOnStage; }, [isOnStage]);

  const loadMe = async () => {
    try { const { data } = await api.get("/model/me"); setMe(data); } catch {}
  };
  const loadRoom = async () => {
    try { const { data } = await api.get(`/multi_beam/rooms/${roomId}`); setRoom(data); roomRef.current = data; return data; }
    catch { return null; }
  };
  const loadChat = async () => {
    try { const { data } = await api.get(`/multi_beam/rooms/${roomId}/chat`); setChatMsgs(data || []); } catch {}
  };
  const loadMyRequest = async () => {
    try {
      const { data } = await api.get(`/multi_beam/rooms/${roomId}/my_request`);
      setPendingReq(data && data.status === "pending" ? data : null);
    } catch { setPendingReq(null); }
  };
  const loadAdminRequests = async () => {
    try {
      const { data } = await api.get(`/multi_beam/rooms/${roomId}/slot_requests`);
      setAdminReqs(data || []);
    } catch { setAdminReqs([]); }
  };

  useEffect(() => {
    // Reset per-room state on room switch so stale chat/cam-off from the
    // previous room can't leak into the new one.
    setChatMsgs([]);
    setCamOffUids({});
    remoteTracksRef.current = {};
    loadMe(); loadRoom(); loadChat(); loadMyRequest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (isSeatedAdmin) loadAdminRequests(); }, [isSeatedAdmin, roomId]);

  // Presence heartbeat
  useEffect(() => {
    const beat = () => api.post(`/multi_beam/rooms/${roomId}/heartbeat`, { session_id: sessionIdRef.current }).catch(() => {});
    beat();
    const t = setInterval(beat, 15000);
    const sid = sessionIdRef.current;
    // Fire /leave via sendBeacon on tab close so an admin leaving auto-ends the room
    const onBeforeUnload = () => {
      try {
        const url = `${api.defaults.baseURL}/multi_beam/rooms/${roomId}/leave`;
        const token = localStorage.getItem("gm_token") || "";
        const blob = new Blob([JSON.stringify({ token })], { type: "application/json" });
        // sendBeacon can't set Authorization header — the backend gracefully handles missing token as 401.
        // We fall back to a synchronous fetch keepalive so the token is delivered.
        fetch(url, {
          method: "POST",
          keepalive: true,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: "{}",
        }).catch(() => {});
      } catch {}
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      clearInterval(t);
      window.removeEventListener("beforeunload", onBeforeUnload);
      api.post(`/multi_beam/rooms/${roomId}/leave_viewer`, { session_id: sid }).catch(() => {});
      // Only release the MODEL slot on unmount — never the admin/host seat, which the
      // model has explicit-release paths for. Guards against StrictMode double-invoke
      // kicking a seated mb-admin off her 6-hour admin slot.
      if (onStageRef.current) {
        api.post(`/multi_beam/rooms/${roomId}/leave?kind=model`).catch(() => {});
      }
    };
  }, [roomId]);

  // Agora join — audience by default, publisher when on stage OR seated as mb-admin
  useEffect(() => {
    if (!room) return;
    let session;
    let cancelled = false;
    (async () => {
      try { await agoraRef.current?.cleanup?.(); } catch {}
      agoraRef.current = null;

      const playRemoteIntoTile = (remote) => {
        // Always cache — retries below cover late slot/tile mounts.
        remoteTracksRef.current[remote.uid] = remote;
        const tryPlay = (attempt = 0) => {
          const slot = (roomRef.current?.slots || []).find((s) => String(s.agora_uid) === String(remote.uid));
          if (slot) {
            const key = slot.kind === "model" ? slot.slot_index : slot.kind;
            const el = tilesRef.current[key];
            if (el && remote.videoTrack) {
              try {
                el.querySelectorAll("video").forEach((v) => { try { v.pause(); v.srcObject = null; } catch {} });
              } catch {}
              el.innerHTML = "";
              try { remote.videoTrack.play(el); return; }
              catch (e) { console.warn("[mbmod] videoTrack.play failed", e); }
            }
          }
          if (attempt < 8) setTimeout(() => tryPlay(attempt + 1), 250 + attempt * 200);
        };
        tryPlay();
      };
      const onRemoteLeft = (remote) => { delete remoteTracksRef.current[remote.uid]; };
      const onRemoteVideoOff = (remote) => {
        setCamOffUids((s) => ({ ...s, [remote.uid]: true }));
      };
      const onRemoteVideoOn = (remote) => {
        setCamOffUids((s) => { const n = { ...s }; delete n[remote.uid]; return n; });
      };

      try {
        // Priority: publish own video if on stage (model slot) OR seated as mb-admin
        const publishSlot = isOnStage ? mySlot : (isSeatedAdmin ? adminSlot : null);
        if (publishSlot?.agora) {
          session = await joinAgoraChannel({
            appId: publishSlot.agora.app_id,
            channel: publishSlot.agora.channel,
            token: publishSlot.agora.token,
            uid: publishSlot.agora.uid,
            onRemoteVideo: playRemoteIntoTile,
            onRemoteLeft, onRemoteVideoOff, onRemoteVideoOn,
          });
          if (cancelled) { await session.cleanup?.(); return; }
          const key = publishSlot.kind === "model" ? publishSlot.slot_index : publishSlot.kind;
          const el = localTileRef.current || tilesRef.current[key];
          const track = session.publishedTrack || session.camTrack;
          if (el && track) { el.innerHTML = ""; track.play(el); }
        } else {
          session = await joinAgoraAsAudience({
            appId: room.agora.app_id,
            channel: room.agora.channel,
            token: room.agora.token,
            uid: room.agora.uid,
            onRemoteVideo: playRemoteIntoTile,
            onRemoteLeft, onRemoteVideoOff, onRemoteVideoOn,
          });
        }
        agoraRef.current = session;
      } catch (e) { console.warn("[mbmod] agora join failed", e); }
    })();
    return () => { cancelled = true; session?.cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, isOnStage, isSeatedAdmin, room?.agora?.channel, mySlot?.slot_index, adminSlot?.agora?.uid]);

  // Countdown when on stage
  useEffect(() => {
    if (!mySlot?.expires_at) return;
    const t = setInterval(() => {
      const left = Math.max(0, Math.round((new Date(mySlot.expires_at).getTime() - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) { clearInterval(t); leaveStage(); }
    }, 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mySlot?.expires_at]);

  // Re-play stored remote video tracks whenever the room state changes
  useEffect(() => {
    if (!room) return;
    // Seed cam-off state from server slot data so late-joiners immediately
    // see the profile-picture placeholder instead of a black tile.
    setCamOffUids((prev) => {
      const next = { ...prev };
      for (const s of room.slots || []) {
        if (!s.agora_uid) continue;
        if (s.cam_off) next[s.agora_uid] = true;
      }
      return next;
    });
    // 🔑 Fly-in animation when a slot becomes newly occupied (stage request
    //    approval, first join, etc.)
    const newIds = {};
    for (const s of room.slots || []) {
      const key = s.kind === "model" ? `m-${s.slot_index}` : s.kind;
      newIds[key] = s.occupant?.id || null;
      const prev = prevSlotIdsRef.current[key];
      if (!prev && s.occupant?.id) {
        // Newly filled — schedule fly-in animation on next tick so the target
        // tile ref has definitely mounted.
        const avatar = s.occupant?.photo_url || s.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${s.occupant.id}`;
        const tileKey = s.kind === "model" ? s.slot_index : s.kind;
        setTimeout(() => {
          const el = tilesRef.current[tileKey];
          const rect = el?.getBoundingClientRect?.();
          if (rect) setFlyIn({ key: `${key}-${s.occupant.id}-${Date.now()}`, avatar, targetRect: rect });
          setTimeout(() => setFlyIn(null), 1500);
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

  // WS listener
  useAppWebSocket((ev) => {
    if (!ev?.type) return;
    if (ev.type === "mb_chat" && ev.room_id === roomId) { setChatMsgs((s) => [...s, ev].slice(-100)); return; }
    if (ev.type === "incoming_call") {
      setIncoming(ev);
      try { ringStopRef.current?.(); } catch {}
      ringStopRef.current = playRingtone();
      return;
    }
    if (ev.type === "call_cancelled" || ev.type === "call_ended") {
      if (incoming && ev.call_id === incoming.call_id) {
        try { ringStopRef.current?.(); } catch {}
        setIncoming(null);
      }
      return;
    }
    if (ev.type === "mb_room_ended" && ev.room_id === roomId) {
      toast("This Multi-beam room has ended");
      setTimeout(() => nav("/model/dashboard"), 1500);
      return;
    }
    if (ev.type === "mb_viewer_count" && ev.room_id === roomId) {
      setRoom((r) => (r ? { ...r, viewer_count: ev.viewer_count, viewer_avatars: Array.isArray(ev.viewer_avatars) ? ev.viewer_avatars : r.viewer_avatars } : r));
      return;
    }
    if (ev.type === "mb_cam_state" && ev.room_id === roomId) {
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
      setFlyingGift({ emoji: ev.emoji, name: ev.name, id: Date.now() });
      setTimeout(() => setFlyingGift(null), 2400);
      setEntryBeam({ userName: ev.user_name || "Someone", emoji: ev.emoji, assetKey: ev.asset_key });
      setTimeout(() => setEntryBeam(null), 4200);
      return;
    }
    if (ev.type === "mb_slot_approved" && ev.room_id === roomId && ev.slot) {
      setPendingReq(null);
      setMySlot(ev.slot);
      toast.success("You're on stage!");
      loadRoom();
      return;
    }
    if (ev.type === "mb_slot_rejected" && ev.room_id === roomId) {
      setPendingReq(null);
      toast.error(`Request declined${ev.reason ? `: ${ev.reason}` : ""}`);
      return;
    }
    if (ev.type === "mb_slot_request" && ev.room_id === roomId && isSeatedAdmin) {
      loadAdminRequests();
      // Show the friendly popup for THIS incoming request
      if (ev.request) setPopupReq(ev.request);
      return;
    }
    if (ev.type === "mb_kicked" && ev.room_id === roomId) {
      toast.error("You were removed from stage by the Multi-beam Admin");
      setMySlot(null);
      loadRoom();
      return;
    }
    if (ev.type === "mb_banned" && ev.room_id === roomId) {
      // Seated model was banned — kick her out of the room entirely.
      toast.error(ev.reason ? `Banned: ${ev.reason}` : "You've been banned from this room");
      setTimeout(() => nav("/model/dashboard", { replace: true }), 1200);
      return;
    }
    if (ev.type === "mb_muted" && ev.room_id === roomId) {
      setTextMuted(true);
      toast.warning("You've been muted by the Multi-beam Admin");
      return;
    }
    if (ev.type === "mb_unmuted" && ev.room_id === roomId) {
      setTextMuted(false);
      toast.success("You've been unmuted");
      return;
    }
    if (ev.type === "mb_force_mute" && ev.room_id === roomId) {
      const s = agoraRef.current;
      if (s?.micTrack) { try { s.micTrack.setEnabled(false); } catch {} }
      setMuted(true);
      toast.warning("You've been muted by the Multi-beam Admin");
      return;
    }
    if (ev.type === "mb_slot_expired" && ev.room_id === roomId && mySlot && ev.slot_index === mySlot.slot_index) {
      toast("Your 60s slot ended");
      setMySlot(null);
      loadRoom();
      return;
    }
    if (!ev.type.startsWith("mb_")) return;
    if (ev.room_id === roomId) { loadRoom(); if (isSeatedAdmin) loadAdminRequests(); }
  });

  const requestSlot = async () => {
    try {
      const { data } = await api.post(`/multi_beam/rooms/${roomId}/request_slot`);
      if (data.seated && data.slot) {
        setMySlot(data.slot);
        toast.success("You're on stage!");
        await loadRoom();
      } else if (data.pending) {
        toast.info("Request sent — waiting for the Multi-beam Admin");
        loadMyRequest();
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not request a slot");
    }
  };

  const leaveStage = async () => {
    try { await api.post(`/multi_beam/rooms/${roomId}/leave?kind=model`); } catch {}
    try { await agoraRef.current?.cleanup?.(); } catch {}
    setMySlot(null);
    await loadRoom();
  };

  const sendChat = async () => {
    const t = chatText.trim(); if (!t) return;
    if (textMuted) { toast.info("You've been muted in this room"); return; }
    setChatText("");
    try { await api.post(`/multi_beam/rooms/${roomId}/chat`, { text: t }); } catch {}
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
    const turningOn = camOff;
    try {
      await s.setCameraOn(turningOn);
      if (turningOn) {
        // Repaint local preview from the raw camera
        const key = isSeatedAdmin ? "admin" : (mySlot?.slot_index ?? null);
        const el = key !== null ? (localTileRef.current || tilesRef.current[key]) : null;
        if (el && s.camTrack) { el.innerHTML = ""; s.camTrack.play(el); }
      }
      api.post(`/multi_beam/rooms/${roomId}/cam_state`, { cam_off: !turningOn }).catch(() => {});
    } catch (e) { console.warn("[mbmod] toggleCam failed", e); }
    setCamOff(!camOff);
  };

  const approveReq = async (r) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/slot_requests/${r.id}/approve`);
      toast.success(`Approved ${r.model_name}`);
      loadAdminRequests();
      loadRoom();
      setPopupReq((p) => (p && p.id === r.id ? null : p));
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };
  const rejectReq = async (r) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/slot_requests/${r.id}/reject`, { reason: "" });
      toast.success("Request declined");
      loadAdminRequests();
      setPopupReq((p) => (p && p.id === r.id ? null : p));
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };

  const kickModel = async (targetId, targetName) => {
    setConfirmState({
      open: true,
      title: `Kick ${targetName || "this model"} off stage?`,
      message: "They'll be removed from the multi-beam grid immediately.",
      confirmLabel: "Kick",
      tone: "warning",
      onConfirm: async () => {
        try {
          await api.post(`/multi_beam/rooms/${roomId}/mod/kick_model/${targetId}`);
          toast.success("Kicked");
          loadRoom();
        } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
      },
    });
  };
  const forceMuteModel = async (targetId) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/mod/force_mute/${targetId}`);
      toast.success("Muted");
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };
  const banUser = async (targetId, name) => {
    setConfirmState({
      open: true,
      title: `Ban ${name || "this user"} from the room?`,
      message: "They won't be able to rejoin until you unban them.",
      confirmLabel: "Ban",
      tone: "danger",
      onConfirm: async () => {
        try {
          await api.post(`/multi_beam/rooms/${roomId}/mod/ban_user/${targetId}`, { reason: "" });
          toast.success("User banned");
        } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
      },
    });
  };
  const muteUser = async (targetId, name) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/mod/mute_user/${targetId}`);
      toast.success(`Muted ${name || "user"}`);
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };
  const unmuteUser = async (targetId, name) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/mod/unmute_user/${targetId}`);
      toast.success(`Unmuted ${name || "user"}`);
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };
  const endStream = async () => {
    setConfirmState({
      open: true,
      title: "End this Multi-beam room?",
      message: "This will kick every model off the stage and close the room for everyone.",
      confirmLabel: "End room",
      tone: "danger",
      onConfirm: async () => {
        try {
          await api.post(`/multi_beam/rooms/${roomId}/mod/end_stream`);
          toast.success("Room ended");
          try { await agoraRef.current?.cleanup?.(); } catch {}
          setTimeout(() => nav("/model/dashboard"), 500);
        } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
      },
    });
  };
  const acceptIncoming = async () => {
    if (!incoming) return;
    try { ringStopRef.current?.(); } catch {}
    try {
      const { data: calls } = await api.get("/model/incoming_calls");
      const c = calls.find((x) => x.id === incoming.call_id);
      if (!c) { toast.error("Call no longer active"); setIncoming(null); return; }
      sessionStorage.setItem(`gm_agora_${c.id}`, JSON.stringify(c.agora));
      try { await agoraRef.current?.cleanup?.(); } catch {}
      setIncoming(null);
      nav(`/model/call/${c.id}`);
    } catch { toast.error("Failed to join private show"); setIncoming(null); }
  };
  const declineIncoming = async () => {
    if (!incoming) return;
    try { ringStopRef.current?.(); } catch {}
    try { await api.post(`/model/calls/${incoming.call_id}/decline`); } catch {}
    setIncoming(null);
  };

  if (!room) return <div className="p-6 text-white/60">Loading room…</div>;

  return (
    <div className="min-h-screen bg-black text-white">
      <div className="min-h-screen mx-auto max-w-md sm:max-w-lg bg-[#0b0b12] pb-40 sm:border-x sm:border-white/5 sm:shadow-[0_0_120px_rgba(255,42,157,0.15)]">
      <header className="absolute top-3 inset-x-3 z-30 flex items-center justify-between gap-2">
        {(() => {
          const adminOccupant = adminSlot?.occupant;
          const avatarUrl = adminOccupant?.avatar_url;
          const displayName = adminOccupant?.display_name || room.name;
          const seed = adminOccupant?.id || room.id;
          return (
            <div className="flex items-center gap-2 min-w-0 bg-black/55 backdrop-blur-md rounded-full pr-3 py-1 pl-1 border border-white/10 shadow-lg">
              <img
                src={avatarUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`}
                alt=""
                className="w-9 h-9 rounded-full object-cover ring-2 ring-white/25 bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED]"
                onError={(e) => { e.target.src = `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`; }}
              />
              <div className="min-w-0 leading-tight">
                <p className="text-white font-black text-sm truncate max-w-[140px]">{displayName}</p>
                <div className="flex items-center gap-1 text-white/80 text-[10px] font-bold">
                  {adminOccupant ? (
                    <><Crown size={10} weight="fill" className="text-[#F59E0B]" /><span>MB-Admin</span></>
                  ) : (
                    <span>Multi-beam</span>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        <div className="flex items-center gap-2">
          <button
            data-testid="mb-model-viewer-count"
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
                  const seed = v?.id || `mbmph${i}`;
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
            data-testid="mb-model-back"
            onClick={async () => {
              if (isSeatedAdmin) {
                setConfirmState({
                  open: true,
                  title: "Leave the Multi-beam room?",
                  message: "You're currently seated as MB-Admin — leaving will end the room for everyone.",
                  confirmLabel: "Leave",
                  tone: "danger",
                  onConfirm: async () => {
                    try { await api.post(`/multi_beam/rooms/${roomId}/leave?kind=admin`); } catch {}
                    nav("/model/dashboard");
                  },
                });
                return;
              }
              nav("/model/dashboard");
            }}
            className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-md grid place-items-center border border-white/10"
            aria-label="Close"
          >
            <X size={16} weight="bold" className="text-white" />
          </button>
        </div>
      </header>

      {/* Host + Admin row (2 tiles above the model grid) */}
      <div className="grid grid-cols-2 gap-2 p-2 pt-16 pb-0">
        {[
          { s: hostSlot, kind: "host", label: "Boss", icon: Crown, color: "from-[#F59E0B] to-[#B45309]" },
          { s: adminSlot, kind: "admin", label: "Admin", icon: Star, color: "from-[#FF2A9D] to-[#7A1FA2]" },
        ].map(({ s, kind, label, icon: Icon, color }) => (
          <div key={kind} data-testid={`mb-model-${kind}-tile`} className={`aspect-square rounded-2xl bg-gradient-to-b ${color} p-1.5 relative overflow-hidden`}>
            {s ? (
              <>
                <div ref={(el) => { if (el) tilesRef.current[kind] = el; if (el && isSeatedAdmin && kind === "admin") localTileRef.current = el; }} className="absolute inset-0 rounded-2xl bg-black overflow-hidden" />
                {((kind === "admin" && isSeatedAdmin && camOff) || (s.agora_uid && camOffUids[s.agora_uid])) && (
                  <div data-testid={`mb-model-${kind}-camoff`} className="absolute inset-0 z-10 bg-black grid place-items-center">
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
            ) : kind === "host" ? (
              <div className="absolute inset-0 grid place-items-center bg-black/40 text-center px-2">
                <div>
                  <Crown size={20} weight="fill" className="text-white/40 mx-auto" />
                  <p className="text-white/70 text-[10px] font-black mt-0.5">Host slot</p>
                </div>
              </div>
            ) : (
              <div data-testid="mb-model-admin-empty" className="absolute inset-0 grid place-items-center bg-black/40 text-center px-2">
                <div>
                  <Star size={18} weight="fill" className="text-white/40 mx-auto" />
                  <p className="text-white/70 text-[10px] font-black mt-0.5">No admin host</p>
                </div>
              </div>
            )}
          </div>
        ))}

        {/* 6 model tiles inline */}
      </div>
      <div className="grid grid-cols-3 gap-2 p-2">
        {modelSlots.map((s, i) => {
          const isMine = isOnStage && mySlot?.slot_index === i;
          return (
            <div
              key={i}
              data-testid={`mb-model-slot-${i}`}
              className={`aspect-square rounded-2xl overflow-hidden relative border ${isMine ? "border-[#00E676] ring-2 ring-[#00E676]/40" : s ? "border-[#FF2A9D]/40" : "border-white/10"} ${s ? "bg-[#1a1a22]" : "bg-[#141420]"}`}
            >
              {s ? (
                <>
                  <div
                    ref={(el) => {
                      if (el) {
                        tilesRef.current[i] = el;
                        if (isMine) localTileRef.current = el;
                      }
                    }}
                    className="absolute inset-0 bg-black"
                  />
                  {/* Camera-off overlay */}
                  {((isMine && camOff) || (s.agora_uid && camOffUids[s.agora_uid])) && (
                    <div data-testid={`mb-model-slot-${i}-camoff`} className="absolute inset-0 z-10 bg-black grid place-items-center">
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
                    <span className={`text-[9px] font-bold px-1 rounded truncate max-w-[70%] ${isMine ? "bg-[#00E676] text-black" : "bg-black/60 text-white"}`}>
                      {isMine ? "YOU" : (s.occupant?.name || "…")}
                    </span>
                    <SlotTimer expires={s.expires_at} />
                  </div>
                  {isSeatedAdmin && !isMine && (
                    <div className="absolute bottom-1 right-1 flex gap-1 z-20">
                      <button
                        data-testid={`mb-mod-force-mute-${i}`}
                        onClick={(e) => { e.stopPropagation(); forceMuteModel(s.occupant_id); }}
                        className="w-6 h-6 rounded-full bg-yellow-500 text-black grid place-items-center"
                        title="Force mute mic"
                      ><MicrophoneSlash size={10} weight="fill" /></button>
                      <button
                        data-testid={`mb-mod-kick-${i}`}
                        onClick={(e) => { e.stopPropagation(); kickModel(s.occupant_id, s.occupant?.name); }}
                        className="w-6 h-6 rounded-full bg-red-600 text-white grid place-items-center"
                        title="Kick from stage"
                      ><X size={10} weight="bold" /></button>
                    </div>
                  )}
                </>
              ) : (
                <div className="absolute inset-0 grid place-items-center text-white/30 text-3xl">＋</div>
              )}
            </div>
          );
        })}
      </div>

      {/* Pending requests panel — visible only to the seated MB Admin */}
      {isSeatedAdmin && adminReqs.length > 0 && (
        <div className="px-3 mt-2">
          <div data-testid="mb-admin-requests-panel" className="rounded-2xl bg-[#1a1a22] border border-[#FF2A9D]/30 p-3">
            <p className="text-[#FF2A9D] font-black text-xs mb-2 uppercase tracking-wide flex items-center gap-1">
              <HandWaving size={12} weight="fill" /> Slot requests ({adminReqs.length})
            </p>
            <div className="space-y-2">
              {adminReqs.map((r) => (
                <div key={r.id} data-testid={`mb-req-${r.id}`} className="flex items-center gap-2 bg-black/30 rounded-xl p-2">
                  <img src={r.model_photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${r.model_id}`} className="w-9 h-9 rounded-full object-cover" alt="" />
                  <p className="flex-1 font-bold text-sm truncate">{r.model_name}</p>
                  <button
                    data-testid={`mb-req-approve-${r.id}`}
                    onClick={() => approveReq(r)}
                    className="h-8 w-8 rounded-full bg-[#00E676] text-black grid place-items-center"
                    aria-label="Approve"
                  ><Check size={14} weight="bold" /></button>
                  <button
                    data-testid={`mb-req-reject-${r.id}`}
                    onClick={() => rejectReq(r)}
                    className="h-8 w-8 rounded-full bg-red-600 text-white grid place-items-center"
                    aria-label="Reject"
                  ><X size={14} weight="bold" /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Transparent chat overlay — matches user side + Live/Private-call style */}
      <div
        ref={chatFeedRef}
        className="px-3 mt-2 max-h-[35vh] overflow-y-auto space-y-1 pr-1"
        style={{ WebkitMaskImage: "linear-gradient(to bottom, transparent, black 30%)", maskImage: "linear-gradient(to bottom, transparent, black 30%)" }}
        data-testid="mb-model-chat-feed"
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
              <span data-testid="mb-model-tip-line" className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 backdrop-blur-sm bg-gradient-to-r from-[#F59E0B]/80 via-[#FF2A9D]/80 to-[#F59E0B]/80 text-white font-black shadow-lg">
                <span className="text-base">{m.emoji}</span>
                <span>{m.from_user}</span>
                <span className="opacity-70 font-normal">tipped</span>
                <span>{m.to_user}</span>
                <span className="text-[#FFD700]">· {m.coins}🪙</span>
              </span>
            </div>
          ) : (
            <div key={m.id} className="text-xs flex items-start gap-1 group">
              <span className="inline-block max-w-full rounded-full px-2 py-0.5 backdrop-blur-sm bg-black/40">
                <span className={`font-bold ${m.from_role === "model" ? "text-[#FF2A9D]" : "text-[#F59E0B]"}`}>{m.from_name}</span>
                <span className="text-white/90 ml-2 break-words">{m.text}</span>
              </span>
              {isSeatedAdmin && m.from_role === "user" && m.from_id !== me?.id && (
                <div className="opacity-0 group-hover:opacity-100 flex gap-1 shrink-0">
                  <button
                    data-testid={`mb-mod-mute-user-${m.from_id}`}
                    onClick={() => muteUser(m.from_id, m.from_name)}
                    className="text-[9px] px-1.5 py-0.5 rounded bg-yellow-500 text-black font-bold"
                  >mute</button>
                  <button
                    data-testid={`mb-mod-ban-user-${m.from_id}`}
                    onClick={() => banUser(m.from_id, m.from_name)}
                    className="text-[9px] px-1.5 py-0.5 rounded bg-red-600 text-white font-bold"
                  >ban</button>
                </div>
              )}
            </div>
          )
        ))}
      </div>

      <div className="fixed bottom-4 left-3 right-3 z-30 flex items-center gap-1.5 max-w-lg mx-auto">
        <input
          data-testid="mb-model-chat-input"
          value={chatText}
          onChange={(e) => setChatText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendChat()}
          placeholder="Say…"
          className="flex-1 min-w-0 h-10 bg-black/50 backdrop-blur-md border border-white/20 rounded-full px-3 text-white text-sm outline-none focus:border-[#FF2A9D]"
        />
        {isOnStage && (
          <>
            <button
              data-testid="mb-model-mute"
              onClick={toggleMute}
              className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${muted ? "bg-white text-black" : "bg-black/60 backdrop-blur-md border border-white/20 text-white"}`}
              aria-label={muted ? "Unmute mic" : "Mute mic"}
            >{muted ? <MicrophoneSlash size={14} weight="fill" /> : <Microphone size={14} weight="fill" />}</button>
            <button
              data-testid="mb-model-cam"
              onClick={toggleCam}
              className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${camOff ? "bg-white text-black" : "bg-black/60 backdrop-blur-md border border-white/20 text-white"}`}
              aria-label={camOff ? "Turn camera on" : "Turn camera off"}
            >{camOff ? <CameraSlash size={14} weight="fill" /> : <Camera size={14} weight="fill" />}</button>
            <button
              data-testid="mb-model-leave-stage"
              onClick={leaveStage}
              className="h-10 px-2.5 rounded-full grid place-items-center shrink-0 bg-red-600 text-white text-[10px] font-black inline-flex items-center gap-1"
              title="Leave stage"
              aria-label="Leave stage"
            >
              <span data-testid="mb-model-timer" className={`${secondsLeft <= 10 ? "text-red-100 animate-pulse" : "text-white"}`}>{secondsLeft}s</span>
              <SignOut size={12} weight="fill" />
            </button>
          </>
        )}
        {!isOnStage && isSeatedAdmin && (
          <>
            <button
              data-testid="mb-admin-mute-self"
              onClick={toggleMute}
              className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${muted ? "bg-white text-black" : "bg-black/60 backdrop-blur-md border border-white/20 text-white"}`}
              aria-label={muted ? "Unmute mic" : "Mute mic"}
            >{muted ? <MicrophoneSlash size={14} weight="fill" /> : <Microphone size={14} weight="fill" />}</button>
            <button
              data-testid="mb-admin-cam-self"
              onClick={toggleCam}
              className={`w-10 h-10 rounded-full grid place-items-center shrink-0 ${camOff ? "bg-white text-black" : "bg-black/60 backdrop-blur-md border border-white/20 text-white"}`}
              aria-label={camOff ? "Turn camera on" : "Turn camera off"}
            >{camOff ? <CameraSlash size={14} weight="fill" /> : <Camera size={14} weight="fill" />}</button>
            <button
              data-testid="mb-model-end-stream"
              onClick={endStream}
              className="w-10 h-10 rounded-full grid place-items-center shrink-0 bg-red-600 text-white"
              title="End the entire Multi-beam room"
              aria-label="End room"
            ><SignOut size={14} weight="fill" /></button>
          </>
        )}
        {!isOnStage && !isSeatedAdmin && pendingReq && (
          <div
            data-testid="mb-model-pending"
            className="h-10 px-3 rounded-full grid place-items-center shrink-0 bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B] font-black text-[10px]"
            title="Waiting for Admin approval"
          >⏳ Pending</div>
        )}
        {!isOnStage && !isSeatedAdmin && !pendingReq && (
          <button
            data-testid="mb-model-request-slot"
            onClick={requestSlot}
            className="h-10 px-3 rounded-full grid place-items-center shrink-0 brand-gradient text-white font-black text-[10px] inline-flex items-center gap-1"
            title="Request a stage slot"
          ><HandWaving size={12} weight="fill" /> Request</button>
        )}
        <button
          data-testid="mb-model-chat-send"
          onClick={sendChat}
          className="w-10 h-10 rounded-full brand-gradient grid place-items-center shrink-0"
          aria-label="Send"
        ><PaperPlaneRight size={14} weight="fill" className="text-white" /></button>
      </div>

      <IncomingCallModal call={incoming} onAccept={acceptIncoming} onDecline={declineIncoming} />
      <TopViewersDrawer
        open={showViewers}
        onClose={() => setShowViewers(false)}
        endpoint={`/multi_beam/rooms/${roomId}/top_viewers`}
        modMode
        onMute={isSeatedAdmin ? (v) => muteUser(v.id, v.display_name) : undefined}
        onUnmute={isSeatedAdmin ? (v) => unmuteUser(v.id, v.display_name) : undefined}
        onBan={isSeatedAdmin ? (v) => banUser(v.id, v.display_name) : undefined}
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
      <StageRequestModal
        open={!!popupReq}
        request={popupReq}
        onAccept={(r) => approveReq(r)}
        onDecline={(r) => rejectReq(r)}
      />
      {/* Fly-in avatar when a slot becomes newly occupied (stage approval, join) */}
      <AnimatePresence>
        {flyIn && (
          <motion.img
            key={flyIn.key}
            src={flyIn.avatar}
            alt=""
            data-testid="mb-model-fly-in"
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
            transition={{ duration: 1.4, ease: [0.34, 1.56, 0.64, 1] }}
            style={{ boxShadow: "0 0 40px rgba(255,42,157,0.9), 0 0 80px rgba(245,158,11,0.6)", border: "3px solid #FF2A9D" }}
          />
        )}
      </AnimatePresence>
      {/* Entry-effect beam banner */}
      <AnimatePresence>
        {entryBeam && <EntryBeamBanner {...entryBeam} />}
      </AnimatePresence>
      {/* Flying gift animation */}
      <AnimatePresence>
        {flyingGift && <GiftEffect key={flyingGift.id} gift={flyingGift} />}
      </AnimatePresence>
      </div>
    </div>
  );
}

function SlotTimer({ expires }) {
  const [left, setLeft] = useState(60);
  useEffect(() => {
    const upd = () => setLeft(Math.max(0, Math.round((new Date(expires).getTime() - Date.now()) / 1000)));
    upd();
    const t = setInterval(upd, 500);
    return () => clearInterval(t);
  }, [expires]);
  const warn = left <= 10;
  return (
    <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full ${warn ? "bg-red-600 text-white animate-pulse" : "bg-black/70 text-[#F59E0B]"}`}>
      {left}s
    </span>
  );
}
