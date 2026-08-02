import React, { useEffect, useState } from "react";
import { api, API } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  Trash, Plus, Users, VideoCamera, Coins, SignOut, ShieldCheck, ShieldWarning,
  Bank, CurrencyBtc, Check, X, Ticket, PaperPlaneRight, PencilSimple, Flag,
  Prohibit, Warning, ChatCircleDots,
} from "@phosphor-icons/react";

export default function AdminPanel() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [stats, setStats] = useState(null);
  const [models, setModels] = useState([]);
  const [users, setUsers] = useState([]);
  const [kycQueue, setKycQueue] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [activeTicket, setActiveTicket] = useState(null);
  const [reports, setReports] = useState([]);
  const [messagingModel, setMessagingModel] = useState(null);
  const [tab, setTab] = useState("models");
  const [modelSearch, setModelSearch] = useState("");
  const [form, setForm] = useState({
    name: "", country: "", country_code: "us", bio: "", photo_url: "",
    private_price_per_min: 240, languages: "English",
    login_email: "", login_password: "",
  });

  const loadAll = async () => {
    const [s, m, u, k, p, t, r] = await Promise.all([
      api.get("/admin/stats"),
      api.get("/models?include_offline=true"),
      api.get("/admin/users"),
      api.get("/admin/kyc/queue"),
      api.get("/admin/payouts"),
      api.get("/admin/tickets"),
      api.get("/admin/reports"),
    ]);
    setStats(s.data);
    setModels(m.data);
    setUsers(u.data);
    setKycQueue(k.data);
    setPayouts(p.data);
    setTickets(t.data);
    setReports(r.data);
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
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {stats && (
            <>
              <StatCard icon={Users} label="Users" value={stats.users} tid="stat-users" />
              <StatCard icon={VideoCamera} label="Models" value={stats.models} tid="stat-models" />
              <StatCard icon={VideoCamera} label="Calls" value={stats.calls} tid="stat-calls" />
              <StatCard icon={Coins} label="Coins Billed" value={stats.coins_billed_total} tid="stat-coins" />
            </>
          )}
        </div>

        <div className="flex gap-2 mb-4 overflow-x-auto">
          {[
            ["models", "Models"],
            ["kyc", `KYC${kycQueue.length ? ` (${kycQueue.length})` : ""}`],
            ["payouts", `Payouts${payouts.filter((p) => p.status === "pending").length ? ` (${payouts.filter((p) => p.status === "pending").length})` : ""}`],
            ["reports", `Reports${reports.filter((r) => r.status === "open").length ? ` (${reports.filter((r) => r.status === "open").length})` : ""}`],
            ["tickets", `Tickets${tickets.filter((t) => t.status !== "resolved" && t.status !== "closed").length ? ` (${tickets.filter((t) => t.status !== "resolved" && t.status !== "closed").length})` : ""}`],
            ["users", "Users"],
          ].map(([t, label]) => (
            <button
              key={t} data-testid={`admin-tab-${t}`}
              onClick={() => setTab(t)}
              className={`px-4 h-10 rounded-full font-bold text-sm shrink-0 ${tab === t ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"}`}
            >{label}</button>
          ))}
        </div>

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
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {models
                .filter((m) => !modelSearch.trim() || m.name.toLowerCase().includes(modelSearch.toLowerCase()))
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
                    <div className="mt-2 grid grid-cols-2 gap-1">
                      <button
                        data-testid={`msg-model-${m.id}`}
                        onClick={() => setMessagingModel(m)}
                        className="h-8 rounded-full bg-[#7C3AED]/20 border border-[#7C3AED]/40 text-[#B794F4] text-[10px] font-bold flex items-center justify-center gap-1"
                      ><ChatCircleDots size={12} weight="fill" /> Message</button>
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
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-white/50 text-xs uppercase tracking-widest border-b border-white/10">
                  <th className="text-left py-2">User</th>
                  <th className="text-left">Country</th>
                  <th className="text-right">Coins</th>
                  <th className="text-left">Provider</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} data-testid={`user-row-${u.id}`} className={`border-b border-white/[0.03] ${u.is_disabled ? "opacity-60" : ""}`}>
                    <td className="py-2">
                      <div>
                        <p className="font-semibold flex items-center gap-1">
                          {u.display_name || u.email}
                          {u.is_disabled && <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-red-600 text-white">DISABLED</span>}
                        </p>
                        <p className="text-white/40 text-xs">{u.email} · {u.role}</p>
                      </div>
                    </td>
                    <td>
                      {u.country_code ? (
                        <div className="flex items-center gap-1">
                          <img src={`https://flagcdn.com/w20/${u.country_code}.png`} alt="" className="w-4 h-3" />
                          <span className="text-white/80 text-xs">{u.country || u.country_code.toUpperCase()}</span>
                        </div>
                      ) : <span className="text-white/30 text-xs">—</span>}
                    </td>
                    <td className="text-right font-mono font-bold text-[#F59E0B]">{u.coins ?? 0}</td>
                    <td className="text-white/60 text-xs">{u.provider || "email"}</td>
                    <td className="text-right">
                      {u.role !== "admin" && (
                        <div className="inline-flex gap-1 flex-wrap justify-end">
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
        )}

        {tab === "reports" && (
          <ReportsPanel
            reports={reports}
            onUpdate={updateReport}
            onUserAction={userAction}
            onModelAction={modelAction}
          />
        )}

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
    </div>
  );
}

function AdminMessageModal({ model, onClose, onSend }) {
  const [text, setText] = useState("");
  const [warning, setWarning] = useState(false);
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
