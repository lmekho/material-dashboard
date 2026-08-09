import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { joinAgoraAsAudience, joinAgoraChannel } from "@/lib/agora";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import {
  ArrowLeft, Broadcast, Crown, Star, Users, Microphone, MicrophoneSlash,
  Camera, CameraSlash, Check, X, HandWaving,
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
  const [chatMsgs, setChatMsgs] = useState([]);
  const [chatText, setChatText] = useState("");
  const [pendingReq, setPendingReq] = useState(null);   // my own pending slot request
  const [adminReqs, setAdminReqs] = useState([]);       // requests visible to seated mb-admin
  const [mySlot, setMySlot] = useState(null);           // slot doc when I'm on stage
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);

  const agoraRef = useRef(null);
  const localTileRef = useRef(null);
  const tilesRef = useRef({});
  const onStageRef = useRef(false); // kept in sync so cleanup can inspect latest state
  const sessionIdRef = useRef(`mbmod-${Math.random().toString(36).slice(2)}`);

  const hostSlot = useMemo(() => (room?.slots || []).find((s) => s.kind === "host"), [room]);
  const adminSlot = useMemo(() => (room?.slots || []).find((s) => s.kind === "admin"), [room]);
  const modelSlots = useMemo(
    () => Array.from({ length: 6 }, (_, i) => (room?.slots || []).find((s) => s.kind === "model" && s.slot_index === i)),
    [room]
  );
  const isSeatedAdmin = !!me && adminSlot?.occupant_id === me.id;
  const isOnStage = !!me && !!mySlot;
  useEffect(() => { onStageRef.current = isOnStage; }, [isOnStage]);

  const loadMe = async () => {
    try { const { data } = await api.get("/model/me"); setMe(data); } catch {}
  };
  const loadRoom = async () => {
    try { const { data } = await api.get(`/multi_beam/rooms/${roomId}`); setRoom(data); return data; }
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

  useEffect(() => { loadMe(); loadRoom(); loadChat(); loadMyRequest(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [roomId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (isSeatedAdmin) loadAdminRequests(); }, [isSeatedAdmin, roomId]);

  // Presence heartbeat
  useEffect(() => {
    const beat = () => api.post(`/multi_beam/rooms/${roomId}/heartbeat`, { session_id: sessionIdRef.current }).catch(() => {});
    beat();
    const t = setInterval(beat, 15000);
    const sid = sessionIdRef.current;
    return () => {
      clearInterval(t);
      api.post(`/multi_beam/rooms/${roomId}/leave_viewer`, { session_id: sid }).catch(() => {});
      // Only release the MODEL slot on unmount — never the admin/host seat, which the
      // model has explicit-release paths for. Guards against StrictMode double-invoke
      // kicking a seated mb-admin off her 6-hour admin slot.
      if (onStageRef.current) {
        api.post(`/multi_beam/rooms/${roomId}/leave?kind=model`).catch(() => {});
      }
    };
  }, [roomId]);

  // Agora join — audience by default, publisher when seated on stage
  useEffect(() => {
    if (!room) return;
    let session;
    let cancelled = false;
    (async () => {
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
        if (isOnStage && mySlot?.agora) {
          session = await joinAgoraChannel({
            appId: mySlot.agora.app_id,
            channel: mySlot.agora.channel,
            token: mySlot.agora.token,
            uid: mySlot.agora.uid,
            onRemoteVideo: playRemoteIntoTile,
          });
          if (cancelled) { await session.cleanup?.(); return; }
          const el = localTileRef.current || tilesRef.current[mySlot.slot_index];
          const track = session.publishedTrack || session.camTrack;
          if (el && track) { el.innerHTML = ""; track.play(el); }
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
      } catch (e) { console.warn("[mbmod] agora join failed", e); }
    })();
    return () => { cancelled = true; session?.cleanup?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, isOnStage, room?.agora?.channel, mySlot?.slot_index]);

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

  // WS listener
  useAppWebSocket((ev) => {
    if (!ev?.type) return;
    if (ev.type === "mb_chat" && ev.room_id === roomId) { setChatMsgs((s) => [...s, ev].slice(-100)); return; }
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
    if (!s?.camTrack) return;
    try { await s.camTrack.setEnabled(camOff); } catch {}
    setCamOff(!camOff);
  };

  const approveReq = async (r) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/slot_requests/${r.id}/approve`);
      toast.success(`Approved ${r.model_name}`);
      loadAdminRequests();
      loadRoom();
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };
  const rejectReq = async (r) => {
    const reason = window.prompt("Reason (optional):", "");
    if (reason === null) return;
    try {
      await api.post(`/multi_beam/rooms/${roomId}/slot_requests/${r.id}/reject`, { reason });
      toast.success("Request declined");
      loadAdminRequests();
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };

  if (!room) return <div className="p-6 text-white/60">Loading room…</div>;

  return (
    <div className="min-h-screen bg-[#0b0b12] text-white pb-40">
      <header className="sticky top-0 z-30 backdrop-blur-md bg-black/40 px-3 py-2 flex items-center gap-2 border-b border-white/10">
        <button data-testid="mb-model-back" onClick={() => nav("/model/dashboard")} className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10">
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
          <div key={kind} data-testid={`mb-model-${kind}-tile`} className={`aspect-[3/4] rounded-2xl bg-gradient-to-b ${color} p-2 relative overflow-hidden`}>
            {s ? (
              <>
                <div ref={(el) => { if (el) tilesRef.current[kind] = el; }} className="absolute inset-0 rounded-2xl bg-black overflow-hidden" />
                <div className="absolute top-1 left-1 flex items-center gap-1 bg-black/60 rounded-full px-2 py-0.5 z-10">
                  <Icon size={10} weight="fill" className="text-white" />
                  <span className="text-[9px] font-black">{label}</span>
                </div>
                <div className="absolute bottom-1 left-1 right-1 text-[10px] text-white text-center bg-black/50 rounded z-10 truncate px-1">
                  {s.occupant?.display_name || s.occupant?.name || "…"}
                </div>
              </>
            ) : kind === "host" ? (
              <div className="absolute inset-0 grid place-items-center bg-black/40 text-center px-2">
                <div>
                  <Crown size={26} weight="fill" className="text-white/40 mx-auto" />
                  <p className="text-white/70 text-[11px] font-black mt-1">Host slot</p>
                  <p className="text-white/40 text-[9px]">Users can claim for 200 🪙</p>
                </div>
              </div>
            ) : (
              <div data-testid="mb-model-admin-empty" className="absolute inset-0 grid place-items-center bg-black/40 text-center px-2">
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

      {/* 6 model tiles */}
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
                  <div className="absolute top-1 left-1 right-1 flex items-center justify-between z-10">
                    <span className={`text-[9px] font-bold px-1 rounded truncate max-w-[70%] ${isMine ? "bg-[#00E676] text-black" : "bg-black/60 text-white"}`}>
                      {isMine ? "YOU" : (s.occupant?.name || "…")}
                    </span>
                    <SlotTimer expires={s.expires_at} />
                  </div>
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

      {/* Chat */}
      <div className="px-3 mt-2">
        <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-2">
          <div data-testid="mb-model-chat-feed" className="h-40 overflow-y-auto space-y-1 mb-2 pr-1">
            {chatMsgs.length === 0 ? (
              <p className="text-white/30 text-xs text-center py-6">Chat is quiet — say hi 👋</p>
            ) : chatMsgs.map((m) => (
              <div key={m.id} className="flex items-start gap-1.5">
                <span className={`text-[11px] font-black shrink-0 ${m.from_role === "model" ? "text-[#FF2A9D]" : "text-[#F59E0B]"}`}>{m.from_name}:</span>
                <span className="text-white/80 text-[11px] break-words">{m.text}</span>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              data-testid="mb-model-chat-input"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendChat()}
              placeholder="Say something…"
              className="flex-1 h-9 bg-black/40 border border-white/15 rounded-full px-3 text-white text-sm outline-none focus:border-[#FF2A9D]"
            />
            <button
              data-testid="mb-model-chat-send"
              onClick={sendChat}
              className="h-9 px-4 rounded-full brand-gradient text-white text-xs font-black"
            >Send</button>
          </div>
        </div>
      </div>

      {/* Bottom action bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-gradient-to-t from-black via-black/90 to-transparent p-3 pb-4 max-w-lg mx-auto">
        {isOnStage ? (
          <div className="flex items-center gap-2 bg-[#121217] rounded-full p-2 border border-white/10">
            <div className="flex items-center gap-1 pl-2 pr-3">
              <Broadcast size={14} weight="fill" className="text-[#FF2A9D]" />
              <span data-testid="mb-model-timer" className={`font-black text-sm ${secondsLeft <= 10 ? "text-red-400 animate-pulse" : "text-white"}`}>{secondsLeft}s</span>
            </div>
            <div className="flex-1 flex items-center justify-center gap-2">
              <button
                data-testid="mb-model-mute"
                onClick={toggleMute}
                className={`w-10 h-10 rounded-full grid place-items-center ${muted ? "bg-white text-black" : "bg-black/60 text-white"}`}
              >{muted ? <MicrophoneSlash size={14} weight="fill" /> : <Microphone size={14} weight="fill" />}</button>
              <button
                data-testid="mb-model-cam"
                onClick={toggleCam}
                className={`w-10 h-10 rounded-full grid place-items-center ${camOff ? "bg-white text-black" : "bg-black/60 text-white"}`}
              >{camOff ? <CameraSlash size={14} weight="fill" /> : <Camera size={14} weight="fill" />}</button>
            </div>
            <button
              data-testid="mb-model-leave-stage"
              onClick={leaveStage}
              className="h-10 px-4 rounded-full bg-red-600 text-white font-black text-xs"
            >Leave stage</button>
          </div>
        ) : pendingReq ? (
          <div
            data-testid="mb-model-pending"
            className="rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B] font-black text-sm h-12 grid place-items-center"
          >⏳ Waiting for Admin approval…</div>
        ) : (
          <button
            data-testid="mb-model-request-slot"
            onClick={requestSlot}
            className="w-full h-12 rounded-full brand-gradient text-white font-black text-sm inline-flex items-center justify-center gap-2"
          ><HandWaving size={16} weight="fill" /> Request a stage slot</button>
        )}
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
