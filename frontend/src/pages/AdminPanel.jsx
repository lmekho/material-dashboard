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
  Bank, CurrencyBtc, Check, X,
} from "@phosphor-icons/react";

export default function AdminPanel() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [stats, setStats] = useState(null);
  const [models, setModels] = useState([]);
  const [users, setUsers] = useState([]);
  const [kycQueue, setKycQueue] = useState([]);
  const [payouts, setPayouts] = useState([]);
  const [tab, setTab] = useState("models");
  const [form, setForm] = useState({
    name: "", country: "", country_code: "us", bio: "", photo_url: "",
    private_price_per_min: 240, languages: "English",
    login_email: "", login_password: "",
  });

  const loadAll = async () => {
    const [s, m, u, k, p] = await Promise.all([
      api.get("/admin/stats"),
      api.get("/models"),
      api.get("/admin/users"),
      api.get("/admin/kyc/queue"),
      api.get("/admin/payouts"),
    ]);
    setStats(s.data);
    setModels(m.data);
    setUsers(u.data);
    setKycQueue(k.data);
    setPayouts(p.data);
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
      const { data } = await api.get("/models"); setModels(data);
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

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {models.map((m) => (
                <div key={m.id} className="rounded-2xl overflow-hidden bg-[#121217] border border-white/[0.06]">
                  <img src={m.photo_url} className="w-full aspect-square object-cover" alt="" />
                  <div className="p-3">
                    <p className="font-bold flex items-center gap-1">
                      {m.name}
                      {m.kyc_status === "approved" && <ShieldCheck size={14} weight="fill" className="text-[#00E676]" />}
                      {m.kyc_status === "pending" && <ShieldWarning size={14} weight="fill" className="text-[#F59E0B]" />}
                    </p>
                    <p className="text-white/50 text-xs">{m.country} · {m.total_earnings_coins || 0} 🪙</p>
                    <button
                      data-testid={`del-model-${m.id}`}
                      onClick={() => deleteModel(m.id)}
                      className="mt-2 w-full h-8 rounded-full bg-red-600/20 border border-red-500/30 text-red-400 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <Trash size={14} /> Delete
                    </button>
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
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-white/50 text-xs uppercase tracking-widest border-b border-white/10">
                  <th className="text-left py-2">Email</th>
                  <th className="text-left">Role</th>
                  <th className="text-right">Coins</th>
                  <th className="text-left">Provider</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-white/[0.03]">
                    <td className="py-2">{u.email}</td>
                    <td>{u.role}</td>
                    <td className="text-right font-mono font-bold text-[#F59E0B]">{u.coins ?? 0}</td>
                    <td>{u.provider || "email"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
