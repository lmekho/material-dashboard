import React, { useEffect, useState } from "react";
import { api, API } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import AdminAnalytics from "@/components/AdminAnalytics";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  Trash, Plus, Users, VideoCamera, Coins, SignOut, ShieldCheck, ShieldWarning,
  Bank, CurrencyBtc, Check, X, Ticket, PaperPlaneRight, PencilSimple, Flag,
  Prohibit, Warning, ChatCircleDots, ClockCounterClockwise, Receipt, CalendarBlank,
} from "@phosphor-icons/react";

export default function AdminPanel() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [stats, setStats] = useState(null);
  const [statsPreset, setStatsPreset] = useState("all");
  const [statsFrom, setStatsFrom] = useState("");
  const [statsTo, setStatsTo] = useState("");
  const [models, setModels] = useState([]);
  const [users, setUsers] = useState([]);
  const [kycQueue, setKycQueue] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [activeTicket, setActiveTicket] = useState(null);
  const [reports, setReports] = useState([]);
  const [messagingModel, setMessagingModel] = useState(null);
  const [historyModel, setHistoryModel] = useState(null);
  const [userSearch, setUserSearch] = useState("");
  const [tab, setTab] = useState("models");
  const [mbApps, setMbApps] = useState([]);

  // Filter users client-side for instant feedback (server search is on refresh)
  const filteredUsers = React.useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      (u.email || "").toLowerCase().includes(q) ||
      (u.display_name || "").toLowerCase().includes(q) ||
      (u.country || "").toLowerCase().includes(q) ||
      (u.last_ip || "").includes(q)
    );
  }, [users, userSearch]);

  const blockUserIP = async (u) => {
    const kind = window.prompt(
      `Block scope for ${u.email}:\n\nType 'ip' — block just their address\nType 'subnet' — block their /24 network\nType 'asn' — block their entire ASN (VPN/hosting bans)`,
      "ip"
    );
    if (!kind || !["ip", "subnet", "asn"].includes(kind.trim())) return;
    let value = u.last_ip;
    if (kind === "subnet") {
      const parts = (u.last_ip || "").split(".");
      if (parts.length !== 4) { toast.error("No IPv4 to derive a /24 from"); return; }
      value = `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    } else if (kind === "asn") {
      value = u.asn || window.prompt("ASN (e.g. AS15169):", "");
      if (!value) return;
    }
    const reason = window.prompt("Reason (audit note):", "abuse");
    if (reason === null) return;
    try {
      await api.post("/admin/ip_blocks", { kind, value, reason });
      toast.success(`Blocked ${kind}: ${value}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to block");
    }
  };
  const [modelSearch, setModelSearch] = useState("");
  const [modelSort, setModelSort] = useState("default");
  const [form, setForm] = useState({
    name: "", country: "", country_code: "us", bio: "", photo_url: "",
    private_price_per_min: 240, languages: "English",
    login_email: "", login_password: "",
  });

  const loadAll = async () => {
    const statsQ = new URLSearchParams();
    statsQ.set("preset", statsPreset);
    if (statsFrom) statsQ.set("date_from", new Date(statsFrom).toISOString());
    if (statsTo) statsQ.set("date_to", new Date(statsTo + "T23:59:59").toISOString());
    const [s, m, u, k, p, t, r, mba] = await Promise.all([
      api.get(`/admin/stats?${statsQ.toString()}`),
      api.get("/models?include_offline=true"),
      api.get("/admin/users"),
      api.get("/admin/kyc/queue"),
      api.get("/admin/payouts"),
      api.get("/admin/tickets"),
      api.get("/admin/reports"),
      api.get("/admin/mb_admin/applications"),
    ]);
    setStats(s.data);
    setModels(m.data);
    setUsers(u.data);
    setKycQueue(k.data);
    setPayouts(p.data);
    setTickets(t.data);
    setReports(r.data);
    setMbApps(mba.data || []);
    if (activeTicket) {
      const fresh = t.data.find((x) => x.id === activeTicket.id);
      if (fresh) setActiveTicket(fresh);
    }
  };

  useEffect(() => {
    if (!user || user.role !== "admin") { nav("/login"); return; }
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Reload stats whenever the range filter changes
  useEffect(() => {
    if (!user || user.role !== "admin") return;
    const statsQ = new URLSearchParams();
    statsQ.set("preset", statsPreset);
    if (statsFrom) statsQ.set("date_from", new Date(statsFrom).toISOString());
    if (statsTo) statsQ.set("date_to", new Date(statsTo + "T23:59:59").toISOString());
    api.get(`/admin/stats?${statsQ.toString()}`).then((r) => setStats(r.data)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statsPreset, statsFrom, statsTo]);

  const adjustModel = async (m) => {
    const raw = window.prompt(
      `Adjust ${m.name}'s earnings.\nEnter delta coins (negative to subtract):\n(e.g. -1000 for chargeback of 5$)`, "-1000"
    );
    const delta = parseInt(raw);
    if (!raw || isNaN(delta) || delta === 0) return;
    const reason = window.prompt("Reason for adjustment (audit note):", "Stripe chargeback dispute");
    if (reason === null) return;
    try {
      await api.post(`/admin/models/${m.id}/adjust`, { delta_coins: delta, reason, kind: "chargeback" });
      toast.success(`Adjusted ${delta > 0 ? "+" : ""}${delta} coins for ${m.name}`);
      loadAll();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Adjustment failed");
    }
  };

  const createModel = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        languages: form.languages.split(",").map((s) => s.trim()).filter(Boolean),
        gallery: [form.photo_url],
      };
      if (!payload.login_email) delete payload.login_email;
      if (!payload.login_password) delete payload.login_password;
      await api.post("/admin/models", payload);
      const { data } = await api.get("/models?include_offline=true"); setModels(data);
      toast.success("Model added");
      setForm({ name: "", country: "", country_code: "us", bio: "", photo_url: "", private_price_per_min: 240, languages: "English", login_email: "", login_password: "" });
    } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
  };

  const deleteModel = async (id) => {
    if (!window.confirm("Delete this model?")) return;
    await api.delete(`/admin/models/${id}`);
    setModels((m) => m.filter((x) => x.id !== id));
    toast.success("Deleted");
  };

  const approveKYC = async (id) => {
    await api.post(`/admin/kyc/${id}/approve`);
    toast.success("Model approved");
    loadAll();
  };

  const rejectKYC = async (id) => {
    const reason = window.prompt("Reason for rejection?", "Photos are unclear. Please resubmit.");
    if (!reason) return;
    await api.post(`/admin/kyc/${id}/reject`, { reason });
    toast.success("Rejected");
    loadAll();
  };

  const markPayoutPaid = async (id) => {
    const ref = window.prompt("Transaction reference (bank tx id or crypto tx hash)?", "") || "";
    await api.post(`/admin/payouts/${id}/mark_paid`, { tx_ref: ref });
    toast.success("Marked paid");
    loadAll();
  };

  const rejectPayout = async (id) => {
    const reason = window.prompt("Reason for rejection?", "");
    if (!reason) return;
    await api.post(`/admin/payouts/${id}/reject`, { reason });
    toast.success("Rejected (coins refunded)");
    loadAll();
  };

  const adjustCoins = async (u) => {
    const raw = window.prompt(`Adjust coins for ${u.email}. Enter positive to add, negative to subtract:`, "500");
    if (!raw) return;
    const delta = parseInt(raw);
    if (Number.isNaN(delta)) { toast.error("Not a number"); return; }
    const reason = window.prompt("Reason?", "Manual adjustment") || "";
    await api.post(`/admin/users/${u.id}/adjust_coins`, { delta, reason });
    toast.success(`Adjusted ${delta > 0 ? "+" : ""}${delta} coins`);
    loadAll();
  };

  const deleteUser = async (u) => {
    if (!window.confirm(`Delete user ${u.email}? This is permanent.`)) return;
    await api.delete(`/admin/users/${u.id}`);
    toast.success("User deleted");
    loadAll();
  };

  const replyTicket = async (ticketId, message) => {
    await api.post(`/tickets/${ticketId}/reply`, { message });
    loadAll();
  };

  const closeTicket = async (ticketId) => {
    await api.patch(`/admin/tickets/${ticketId}/status`, { status: "resolved" });
    toast.success("Ticket resolved");
    loadAll();
  };

  const userAction = async (u, action) => {
    let message = "";
    if (action === "disable" || action === "warn") {
      message = window.prompt(action === "disable"
        ? `Reason for disabling ${u.email}?`
        : `Warning message for ${u.email}?`, "");
      if (!message) return;
    }
    if (action === "delete") {
      if (!window.confirm(`Delete user ${u.email}? This is permanent.`)) return;
    }
    await api.post(`/admin/users/${u.id}/action`, { action, message });
    toast.success(action === "delete" ? "User deleted" : action === "warn" ? "Warning sent" : `User ${action}d`);
    loadAll();
  };

  const modelAction = async (m, action) => {
    let message = "";
    if (action === "disable" || action === "warn") {
      message = window.prompt(action === "disable"
        ? `Reason for disabling ${m.name}?`
        : `Warning message for ${m.name}?`, "");
      if (!message) return;
    }
    if (action === "delete") {
      if (!window.confirm(`Delete model ${m.name}? This is permanent.`)) return;
    }
    await api.post(`/admin/models/${m.id}/action`, { action, message });
    toast.success(action === "delete" ? "Model deleted" : action === "warn" ? "Warning sent" : `Model ${action}d`);
    loadAll();
  };

  const sendModelMessage = async (modelId, text, warning) => {
    await api.post(`/admin/models/${modelId}/message`, { text, warning });
    toast.success(warning ? "Warning delivered" : "Message sent");
    loadAll();
  };

  const updateReport = async (reportId, status) => {
    await api.patch(`/admin/reports/${reportId}`, { status });
    loadAll();
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white">
      <header className="glass px-6 py-4 flex items-center justify-between sticky top-0 z-10">
        <div>
          <h1 className="font-display text-2xl font-black">GoMeet Admin</h1>
          <p className="text-white/50 text-xs">{user?.email}</p>
        </div>
        <Button data-testid="admin-logout" onClick={() => { logout(); nav("/login"); }} className="bg-white/10 border border-white/20 hover:bg-white/20">
          <SignOut size={18} className="mr-2" /> Logout
        </Button>
      </header>

      <div className="max-w-5xl mx-auto p-6">
        {/* Date range filter */}
        <div className="mb-4 rounded-2xl bg-[#121217] border border-white/[0.06] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarBlank size={16} weight="fill" className="text-[#FF2A9D]" />
            <span className="text-white/50 uppercase text-[10px] tracking-widest font-bold">Range</span>
            {[
              ["today", "Today"],
              ["7d", "7d"],
              ["30d", "30d"],
              ["90d", "90d"],
              ["ytd", "YTD"],
              ["all", "All"],
            ].map(([k, l]) => (
              <button
                key={k}
                data-testid={`stats-preset-${k}`}
                onClick={() => { setStatsPreset(k); setStatsFrom(""); setStatsTo(""); }}
                className={`h-8 px-3 rounded-full text-xs font-bold ${
                  statsPreset === k && !statsFrom && !statsTo
                    ? "bg-white text-black"
                    : "bg-white/5 border border-white/10 text-white/70"
                }`}
              >{l}</button>
            ))}
            <div className="flex items-center gap-1 ml-auto">
              <input
                data-testid="stats-from"
                type="date" value={statsFrom}
                onChange={(e) => { setStatsFrom(e.target.value); setStatsPreset("custom"); }}
                className="h-8 px-2 rounded-lg bg-black/40 border border-white/10 text-white/80 text-xs"
              />
              <span className="text-white/40 text-xs">→</span>
              <input
                data-testid="stats-to"
                type="date" value={statsTo}
                onChange={(e) => { setStatsTo(e.target.value); setStatsPreset("custom"); }}
                className="h-8 px-2 rounded-lg bg-black/40 border border-white/10 text-white/80 text-xs"
              />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {stats && (
            <>
              <StatCard icon={Users} label={statsPreset === "all" ? "Users" : "New Users"} value={statsPreset === "all" ? stats.users : stats.new_users} tid="stat-users" />
              <StatCard icon={VideoCamera} label="Calls" value={stats.calls} tid="stat-calls" />
              <StatCard icon={Coins} label="Coins Billed" value={stats.coins_billed_total} tid="stat-coins" />
              <StatCard icon={Coins} label="Gift Coins" value={stats.gift_coins_total ?? 0} tid="stat-gift-coins" />
            </>
          )}
        </div>

        <div className="flex gap-2 mb-4 overflow-x-auto">
          {[
            ["analytics", "Analytics"],
            ["models", "Models"],
            ["kyc", `KYC${kycQueue.length ? ` (${kycQueue.length})` : ""}`],
            ["mbadmin", `MB Admin${mbApps.filter((a) => a.mb_admin_status === "pending").length ? ` (${mbApps.filter((a) => a.mb_admin_status === "pending").length})` : ""}`],
            ["payouts", `Payouts${payouts.filter((p) => p.status === "pending").length ? ` (${payouts.filter((p) => p.status === "pending").length})` : ""}`],
            ["reports", `Reports${reports.filter((r) => r.status === "open").length ? ` (${reports.filter((r) => r.status === "open").length})` : ""}`],
            ["post-reports", "Post Reports"],
            ["tickets", `Tickets${tickets.filter((t) => t.status !== "resolved" && t.status !== "closed").length ? ` (${tickets.filter((t) => t.status !== "resolved" && t.status !== "closed").length})` : ""}`],
            ["users", "Users"],
            ["ipblocks", "IP Blocks"],
          ].map(([t, label]) => (
            <button
              key={t} data-testid={`admin-tab-${t}`}
              onClick={() => setTab(t)}
              className={`px-4 h-10 rounded-full font-bold text-sm shrink-0 ${tab === t ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"}`}
            >{label}</button>
          ))}
        </div>

        {tab === "analytics" && <AdminAnalytics />}

        {tab === "models" && (
          <>
            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5 mb-6">
              <h3 className="font-display font-bold text-lg mb-3 flex items-center gap-2"><Plus size={20} /> Add Model</h3>
              <form onSubmit={createModel} className="grid grid-cols-2 gap-3">
                <Input data-testid="model-name" required placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="bg-black/40 border-white/10" />
                <Input required placeholder="Country" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="bg-black/40 border-white/10" />
                <Input required placeholder="Country code (us, tr…)" value={form.country_code} onChange={(e) => setForm({ ...form, country_code: e.target.value.toLowerCase() })} className="bg-black/40 border-white/10" />
                <Input required placeholder="Photo URL" value={form.photo_url} onChange={(e) => setForm({ ...form, photo_url: e.target.value })} className="bg-black/40 border-white/10" />
                <Input placeholder="Languages (comma sep)" value={form.languages} onChange={(e) => setForm({ ...form, languages: e.target.value })} className="bg-black/40 border-white/10" />
                <Input type="number" placeholder="Private price/min" value={form.private_price_per_min} onChange={(e) => setForm({ ...form, private_price_per_min: parseInt(e.target.value) || 240 })} className="bg-black/40 border-white/10" />
                <Input placeholder="Model login email (optional)" value={form.login_email} onChange={(e) => setForm({ ...form, login_email: e.target.value })} className="bg-black/40 border-white/10" />
                <Input placeholder="Model login password (optional)" value={form.login_password} onChange={(e) => setForm({ ...form, login_password: e.target.value })} className="bg-black/40 border-white/10" />
                <Textarea placeholder="Bio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} className="col-span-2 bg-black/40 border-white/10" />
                <Button data-testid="model-submit" type="submit" className="col-span-2 h-11 rounded-full brand-gradient text-white font-bold">
                  Create Model
                </Button>
              </form>
            </div>

            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 mb-4 flex items-center gap-3">
              <div className="flex-1 relative">
                <Input
                  data-testid="model-search"
                  placeholder="Search models by name…"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  className="h-11 bg-black/40 border-white/10 text-white pl-10"
                />
                <PencilSimple size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
              </div>
              <span className="text-white/50 text-xs font-mono">
                {models.filter((m) => !modelSearch.trim() || m.name.toLowerCase().includes(modelSearch.toLowerCase())).length} / {models.length}
              </span>
              <select
                data-testid="model-sort"
                value={modelSort}
                onChange={(e) => setModelSort(e.target.value)}
                className="ml-auto bg-black/40 border border-white/10 rounded-full px-3 h-8 text-white text-xs"
              >
                <option value="default">Default order</option>
                <option value="rating_desc">Rating: high → low</option>
                <option value="rating_asc">Rating: low → high</option>
                <option value="followers_desc">Followers: high → low</option>
              </select>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {models
                .filter((m) => !modelSearch.trim() || m.name.toLowerCase().includes(modelSearch.toLowerCase()))
                .slice()
                .sort((a, b) => {
                  if (modelSort === "rating_desc") return (b.rating_score ?? -1) - (a.rating_score ?? -1);
                  if (modelSort === "rating_asc") return (a.rating_score ?? 101) - (b.rating_score ?? 101);
                  if (modelSort === "followers_desc") return (b.followers_count || 0) - (a.followers_count || 0);
                  return 0;
                })
                .map((m) => (
                <div key={m.id} className="rounded-2xl overflow-hidden bg-[#121217] border border-white/[0.06] relative">
                  <img src={m.photo_url} className="w-full aspect-square object-cover" alt="" />
                  {m.is_disabled && (
                    <div className="absolute top-2 right-2 bg-red-600 px-2 py-0.5 rounded-full text-[9px] font-black text-white uppercase">
                      Disabled
                    </div>
                  )}
                  <div className="p-3">
                    <p className="font-bold flex items-center gap-1">
                      {m.name}
                      {m.kyc_status === "approved" && <ShieldCheck size={14} weight="fill" className="text-[#00E676]" />}
                      {m.kyc_status === "pending" && <ShieldWarning size={14} weight="fill" className="text-[#F59E0B]" />}
                    </p>
                    <p className="text-white/50 text-xs">{m.country} · {m.total_earnings_coins || 0} 🪙</p>
                    <p className="text-white/40 text-[10px] mt-0.5">
                      ⭐ {m.rating_score != null ? `${m.rating_score}% (${m.rating_count})` : "no ratings"} · 👥 {m.followers_count || 0}
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-1">
                      <button
                        data-testid={`msg-model-${m.id}`}
                        onClick={() => setMessagingModel(m)}
                        className="h-8 rounded-full bg-[#7C3AED]/20 border border-[#7C3AED]/40 text-[#B794F4] text-[10px] font-bold flex items-center justify-center gap-1"
                      ><ChatCircleDots size={12} weight="fill" /> Message</button>
                      <button
                        data-testid={`history-model-${m.id}`}
                        onClick={() => setHistoryModel(m)}
                        className="h-8 rounded-full bg-white/5 border border-white/10 text-white/80 text-[10px] font-bold flex items-center justify-center gap-1"
                      ><ClockCounterClockwise size={12} weight="bold" /> History</button>
                      <button
                        data-testid={`adjust-model-${m.id}`}
                        onClick={() => adjustModel(m)}
                        className="h-8 rounded-full bg-red-500/20 border border-red-500/30 text-red-300 text-[10px] font-bold flex items-center justify-center gap-1"
                      ><Receipt size={12} weight="bold" /> Chargeback</button>
                      {m.is_disabled ? (
                        <button
                          data-testid={`enable-model-${m.id}`}
                          onClick={() => modelAction(m, "enable")}
                          className="h-8 rounded-full bg-[#00E676]/20 text-[#00E676] text-[10px] font-bold flex items-center justify-center gap-1"
                        ><Check size={12} weight="bold" /> Enable</button>
                      ) : (
                        <button
                          data-testid={`disable-model-${m.id}`}
                          onClick={() => modelAction(m, "disable")}
                          className="h-8 rounded-full bg-[#F59E0B]/20 text-[#F59E0B] text-[10px] font-bold flex items-center justify-center gap-1"
                        ><Prohibit size={12} weight="bold" /> Disable</button>
                      )}
                      <button
                        data-testid={`warn-model-${m.id}`}
                        onClick={() => modelAction(m, "warn")}
                        className="h-8 rounded-full bg-[#FF2A9D]/20 text-[#FF2A9D] text-[10px] font-bold flex items-center justify-center gap-1"
                      ><Warning size={12} weight="bold" /> Warn</button>
                      <button
                        data-testid={`reset-model-${m.id}`}
                        onClick={() => adminResetPassword("model", m.login_email || m.email)}
                        className="h-8 rounded-full bg-[#00E5FF]/15 border border-[#00E5FF]/30 text-[#00E5FF] text-[10px] font-bold flex items-center justify-center gap-1"
                      >🔑 Reset</button>
                      <button
                        data-testid={`del-model-${m.id}`}
                        onClick={() => modelAction(m, "delete")}
                        className="h-8 rounded-full bg-red-600/20 border border-red-500/30 text-red-400 text-[10px] font-bold flex items-center justify-center gap-1"
                      ><Trash size={12} /> Delete</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === "kyc" && (
          <div className="space-y-3">
            {kycQueue.length === 0 && (
              <div className="text-center py-14 text-white/50">
                <ShieldCheck size={48} weight="duotone" className="mx-auto text-white/20" />
                <p className="mt-3">No pending KYC submissions.</p>
              </div>
            )}
            {kycQueue.map((m) => (
              <div key={m.id} data-testid={`kyc-${m.id}`} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5">
                <div className="flex items-start gap-4">
                  <img src={m.photo_url} className="w-16 h-16 rounded-2xl object-cover" alt="" />
                  <div className="flex-1">
                    <p className="font-display font-bold text-lg">{m.name}</p>
                    <p className="text-white/50 text-xs">{m.login_email} · {m.country}</p>
                    <p className="text-white/40 text-[11px] mt-1">Submitted: {m.kyc_submitted_at && new Date(m.kyc_submitted_at).toLocaleString()}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      data-testid={`kyc-approve-${m.id}`}
                      onClick={() => approveKYC(m.id)}
                      className="h-9 px-4 rounded-full bg-[#00E676] text-black font-bold text-sm flex items-center gap-1"
                    ><Check size={14} weight="bold" /> Approve</button>
                    <button
                      data-testid={`kyc-reject-${m.id}`}
                      onClick={() => rejectKYC(m.id)}
                      className="h-9 px-4 rounded-full bg-red-600/20 text-red-400 border border-red-500/30 font-bold text-sm flex items-center gap-1"
                    ><X size={14} weight="bold" /> Reject</button>
                  </div>
                </div>
                {m.kyc_data && (
                  <div className="mt-4 grid grid-cols-2 gap-4 text-sm">
                    <div className="space-y-1">
                      <p className="text-white/50 text-[11px] uppercase tracking-widest">Legal name</p>
                      <p className="text-white">{m.kyc_data.legal_name}</p>
                      <p className="text-white/50 text-[11px] uppercase tracking-widest mt-2">DOB</p>
                      <p className="text-white">{m.kyc_data.dob}</p>
                      <p className="text-white/50 text-[11px] uppercase tracking-widest mt-2">Address</p>
                      <p className="text-white text-xs">{m.kyc_data.address}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="text-white/50 text-[11px] uppercase tracking-widest mb-1">ID doc</p>
                        <img src={`${API}/files/${m.kyc_data.id_doc_url}`} alt="ID" className="w-full aspect-square object-cover rounded-xl border border-white/10" />
                      </div>
                      <div>
                        <p className="text-white/50 text-[11px] uppercase tracking-widest mb-1">Selfie</p>
                        <img src={`${API}/files/${m.kyc_data.selfie_url}`} alt="Selfie" className="w-full aspect-square object-cover rounded-xl border border-white/10" />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === "mbadmin" && (
          <div className="space-y-3">
            {mbApps.length === 0 && (
              <div className="text-center py-14 text-white/50">
                <p>No Multi-beam Admin applications yet.</p>
              </div>
            )}
            {mbApps.map((m) => (
              <div key={m.id} data-testid={`mba-${m.id}`} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5">
                <div className="flex items-start gap-4">
                  <img src={m.photo_url} className="w-14 h-14 rounded-2xl object-cover" alt="" />
                  <div className="flex-1 min-w-0">
                    <p className="font-display font-bold text-lg truncate">{m.name}</p>
                    <p className="text-white/50 text-xs truncate">{m.login_email || m.email}</p>
                    <p className="text-white/40 text-[11px] mt-1">
                      Applied {m.mb_admin_applied_at && new Date(m.mb_admin_applied_at).toLocaleString()}
                      {m.mb_admin_earnings_coins ? ` · Earned ${m.mb_admin_earnings_coins.toLocaleString()} 🪙` : ""}
                    </p>
                    {m.mb_admin_note && <p className="text-white/70 text-xs mt-2 whitespace-pre-wrap">{m.mb_admin_note}</p>}
                    {m.mb_admin_reject_reason && <p className="text-red-300 text-xs mt-2">Rejected: {m.mb_admin_reject_reason}</p>}
                  </div>
                  <span
                    className={`text-[9px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                      m.mb_admin_status === "approved" ? "bg-[#00E676] text-black" :
                      m.mb_admin_status === "pending" ? "bg-[#F59E0B] text-black" : "bg-red-600 text-white"
                    }`}
                  >{(m.mb_admin_status || "").toUpperCase()}</span>
                </div>
                <div className="flex gap-2 mt-4">
                  {m.mb_admin_status !== "approved" && (
                    <button
                      data-testid={`mba-approve-${m.id}`}
                      onClick={async () => {
                        try {
                          await api.post(`/admin/mb_admin/applications/${m.id}/approve`);
                          toast.success(`${m.name} is now a Multi-beam Admin`);
                          loadAll();
                        } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
                      }}
                      className="h-9 px-4 rounded-full bg-[#00E676] text-black font-bold text-sm flex items-center gap-1"
                    ><Check size={14} weight="bold" /> Approve</button>
                  )}
                  {m.mb_admin_status !== "rejected" && (
                    <button
                      data-testid={`mba-reject-${m.id}`}
                      onClick={async () => {
                        const reason = window.prompt("Reason for rejection (optional):", "");
                        if (reason === null) return;
                        try {
                          await api.post(`/admin/mb_admin/applications/${m.id}/reject`, { reason });
                          toast.success("Application rejected");
                          loadAll();
                        } catch (e) { toast.error(e.response?.data?.detail || "Failed"); }
                      }}
                      className="h-9 px-4 rounded-full bg-red-600/20 text-red-400 border border-red-500/30 font-bold text-sm flex items-center gap-1"
                    ><X size={14} weight="bold" /> Reject</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}


        {tab === "payouts" && (
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] overflow-hidden">
            {payouts.length === 0 && <p className="text-white/50 text-center py-10">No payouts yet.</p>}
            {payouts.map((p) => (
              <div key={p.id} data-testid={`payout-${p.id}`} className="p-4 border-b border-white/[0.04] last:border-0">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-display font-bold text-white flex items-center gap-2">
                      {p.model_name}
                      {p.method?.kind === "bank" ? <Bank size={14} weight="fill" className="text-[#7C3AED]" /> : <CurrencyBtc size={14} weight="fill" className="text-[#F59E0B]" />}
                    </p>
                    <p className="text-white/50 text-xs">
                      {new Date(p.created_at).toLocaleString()}
                      {p.tx_ref && <> · tx: <span className="font-mono">{p.tx_ref}</span></>}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono font-black text-white">${p.usd_amount}</p>
                    <p className="text-white/40 text-xs">{p.coins} coins</p>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <div className="text-[11px] text-white/60 font-mono">
                    {p.method?.kind === "bank"
                      ? `${p.method.bank_name} · ${p.method.account_holder} · ${p.method.account_number}`
                      : `${p.method?.crypto_network} · ${p.method?.crypto_address}`}
                  </div>
                  {p.status === "pending" ? (
                    <div className="flex gap-2">
                      <button data-testid={`payout-pay-${p.id}`} onClick={() => markPayoutPaid(p.id)} className="h-8 px-3 rounded-full bg-[#00E676] text-black font-bold text-xs">Mark paid</button>
                      <button data-testid={`payout-reject-${p.id}`} onClick={() => rejectPayout(p.id)} className="h-8 px-3 rounded-full bg-red-600/20 text-red-400 border border-red-500/30 font-bold text-xs">Reject</button>
                    </div>
                  ) : (
                    <span className={`text-[11px] font-bold px-2 py-1 rounded-full ${
                      p.status === "paid" ? "bg-[#00E676]/20 text-[#00E676]" : "bg-red-500/20 text-red-400"
                    }`}>{p.status}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "users" && (
          <div>
            <div className="mb-3 flex items-center gap-2">
              <input
                data-testid="admin-user-search"
                type="text"
                placeholder="Search users by email, name, or country…"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="flex-1 h-10 rounded-full bg-black/40 border border-white/10 text-white px-4 text-sm outline-none focus:border-[#FF2A9D]"
              />
              <span className="text-white/40 text-xs">{filteredUsers.length} / {users.length}</span>
            </div>
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-white/50 text-xs uppercase tracking-widest border-b border-white/10">
                  <th className="text-left py-2">User</th>
                  <th className="text-left">Country · IP</th>
                  <th className="text-right">Coins</th>
                  <th className="text-left">Provider</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => (
                  <tr key={u.id} data-testid={`user-row-${u.id}`} className={`border-b border-white/[0.03] ${u.is_disabled ? "opacity-60" : ""}`}>
                    <td className="py-2">
                      <div>
                        <p className="font-semibold flex items-center gap-1">
                          {u.display_name || u.email}
                          {u.is_disabled && <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-red-600 text-white">DISABLED</span>}
                          {(u.is_proxy || u.is_hosting) && <span title="Datacenter / VPN" className="text-[9px] font-black px-1.5 py-0.5 rounded bg-[#F59E0B] text-black">VPN</span>}
                        </p>
                        <p className="text-white/40 text-xs">{u.email} · {u.role}</p>
                      </div>
                    </td>
                    <td>
                      {u.country_code ? (
                        <div className="flex items-center gap-1">
                          <img src={`https://flagcdn.com/w20/${u.country_code}.png`} alt="" className="w-4 h-3" />
                          <div className="text-white/80 text-xs">
                            <p>{u.country || u.country_code.toUpperCase()}</p>
                            {u.last_ip && (
                              <p className="text-white/40 font-mono text-[10px]">
                                {u.last_ip}
                                {u.asn && <span className="ml-1 text-[#B794F4]">{u.asn}</span>}
                              </p>
                            )}
                          </div>
                        </div>
                      ) : <span className="text-white/30 text-xs">—</span>}
                    </td>
                    <td className="text-right font-mono font-bold text-[#F59E0B]">{u.coins ?? 0}</td>
                    <td className="text-white/60 text-xs">{u.provider || "email"}</td>
                    <td className="text-right">
                      {u.role !== "admin" && (
                        <div className="inline-flex gap-1 flex-wrap justify-end">
                          {u.last_ip && (
                            <button
                              data-testid={`block-ip-${u.id}`}
                              onClick={() => blockUserIP(u)}
                              className="h-8 px-2 rounded-full bg-white/5 border border-white/10 text-white/70 font-bold text-xs inline-flex items-center gap-1"
                              title="Block this user's IP"
                            >🚫 IP</button>
                          )}
                          <button
                            data-testid={`adjust-coins-${u.id}`}
                            onClick={() => adjustCoins(u)}
                            className="h-8 px-2 rounded-full bg-[#F59E0B]/20 text-[#F59E0B] font-bold text-xs inline-flex items-center gap-1"
                            title="Adjust coins"
                          ><Coins size={12} weight="fill" /> ±</button>
                          <button
                            data-testid={`warn-user-${u.id}`}
                            onClick={() => userAction(u, "warn")}
                            className="h-8 px-2 rounded-full bg-[#FF2A9D]/20 text-[#FF2A9D] font-bold text-xs inline-flex items-center gap-1"
                            title="Warn user"
                          ><Warning size={12} weight="bold" /></button>
                          {u.is_disabled ? (
                            <button
                              data-testid={`enable-user-${u.id}`}
                              onClick={() => userAction(u, "enable")}
                              className="h-8 px-2 rounded-full bg-[#00E676]/20 text-[#00E676] font-bold text-xs inline-flex items-center gap-1"
                              title="Enable user"
                            ><Check size={12} weight="bold" /></button>
                          ) : (
                            <button
                              data-testid={`disable-user-${u.id}`}
                              onClick={() => userAction(u, "disable")}
                              className="h-8 px-2 rounded-full bg-white/10 text-white/70 border border-white/20 font-bold text-xs inline-flex items-center gap-1"
                              title="Disable user"
                            ><Prohibit size={12} weight="bold" /></button>
                          )}
                          <button
                            data-testid={`reset-user-${u.id}`}
                            onClick={() => adminResetPassword("user", u.email)}
                            className="h-8 px-2 rounded-full bg-white/10 text-[#00E5FF] border border-[#00E5FF]/30 font-bold text-xs inline-flex items-center gap-1"
                            title="Reset password"
                          >🔑</button>
                          <button
                            data-testid={`delete-user-${u.id}`}
                            onClick={() => userAction(u, "delete")}
                            className="h-8 w-8 grid place-items-center rounded-full bg-red-600/20 text-red-400 border border-red-500/30"
                            title="Delete user"
                          ><Trash size={12} weight="bold" /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>
        )}

        {tab === "ipblocks" && (
          <IPBlocksPanel />
        )}

        {tab === "reports" && (
          <ReportsPanel
            reports={reports}
            onUpdate={updateReport}
            onUserAction={userAction}
            onModelAction={modelAction}
          />
        )}

        {tab === "post-reports" && <PostReportsPanel />}

        {tab === "tickets" && (
          <TicketsPanel
            tickets={tickets}
            active={activeTicket}
            setActive={setActiveTicket}
            onReply={replyTicket}
            onClose={closeTicket}
          />
        )}
      </div>

      <AdminMessageModal
        model={messagingModel}
        onClose={() => setMessagingModel(null)}
        onSend={sendModelMessage}
      />
      <ModelHistoryModal
        model={historyModel}
        onClose={() => setHistoryModel(null)}
        onAdjust={adjustModel}
      />
    </div>
  );
}

function AdminMessageModal({ model, onClose, onSend }) {
  const [text, setText] = useState("");
  const [warning, setWarning] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (model) { setText(""); setWarning(false); } }, [model?.id]);
  if (!model) return null;
  return (
    <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm grid place-items-center px-4">
      <div data-testid="admin-msg-modal" className="w-full max-w-[460px] rounded-3xl bg-[#121217] border border-white/10 p-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <img src={model.photo_url} alt="" className="w-12 h-12 rounded-full object-cover" />
          <div className="flex-1 min-w-0">
            <p className="font-display font-black text-white">Message {model.name}</p>
            <p className="text-white/50 text-xs">{model.login_email || "no login email"}</p>
          </div>
          <button data-testid="admin-msg-close" onClick={onClose} className="w-9 h-9 grid place-items-center rounded-full bg-white/10">
            <X size={16} className="text-white" />
          </button>
        </div>
        <label className="mt-4 flex items-center gap-2 text-white/70 text-sm cursor-pointer">
          <input
            data-testid="admin-msg-warning"
            type="checkbox" checked={warning} onChange={(e) => setWarning(e.target.checked)}
            className="w-4 h-4"
          />
          Send as <span className="text-red-400 font-bold">warning</span>
        </label>
        <textarea
          data-testid="admin-msg-text"
          value={text} onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder="Write your message to the model…"
          className="w-full mt-3 rounded-xl bg-black/40 border border-white/10 text-white p-3 outline-none focus:border-[#FF2A9D]"
        />
        <p className="text-white/40 text-[11px] mt-1">
          Message appears in the model's Notices tab and shows a banner in Messages.
        </p>
        <button
          data-testid="admin-msg-send"
          onClick={async () => {
            if (!text.trim()) return;
            await onSend(model.id, text, warning);
            onClose();
          }}
          className="w-full h-12 mt-4 rounded-full brand-gradient text-white font-bold"
        >Send</button>
      </div>
    </div>
  );
}

function ModelHistoryModal({ model, onClose, onAdjust }) {
  const [data, setData] = useState(null);
  const [warnings, setWarnings] = useState({ warnings: [], notices: [] });
  useEffect(() => {
    if (model) {
      setData(null);
      api.get(`/admin/models/${model.id}/history`).then((r) => setData(r.data)).catch(() => setData({ calls: [], gifts: [], adjustments: [], totals: {} }));
      api.get(`/admin/models/${model.id}/warnings`).then((r) => setWarnings(r.data)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.id]);
  if (!model) return null;
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`; };
  return (
    <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm grid place-items-center px-4 py-8 overflow-y-auto">
      <div data-testid="history-modal" className="w-full max-w-[720px] rounded-3xl bg-[#121217] border border-white/10 p-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <img src={model.photo_url} alt="" className="w-12 h-12 rounded-full object-cover" />
          <div className="flex-1 min-w-0">
            <p className="font-display font-black text-white text-lg">{model.name} · Audit trail</p>
            <p className="text-white/50 text-xs">Full call & gift history for chargeback investigations</p>
          </div>
          <button data-testid="history-modal-close" onClick={onClose} className="w-9 h-9 grid place-items-center rounded-full bg-white/10">
            <X size={16} className="text-white" />
          </button>
        </div>

        {!data ? (
          <p className="text-white/50 text-center py-14">Loading…</p>
        ) : (
          <div className="mt-4 space-y-4 max-h-[70vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-4 gap-2">
              <MiniStat label="Calls" value={data.totals?.calls ?? 0} color="#7C3AED" />
              <MiniStat label="Gifts" value={data.totals?.gifts ?? 0} color="#FF2A9D" />
              <MiniStat label="Call Coins" value={data.totals?.call_coins_billed ?? 0} color="#F59E0B" />
              <MiniStat label="Gift Coins" value={data.totals?.gift_coins ?? 0} color="#00E676" />
            </div>
            {(data.totals?.adjustments_total ?? 0) !== 0 && (
              <div className="rounded-2xl bg-red-500/10 border border-red-500/30 p-3">
                <p className="text-red-300 text-xs font-bold">
                  Net adjustments: <span className="font-mono">{data.totals.adjustments_total.toLocaleString()}</span> coins
                </p>
              </div>
            )}
            <button
              data-testid="history-adjust-btn"
              onClick={() => onAdjust(model)}
              className="w-full h-11 rounded-full bg-red-600 text-white font-black text-sm inline-flex items-center justify-center gap-2"
            >
              <Receipt size={16} weight="bold" /> Add chargeback / adjustment
            </button>
            {data.adjustments?.length > 0 && (
              <div>
                <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold mb-2">Adjustments</p>
                <div className="space-y-1">
                  {data.adjustments.map((a) => (
                    <div key={a.id} className="text-xs bg-black/40 border border-white/5 rounded-xl px-3 py-2 flex items-center justify-between">
                      <div>
                        <span className={`font-mono font-black ${a.delta_coins < 0 ? "text-red-400" : "text-[#00E676]"}`}>
                          {a.delta_coins > 0 ? "+" : ""}{a.delta_coins}
                        </span>
                        <span className="text-white/70 ml-2">{a.reason || a.kind}</span>
                      </div>
                      <span className="text-white/40 text-[10px]">{new Date(a.created_at).toLocaleDateString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {(warnings.warnings.length > 0 || warnings.notices.length > 0) && (
              <div>
                <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold mb-2">
                  Warnings ({warnings.warnings.length + warnings.notices.length})
                </p>
                <div className="rounded-2xl bg-red-500/5 border border-red-500/20 p-2 space-y-1 max-h-40 overflow-y-auto">
                  {[...warnings.notices, ...warnings.warnings].sort((a,b) => (b.created_at || "").localeCompare(a.created_at || "")).map((w, i) => (
                    <div key={w.id || i} data-testid={`warn-history-${w.id || i}`} className="text-xs bg-black/40 rounded-xl px-3 py-2">
                      <p className="text-red-300 flex items-start gap-1">
                        <Warning size={12} weight="fill" className="text-red-400 mt-0.5 shrink-0" />
                        <span className="flex-1">{w.text}</span>
                      </p>
                      <p className="text-white/40 text-[10px] mt-1">{new Date(w.created_at).toLocaleString()}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div>
              <div className="rounded-2xl bg-black/30 border border-white/5 divide-y divide-white/5 max-h-64 overflow-y-auto">
                {data.calls?.length === 0 && <p className="text-white/40 text-xs text-center py-4">No calls yet</p>}
                {data.calls?.map((c) => (
                  <div key={c.id} className="px-3 py-2 flex items-center gap-2 text-xs">
                    <VideoCamera size={14} weight="fill" className="text-[#7C3AED]" />
                    <div className="flex-1 min-w-0">
                      <p className="text-white truncate">{c.user?.display_name || c.user?.email || c.user_id?.slice(0, 8)}</p>
                      <p className="text-white/40 text-[10px]">{new Date(c.started_at || c.created_at).toLocaleString()}</p>
                    </div>
                    <span className="text-white/70">{fmt(c.duration_seconds)}</span>
                    <span className="text-[#F59E0B] font-mono">{c.coins_billed || 0}🪙</span>
                    <span className={`text-[9px] font-black uppercase ${c.status === "ended" ? "text-white/50" : c.status === "declined" ? "text-red-400" : "text-[#00E676]"}`}>{c.status}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <p className="text-white/50 uppercase text-[10px] tracking-widest font-bold mb-2">Recent gifts ({data.gifts?.length ?? 0})</p>
              <div className="rounded-2xl bg-black/30 border border-white/5 divide-y divide-white/5 max-h-64 overflow-y-auto">
                {data.gifts?.length === 0 && <p className="text-white/40 text-xs text-center py-4">No gifts yet</p>}
                {data.gifts?.map((g) => (
                  <div key={g.id} className="px-3 py-2 flex items-center gap-2 text-xs">
                    <span className="text-lg">{g.emoji || "🎁"}</span>
                    <span className="text-white flex-1 truncate">{g.name} <span className="text-white/50">from {g.user?.display_name || g.user?.email || g.user_id?.slice(0, 8)}</span></span>
                    <span className="text-[#F59E0B] font-mono">{g.coins}🪙</span>
                    <span className="text-white/40 text-[10px]">{new Date(g.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function MiniStat({ label, value, color }) {
  return (
    <div className="rounded-xl bg-black/40 border border-white/5 p-2 text-center">
      <p className="text-[9px] text-white/50 uppercase tracking-widest font-bold">{label}</p>
      <p className="font-mono font-black text-lg mt-1" style={{ color }}>{typeof value === "number" ? value.toLocaleString() : value}</p>
    </div>
  );
}


function ReportsPanel({ reports, onUpdate, onUserAction, onModelAction }) {
  const [filter, setFilter] = useState("open");
  const filtered = reports.filter((r) => filter === "all" || r.status === filter);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {["open", "reviewed", "dismissed", "actioned", "all"].map((f) => (
          <button
            key={f}
            data-testid={`report-filter-${f}`}
            onClick={() => setFilter(f)}
            className={`h-8 px-3 rounded-full text-xs font-bold capitalize ${
              filter === f ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"
            }`}
          >{f}</button>
        ))}
      </div>
      {filtered.length === 0 && (
        <div className="text-center py-14 text-white/50">
          <Flag size={48} weight="duotone" className="mx-auto text-white/20" />
          <p className="mt-3">No {filter === "all" ? "" : filter} reports.</p>
        </div>
      )}
      {filtered.map((r) => (
        <div key={r.id} data-testid={`report-${r.id}`} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-display font-bold text-white flex items-center gap-2 flex-wrap">
                <Flag size={14} weight="fill" className="text-[#F59E0B]" />
                {r.reporter_role === "model" ? "Model" : "User"}{" "}
                <span className="text-white/60 font-normal">reported</span>{" "}
                {r.target_kind}: <span className="text-[#FF2A9D]">{r.target_name}</span>
                {r.target?.is_disabled && <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-red-600 text-white">DISABLED</span>}
              </p>
              <p className="text-white/50 text-xs mt-1">
                Reported by <span className="text-white/80">{r.reporter_name || r.reporter_email}</span> · {new Date(r.created_at).toLocaleString()}
              </p>
              <p className="mt-2 text-white/90 text-sm"><span className="text-white/50">Reason:</span> {r.reason}</p>
              {r.details && (
                <p className="mt-1 text-white/70 text-xs whitespace-pre-wrap">{r.details}</p>
              )}
            </div>
            <span className={`text-[10px] font-bold px-2 py-1 rounded-full ${
              r.status === "open" ? "bg-[#F59E0B]/20 text-[#F59E0B]"
              : r.status === "actioned" ? "bg-red-500/20 text-red-400"
              : r.status === "dismissed" ? "bg-white/10 text-white/50"
              : "bg-[#00E676]/20 text-[#00E676]"
            }`}>{r.status}</span>
          </div>
          <div className="mt-3 pt-3 border-t border-white/5 flex flex-wrap gap-2">
            {r.target && !r.target.is_disabled && (
              <button
                data-testid={`report-disable-${r.id}`}
                onClick={async () => {
                  if (r.target_kind === "model") await onModelAction(r.target, "disable");
                  else await onUserAction(r.target, "disable");
                  await onUpdate(r.id, "actioned");
                }}
                className="h-8 px-3 rounded-full bg-red-600 text-white font-bold text-xs inline-flex items-center gap-1"
              ><Prohibit size={12} weight="bold" /> Disable</button>
            )}
            {r.target?.is_disabled && (
              <button
                data-testid={`report-enable-${r.id}`}
                onClick={async () => {
                  if (r.target_kind === "model") await onModelAction(r.target, "enable");
                  else await onUserAction(r.target, "enable");
                  await onUpdate(r.id, "reviewed");
                }}
                className="h-8 px-3 rounded-full bg-[#00E676] text-black font-bold text-xs inline-flex items-center gap-1"
              ><Check size={12} weight="bold" /> Re-enable</button>
            )}
            {r.target && (
              <button
                data-testid={`report-warn-${r.id}`}
                onClick={async () => {
                  if (r.target_kind === "model") await onModelAction(r.target, "warn");
                  else await onUserAction(r.target, "warn");
                  await onUpdate(r.id, "actioned");
                }}
                className="h-8 px-3 rounded-full bg-[#FF2A9D] text-white font-bold text-xs inline-flex items-center gap-1"
              ><Warning size={12} weight="bold" /> Warn</button>
            )}
            {r.target && (
              <button
                data-testid={`report-delete-${r.id}`}
                onClick={async () => {
                  if (r.target_kind === "model") await onModelAction(r.target, "delete");
                  else await onUserAction(r.target, "delete");
                  await onUpdate(r.id, "actioned");
                }}
                className="h-8 px-3 rounded-full bg-red-800 text-white font-bold text-xs inline-flex items-center gap-1"
              ><Trash size={12} weight="bold" /> Delete</button>
            )}
            {r.status === "open" && (
              <button
                data-testid={`report-dismiss-${r.id}`}
                onClick={() => onUpdate(r.id, "dismissed")}
                className="h-8 px-3 rounded-full bg-white/10 text-white/70 border border-white/20 font-bold text-xs"
              >Dismiss</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function TicketsPanel({ tickets, active, setActive, onReply, onClose }) {
  const [reply, setReply] = useState("");
  if (active) {
    return (
      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5">
        <div className="flex items-center gap-3 mb-4">
          <button data-testid="admin-ticket-back" onClick={() => setActive(null)} className="text-white/60 hover:text-white text-xs">← Back to list</button>
          <div className="flex-1 text-right">
            <button
              data-testid="admin-ticket-resolve"
              onClick={() => { onClose(active.id); setActive(null); }}
              className="h-8 px-3 rounded-full bg-[#00E676] text-black font-bold text-xs"
            >Mark resolved</button>
          </div>
        </div>
        <div className="border-b border-white/10 pb-3 mb-3">
          <p className="font-display font-bold text-white text-lg">{active.subject}</p>
          <p className="text-white/50 text-xs">{active.user_email} · {active.category} · {active.status}</p>
        </div>
        <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
          {active.messages.map((m) => (
            <div key={m.id} className={`flex ${m.sender === "admin" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[75%] px-4 py-2 rounded-2xl ${
                m.sender === "admin"
                  ? "bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED] text-white"
                  : "bg-black/40 border border-white/10 text-white"
              }`}>
                <p className="text-[10px] font-bold uppercase mb-1 opacity-70">{m.sender === "admin" ? "Support" : m.sender_name}</p>
                <p className="text-sm whitespace-pre-wrap">{m.text}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex gap-2">
          <input
            data-testid="admin-ticket-reply"
            value={reply} onChange={(e) => setReply(e.target.value)}
            placeholder="Reply to user…"
            className="flex-1 h-11 bg-black/40 border border-white/10 rounded-full px-4 text-white outline-none focus:border-[#FF2A9D]"
          />
          <button
            data-testid="admin-ticket-send"
            onClick={() => { if (reply.trim()) { onReply(active.id, reply); setReply(""); } }}
            className="w-11 h-11 rounded-full brand-gradient grid place-items-center"
          ><PaperPlaneRight size={18} weight="fill" className="text-white" /></button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {tickets.length === 0 && (
        <div className="text-center py-14 text-white/50">
          <Ticket size={48} weight="duotone" className="mx-auto text-white/20" />
          <p className="mt-3">No support tickets.</p>
        </div>
      )}
      {tickets.map((t) => (
        <button
          key={t.id}
          data-testid={`admin-ticket-${t.id}`}
          onClick={() => setActive(t)}
          className="w-full text-left rounded-2xl bg-[#121217] border border-white/[0.06] p-4 hover:border-white/20"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="font-bold text-white">{t.subject}</p>
              <p className="text-white/50 text-xs">{t.user_email} · {t.category}</p>
            </div>
            <span className={`text-[10px] font-bold px-2 py-1 rounded-full ${
              t.status === "open" ? "bg-[#F59E0B]/20 text-[#F59E0B]"
              : t.status === "pending_user" ? "bg-[#7C3AED]/20 text-[#B794F4]"
              : t.status === "resolved" ? "bg-[#00E676]/20 text-[#00E676]"
              : "bg-white/10 text-white/50"
            }`}>{t.status}</span>
          </div>
          <p className="text-white/60 text-xs mt-2 line-clamp-1">
            {t.messages[t.messages.length - 1]?.text}
          </p>
        </button>
      ))}
    </div>
  );
}


function IPBlocksPanel() {
  const [blocks, setBlocks] = useState([]);
  const [kind, setKind] = useState("ip");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [lookupIP, setLookupIP] = useState("");
  const [lookupData, setLookupData] = useState(null);

  const load = () => api.get("/admin/ip_blocks").then((r) => setBlocks(r.data)).catch(() => {});
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!value.trim()) return;
    try {
      await api.post("/admin/ip_blocks", { kind, value, reason });
      toast.success(`Blocked ${kind}: ${value}`);
      setValue(""); setReason("");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    }
  };

  const remove = async (id) => {
    if (!window.confirm("Remove this block?")) return;
    await api.delete(`/admin/ip_blocks/${id}`);
    load();
  };

  const lookup = async () => {
    if (!lookupIP.trim()) return;
    try {
      const { data } = await api.get(`/admin/ip_lookup?ip=${encodeURIComponent(lookupIP.trim())}`);
      setLookupData(data);
    } catch (e) {
      toast.error("Lookup failed");
    }
  };

  const placeholder = kind === "ip" ? "1.2.3.4" : kind === "subnet" ? "1.2.3.0/24" : "AS15169";

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
        <p className="font-display font-bold text-white mb-2 flex items-center gap-2">🛡️ Blacklist a new IP / subnet / ASN</p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            data-testid="ipblock-kind"
            value={kind} onChange={(e) => setKind(e.target.value)}
            className="h-10 rounded-full bg-black/40 border border-white/10 text-white text-sm px-3"
          >
            <option value="ip">IP</option>
            <option value="subnet">Subnet /24</option>
            <option value="asn">ASN (VPN/hosting)</option>
          </select>
          <input
            data-testid="ipblock-value"
            value={value} onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="flex-1 min-w-[180px] h-10 rounded-full bg-black/40 border border-white/10 text-white text-sm px-3 outline-none focus:border-[#FF2A9D]"
          />
          <input
            data-testid="ipblock-reason"
            value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (audit)"
            className="flex-1 min-w-[180px] h-10 rounded-full bg-black/40 border border-white/10 text-white text-sm px-3"
          />
          <button
            data-testid="ipblock-add"
            onClick={add}
            className="h-10 px-4 rounded-full bg-red-600 text-white font-bold text-sm"
          >Block</button>
        </div>
        <p className="text-white/40 text-[11px] mt-2">
          IP blocks return HTTP 403 on future logins from that IP / subnet / ASN.
        </p>
      </div>

      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
        <p className="font-display font-bold text-white mb-2">🔍 IP Lookup</p>
        <div className="flex items-center gap-2">
          <input
            data-testid="iplookup-input"
            value={lookupIP} onChange={(e) => setLookupIP(e.target.value)}
            placeholder="8.8.8.8"
            onKeyDown={(e) => e.key === "Enter" && lookup()}
            className="flex-1 h-10 rounded-full bg-black/40 border border-white/10 text-white text-sm px-3"
          />
          <button data-testid="iplookup-btn" onClick={lookup} className="h-10 px-4 rounded-full bg-white text-black font-bold text-sm">Lookup</button>
        </div>
        {lookupData && (
          <div className="mt-3 rounded-xl bg-black/40 border border-white/5 p-3 text-xs text-white/80 space-y-1">
            <p><span className="text-white/40">IP:</span> <span className="font-mono">{lookupData.ip}</span></p>
            <p><span className="text-white/40">Country:</span> {lookupData.country || "—"} · {lookupData.city || "—"}</p>
            <p><span className="text-white/40">ASN:</span> <span className="font-mono text-[#B794F4]">{lookupData.asn || "—"}</span> · {lookupData.isp || "—"}</p>
            <p>
              {lookupData.hosting && <span className="text-[#F59E0B] font-bold mr-2">🏭 HOSTING</span>}
              {lookupData.proxy && <span className="text-red-400 font-bold mr-2">🕵️ PROXY/VPN</span>}
              {lookupData.is_blocked && <span className="text-red-500 font-bold">🚫 BLOCKED</span>}
            </p>
          </div>
        )}
      </div>

      <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
        <p className="font-display font-bold text-white mb-2">Active blacklist ({blocks.length})</p>
        {blocks.length === 0 ? (
          <p className="text-white/40 text-center py-6 text-sm">No entries yet.</p>
        ) : (
          <div className="space-y-1">
            {blocks.map((b) => (
              <div key={b.id} data-testid={`ipblock-${b.id}`} className="flex items-center gap-3 bg-black/40 border border-white/5 rounded-xl px-3 py-2 text-sm">
                <span className={`w-14 shrink-0 text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded text-center ${
                  b.kind === "ip" ? "bg-red-500/25 text-red-300"
                  : b.kind === "subnet" ? "bg-[#F59E0B]/25 text-[#F59E0B]"
                  : "bg-[#7C3AED]/25 text-[#B794F4]"
                }`}>{b.kind}</span>
                <span className="font-mono text-white flex-1 min-w-0 truncate">{b.value}</span>
                <span className="text-white/50 text-xs truncate max-w-[140px]">{b.reason}</span>
                <button
                  data-testid={`ipblock-remove-${b.id}`}
                  onClick={() => remove(b.id)}
                  className="w-7 h-7 grid place-items-center rounded-full bg-white/10 hover:bg-white/20"
                >
                  <Trash size={12} className="text-white/70" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ icon: Icon, label, value, tid }) {
  return (
    <div data-testid={tid} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
      <div className="flex items-center gap-2 text-white/50 text-xs uppercase tracking-widest">
        <Icon size={16} weight="duotone" /> {label}
      </div>
      <p className="font-mono font-black text-3xl mt-1">{value}</p>
    </div>
  );
}

function PostReportsPanel() {
  const [reports, setReports] = useState([]);
  const [statusFilter, setStatusFilter] = useState("open");
  const load = React.useCallback(async () => {
    try {
      const { data } = await api.get(`/admin/post_reports?status=${statusFilter}`);
      setReports(data || []);
    } catch { setReports([]); }
  }, [statusFilter]);
  useEffect(() => { load(); }, [load]);

  const resolve = async (r, del) => {
    const label = del ? "delete this post AND resolve" : "resolve";
    if (!window.confirm(`Are you sure you want to ${label}?`)) return;
    try {
      await api.post(`/admin/post_reports/${r.id}/resolve?delete_post=${del}`);
      toast.success(del ? "Post deleted" : "Marked resolved");
      load();
    } catch { toast.error("Failed"); }
  };

  return (
    <div data-testid="post-reports-panel" className="space-y-3">
      <div className="flex gap-2">
        {["open", "resolved"].map((s) => (
          <button
            key={s}
            data-testid={`post-report-filter-${s}`}
            onClick={() => setStatusFilter(s)}
            className={`h-9 px-4 rounded-full text-xs font-black ${statusFilter === s ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"}`}
          >{s}</button>
        ))}
      </div>
      {reports.length === 0 ? (
        <p className="text-white/50 text-sm py-8 text-center">No {statusFilter} post reports.</p>
      ) : reports.map((r) => (
        <div key={r.id} data-testid={`post-report-${r.id}`} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 flex gap-4">
          {r.post ? (
            r.post.media_type === "video" ? (
              <video src={r.post.media_url} className="w-24 h-24 rounded-xl object-cover bg-black" muted />
            ) : (
              <img src={r.post.media_url} alt="" className="w-24 h-24 rounded-xl object-cover bg-black" />
            )
          ) : <div className="w-24 h-24 rounded-xl bg-red-500/10 grid place-items-center text-red-400 text-[10px]">DELETED</div>}
          <div className="flex-1 min-w-0">
            <p className="text-white/40 text-[10px] uppercase font-black">{new Date(r.created_at).toLocaleString()}</p>
            <p className="text-white font-black text-sm">
              {r.model?.name || "Unknown model"} · reported by <span className="text-white/80">{r.reporter?.display_name || r.reporter?.email || "anon"}</span>
            </p>
            <p className="text-white/80 text-sm mt-1">"{r.reason}"</p>
            {r.post?.caption && <p className="text-white/40 text-xs mt-1">Caption: {r.post.caption}</p>}
            {!r.resolved && (
              <div className="mt-3 flex gap-2">
                <button data-testid={`post-report-resolve-${r.id}`} onClick={() => resolve(r, false)} className="h-8 px-3 rounded-full bg-white/10 border border-white/20 text-white text-xs font-black">Mark resolved</button>
                <button data-testid={`post-report-delete-${r.id}`} onClick={() => resolve(r, true)} className="h-8 px-3 rounded-full bg-red-600/20 border border-red-500/40 text-red-400 text-xs font-black">Delete post</button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

// Admin — Reset password for user or model.
// Called from the Users table row menu (added to header actions).
async function adminResetPassword(role, email) {
  const newPw = window.prompt(`Set a new password for this ${role}:\n${email}`);
  if (!newPw || newPw.length < 6) { toast.error("Password must be ≥ 6 chars"); return; }
  try {
    await api.post("/admin/reset_password", { email, role, new_password: newPw });
    toast.success(`Password updated for ${email}`);
  } catch (e) { toast.error(e?.response?.data?.detail || "Reset failed"); }
}

