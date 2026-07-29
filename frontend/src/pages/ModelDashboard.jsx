import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  Broadcast, Coins, VideoCamera, Gift, ChatCircleDots,
  SignOut, Star, Lock, Phone, Sparkle,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";

export default function ModelDashboard() {
  const { user, setUser, logout } = useAuth();
  const nav = useNavigate();
  const [me, setMe] = useState(null);
  const [earnings, setEarnings] = useState(null);
  const [incoming, setIncoming] = useState([]);
  const [tab, setTab] = useState("overview");
  const [savedBio, setSavedBio] = useState("");
  const [privatePrice, setPrivatePrice] = useState(240);

  const load = async () => {
    const [{ data: m }, { data: e }, { data: inc }] = await Promise.all([
      api.get("/model/me"),
      api.get("/model/earnings"),
      api.get("/model/incoming_calls"),
    ]);
    setMe(m);
    setEarnings(e);
    setIncoming(inc);
    setSavedBio(m.bio || "");
    setPrivatePrice(m.private_price_per_min || 240);
  };

  useEffect(() => {
    if (!user || user.role !== "model") { nav("/model/login"); return; }
    load();
    const int = setInterval(() => api.get("/model/incoming_calls").then(({ data }) => setIncoming(data)), 6000);
    return () => clearInterval(int);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleLive = async () => {
    const { data } = await api.post("/model/live/toggle");
    setMe((m) => ({ ...m, is_live: data.is_live }));
    setUser((u) => (u ? { ...u, is_live: data.is_live } : u));
    toast.success(data.is_live ? "You are LIVE 🎥" : "Went offline");
  };

  const saveProfile = async () => {
    const { data } = await api.patch("/model/me", {
      bio: savedBio,
      private_price_per_min: parseInt(privatePrice) || 240,
    });
    setMe(data);
    toast.success("Profile updated");
  };

  const joinCall = (call) => {
    // Persist agora token so ModelCallRoom can use it
    sessionStorage.setItem(`gm_agora_${call.id}`, JSON.stringify(call.agora));
    nav(`/model/call/${call.id}`);
  };

  if (!me) return <div className="min-h-screen grid place-items-center text-white/60">Loading…</div>;

  return (
    <div className="min-h-screen bg-[#050507] text-white pb-10">
      {/* Header */}
      <header className="glass px-5 py-4 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <img src={me.photo_url} alt={me.name} className="w-11 h-11 rounded-full object-cover ring-2 ring-[#FF2A9D]/40" />
          <div>
            <p className="font-display font-black text-lg leading-none">{me.name}</p>
            <div className="flex items-center gap-1 mt-0.5">
              <img src={`https://flagcdn.com/w20/${me.country_code}.png`} alt="" className="w-3.5 h-2.5" />
              <span className="text-[11px] text-white/60">{me.country}</span>
              <span className="text-white/30">·</span>
              <Star size={10} weight="fill" className="text-[#F59E0B]" />
              <span className="text-[11px] font-mono">{me.rating?.toFixed(1)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            data-testid="model-live-toggle"
            onClick={toggleLive}
            className={`h-10 px-4 rounded-full flex items-center gap-2 font-bold text-sm transition-all ${
              me.is_live
                ? "bg-[#FF2A9D] text-white shadow-[0_0_20px_rgba(255,42,157,0.5)]"
                : "bg-white/10 border border-white/20 text-white"
            }`}
          >
            <Broadcast size={16} weight={me.is_live ? "fill" : "regular"} />
            {me.is_live ? "LIVE" : "Go Live"}
          </button>
          <button
            data-testid="model-logout"
            onClick={() => { logout(); nav("/model/login"); }}
            className="w-10 h-10 grid place-items-center rounded-full bg-white/5 border border-white/10"
          >
            <SignOut size={18} className="text-white/70" />
          </button>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-5">
        {/* Incoming calls banner */}
        {incoming.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            data-testid="incoming-calls"
            className="mt-4 rounded-2xl bg-gradient-to-r from-[#FF2A9D] to-[#7C3AED] p-4 shadow-xl"
          >
            <p className="text-white/90 text-xs font-black uppercase tracking-widest">
              📞 {incoming.length} incoming call{incoming.length > 1 ? "s" : ""}
            </p>
            <div className="mt-3 space-y-2">
              {incoming.map((c) => (
                <div key={c.id} className="flex items-center gap-3 bg-black/30 rounded-xl p-3">
                  <img
                    src={c.caller?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${c.user_id}`}
                    className="w-10 h-10 rounded-full object-cover"
                    alt=""
                  />
                  <div className="flex-1">
                    <p className="font-bold text-white text-sm">{c.caller?.display_name || "User"}</p>
                    <p className="text-white/70 text-xs flex items-center gap-1">
                      {c.kind === "private" && <Lock size={10} weight="fill" />}
                      {c.rate_per_min} coins/min
                    </p>
                  </div>
                  <button
                    data-testid={`join-call-${c.id}`}
                    onClick={() => joinCall(c)}
                    className="h-10 px-4 rounded-full bg-[#00E676] text-black font-black text-sm active:scale-95"
                  >
                    Join
                  </button>
                </div>
              ))}
            </div>
          </motion.div>
        )}

        {/* Tab strip */}
        <div className="mt-6 flex gap-2">
          {["overview", "profile", "history"].map((t) => (
            <button
              key={t}
              data-testid={`dash-tab-${t}`}
              onClick={() => setTab(t)}
              className={`h-9 px-4 rounded-full text-sm font-bold capitalize ${
                tab === t ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {tab === "overview" && earnings && (
          <div className="mt-4 space-y-4">
            <div className="rounded-3xl overflow-hidden relative p-6" style={{ background: "linear-gradient(135deg, #1a1a22 0%, #3d1a2a 100%)" }}>
              <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-[#F59E0B]/30 blur-3xl" />
              <p className="text-white/60 text-xs uppercase tracking-widest font-bold">Lifetime Earnings</p>
              <div className="flex items-baseline gap-3 mt-2">
                <p data-testid="earnings-coins" className="font-mono font-black text-white text-5xl">
                  {earnings.total_earnings_coins}
                </p>
                <span className="text-[#F59E0B] font-bold text-lg">coins</span>
              </div>
              <p className="text-white/50 text-sm mt-1">
                ≈ <span className="text-white font-bold">${earnings.usd_equivalent}</span> USD
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <StatCard icon={Phone} label="Calls" value={earnings.total_calls} tid="stat-calls" />
              <StatCard icon={VideoCamera} label="Minutes" value={earnings.total_minutes} tid="stat-minutes" />
              <StatCard icon={Gift} label="Gifts" value={earnings.total_gifts} tid="stat-gifts" />
            </div>

            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5">
              <h3 className="font-display font-bold text-lg flex items-center gap-2">
                <Sparkle size={20} weight="duotone" className="text-[#FF2A9D]" />
                Tips to earn more
              </h3>
              <ul className="mt-3 space-y-2 text-sm text-white/70">
                <li>• Go Live during peak evening hours to attract private-show requests</li>
                <li>• Reply quickly in chat — engaged fans send bigger gifts 💎</li>
                <li>• Set a fair private price (200-400 coins/min converts best)</li>
              </ul>
            </div>
          </div>
        )}

        {tab === "profile" && (
          <div className="mt-4 rounded-2xl bg-[#121217] border border-white/[0.06] p-5 space-y-4">
            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">Bio</label>
              <Textarea
                data-testid="profile-bio"
                value={savedBio}
                onChange={(e) => setSavedBio(e.target.value)}
                rows={4}
                className="mt-2 bg-black/40 border-white/10 text-white"
              />
            </div>

            <div>
              <label className="text-white/50 text-xs uppercase tracking-widest font-bold">
                Private show price (coins/min)
              </label>
              <Input
                data-testid="profile-private-price"
                type="number"
                min="120" step="10"
                value={privatePrice}
                onChange={(e) => setPrivatePrice(e.target.value)}
                className="mt-2 bg-black/40 border-white/10 text-white h-11"
              />
              <p className="text-white/40 text-[11px] mt-1">
                You earn 50% of every coin billed. Standard call rate is 120 coins/min (fixed).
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
            >
              Save Changes
            </Button>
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
      </div>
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
