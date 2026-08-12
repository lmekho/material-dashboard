import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import {
  ArrowLeft, VideoCamera, ChatCircleDots, Lock,
  Star, Broadcast, UserPlus, UserMinus, Flag, Prohibit,
} from "@phosphor-icons/react";
import { motion } from "framer-motion";
import GiftDrawer from "@/components/GiftDrawer";
import ReportDialog from "@/components/ReportDialog";
import ModelTimeline from "@/components/ModelTimeline";
import ConfirmDialog from "@/components/ConfirmDialog";
import { toast } from "sonner";

export default function ModelProfile() {
  const { modelId } = useParams();
  const nav = useNavigate();
  const [model, setModel] = useState(null);
  const [gifts, setGifts] = useState([]);
  const [showGift, setShowGift] = useState(false);
  const [isFriend, setIsFriend] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [confirmState, setConfirmState] = useState({ open: false });

  useEffect(() => {
    const lang = (typeof navigator !== "undefined" && (navigator.language || "en")).split("-")[0];
    api.get(`/models/${modelId}?lang=${lang}`).then((r) => setModel(r.data));
    api.get("/gifts").then((r) => setGifts(r.data));
    api.get(`/friends/${modelId}/status`).then((r) => setIsFriend(r.data.is_friend));
    api.get("/me/blocks").then((r) => {
      setIsBlocked(!!(r.data || []).find((b) => b.model_id === modelId));
    }).catch(() => {});
    api.get(`/models/${modelId}/stats`).then((r) => setIsFollowing(!!r.data.is_following)).catch(() => {});
  }, [modelId]);

  const toggleFollow = async () => {
    if (followBusy) return;
    setFollowBusy(true);
    try {
      const { data } = await api.post(`/models/${modelId}/follow`);
      setIsFollowing(!!data.following);
      setModel((m) => m ? { ...m, followers_count: (m.followers_count || 0) + (data.following ? 1 : -1) } : m);
    } catch (e) { toast.error(e?.response?.data?.detail || "Failed"); }
    finally { setFollowBusy(false); }
  };

  const toggleBlock = async () => {
    if (isBlocked) {
      try {
        await api.delete(`/me/block/${modelId}`);
        setIsBlocked(false);
        toast.success(`Unblocked ${model.name}`);
      } catch { toast.error("Failed to update block"); }
      return;
    }
    setConfirmState({
      open: true,
      title: `Block ${model.name}?`,
      message: "They won't be able to call or message you until you unblock them.",
      confirmLabel: "Block",
      tone: "danger",
      onConfirm: async () => {
        try {
          await api.post(`/me/block/${modelId}`);
          setIsBlocked(true);
          toast.success(`Blocked ${model.name}`);
        } catch { toast.error("Failed to block"); }
      },
    });
  };

  const toggleFriend = async () => {
    if (isFriend) {
      await api.delete(`/friends/${modelId}`);
      setIsFriend(false);
      toast.success(`Removed ${model.name} from friends`);
    } else {
      await api.post(`/friends/${modelId}`);
      setIsFriend(true);
      toast.success(`Added ${model.name} to friends`);
    }
  };

  if (!model) return <div className="p-6 text-white/60">Loading…</div>;

  return (
    <div className="pb-32">
      {/* Hero */}
      <div className="relative h-[65vh]">
        <img src={model.photo_url} alt={model.name} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-black/30 to-transparent" />
        <button data-testid="profile-back" onClick={() => nav(-1)} className="absolute top-4 left-4 w-10 h-10 rounded-full glass grid place-items-center">
          <ArrowLeft size={20} className="text-white" />
        </button>

        {/* Follow / Friend actions */}
        <div className="absolute top-4 right-4 flex gap-2">
          <button
            data-testid="profile-follow-toggle"
            onClick={toggleFollow}
            disabled={followBusy}
            className={`h-10 px-4 rounded-full flex items-center gap-2 font-bold text-sm ${
              isFollowing
                ? "bg-white/10 border border-white/30 text-white"
                : "bg-[#F59E0B] text-black"
            }`}
          >
            {isFollowing ? "✓ Following" : "+ Follow"}
          </button>
          <button
            data-testid="profile-friend-toggle"
            onClick={toggleFriend}
            className={`h-10 w-10 rounded-full flex items-center justify-center font-bold text-sm ${
              isFriend
                ? "bg-white/10 border border-white/30 text-white"
                : "brand-gradient text-white"
            }`}
            title={isFriend ? "Remove friend" : "Add friend"}
          >
            {isFriend ? <UserMinus size={16} weight="bold" /> : <UserPlus size={16} weight="bold" />}
          </button>
        </div>

        {model.is_live && (
          <div className="absolute top-16 right-4 px-3 py-1.5 rounded-full bg-[#FF2A9D] flex items-center gap-1.5">
            <Broadcast size={14} weight="fill" className="text-white" />
            <span className="text-xs font-black text-white uppercase">Live</span>
          </div>
        )}
        {model.is_busy && (
          <div data-testid="model-busy-badge" className="absolute top-16 left-4 px-3 py-1.5 rounded-full bg-red-600 flex items-center gap-1.5 shadow-lg">
            <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
            <span className="text-xs font-black text-white uppercase">In another call</span>
          </div>
        )}
        {!model.is_online && !model.is_busy && (
          <div data-testid="model-offline-badge" className="absolute top-16 left-4 px-3 py-1.5 rounded-full bg-white/10 border border-white/20 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-white/50" />
            <span className="text-xs font-black text-white/70 uppercase">Offline</span>
          </div>
        )}
        <div className="absolute bottom-6 left-4 right-4">
          <div className="flex items-center gap-2">
            {model.is_online && <span className="w-3 h-3 rounded-full bg-[#00E676] pulse-dot" />}
            <h1 className="font-display text-5xl font-black text-white tracking-tighter">{model.name}</h1>
          </div>
          <div className="flex items-center gap-3 mt-2 text-white/80 flex-wrap">
            <img src={`https://flagcdn.com/w40/${model.country_code}.png`} className="w-5 h-4" alt="" />
            <span className="text-sm font-medium">{model.country}</span>
            <span className="text-white/40">·</span>
            <Star size={14} weight="fill" className="text-[#F59E0B]" />
            <span data-testid="model-rating-score" className="text-sm font-mono font-bold">
              {model.rating_score != null ? `${model.rating_score}%` : "—"}
              {model.rating_count > 0 && <span className="text-white/40 text-[11px] ml-1">({model.rating_count})</span>}
            </span>
            <span className="text-white/40">·</span>
            <span data-testid="model-followers-count" className="text-sm font-mono font-bold inline-flex items-center gap-1">
              👥 {model.followers_count ?? 0}
              <span className="text-white/40 text-[11px]">followers</span>
            </span>
          </div>
        </div>
      </div>

      <div className="px-5 mt-4">
        <p data-testid="model-bio" className="text-white/70 leading-relaxed">{model.bio}</p>
        {model.bio_original && (
          <details className="mt-1 group">
            <summary data-testid="model-bio-translated" className="text-[10px] text-white/40 font-semibold cursor-pointer list-none inline-flex items-center gap-1 hover:text-white/70">
              🌐 Translated from {model.bio_source_lang?.toUpperCase() || "auto"} · Tap for original
            </summary>
            <p className="text-white/50 text-sm mt-1 italic border-l-2 border-white/10 pl-3">{model.bio_original}</p>
          </details>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          {model.languages?.map((l) => (
            <span key={l} className="px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs font-semibold text-white/80">{l}</span>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
            <div className="flex items-center gap-2 text-white/50 text-xs uppercase font-bold tracking-widest">
              <VideoCamera size={14} weight="duotone" /> Video
            </div>
            <p className="font-mono font-black text-white text-2xl mt-1">120 <span className="text-sm text-[#F59E0B]">/min</span></p>
          </div>
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
            <div className="flex items-center gap-2 text-white/50 text-xs uppercase font-bold tracking-widest">
              <Lock size={14} weight="duotone" /> Private
            </div>
            <p className="font-mono font-black text-white text-2xl mt-1">{model.private_price_per_min} <span className="text-sm text-[#F59E0B]">/min</span></p>
          </div>
        </div>

        <p className="text-xs uppercase tracking-widest font-bold text-[#FF2A9D] mt-6">Send a Gift</p>
        <div className="flex gap-2 mt-2 overflow-x-auto pb-2">
          {gifts.slice(0, 6).map((g) => (
            <button
              key={g.id}
              data-testid={`profile-gift-${g.id}`}
              onClick={async () => {
                try {
                  await api.post(`/gifts/send/${modelId}`, { gift_id: g.id });
                  toast.success(`Sent ${g.emoji}`);
                } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
              }}
              className="shrink-0 w-20 rounded-2xl bg-[#121217] border border-white/[0.06] p-2 flex flex-col items-center gap-1 active:scale-95"
            >
              <span className="text-3xl">{g.emoji}</span>
              <span className="text-[10px] font-mono font-bold text-[#F59E0B]">{g.cost}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Model timeline feed */}
      <ModelTimeline modelId={modelId} modelName={model.name} modelPhoto={model.photo_url} />

      {/* Sticky action bar */}
      <div className="fixed bottom-16 left-1/2 -translate-x-1/2 w-full max-w-[480px] glass p-3 flex gap-2 z-30">
        <button
          data-testid="profile-report"
          onClick={() => setShowReport(true)}
          className="h-12 w-12 rounded-full bg-white/5 border border-white/20 text-[#F59E0B] grid place-items-center"
          title="Report"
        >
          <Flag size={18} weight="fill" />
        </button>
        <button
          data-testid="profile-block"
          onClick={toggleBlock}
          className={`h-12 w-12 rounded-full border grid place-items-center ${isBlocked ? "bg-red-500/25 border-red-500/40 text-red-300" : "bg-white/5 border-white/20 text-white/80"}`}
          title={isBlocked ? "Unblock" : "Block"}
        >
          <Prohibit size={18} weight="fill" />
        </button>
        <button
          data-testid="profile-chat"
          onClick={() => nav(`/app/chat/${modelId}`)}
          className="flex-1 h-12 rounded-full bg-white/10 border border-white/20 text-white font-bold flex items-center justify-center gap-2"
        >
          <ChatCircleDots size={18} weight="fill" /> Chat
        </button>
        <button
          data-testid="profile-call"
          onClick={() => {
            if (model.is_live) {
              setConfirmState({
                open: true,
                title: `${model.name} is LIVE right now`,
                message: "Join her live room to watch — you can also take her private from inside.",
                confirmLabel: "Watch Live",
                tone: "primary",
                onConfirm: () => nav(`/app/live/${modelId}`),
              });
              return;
            }
            if (model.is_busy) { toast.error(`${model.name} is in another call — try again in a bit`); return; }
            if (!model.is_online) { toast.error(`${model.name} is offline`); return; }
            nav(`/app/call/new/${modelId}`);
          }}
          disabled={!model.is_live && (model.is_busy || !model.is_online)}
          className="flex-[2] h-12 rounded-full brand-gradient text-white font-black flex items-center justify-center gap-2 shadow-lg disabled:opacity-50"
        >
          <VideoCamera size={20} weight="fill" />
          {model.is_live ? "Watch Live" : model.is_busy ? "Busy" : !model.is_online ? "Offline" : "Start Video Call"}
        </button>
      </div>

      <GiftDrawer open={showGift} onClose={() => setShowGift(false)} modelId={modelId} />
      <ReportDialog
        open={showReport}
        onClose={() => setShowReport(false)}
        targetKind="model"
        targetId={modelId}
        targetName={model.name}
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
    </div>
  );
}
