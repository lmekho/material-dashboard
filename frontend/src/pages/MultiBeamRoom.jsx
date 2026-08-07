import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { joinAgoraAsAudience, joinAgoraChannel } from "@/lib/agora";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { ArrowLeft, Gift, VideoCamera, Crown, Star, Users, Microphone, MicrophoneSlash, Camera, CameraSlash } from "@phosphor-icons/react";
import GiftDrawer from "@/components/GiftDrawer";

/**
 * Multi-beam room page.
 * • 8 slots: 1 host, 1 admin, 6 model slots (60-s each).
 * • Viewers join as Agora audience.
 * • If the current user is the Host, they PUBLISH their own camera + mic to the same
 *   channel so all viewers and models can see them.
 */
export default function MultiBeamRoom() {
  const { roomId } = useParams();
  const nav = useNavigate();
  const { user, setUser } = useAuth();
  const [room, setRoom] = useState(null);
  const [selected, setSelected] = useState(null);   // model tile the user is interacting with
  const [showGift, setShowGift] = useState(false);
  const [gifts, setGifts] = useState([]);
  const [chatMsgs, setChatMsgs] = useState([]);
  const [chatText, setChatText] = useState("");
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const agoraRef = useRef(null);
  const tilesRef = useRef({}); // slot_index (0..5) or 'host' / 'admin' -> HTMLElement
  const sessionIdRef = useRef(null);
  if (!sessionIdRef.current) sessionIdRef.current = `sess-${Math.random().toString(36).slice(2)}`;

  const hostSlot = useMemo(() => (room?.slots || []).find((s) => s.kind === "host"), [room]);
  const adminSlot = useMemo(() => (room?.slots || []).find((s) => s.kind === "admin"), [room]);
  const modelSlots = useMemo(
    () => Array.from({ length: 6 }, (_, i) => (room?.slots || []).find((s) => s.kind === "model" && s.slot_index === i)),
    [room]
  );
  const isUserHost = !!user && !!hostSlot && hostSlot.occupant_id === user.id;

  useEffect(() => { api.get("/gifts").then((r) => setGifts(r.data)); }, []);
  useEffect(() => {
    api.get(`/multi_beam/rooms/${roomId}/chat`).then((r) => setChatMsgs(r.data || [])).catch(() => {});
  }, [roomId]);

  // Presence heartbeat + leave-on-unmount so the viewer count is accurate
  useEffect(() => {
    const beat = () => api.post(`/multi_beam/rooms/${roomId}/heartbeat`, { session_id: sessionIdRef.current }).catch(() => {});
    beat();
    const t = setInterval(beat, 15000);
    return () => {
      clearInterval(t);
      api.post(`/multi_beam/rooms/${roomId}/leave_viewer`, { session_id: sessionIdRef.current }).catch(() => {});
      // If the caller occupies any slot (host / admin), release it
      api.post(`/multi_beam/rooms/${roomId}/leave`).catch(() => {});
    };
  }, [roomId]);

  const load = async () => {
    const { data } = await api.get(`/multi_beam/rooms/${roomId}`);
    setRoom(data);
    return data;
  };

  // Initial room load
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [roomId]);

  // Agora join — re-runs when role changes (audience ↔ publishing host)
  useEffect(() => {
    if (!room) return;
    let session;
    let cancelled = false;
    (async () => {
      // Tear down any previous session (e.g. audience → host promotion)
      try { await agoraRef.current?.cleanup?.(); } catch {}
      agoraRef.current = null;

      const playRemoteIntoTile = (remote) => {
        const slot = (room.slots || []).find((s) => s.agora_uid === remote.uid);
        if (!slot) return;
        const key = slot.kind === "model" ? slot.slot_index : slot.kind;
        const el = tilesRef.current[key];
        if (el) { el.innerHTML = ""; remote.videoTrack?.play(el); }
      };

      try {
        if (isUserHost) {
          session = await joinAgoraChannel({
            appId: room.agora.app_id,
            channel: room.agora.channel,
            token: room.agora.token,
            uid: room.agora.uid,
            onRemoteVideo: playRemoteIntoTile,
          });
          if (cancelled) { await session.cleanup?.(); return; }
          // Play own local preview in the host tile
          const hostEl = tilesRef.current["host"];
          const track = session.publishedTrack || session.camTrack;
          if (hostEl && track) { hostEl.innerHTML = ""; track.play(hostEl); }
        } else {
          session = await joinAgoraAsAudience({
            appId: room.agora.app_id,
            channel: room.agora.channel,
            token: room.agora.token,
            uid: room.agora.uid,
            onRemoteVideo: playRemoteIntoTile,
          });
        }
        agoraRef.current = session;
      } catch (e) {
        console.warn("[mb] agora join failed", e);
      }
    })();
    return () => { cancelled = true; session?.cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, isUserHost, room?.agora?.channel]);

  // WS refresh on slot changes so tiles re-render live
  useAppWebSocket((ev) => {
    if (!ev || !ev.type) return;
    if (ev.type === "mb_chat" && ev.room_id === roomId) {
      setChatMsgs((s) => [...s, ev].slice(-100));
      return;
    }
    if (!ev.type.startsWith("mb_")) return;
    if (ev.room_id === roomId) load();
  });

  const sendChat = async () => {
    const t = chatText.trim();
    if (!t) return;
    setChatText("");
    try { await api.post(`/multi_beam/rooms/${roomId}/chat`, { text: t }); } catch {}
  };

  const claimHost = async () => {
    if (!window.confirm("Become host of this room for 200 🪙?")) return;
    try {
      await api.post(`/multi_beam/rooms/${roomId}/claim`, { kind: "host" });
      toast.success("You're the host! Camera is going live now.");
      await load();
      if (user) setUser({ ...user, coins: (user.coins || 0) - 200 });
    } catch (e) {
      toast.error(e.response?.data?.detail || "Could not become host");
    }
  };

  const stepDownHost = async () => {
    if (!window.confirm("Leave the host seat? Someone else can then take over.")) return;
    try {
      await api.post(`/multi_beam/rooms/${roomId}/leave`);
      toast.success("You're no longer the host");
      try { await agoraRef.current?.cleanup?.(); } catch {}
      agoraRef.current = null;
      await load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    }
  };

  const toggleMute = async () => {
    const s = agoraRef.current;
    if (!s?.micTrack) return;
    try { await s.micTrack.setEnabled(muted); } catch {}
    setMuted(!muted);
  };
  const toggleCam = async () => {
    const s = agoraRef.current;
    if (!s?.camTrack) return;
    try { await s.camTrack.setEnabled(camOff); } catch {}
    setCamOff(!camOff);
  };

  const invitePrivate = async (modelId) => {
    if (!window.confirm(
      "Invite this model to a private video call?\n\n" +
      "• 40 🪙/min for the first 3 minutes\n" +
      "• Then regular 120 🪙/min\n\n" +
      "You'll be charged 40 🪙 now for the first minute."
    )) return;
    try {
      const { data } = await api.post(`/multi_beam/rooms/${roomId}/invite_private/${modelId}`);
      toast.success("Invite sent — jumping into the call…");
      sessionStorage.setItem(`gm_agora_${data.call_id}`, JSON.stringify(data.agora));
      nav(`/app/call/${data.call_id}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to invite");
    }
  };

  const doGift = async (gift) => {
    if (!selected) return;
    try {
      await api.post(`/multi_beam/rooms/${roomId}/gift`, { gift_id: gift.id, to_model_id: selected.occupant_id });
      toast.success(`Sent ${gift.emoji} to ${selected.occupant?.name}`);
      setShowGift(false);
      setSelected(null);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to gift");
    }
  };

  if (!room) return <div className="p-6 text-white/60">Loading…</div>;

  return (
    <div className="min-h-screen bg-[#0b0b12] text-white pb-24">
      <header className="sticky top-0 z-30 backdrop-blur-md bg-black/40 px-3 py-2 flex items-center gap-2 border-b border-white/10">
        <button data-testid="mb-back" onClick={() => nav("/app/live")} className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10">
          <ArrowLeft size={18} />
        </button>
        <h1 className="font-display font-black text-lg flex-1">{room.name}</h1>
        <span className="text-white/50 text-xs flex items-center gap-1">
          <Users size={14} weight="duotone" /> {room.viewer_count}
        </span>
      </header>

      {/* Host + Admin row */}
      <div className="grid grid-cols-2 gap-2 p-2">
        {[
          { s: hostSlot, kind: "host", label: "Boss", icon: Crown, color: "from-[#F59E0B] to-[#B45309]" },
          { s: adminSlot, kind: "admin", label: "Admin", icon: Star, color: "from-[#FF2A9D] to-[#7A1FA2]" },
        ].map(({ s, kind, label, icon: Icon, color }) => (
          <div
            key={kind}
            data-testid={`mb-${kind}-tile`}
            className={`aspect-[3/4] rounded-2xl bg-gradient-to-b ${color} p-2 relative overflow-hidden`}
          >
            {s ? (
              <>
                <div ref={(el) => { if (el) tilesRef.current[`${kind}`] = el; }} className="absolute inset-0 rounded-2xl bg-black overflow-hidden" />
                <div className="absolute top-1 left-1 flex items-center gap-1 bg-black/60 rounded-full px-2 py-0.5 z-10">
                  <Icon size={10} weight="fill" className="text-white" />
                  <span className="text-[9px] font-black">{label}</span>
                </div>
                <div className="absolute bottom-1 left-1 right-1 text-[10px] text-white text-center bg-black/50 rounded z-10 truncate px-1">
                  {s.occupant?.display_name || s.occupant?.name || "…"}
                </div>
                {/* Host controls only visible to the host themselves */}
                {kind === "host" && isUserHost && (
                  <div className="absolute top-1 right-1 flex flex-col gap-1 z-20">
                    <button
                      data-testid="mb-host-mute"
                      onClick={toggleMute}
                      className={`w-7 h-7 rounded-full grid place-items-center backdrop-blur-md ${muted ? "bg-white text-black" : "bg-black/60 text-white"}`}
                      title={muted ? "Unmute" : "Mute"}
                    >
                      {muted ? <MicrophoneSlash size={12} weight="fill" /> : <Microphone size={12} weight="fill" />}
                    </button>
                    <button
                      data-testid="mb-host-cam"
                      onClick={toggleCam}
                      className={`w-7 h-7 rounded-full grid place-items-center backdrop-blur-md ${camOff ? "bg-white text-black" : "bg-black/60 text-white"}`}
                      title={camOff ? "Turn camera on" : "Turn camera off"}
                    >
                      {camOff ? <CameraSlash size={12} weight="fill" /> : <Camera size={12} weight="fill" />}
                    </button>
                    <button
                      data-testid="mb-host-stepdown"
                      onClick={stepDownHost}
                      className="w-7 h-7 rounded-full bg-red-600 text-white grid place-items-center text-[10px] font-black"
                      title="Leave host seat"
                    >✕</button>
                  </div>
                )}
              </>
            ) : kind === "host" ? (
              <button
                data-testid="mb-claim-host"
                onClick={claimHost}
                className="absolute inset-0 grid place-items-center bg-black/40 hover:bg-black/25"
              >
                <div className="text-center">
                  <Crown size={30} weight="fill" className="text-white mx-auto" />
                  <p className="text-white text-xs font-black mt-1">Be Host</p>
                  <p className="text-white/80 text-[10px]">200 🪙</p>
                </div>
              </button>
            ) : (
              <div data-testid="mb-admin-empty" className="absolute inset-0 grid place-items-center bg-black/40 text-center px-2">
                <div>
                  <Star size={26} weight="fill" className="text-white/40 mx-auto" />
                  <p className="text-white/70 text-[11px] font-black mt-1">No admin host</p>
                  <p className="text-white/40 text-[9px]">Multi-beam Admins can claim this seat</p>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* 6 model tiles (2×3 grid) */}
      <div className="grid grid-cols-3 gap-2 p-2">
        {modelSlots.map((s, i) => (
          <div
            key={i}
            data-testid={`mb-slot-${i}`}
            onClick={() => s && setSelected(s)}
            className={`aspect-square rounded-2xl bg-[#1a1a22] overflow-hidden relative border ${s ? "border-[#FF2A9D]/40" : "border-white/10"}`}
          >
            {s ? (
              <>
                <div ref={(el) => { if (el) tilesRef.current[i] = el; }} className="absolute inset-0 bg-black" />
                <div className="absolute top-1 left-1 right-1 flex items-center justify-between z-10">
                  <span className="bg-black/60 text-white text-[9px] font-bold px-1 rounded truncate max-w-[70%]">
                    {s.occupant?.name || "…"}
                  </span>
                  <SlotTimer expires={s.expires_at} />
                </div>
              </>
            ) : (
              <div className="absolute inset-0 grid place-items-center text-white/30 text-3xl">＋</div>
            )}
          </div>
        ))}
      </div>

      {/* Chat panel */}
      <div className="px-3 mt-2">
        <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-2">
          <div data-testid="mb-chat-feed" className="h-40 overflow-y-auto space-y-1 mb-2 pr-1">
            {chatMsgs.length === 0 ? (
              <p className="text-white/30 text-xs text-center py-6">Be the first to say hi 👋</p>
            ) : chatMsgs.map((m) => (
              <div key={m.id} className="flex items-start gap-1.5">
                <span className={`text-[11px] font-black shrink-0 ${m.from_role === "model" ? "text-[#FF2A9D]" : "text-[#F59E0B]"}`}>{m.from_name}:</span>
                <span className="text-white/80 text-[11px] break-words">{m.text}</span>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              data-testid="mb-chat-input"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendChat()}
              placeholder="Say something…"
              className="flex-1 h-9 bg-black/40 border border-white/15 rounded-full px-3 text-white text-sm outline-none focus:border-[#FF2A9D]"
            />
            <button
              data-testid="mb-chat-send"
              onClick={sendChat}
              className="h-9 px-4 rounded-full brand-gradient text-white text-xs font-black"
            >Send</button>
          </div>
        </div>
      </div>

      {/* Selected model actions sheet */}
      {selected && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-[#121217] border-t border-white/10 rounded-t-3xl p-4 space-y-2 max-w-lg mx-auto">
          <div className="flex items-center gap-3">
            <img src={selected.occupant?.photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${selected.occupant?.id}`} alt="" className="w-12 h-12 rounded-full object-cover" />
            <div className="flex-1 min-w-0">
              <p className="font-black text-white truncate">{selected.occupant?.name}</p>
              <p className="text-white/40 text-xs">On stage · slot #{selected.slot_index + 1}</p>
            </div>
            <button data-testid="mb-close-sheet" onClick={() => setSelected(null)} className="w-9 h-9 rounded-full bg-white/5 grid place-items-center">✕</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              data-testid="mb-gift"
              onClick={() => setShowGift(true)}
              className="h-12 rounded-full brand-gradient text-white font-black inline-flex items-center justify-center gap-2"
            ><Gift size={16} weight="fill" /> Send gift</button>
            <button
              data-testid="mb-invite-private"
              onClick={() => invitePrivate(selected.occupant_id)}
              className="h-12 rounded-full bg-[#00E676] text-black font-black inline-flex flex-col items-center justify-center gap-0"
            >
              <span className="inline-flex items-center gap-1"><VideoCamera size={16} weight="fill" /> Private call</span>
              <span className="text-[9px] font-bold opacity-80">40 🪙/min · 3 min discount</span>
            </button>
          </div>
        </div>
      )}

      <GiftDrawer
        open={showGift}
        onClose={() => setShowGift(false)}
        gifts={gifts}
        onSend={doGift}
      />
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
