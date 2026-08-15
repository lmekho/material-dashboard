import React, { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  Broadcast, Coins, VideoCamera, Gift, ChatCircleDots,
  SignOut, Star, Lock, Phone, Sparkle, Bank, CurrencyBtc, ArrowRight,
  ShieldCheck, Warning, Camera, Trash, ImageSquare, CreditCard, UploadSimple,
  Power, Ticket, Info, Users, CaretDown, CaretRight, Bell, Prohibit,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import LanguagePicker from "@/components/LanguagePicker";
import ModelTimeline from "@/components/ModelTimeline";
import ModelBottomNav from "@/components/ModelBottomNav";
import { API } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { playRingtone } from "@/lib/ringtone";
import IncomingCallModal from "@/components/IncomingCallModal";
import ModelMessagesTab from "@/components/ModelMessagesTab";

export default function ModelDashboard() {
  const { user, setUser, logout } = useAuth();
  const nav = useNavigate();
  const [me, setMe] = useState(null);
  const [earnings, setEarnings] = useState(null);
  const [tab, setTab] = useState("overview");
  const [profileSubTab, setProfileSubTab] = useState("info");
  const { t } = useT();
  const [savedBio, setSavedBio] = useState("");
  const [privatePrice, setPrivatePrice] = useState(240);
  const [payoutMethod, setPayoutMethod] = useState(null);
  const [payouts, setPayouts] = useState([]);
  const [payoutCoins, setPayoutCoins] = useState(10000);
  const [incoming, setIncoming] = useState(null);
  const [wsEvent, setWsEvent] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [adminMessages, setAdminMessages] = useState([]);
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const ringStopRef = useRef(null);

  const refreshUnread = async () => {
    try {
      const { data } = await api.get("/model/messages/unread_count");
      setUnreadMsgs(data.unread || 0);
    } catch {}
  };

  const load = async () => {
    const [{ data: m }, { data: e }] = await Promise.all([
      api.get("/model/me"),
      api.get("/model/earnings"),
    ]);
    if (m.kyc_status !== "approved") {
      nav("/model/onboarding");
      return;
    }
    setMe(m);
    setEarnings(e);
    setSavedBio(m.bio || "");
    setPrivatePrice(m.private_price_per_min || 240);
    // Load payout data + blocks + admin messages
    try {
      const [{ data: pm }, { data: ps }, { data: bl }, { data: am }] = await Promise.all([
        api.get("/model/payout/method"),
        api.get("/model/payouts"),
        api.get("/model/blocks"),
        api.get("/model/admin_messages"),
      ]);
      setPayoutMethod(pm);
      setPayouts(ps);
      setBlocks(bl);
      setAdminMessages(am);
    } catch {}
  };

  useEffect(() => {
    if (!user || user.role !== "model") { nav("/model/login"); return; }
    load();
    refreshUnread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refresh unread badge whenever a message-related WS event fires, and
  // when the user opens a thread (Messages tab handles its own refresh
  // after marking-read).
  useEffect(() => {
    if (!wsEvent) return;
    if (wsEvent.type === "new_message") refreshUnread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsEvent]);
  useEffect(() => {
    if (tab === "messages") refreshUnread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Msg 1085 — refresh the Messages tab-bar badge the moment ModelMessagesTab
  // marks a thread as read (without waiting for a tab remount).
  useEffect(() => {
    const onRead = () => refreshUnread();
    window.addEventListener("gm:model-thread-read", onRead);
    return () => window.removeEventListener("gm:model-thread-read", onRead);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Polling safety net for missed incoming calls (WS may drop when tab is
  // backgrounded / screen off on mobile). Every 5s, check for any live call
  // targeting me that we haven't surfaced yet.
  useEffect(() => {
    const t = setInterval(async () => {
      if (incoming) return; // already ringing — don't stack
      try {
        const { data } = await api.get("/model/incoming_calls");
        // Only pick "just started" calls (started in last 45s) so we don't
        // re-ring a call the model already declined & the caller hasn't hung up yet.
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
          ringStopRef.current?.();
          ringStopRef.current = playRingtone();
          if ("Notification" in window && Notification.permission === "granted") {
            try {
              const n = new Notification("📞 Incoming call", {
                body: `${fresh.caller?.display_name || "Someone"} · ${fresh.rate_per_min} coins/min`,
                tag: "incoming-call",
              });
              n.onclick = () => { window.focus(); n.close(); };
            } catch {}
          }
        }
      } catch {}
    }, 5000);
    return () => clearInterval(t);
  }, [incoming]);

  // WebSocket → ring on incoming_call
  useAppWebSocket((event) => {
    setWsEvent({ ...event, _ts: Date.now() });
    if (event.type === "incoming_call") {
      setIncoming(event);
      ringStopRef.current?.();
      ringStopRef.current = playRingtone();
      // Also show browser notification if tab is hidden
      if (document.hidden && "Notification" in window && Notification.permission === "granted") {
        try {
          const n = new Notification("📞 Incoming call", {
            body: `${event.caller?.display_name || "Someone"} · ${event.rate_per_min} coins/min`,
            tag: "incoming-call",
          });
          n.onclick = () => { window.focus(); n.close(); };
        } catch {}
      }
    } else if (event.type === "kyc_approved") {
      toast.success("You're verified! You can now go live 🎉");
      load();
    } else if (event.type === "payout_paid") {
      toast.success(`Payout of $${event.usd_amount} marked paid ✅`);
      load();
    } else if (event.type === "new_message") {
      // Suppress the on-screen "sent you a message" toast — the Chat tab
      // badge updates in-place. Keep the OS-level notification for off-tab.
      if (document.hidden && "Notification" in window && Notification.permission === "granted") {
        try {
          const n = new Notification(`💬 ${event.from_user_name || "A fan"} sent you a message`, {
            body: event.text || "Tap to reply",
            tag: `msg-${event.from_user_id}`,
          });
          n.onclick = () => { window.focus(); n.close(); };
        } catch {}
      }
    } else if (event.type === "admin_notice") {
      toast[event.warning ? "warning" : "info"](event.warning ? `⚠️ Admin: ${event.text}` : `📣 Admin: ${event.text}`);
      load();
    } else if (event.type === "admin_warning") {
      toast.warning(`⚠️ ${event.text}`);
      load();
    } else if (event.type === "busy_state") {
      setMe((m) => m ? { ...m, is_busy: event.is_busy } : m);
    } else if (event.type === "call_ended" || event.type === "call_cancelled") {
      // If the caller hung up while we were still ringing, dismiss the modal
      if (incoming && event.call_id === incoming.call_id) {
        stopRing();
        setIncoming(null);
        toast.info("The caller hung up");
      }
    } else if (event.type === "earnings_adjusted") {
      const sign = event.delta < 0 ? "−" : "+";
      toast.warning(`⚠️ Admin adjustment ${sign}${Math.abs(event.delta)} coins: ${event.reason || ""}`);
      load();
    } else if (event.type === "account_disabled") {
      toast.error(`Your account was disabled: ${event.reason || "contact support"}`);
      setTimeout(() => { logout(); nav("/login", { replace: true }); }, 1400);
    }
  });

  // Request Web Notifications permission once on mount
  useEffect(() => {
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission();
    }
  }, []);

  const stopRing = () => { ringStopRef.current?.(); ringStopRef.current = null; };

  const acceptCall = async () => {
    stopRing();
    // fetch the model's Agora creds for this call
    try {
      const { data } = await api.get("/model/incoming_calls");
      const call = data.find((c) => c.id === incoming.call_id);
      if (!call) { toast.error("Call no longer active"); setIncoming(null); return; }
      sessionStorage.setItem(`gm_agora_${call.id}`, JSON.stringify(call.agora));
      setIncoming(null);
      nav(`/model/call/${call.id}`);
    } catch {
      toast.error("Failed to join call");
      setIncoming(null);
    }
  };

  const declineCall = async () => {
    stopRing();
    const callId = incoming?.call_id;
    setIncoming(null);
    if (callId) {
      // Tell backend + caller so the user's CallRoom exits (not just the model's modal).
      try { await api.post(`/model/calls/${callId}/decline`); } catch {}
    }
  };

  const toggleLive = async () => {
    try {
      const { data } = await api.post("/model/live/toggle");
      setMe((m) => ({ ...m, is_live: data.is_live, is_online: data.is_online ?? m.is_online }));
      if (data.is_live) {
        toast.success("You are LIVE 🎥 — opening broadcast room");
        // Route into full-screen broadcast page with the agora session state
        nav("/model/broadcast", {
          state: {
            model_id: me?.id,
            session_id: data.session_id,
            channel: data.channel,
            entry_price: data.entry_price,
            agora: data.agora,
          },
        });
      } else {
        toast.success("Went offline");
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    }
  };

  const toggleOnline = async () => {
    try {
      const { data } = await api.post("/model/online/toggle");
      setMe((m) => ({ ...m, is_online: data.is_online, is_live: data.is_live }));
      toast.success(data.is_online ? "You're back online ✨" : "You're offline — hidden from Discover");
    } catch (e) {
      toast.error("Failed to change status");
    }
  };

  const saveProfile = async () => {
    const { data } = await api.patch("/model/me", {
      bio: savedBio,
      private_price_per_min: parseInt(privatePrice) || 240,
    });
    setMe(data);
    toast.success("Profile updated");
  };

  const savePayoutMethod = async (kind, form) => {
    const { data } = await api.patch("/model/payout/method", { kind, ...form });
    setPayoutMethod(data.method);
    toast.success("Payout method saved");
  };

  const requestPayout = async () => {
    try {
      await api.post("/model/payout/request", { coins: parseInt(payoutCoins) });
      toast.success("Payout requested — you'll be paid within 3 business days");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Request failed");
    }
  };

  const unblockUser = async (userId) => {
    try {
      await api.delete(`/model/block/${userId}`);
      toast.success("User unblocked");
      const { data } = await api.get("/model/blocks");
      setBlocks(data);
    } catch (e) {
      toast.error("Failed to unblock");
    }
  };

  const markNoticeRead = async (msgId) => {
    try {
      await api.post(`/model/admin_messages/${msgId}/read`);
      setAdminMessages((cur) => cur.map((m) => m.id === msgId ? { ...m, read: true } : m));
    } catch {}
  };

  const unreadNotices = adminMessages.filter((n) => !n.read).length;

  if (!me) return <div className="min-h-screen grid place-items-center text-white/60">Loading…</div>;

  const usdAvailable = ((earnings?.total_earnings_coins || 0) / 200).toFixed(2);

  return (
    <div className="min-h-screen text-white pb-10 relative overflow-hidden" style={{ background: "radial-gradient(ellipse at top, rgba(255,42,157,0.12), transparent 55%), radial-gradient(ellipse at 80% 30%, rgba(245,158,11,0.08), transparent 45%), #050507" }}>
      {/* Ambient blobs */}
      <div className="pointer-events-none absolute -top-20 -left-10 w-72 h-72 rounded-full blur-3xl opacity-40" style={{ background: "radial-gradient(circle, #FF2A9D, transparent 60%)" }} />
      <div className="pointer-events-none absolute top-40 -right-20 w-80 h-80 rounded-full blur-3xl opacity-30" style={{ background: "radial-gradient(circle, #7C3AED, transparent 60%)" }} />
      <header className="relative px-5 py-4 flex items-center justify-between sticky top-0 z-30 backdrop-blur-xl bg-black/40 border-b border-white/[0.06]">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <img src={me.photo_url} alt={me.name} className="w-11 h-11 rounded-full object-cover ring-2 ring-[#FF2A9D]/40 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-display font-black text-lg leading-none flex items-center gap-1 truncate">
              <span className="truncate">{me.name}</span>
              {me.kyc_status === "approved" && (
                <ShieldCheck size={16} weight="fill" className="text-[#00E676] shrink-0" />
              )}
            </p>
            <div className="flex items-center gap-1 mt-0.5 min-w-0 flex-wrap">
              <img src={`https://flagcdn.com/w20/${me.country_code}.png`} alt="" className="w-3.5 h-2.5 shrink-0" />
              <span className="text-[11px] text-white/60 truncate">{me.country}</span>
              <span className="text-white/30">·</span>
              <Star size={10} weight="fill" className="text-[#F59E0B] shrink-0" />
              <span data-testid="dash-rating" className="text-[11px] font-mono">
                {me.rating_score != null ? `${me.rating_score}%` : "—"}
                {me.rating_count > 0 && <span className="text-white/40 ml-0.5">({me.rating_count})</span>}
              </span>
              <span className="text-white/30">·</span>
              <span data-testid="dash-followers" className="text-[11px] font-mono inline-flex items-center gap-0.5">
                👥 {me.followers_count ?? 0}
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 ml-2">
          <button
            data-testid="model-online-toggle"
            onClick={toggleOnline}
            className={`w-10 h-10 sm:w-auto sm:h-10 sm:px-3 rounded-full grid sm:flex place-items-center sm:items-center sm:gap-1.5 font-bold text-xs transition-all ${
              me.is_online
                ? "bg-[#00E676]/20 border border-[#00E676]/40 text-[#00E676]"
                : "bg-white/5 border border-white/20 text-white/50"
            }`}
            title={me.is_online ? "Click to go offline" : "Click to go online"}
          >
            <Power size={16} weight={me.is_online ? "fill" : "regular"} />
            <span className="hidden sm:inline">{me.is_online ? "Online" : "Offline"}</span>
          </button>
          <button
            data-testid="model-live-toggle"
            onClick={toggleLive}
            disabled={!me.is_online}
            className={`w-10 h-10 sm:w-auto sm:h-10 sm:px-3 rounded-full grid sm:flex place-items-center sm:items-center sm:gap-1.5 font-bold text-xs transition-all ${
              me.is_live
                ? "bg-[#FF2A9D] text-white shadow-[0_0_20px_rgba(255,42,157,0.5)]"
                : "bg-white/10 border border-white/20 text-white disabled:opacity-40"
            }`}
            title={me.is_live ? "Currently live" : "Go Live"}
          >
            <Broadcast size={16} weight={me.is_live ? "fill" : "regular"} />
            <span className="hidden sm:inline">{me.is_live ? "LIVE" : "Go Live"}</span>
          </button>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-5 pb-24">
        {tab === "overview" && earnings && (
          <div className="mt-4 space-y-4">
            {/* Multi-beam — visible ONLY when the model is an approved Multi-beam Admin.
                Regular models cannot see or join these rooms; they can only apply below. */}
            <MBAdminBadge />

            <div className="rounded-3xl overflow-hidden relative p-6 shadow-[0_20px_60px_-20px_rgba(255,42,157,0.5)]" style={{ background: "linear-gradient(135deg, rgba(255,42,157,0.18) 0%, rgba(124,58,237,0.15) 45%, rgba(245,158,11,0.18) 100%)", border: "1px solid rgba(255,255,255,0.08)" }}>
              <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-[#F59E0B]/40 blur-3xl" />
              <div className="absolute -bottom-10 -left-10 w-40 h-40 rounded-full bg-[#FF2A9D]/40 blur-3xl" />
              <p className="text-white/60 text-xs uppercase tracking-widest font-bold">{t("model.overview.available_balance", "Available Balance")}</p>
              <div className="flex items-baseline gap-3 mt-2">
                <p data-testid="earnings-coins" className="font-mono font-black text-white text-5xl">
                  {earnings.total_earnings_coins}
                </p>
                <span className="text-[#F59E0B] font-bold text-lg">{t("profile.coins", "coins")}</span>
              </div>
              <p className="text-white/50 text-sm mt-1">
                ≈ <span className="text-white font-bold">${usdAvailable}</span> {t("model.overview.usd_ready", "USD ready for payout")}
              </p>
              <button
                data-testid="btn-request-payout"
                onClick={() => setTab("payouts")}
                className="mt-4 h-10 px-4 rounded-full bg-white text-black font-bold text-sm inline-flex items-center gap-2"
              >
                {t("model.overview.request_payout", "Request payout")} <ArrowRight size={14} weight="bold" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <StatCard icon={Phone} label={t("model.stat.calls", "Calls")} value={earnings.total_calls} tid="stat-calls" />
              <StatCard icon={VideoCamera} label={t("model.stat.minutes", "Minutes")} value={earnings.total_minutes} tid="stat-minutes" />
              <StatCard icon={Gift} label={t("model.stat.gifts", "Gifts")} value={earnings.total_gifts} tid="stat-gifts" />
            </div>

            <HowItWorksPanel />
          </div>
        )}

        {tab === "profile" && (
          <div className="mt-4">
            {/* Sub-tabs so the "Info" form stays at the top of the profile
                and doesn't get pushed off-screen once the model piles up
                Moments. Selecting "Moments" swaps the whole scroll area. */}
            <div className="flex items-center gap-1 p-1 rounded-full bg-black/40 border border-white/[0.06] w-fit mx-auto">
              <button
                data-testid="profile-subtab-info"
                onClick={() => setProfileSubTab("info")}
                className={`h-9 px-4 rounded-full text-xs font-black transition-colors ${
                  profileSubTab === "info" ? "bg-white text-black" : "text-white/60 hover:text-white"
                }`}
              >{t("model.tab.info", "Info")}</button>
              <button
                data-testid="profile-subtab-moments"
                onClick={() => setProfileSubTab("moments")}
                className={`h-9 px-4 rounded-full text-xs font-black transition-colors ${
                  profileSubTab === "moments" ? "bg-white text-black" : "text-white/60 hover:text-white"
                }`}
              >{t("model.tab.moments", "Moments")}</button>
            </div>

            {profileSubTab === "moments" && (
              <div className="mt-4">
                <ProfileTimelineSection me={me} />
              </div>
            )}
          </div>
        )}

        {tab === "profile" && profileSubTab === "info" && (
          <div className="mt-4 space-y-4">
            <PhotoGallery me={me} onChange={(m) => setMe(m)} />
            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5 space-y-4">
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">{t("model.field.display_name", "Display name")}</label>
              <Input
                data-testid="profile-name"
                value={me.name || ""}
                onChange={(e) => setMe((m) => ({ ...m, name: e.target.value }))}
                onBlur={async (e) => {
                  const v = e.target.value.trim();
                  if (v.length < 2) { toast.error("Name too short"); return; }
                  try { const { data } = await api.patch("/model/me", { name: v }); setMe(data); toast.success("Name updated"); }
                  catch (err) { toast.error(err.response?.data?.detail || "Failed"); }
                }}
                maxLength={60}
                className="mt-2 bg-black/40 border-white/10 text-white h-11"
              />
            </div>
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">{t("model.field.bio", "Bio")}</label>
              <Textarea
                data-testid="profile-bio"
                value={savedBio} onChange={(e) => setSavedBio(e.target.value)}
                rows={4} className="mt-2 bg-black/40 border-white/10 text-white"
              />
            </div>
            <LanguagePicker isModel />
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">
                {t("model.field.private_price", "Private show price (coins/min)")}
              </label>
              <Input
                data-testid="profile-private-price" type="number" min="120" step="10" max="240"
                value={privatePrice} onChange={(e) => setPrivatePrice(Math.min(parseInt(e.target.value) || 240, 240))}
                className="mt-2 bg-black/40 border-white/10 text-white h-11"
              />
              <p className="text-white/40 text-[11px] mt-1">
                {t("model.field.earn_hint", "You earn 50% of every coin billed. Standard rate: 120 coins/min.")} <span className="text-[#F59E0B]">{t("model.field.max_private", "Max private price: 240 coins/min.")}</span>
              </p>
            </div>
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">
                Live title (shown on your Live card)
              </label>
              <Input
                data-testid="profile-live-title"
                value={me.live_title || ""}
                onChange={(e) => setMe((m) => ({ ...m, live_title: e.target.value }))}
                onBlur={async (e) => {
                  try { const { data } = await api.patch("/model/me", { live_title: e.target.value.trim() }); setMe(data); toast.success("Live title updated"); }
                  catch (err) { toast.error(err.response?.data?.detail || "Failed"); }
                }}
                maxLength={80}
                placeholder="e.g., Friday karaoke night 🎤"
                className="mt-2 bg-black/40 border-white/10 text-white h-11"
              />
            </div>
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">
                Live room entry fee (coins)
              </label>
              <Input
                data-testid="profile-live-entry-price" type="number" min="0" max="1000" step="10"
                value={me.live_entry_price ?? 100}
                onChange={async (e) => {
                  const v = Math.max(0, Math.min(1000, parseInt(e.target.value) || 0));
                  setMe((m) => ({ ...m, live_entry_price: v }));
                }}
                onBlur={async (e) => {
                  const v = Math.max(0, Math.min(1000, parseInt(e.target.value) || 0));
                  const { data } = await api.patch("/model/me", { live_entry_price: v });
                  setMe(data);
                  toast.success(v === 0 ? "Live is now FREE to enter" : `Live entry set to ${v} coins`);
                }}
                className="mt-2 bg-black/40 border-white/10 text-white h-11"
              />
              <p className="text-white/40 text-[11px] mt-1">
                One-time fee for viewers to enter your live broadcast (0 = FREE, max 1000). You earn 50%.
              </p>
            </div>
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">
                "Take private" flat fee (coins)
              </label>
              <Input
                data-testid="profile-take-private-fee" type="number" min="0" max="10000" step="50"
                value={me.take_private_fee ?? 0}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(10000, parseInt(e.target.value) || 0));
                  setMe((m) => ({ ...m, take_private_fee: v }));
                }}
                onBlur={async (e) => {
                  const v = Math.max(0, Math.min(10000, parseInt(e.target.value) || 0));
                  const { data } = await api.patch("/model/me", { take_private_fee: v });
                  setMe(data);
                  toast.success(v === 0 ? "No take-private fee" : `Take-private fee: ${v} coins`);
                }}
                className="mt-2 bg-black/40 border-white/10 text-white h-11"
              />
              <p className="text-white/40 text-[11px] mt-1">
                One-time bonus a viewer pays to pull you OUT of your live into a private call (0 = disabled, max 10000). You earn 50%.
              </p>
            </div>
            <div className="flex items-center justify-between p-3 bg-black/40 rounded-xl">
              <div>
                <p className="text-white font-semibold text-sm">Online status</p>
                <p className="text-white/50 text-xs">Show your profile in Discover</p>
              </div>
              <Switch
                data-testid="profile-online-toggle"
                checked={!!me.is_online}
                onCheckedChange={async (v) => {
                  const { data } = await api.patch("/model/me", { is_online: v });
                  setMe(data);
                  toast.success(v ? "You are online" : "You are offline");
                }}
              />
            </div>
            <Button
              data-testid="profile-save"
              onClick={saveProfile}
              className="w-full h-12 rounded-full brand-gradient text-white font-bold shadow-lg"
            >Save Changes</Button>
          </div>
          </div>
        )}

        {tab === "messages" && <ModelMessagesTab wsEvent={wsEvent} adminMessages={adminMessages} />}

        {tab === "gifts" && <GiftsBreakdown />}

        {tab === "notices" && (
          <div className="mt-4 rounded-2xl bg-[#121217] border border-white/[0.06] overflow-hidden">
            <div className="p-5 border-b border-white/10">
              <h3 className="font-display font-bold text-lg text-white flex items-center gap-2">
                <Warning size={20} weight="duotone" className="text-[#F59E0B]" />
                {t("model.notices.title", "Admin Notices")}
              </h3>
              <p className="text-white/50 text-xs mt-0.5">{t("model.notices.hint", "Official messages from the platform team.")}</p>
            </div>
            {adminMessages.length === 0 && (
              <p className="text-center py-14 text-white/50">{t("model.notices.empty", "No notices from admin yet.")}</p>
            )}
            {adminMessages.map((n) => (
              <div
                key={n.id}
                data-testid={`admin-notice-${n.id}`}
                className={`px-5 py-4 border-b border-white/[0.03] last:border-0 ${!n.read ? "bg-white/[0.02]" : ""}`}
              >
                <div className="flex items-start gap-3">
                  <div className={`w-8 h-8 rounded-full grid place-items-center shrink-0 ${
                    n.warning ? "bg-red-500/20 text-red-400" : "bg-[#7C3AED]/20 text-[#B794F4]"
                  }`}>
                    {n.warning ? <Warning size={16} weight="fill" /> : <ShieldCheck size={16} weight="fill" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm ${n.warning ? "text-red-300 font-semibold" : "text-white"}`}>
                      {n.text}
                    </p>
                    <p className="text-white/40 text-[11px] mt-1 font-mono">
                      {new Date(n.created_at).toLocaleString()}
                      {!n.read && <span className="ml-2 text-[#FF2A9D] font-bold">• NEW</span>}
                    </p>
                  </div>
                  {!n.read && (
                    <button
                      data-testid={`notice-read-${n.id}`}
                      onClick={() => markNoticeRead(n.id)}
                      className="text-[10px] font-bold text-white/50 hover:text-white"
                    >Mark read</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "blocked" && (
          <div className="mt-4 rounded-2xl bg-[#121217] border border-white/[0.06] overflow-hidden">
            <div className="p-5 border-b border-white/10">
              <h3 className="font-display font-bold text-lg text-white">{t("model.blocked.title", "Blocked users")}</h3>
              <p className="text-white/50 text-xs mt-0.5">{t("model.blocked.hint", "Users you've blocked can't message or call you.")}</p>
            </div>
            {blocks.length === 0 && (
              <p className="text-center py-14 text-white/50">{t("model.blocked.empty", "You haven't blocked anyone yet.")}</p>
            )}
            {blocks.map((b) => (
              <div key={b.user.id} data-testid={`blocked-${b.user.id}`} className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.03] last:border-0">
                <img
                  src={b.user.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${b.user.email}`}
                  className="w-11 h-11 rounded-full object-cover"
                  alt=""
                />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-white truncate">{b.user.display_name || b.user.email}</p>
                  <p className="text-white/40 text-[11px]">Blocked {new Date(b.created_at).toLocaleDateString()}</p>
                </div>
                <button
                  data-testid={`unblock-${b.user.id}`}
                  onClick={() => unblockUser(b.user.id)}
                  className="h-9 px-3 rounded-full bg-white text-black font-bold text-xs"
                >{t("model.blocked.unblock", "Unblock")}</button>
              </div>
            ))}
          </div>
        )}

        {tab === "payouts" && (
          <div className="mt-4 space-y-4">
            <StripeConnectBanner />
            <PayoutSection
              earnings={earnings}
              method={payoutMethod}
              onSaveMethod={savePayoutMethod}
              payoutCoins={payoutCoins}
              setPayoutCoins={setPayoutCoins}
              onRequest={requestPayout}
            />
            <PayoutHistory payouts={payouts} />
          </div>
        )}

        {tab === "history" && earnings && (
          <div className="mt-4 space-y-4">
            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
              <h3 className="font-display font-bold flex items-center gap-2 mb-3">
                <Phone size={18} weight="duotone" className="text-[#FF2A9D]" /> Recent Calls
              </h3>
              {earnings.recent_calls.length === 0 && <p className="text-white/50 text-sm">No calls yet.</p>}
              {earnings.recent_calls.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2 border-b border-white/[0.04] last:border-0">
                  <div>
                    <p className="text-white text-sm font-semibold flex items-center gap-1">
                      {c.kind === "private" && <Lock size={12} weight="fill" className="text-[#FF2A9D]" />}
                      {c.kind}
                    </p>
                    <p className="text-white/50 text-xs">{new Date(c.started_at).toLocaleString()}</p>
                  </div>
                  <p className="font-mono font-bold text-[#F59E0B]">+{Math.floor(c.coins_billed * 0.5)} 🪙</p>
                </div>
              ))}
            </div>
            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
              <h3 className="font-display font-bold flex items-center gap-2 mb-3">
                <Gift size={18} weight="duotone" className="text-[#FF2A9D]" /> Recent Gifts
              </h3>
              {earnings.recent_gifts.length === 0 && <p className="text-white/50 text-sm">No gifts yet.</p>}
              {earnings.recent_gifts.map((g) => (
                <div key={g.id} className="flex items-center justify-between py-2 border-b border-white/[0.04] last:border-0">
                  <div className="flex items-center gap-2">
                    <span className="text-2xl">{g.emoji}</span>
                    <div>
                      <p className="text-white text-sm font-semibold">{g.gift_name}</p>
                      <p className="text-white/50 text-xs">{new Date(g.created_at).toLocaleString()}</p>
                    </div>
                  </div>
                  <p className="font-mono font-bold text-[#F59E0B]">+{Math.floor(g.cost * 0.5)} 🪙</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "more" && (
          <MoreTabList
            unreadNotices={unreadNotices}
            blockedCount={blocks.length}
            onPick={setTab}
            onStudio={() => nav("/model/studio")}
            onSupport={() => nav("/model/support")}
            onLogout={async () => {
              try { await api.post("/model/auth/logout"); } catch {}
              logout();
              nav("/model/login");
            }}
          />
        )}
      </div>

      <IncomingCallModal call={incoming} onAccept={acceptCall} onDecline={declineCall} />
      <ModelBottomNav
        tab={tab}
        setTab={setTab}
        unreadMsgs={unreadMsgs}
        unreadNotices={unreadNotices}
        blockedCount={blocks.length}
      />
    </div>
  );
}

function StatCard({ icon: Icon, label, value, tid }) {
  return (
    <div data-testid={tid} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-3 text-center">
      <Icon size={18} weight="duotone" className="text-[#FF2A9D] mx-auto" />
      <p className="font-mono font-black text-2xl mt-1">{value}</p>
      <p className="text-white/50 text-[10px] uppercase tracking-widest">{label}</p>
    </div>
  );
}

function PhotoGallery({ me, onChange }) {
  const { t } = useT();
  const [uploading, setUploading] = useState(false);
  const gallery = me.gallery || [];

  const upload = async (file) => {
    setUploading(true);
    const token = localStorage.getItem("gm_token");
    const form = new FormData(); form.append("file", file);
    try {
      const res = await fetch(`${API}/upload/image`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (!res.ok) throw new Error("Upload failed");
      const { path } = await res.json();
      const { data: updated } = await import("@/lib/api").then((m) => m.api.post("/model/photos/add", { path }));
      onChange(updated);
      toast.success("Photo added to gallery");
    } catch (e) {
      toast.error("Upload failed");
    } finally { setUploading(false); }
  };

  const setPrimary = async (url) => {
    const { data: updated } = await import("@/lib/api").then((m) => m.api.post("/model/photos/set_primary", { url }));
    onChange(updated);
    toast.success("Primary photo updated");
  };

  const remove = async (url) => {
    if (!window.confirm("Remove this photo?")) return;
    const { data: updated } = await import("@/lib/api").then((m) => m.api.delete("/model/photos", { data: { url } }));
    onChange(updated);
    toast.success("Removed");
  };

  return (
    <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-display font-bold text-lg text-white flex items-center gap-2">
          <ImageSquare size={20} weight="duotone" className="text-[#FF2A9D]" />
          Photo gallery
        </h3>
        <label
          data-testid="add-photo"
          className={`h-9 px-4 rounded-full font-bold text-sm inline-flex items-center gap-1 cursor-pointer ${
            uploading ? "bg-white/10 text-white/40" : "brand-gradient text-white"
          }`}
        >
          {uploading ? "Uploading…" : <><Camera size={14} weight="fill" /> Add photo</>}
          <input
            type="file" accept="image/*" className="hidden"
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
        </label>
      </div>
      <p className="text-white/50 text-xs mb-3">
        {t("model.field.upload_hint", "Upload from device · Tap a photo to set it as your profile pic")}
      </p>
      {gallery.length === 0 ? (
        <div className="border-2 border-dashed border-white/10 rounded-2xl p-8 text-center">
          <UploadSimple size={36} weight="duotone" className="text-white/30 mx-auto" />
          <p className="text-white/50 text-sm mt-2">Add your first photo</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {gallery.map((url, i) => {
            const isPrimary = url === me.photo_url;
            return (
              <div key={url + i} className="relative aspect-square rounded-xl overflow-hidden group">
                <img src={url.startsWith("http") ? url : `${API.replace('/api','')}${url}`} alt="" className="w-full h-full object-cover" />
                {isPrimary && (
                  <div className="absolute top-1 left-1 px-2 py-0.5 rounded-full bg-[#FF2A9D] text-[9px] font-black text-white uppercase">
                    Main
                  </div>
                )}
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1">
                  {!isPrimary && (
                    <button
                      data-testid={`set-primary-${i}`}
                      onClick={() => setPrimary(url)}
                      className="text-[10px] font-bold px-2 py-1 rounded-full bg-white text-black"
                    >Set main</button>
                  )}
                  <button
                    data-testid={`remove-photo-${i}`}
                    onClick={() => remove(url)}
                    className="text-[10px] font-bold px-2 py-1 rounded-full bg-red-600 text-white flex items-center gap-1"
                  ><Trash size={10} weight="bold" /> Remove</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StripeConnectBanner() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    import("@/lib/api").then((m) => m.api.get("/model/stripe/status").then(({ data }) => setStatus(data)));
  }, []);

  const startOnboarding = async () => {
    setLoading(true);
    try {
      const { data } = await import("@/lib/api").then((m) => m.api.post("/model/stripe/connect_link"));
      window.open(data.onboarding_url, "_blank");
    } catch (e) {
      toast.error("Stripe Connect isn't enabled on the sandbox yet. Ask the platform to enable it, or use manual bank details below.");
    } finally { setLoading(false); }
  };

  if (status?.connected && status?.payouts_enabled) {
    return (
      <div className="rounded-2xl bg-[#00E676]/10 border border-[#00E676]/30 p-4 flex items-center gap-3">
        <ShieldCheck size={24} weight="fill" className="text-[#00E676]" />
        <div className="flex-1">
          <p className="font-display font-bold text-white">Stripe Connect linked</p>
          <p className="text-white/60 text-xs">You'll be paid automatically to your bank when admin approves your payout.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-gradient-to-r from-[#635BFF]/20 to-[#7C3AED]/20 border border-[#635BFF]/40 p-4">
      <div className="flex items-start gap-3">
        <CreditCard size={26} weight="duotone" className="text-[#B794F4] shrink-0" />
        <div className="flex-1">
          <p className="font-display font-bold text-white">Get paid automatically with Stripe</p>
          <p className="text-white/60 text-xs mt-1">
            Link your Stripe Connect account and admin-approved payouts go straight to your bank — no manual processing.
          </p>
          <button
            data-testid="stripe-connect-btn"
            disabled={loading}
            onClick={startOnboarding}
            className="mt-3 h-9 px-4 rounded-full bg-white text-black font-bold text-sm inline-flex items-center gap-1"
          >
            {loading ? "Opening…" : <>Connect with Stripe →</>}
          </button>
        </div>
      </div>
    </div>
  );
}

function PayoutSection({ earnings, method, onSaveMethod, payoutCoins, setPayoutCoins, onRequest }) {
  const { t } = useT();
  const [kind, setKind] = useState(method?.kind || "bank");
  const [bank, setBank] = useState({
    bank_name: method?.bank_name || "",
    account_holder: method?.account_holder || "",
    account_number: method?.account_number || "",
    routing_or_iban: method?.routing_or_iban || "",
  });
  const [crypto, setCrypto] = useState({
    crypto_network: method?.crypto_network || "USDT-TRC20",
    crypto_address: method?.crypto_address || "",
  });
  const usd = (payoutCoins / 200).toFixed(2);

  return (
    <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5 space-y-4">
      <div>
        <h3 className="font-display font-bold text-lg text-white">{t("model.payouts.method_title", "Payout method")}</h3>
        <p className="text-white/50 text-xs mt-0.5">200 coins = $1 USD · Min payout {(10000).toLocaleString()} coins (${(10000/200).toFixed(2)})</p>
      </div>

      {!method && (
        <div className="rounded-2xl bg-white/[0.02] border border-dashed border-white/10 p-4 text-center">
          <p className="text-white/60 text-xs">
            No saved payout method yet — fill the form below and tap Save so payouts can be sent.
          </p>
        </div>
      )}

      {method && (
        <div data-testid="payout-current" className="rounded-2xl bg-black/40 border border-[#00E676]/30 p-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[#00E676] text-[10px] font-black uppercase tracking-widest">Currently saved</p>
            <span className="text-white/40 text-[10px]">{method.kind === "bank" ? "🏦 Bank" : "🪙 Crypto"}</span>
          </div>
          {method.kind === "bank" ? (
            <div className="space-y-1.5 text-sm">
              <div className="flex flex-col">
                <span className="text-white/40 text-[10px] uppercase">Bank</span>
                <span data-testid="saved-bank-name" className="text-white break-all font-semibold">{method.bank_name || "—"}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-white/40 text-[10px] uppercase">Account holder</span>
                <span className="text-white break-all">{method.account_holder || "—"}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-white/40 text-[10px] uppercase">Account number</span>
                <span data-testid="saved-account-number" className="text-white font-mono break-all select-all">{method.account_number || "—"}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-white/40 text-[10px] uppercase">Routing / IBAN / SWIFT</span>
                <span className="text-white font-mono break-all select-all">{method.routing_or_iban || "—"}</span>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5 text-sm">
              <div className="flex flex-col">
                <span className="text-white/40 text-[10px] uppercase">Network</span>
                <span className="text-white font-semibold">{method.crypto_network || "—"}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-white/40 text-[10px] uppercase">Wallet address</span>
                <span data-testid="saved-crypto-address" className="text-white font-mono text-xs break-all select-all leading-relaxed">
                  {method.crypto_address || "—"}
                </span>
              </div>
            </div>
          )}
          <p className="text-white/40 text-[10px] mt-3 italic">Edit fields below and re-save to change.</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          data-testid="payout-kind-bank"
          onClick={() => setKind("bank")}
          className={`h-11 rounded-full font-bold text-sm flex items-center justify-center gap-2 ${
            kind === "bank" ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"
          }`}
        >
          <Bank size={16} weight="fill" /> Bank
        </button>
        <button
          data-testid="payout-kind-crypto"
          onClick={() => setKind("crypto")}
          className={`h-11 rounded-full font-bold text-sm flex items-center justify-center gap-2 ${
            kind === "crypto" ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"
          }`}
        >
          <CurrencyBtc size={16} weight="fill" /> Crypto
        </button>
      </div>

      {kind === "bank" ? (
        <div className="space-y-2">
          <Input data-testid="bank-name" placeholder="Bank name" value={bank.bank_name} onChange={(e) => setBank({...bank, bank_name: e.target.value})} className="h-11 bg-black/40 border-white/10 text-white" />
          <Input data-testid="account-holder" placeholder="Account holder name" value={bank.account_holder} onChange={(e) => setBank({...bank, account_holder: e.target.value})} className="h-11 bg-black/40 border-white/10 text-white" />
          <Input data-testid="account-number" placeholder="Account number" value={bank.account_number} onChange={(e) => setBank({...bank, account_number: e.target.value})} className="h-11 bg-black/40 border-white/10 text-white" />
          <Input data-testid="routing" placeholder="Routing / IBAN / SWIFT" value={bank.routing_or_iban} onChange={(e) => setBank({...bank, routing_or_iban: e.target.value})} className="h-11 bg-black/40 border-white/10 text-white" />
          <Button
            data-testid="save-bank"
            onClick={() => onSaveMethod("bank", bank)}
            className="w-full h-11 rounded-full brand-gradient text-white font-bold"
          >Save bank details</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <select
            data-testid="crypto-network"
            value={crypto.crypto_network}
            onChange={(e) => setCrypto({...crypto, crypto_network: e.target.value})}
            className="w-full h-11 rounded-md bg-black/40 border border-white/10 text-white px-3"
          >
            <option value="USDT-TRC20">USDT (TRC20 – Tron)</option>
            <option value="USDT-ERC20">USDT (ERC20 – Ethereum)</option>
            <option value="USDC-Polygon">USDC (Polygon)</option>
            <option value="BTC">Bitcoin (BTC)</option>
            <option value="ETH">Ethereum (ETH)</option>
          </select>
          <Input data-testid="crypto-address" placeholder="Wallet address" value={crypto.crypto_address} onChange={(e) => setCrypto({...crypto, crypto_address: e.target.value})} className="h-11 bg-black/40 border-white/10 text-white font-mono" />
          <p className="text-white/40 text-[11px]">Double-check the network — sending to the wrong network can lose funds.</p>
          <Button
            data-testid="save-crypto"
            onClick={() => onSaveMethod("crypto", crypto)}
            className="w-full h-11 rounded-full brand-gradient text-white font-bold"
          >Save wallet</Button>
        </div>
      )}

      <div className="border-t border-white/10 pt-4">
        <h4 className="font-display font-bold text-white">Request payout</h4>
        <div className="flex items-center gap-2 mt-2">
          <Input
            data-testid="payout-coins"
            type="number" min="10000" step="100"
            value={payoutCoins}
            onChange={(e) => setPayoutCoins(e.target.value)}
            className="flex-1 h-11 bg-black/40 border-white/10 text-white font-mono"
          />
          <div className="glass px-3 h-11 rounded-md flex items-center text-sm font-mono font-bold text-[#F59E0B]">
            ≈ ${usd}
          </div>
        </div>
        <Button
          data-testid="request-payout"
          onClick={onRequest}
          disabled={!method || (parseInt(payoutCoins) || 0) < 10000}
          className="w-full h-11 mt-3 rounded-full bg-[#00E676] text-black font-black shadow-lg disabled:opacity-40"
        >
          {!method ? "Save a payout method first" : (parseInt(payoutCoins) || 0) < 10000 ? "Minimum 10,000 coins" : "Request payout"}
        </Button>
      </div>
    </div>
  );
}

function PayoutHistory({ payouts }) {
  const { t } = useT();
  if (!payouts?.length) return null;
  return (
    <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
      <h3 className="font-display font-bold text-white mb-3">{t("model.payouts.history_title", "Payout history")}</h3>
      {payouts.map((p) => (
        <div key={p.id} data-testid={`payout-${p.id}`} className="flex items-center justify-between py-2 border-b border-white/[0.04] last:border-0">
          <div>
            <p className="text-white font-semibold text-sm">${p.usd_amount} · {p.coins} coins</p>
            <p className="text-white/40 text-xs">{new Date(p.created_at).toLocaleString()}</p>
          </div>
          <span
            className={`text-[11px] font-bold px-2 py-1 rounded-full ${
              p.status === "paid" ? "bg-[#00E676]/20 text-[#00E676]"
              : p.status === "rejected" ? "bg-red-500/20 text-red-400"
              : "bg-[#F59E0B]/20 text-[#F59E0B]"
            }`}
          >
            {p.status}
          </span>
        </div>
      ))}
    </div>
  );
}


function GiftsBreakdown() {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.get("/model/gifts/breakdown").then((r) => setData(r.data)).catch(() => setData({ total_coins: 0, total_count: 0, gifts: [] }));
  }, []);
  if (!data) return <div className="mt-4 text-center py-16 text-white/50">Loading gifts…</div>;
  if (data.gifts.length === 0) {
    return (
      <div className="mt-4 rounded-2xl bg-[#121217] border border-white/[0.06] p-10 text-center">
        <p className="text-6xl">🎁</p>
        <p className="text-white/70 mt-3 font-semibold">No gifts received yet</p>
        <p className="text-white/40 text-xs mt-1">When fans send you gifts they'll appear here.</p>
      </div>
    );
  }
  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-gradient-to-br from-[#F59E0B]/25 to-[#F59E0B]/5 border border-[#F59E0B]/30 p-4">
          <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold">Total gifts</p>
          <p data-testid="gifts-total-count" className="font-mono font-black text-2xl text-white mt-1">{data.total_count}</p>
          <p className="text-white/40 text-xs mt-0.5">{data.gifts.length} unique</p>
        </div>
        <div className="rounded-2xl bg-gradient-to-br from-[#00E676]/25 to-[#00E676]/5 border border-[#00E676]/30 p-4">
          <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold">Coins from gifts</p>
          <p data-testid="gifts-total-coins" className="font-mono font-black text-2xl text-[#00E676] mt-1">{data.total_coins.toLocaleString()}</p>
          <p className="text-white/40 text-xs mt-0.5">${(data.total_coins / 400).toFixed(2)} to you (50%)</p>
        </div>
      </div>
      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
        <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold mb-3">By gift type</p>
        <div className="grid grid-cols-2 gap-2">
          {data.gifts.map((g) => (
            <div
              key={g.gift_id}
              data-testid={`gift-tally-${g.gift_id}`}
              className="rounded-2xl bg-black/40 border border-white/10 p-3 flex items-center gap-3"
            >
              <div className="w-14 h-14 rounded-2xl grid place-items-center text-3xl bg-gradient-to-br from-[#FF2A9D]/30 to-[#7C3AED]/30 shrink-0">
                {g.emoji}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-white truncate text-sm">{g.name}</p>
                <p className="text-[#F59E0B] font-mono text-xs">{g.coins.toLocaleString()} 🪙</p>
                <p className="text-white/50 text-[10px]">× {g.count}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


function MBAdminBadge() {
  const [status, setStatus] = useState(null);
  const [liveRooms, setLiveRooms] = useState([]);
  const [applying, setApplying] = useState(false);
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const nav = useNavigate();

  const load = async () => {
    try {
      const { data } = await api.get("/model/mb_admin/status");
      setStatus(data);
    } catch { setStatus({ status: "none" }); }
    try {
      const { data } = await api.get("/multi_beam/rooms");
      setLiveRooms(data || []);
    } catch { setLiveRooms([]); }
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 20000); // refresh every 20s so newly-hosted rooms appear
    return () => clearInterval(t);
  }, []);

  const apply = async () => {
    setApplying(true);
    try {
      await api.post("/model/mb_admin/apply", { note });
      toast.success("Application submitted — you'll be notified when reviewed");
      setShowNote(false);
      await load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    } finally { setApplying(false); }
  };

  const claim = async (roomId) => {
    try {
      await api.post(`/multi_beam/rooms/${roomId}/claim`, { kind: "admin" });
      toast.success("You're now the admin host of this room");
      nav(`/model/multi_beam/${roomId}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to claim admin slot");
    }
  };

  if (!status) return null;
  const s = status.status;
  const earned = status.earnings_coins || 0;

  // Regardless of mb-admin status, show every currently-hosted room so regular
  // models can jump in as viewers (and request a stage slot). mb-admins get an
  // unfiltered list from the backend, so filter to only truly-hosted rooms here.
  const hostedRooms = (liveRooms || []).filter(
    (r) => r.has_admin === true || (r.slots || []).some((s) => s.kind === "admin")
  );
  const liveRoomsPanel = hostedRooms.length > 0 ? (
    <div data-testid="mb-live-rooms" className="mt-3 space-y-2">
      {hostedRooms.map((r) => {
        const adminSlot = (r.slots || []).find((x) => x.kind === "admin");
        return (
          <button
            key={r.id}
            data-testid={`mb-live-card-${r.id}`}
            onClick={() => nav(`/model/multi_beam/${r.id}`)}
            className="w-full rounded-2xl bg-gradient-to-r from-[#FF2A9D]/20 via-[#7A1FA2]/15 to-black border border-[#FF2A9D]/40 p-3 flex items-center gap-3 text-left"
          >
            <div className="relative shrink-0">
              <img
                src={adminSlot?.occupant?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${r.id}`}
                alt=""
                className="w-12 h-12 rounded-2xl object-cover"
              />
              <span className="absolute -bottom-1 -right-1 bg-red-500 text-white text-[8px] font-black rounded-full px-1.5 py-0.5 animate-pulse">LIVE</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-black text-white truncate">{r.name}</p>
              <p className="text-white/60 text-[11px] truncate">Hosted by {adminSlot?.occupant?.display_name || "Admin"} · {r.viewer_count || 0} viewers</p>
            </div>
            <span className="text-white/50 text-xs">Join →</span>
          </button>
        );
      })}
    </div>
  ) : null;

  let adminCard;
  if (s === "approved") {
    adminCard = (
      <div data-testid="mb-admin-approved-panel" className="mt-3 rounded-2xl bg-gradient-to-r from-[#F59E0B]/15 to-[#7A1FA2]/15 border border-[#F59E0B]/30 p-3">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div>
            <p className="text-white font-black text-sm">Multi-beam Admin</p>
            <p className="text-white/60 text-[11px]">Earned {earned.toLocaleString()} 🪙 as admin host</p>
          </div>
          <span className="text-[9px] font-black bg-[#00E676] text-black px-2 py-0.5 rounded-full">APPROVED</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            data-testid="mb-admin-claim-1"
            onClick={() => claim("multi-beam-1")}
            className="h-10 rounded-full bg-[#F59E0B] text-black font-black text-xs"
          >Take Admin · Room 1</button>
          <button
            data-testid="mb-admin-claim-2"
            onClick={() => claim("multi-beam-2")}
            className="h-10 rounded-full bg-[#F59E0B] text-black font-black text-xs"
          >Take Admin · Room 2</button>
        </div>
      </div>
    );
  } else if (s === "pending") {
    adminCard = (
      <div data-testid="mb-admin-pending" className="mt-3 rounded-2xl bg-black/40 border border-white/10 p-3">
        <p className="text-white/80 text-xs">
          <span className="font-black text-[#F59E0B]">Multi-beam Admin application under review.</span>{" "}
          You'll get a notification once it's approved.
        </p>
      </div>
    );
  } else if (s === "rejected") {
    adminCard = (
      <div data-testid="mb-admin-rejected" className="mt-3 rounded-2xl bg-red-900/20 border border-red-500/30 p-3">
        <p className="text-red-300 text-xs font-bold mb-1">Application not approved</p>
        {status.reject_reason && <p className="text-white/60 text-[11px] mb-2">Reason: {status.reject_reason}</p>}
        <button
          data-testid="mb-admin-reapply"
          onClick={() => setShowNote(true)}
          className="h-9 px-3 rounded-full bg-white/10 text-white text-xs font-bold"
        >Re-apply</button>
        {showNote && (
          <ApplyForm note={note} setNote={setNote} applying={applying} onSubmit={apply} />
        )}
      </div>
    );
  } else {
    // none
    adminCard = (
      <div data-testid="mb-admin-none" className="mt-3 rounded-2xl bg-black/30 border border-white/10 p-3">
        <div className="flex items-center justify-between gap-2 mb-1">
          <div>
            <p className="text-white font-black text-sm">Become a Multi-beam Admin</p>
            <p className="text-white/50 text-[11px]">Earn a % share every time users tip/pay in your room</p>
          </div>
          {!showNote && (
            <button
              data-testid="mb-admin-apply-btn"
              onClick={() => setShowNote(true)}
              className="h-9 px-3 rounded-full brand-gradient text-white font-black text-xs"
            >Apply</button>
          )}
        </div>
        {showNote && (
          <ApplyForm note={note} setNote={setNote} applying={applying} onSubmit={apply} />
        )}
      </div>
    );
  }

  return (
    <>
      {liveRoomsPanel}
      {adminCard}
    </>
  );
}

function ApplyForm({ note, setNote, applying, onSubmit }) {
  return (
    <div className="mt-2 space-y-2">
      <textarea
        data-testid="mb-admin-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Tell the admin why you'd be a great multi-beam host…"
        rows={3}
        className="w-full bg-black/40 border border-white/15 rounded-xl p-2 text-white text-xs outline-none focus:border-[#FF2A9D] resize-none"
      />
      <button
        data-testid="mb-admin-submit"
        disabled={applying}
        onClick={onSubmit}
        className="w-full h-10 rounded-full brand-gradient text-white font-black text-xs disabled:opacity-50"
      >{applying ? "Submitting…" : "Submit application"}</button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Moments Timeline inside the model's own Profile tab. Shows her posts
// exactly the way fans see them (Instagram-style Moments feed) so she
// can review the likes, reactions and comments on every post, and post
// a new Moment in one tap.
// ─────────────────────────────────────────────────────────────────────
function ProfileTimelineSection({ me }) {
  const fileRef = React.useRef(null);
  const [busy, setBusy] = React.useState(false);
  const [caption, setCaption] = React.useState("");
  const [refreshKey, setRefreshKey] = React.useState(0);

  if (!me) return null;

  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const isVideo = (file.type || "").startsWith("video/");
      const { data: uploaded } = await api.post("/upload/image", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const media_url = `${API}/files/${uploaded.path}`;
      const media_type = isVideo ? "video" : "image";
      await api.post("/model/posts", { media_url, media_type, caption });
      setCaption("");
      setRefreshKey((k) => k + 1);
      toast.success("Moment posted!");
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Upload failed");
    } finally { setBusy(false); }
  };

  const photoSrc = me.photo_url || me.avatar_url;

  return (
    <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4" data-testid="dashboard-timeline">
      <div className="flex items-center gap-2 mb-3">
        <ImageSquare size={18} weight="duotone" className="text-[#FF2A9D]" />
        <h3 className="font-black text-white text-base">Your Moments</h3>
        <span className="ml-auto text-white/40 text-[11px]">See likes, reactions & comments</span>
      </div>

      {/* Quick-post composer */}
      <div className="rounded-xl bg-black/30 border border-white/10 p-3 space-y-2">
        <input
          data-testid="dashboard-timeline-caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Say something about your next Moment…"
          maxLength={400}
          className="w-full h-10 bg-black/40 border border-white/10 rounded-lg px-3 text-white text-sm outline-none focus:border-[#FF2A9D]/60"
        />
        <div className="flex gap-2">
          <button
            data-testid="dashboard-timeline-add"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="flex-1 h-10 rounded-full brand-gradient text-white font-black text-xs inline-flex items-center justify-center gap-1 disabled:opacity-50"
          >
            <Camera size={14} weight="fill" /> {busy ? "Posting…" : "Add Photo / Video"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(e) => upload(e.target.files?.[0])}
          />
        </div>
      </div>

      {/* The Instagram-style Moments feed — same UI as the user side.
          `key` forces a remount after a new post so the feed refetches. */}
      <ModelTimeline
        key={refreshKey}
        modelId={me.id}
        modelName={me.name || "You"}
        modelPhoto={photoSrc}
        ownerMode
      />
    </div>
  );
}



// ─────────────────────────────────────────────────────────────────────
// "How it works" info panel for the model. Explains the three revenue
// streams (Multi-beam group rooms, Private 1-on-1 calls, In-chat gifts)
// with concrete coin values so she knows what every interaction pays.
// Collapsed by default to keep the profile tab compact.
// ─────────────────────────────────────────────────────────────────────
function HowItWorksPanel() {
  const [open, setOpen] = React.useState(false);
  const [gifts, setGifts] = React.useState([]);
  React.useEffect(() => {
    if (!open || gifts.length) return;
    api.get("/gifts").then((r) => setGifts(r.data || [])).catch(() => {});
  }, [open, gifts.length]);

  return (
    <div
      className="rounded-2xl bg-gradient-to-r from-[#FF2A9D]/8 via-[#7C3AED]/6 to-[#F59E0B]/8 border border-white/[0.08] overflow-hidden"
      data-testid="how-it-works-panel"
    >
      <button
        data-testid="how-it-works-toggle"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-3 p-4 text-left hover:bg-white/[0.03]"
      >
        <Info size={22} weight="duotone" className="text-[#00E5FF]" />
        <div className="flex-1">
          <div className="text-white font-black text-sm">How you earn on GoMeet</div>
          <div className="text-white/50 text-[11px] mt-0.5">Multi-beam · Private chat · Gift catalog</div>
        </div>
        {open ? <CaretDown size={18} className="text-white/60" /> : <CaretRight size={18} className="text-white/60" />}
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-4 border-t border-white/[0.06]">
          <section>
            <div className="flex items-center gap-2 mt-3 mb-1">
              <Users size={18} weight="duotone" className="text-[#FF2A9D]" />
              <h4 className="text-white font-black text-xs uppercase tracking-widest">Multi-beam group rooms</h4>
            </div>
            <p className="text-white/70 text-[12.5px] leading-snug">
              8-slot public rooms hosted by an MB-Admin. You claim any of 6 model slots for a 60-second timer
              (auto-refreshed while you keep the camera on). Every gift a fan sends inside the room splits
              <b className="text-white"> 50% to you</b>, 25% to the MB-Admin, and 25% to the platform. If no MB-Admin is
              seated, the split is a simpler <b className="text-white">50% to you, 50% platform</b>. Room entrances are
              free for fans — you earn purely through gifts and any private call you strike up.
            </p>
          </section>

          <section>
            <div className="flex items-center gap-2 mt-1 mb-1">
              <VideoCamera size={18} weight="duotone" className="text-[#00E676]" />
              <h4 className="text-white font-black text-xs uppercase tracking-widest">Private chat & calls</h4>
            </div>
            <ul className="text-white/70 text-[12.5px] leading-snug space-y-1 pl-1">
              <li>• 1-on-1 video call: <b className="text-white">120 🪙/min</b> billed to the fan · you keep <b className="text-white">50%</b> (60 🪙/min)</li>
              <li>• Private show from a live broadcast: your own price (default <b className="text-white">240 🪙/min</b>), same 50% split</li>
              <li>• DM text messages: free to send · gifts and paid-media unlocks pay you 50%</li>
              <li>• Paid photo / video DM: <b className="text-white">50%</b> of the fan's unlock price lands in your payout balance instantly, and you get an <b className="text-white">"Opened ✓"</b> receipt when she views it.</li>
            </ul>
          </section>

          <section>
            <div className="flex items-center gap-2 mt-1 mb-1">
              <Gift size={18} weight="duotone" className="text-[#F59E0B]" />
              <h4 className="text-white font-black text-xs uppercase tracking-widest">Gift catalog & payouts</h4>
            </div>
            <p className="text-white/70 text-[12.5px] mb-2 leading-snug">
              Every gift is worth its coin cost — you receive 50% of that value into your earnings balance.
              Payouts start at <b className="text-white">10,000 🪙 ($50)</b> via bank transfer or crypto.
            </p>
            {gifts.length === 0 ? (
              <p className="text-white/40 text-xs">Loading gifts…</p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5" data-testid="how-it-works-gifts">
                {gifts.map((g) => (
                  <div key={g.id} className="flex items-center gap-2 p-1.5 rounded-xl bg-black/25 border border-white/[0.05]">
                    <span className="text-xl leading-none">{g.emoji}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-white/90 text-[11.5px] font-bold truncate">{g.name}</div>
                      <div className="text-[10.5px] font-black text-[#F59E0B]">
                        {g.cost}🪙 → +{Math.floor(g.cost * 0.5)}🪙 you
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// "More" tab — list-style page matching the user-side Me tab layout.
// Each row is a full-width tile with an icon, label, optional badge and
// a chevron. Replaces the earlier bottom-sheet drawer that was clipped
// on mobile Safari.
// ─────────────────────────────────────────────────────────────────────
function MoreTabList({ unreadNotices, blockedCount, onPick, onStudio, onSupport, onLogout }) {
  const { t } = useT();
  const Row = ({ tid, icon: Icon, label, badge, tone = "default", onClick }) => (
    <button
      data-testid={tid}
      onClick={onClick}
      className={`w-full flex items-center gap-3 p-4 rounded-2xl border transition-colors ${
        tone === "danger"
          ? "bg-red-600/15 border-red-500/30 text-red-400 hover:bg-red-600/25"
          : "bg-[#121217] border-white/[0.06] hover:border-white/20 text-white"
      }`}
    >
      <Icon size={22} weight="duotone" className={tone === "danger" ? "text-red-400" : "text-[#FF2A9D]"} />
      <span className="flex-1 text-left font-semibold text-sm">{label}</span>
      {typeof badge === "number" && badge > 0 && (
        <span className="min-w-[22px] h-[22px] px-1.5 grid place-items-center rounded-full bg-[#FF2A9D] text-white text-[10px] font-black">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      {tone !== "danger" && <span className="text-white/40">›</span>}
    </button>
  );

  return (
    <div className="mt-4 space-y-2" data-testid="model-more-tab">
      <p className="text-white/40 text-[10px] uppercase tracking-widest font-black px-1 pb-1">{t("model.more.activity", "Activity")}</p>
      <Row tid="more-notices" icon={Bell} label={t("model.more.notices", "Notices")} badge={unreadNotices} onClick={() => onPick("notices")} />
      <Row tid="more-gifts" icon={Gift} label={t("model.more.gifts_received", "Gifts received")} onClick={() => onPick("gifts")} />
      <Row tid="more-history" icon={ClockCounterClockwise} label={t("model.more.history", "Call & gift history")} onClick={() => onPick("history")} />
      <Row tid="more-blocked" icon={Prohibit} label={t("model.more.blocked_users", "Blocked users")} badge={blockedCount} onClick={() => onPick("blocked")} />

      <p className="text-white/40 text-[10px] uppercase tracking-widest font-black px-1 pt-3 pb-1">{t("model.more.studio_group", "Studio")}</p>
      <Row tid="more-studio" icon={Camera} label={t("model.more.timeline_studio", "Timeline studio")} onClick={onStudio} />
      <Row tid="more-support" icon={Ticket} label={t("profile.support", "Support & tickets")} onClick={onSupport} />

      <p className="text-white/40 text-[10px] uppercase tracking-widest font-black px-1 pt-3 pb-1">{t("model.more.account_group", "Account")}</p>
      <Row tid="more-logout" icon={SignOut} label={t("profile.signout", "Sign out")} tone="danger" onClick={onLogout} />
    </div>
  );
}
