import React, { useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { LockKey, CheckCircle, Warning } from "@phosphor-icons/react";

export default function ResetPassword() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const role = params.get("role") === "model" ? "model" : "user";
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (pw.length < 6) return toast.error("Password must be at least 6 characters");
    if (pw !== pw2) return toast.error("Passwords don't match");
    setBusy(true);
    try {
      await api.post("/auth/reset", { token, new_password: pw });
      setDone(true);
      setTimeout(() => nav(role === "model" ? "/model/login" : "/login"), 1500);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Reset failed");
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#0b0b12] px-4">
        <div className="w-full max-w-md bg-[#121217] border border-white/[0.06] rounded-3xl p-6 text-center">
          <Warning size={32} weight="duotone" className="text-yellow-400 mx-auto" />
          <h1 className="font-display text-2xl font-black text-white mt-2">Missing reset token</h1>
          <p className="text-white/60 text-sm mt-2">Please use the link from the email we sent you.</p>
          <Link
            to="/forgot-password"
            className="inline-block mt-4 h-11 px-6 leading-[44px] rounded-full brand-gradient text-white font-bold text-sm"
          >Request a new link</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid place-items-center bg-[#0b0b12] px-4">
      <div className="w-full max-w-md bg-[#121217] border border-white/[0.06] rounded-3xl p-6">
        {!done ? (
          <>
            <h1 className="font-display text-3xl font-black text-white">Set a new password</h1>
            <p className="text-white/60 text-sm mt-2">Pick something you'll remember — at least 6 characters.</p>
            <form onSubmit={submit} className="mt-6 space-y-3">
              <label className="block">
                <span className="text-white/60 text-xs">New password</span>
                <div className="mt-1 flex items-center gap-2 bg-black/40 border border-white/15 rounded-2xl px-3 h-12 focus-within:border-[#FF2A9D]">
                  <LockKey size={16} weight="duotone" className="text-white/50" />
                  <input
                    data-testid="reset-new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={pw}
                    onChange={(e) => setPw(e.target.value)}
                    minLength={6}
                    className="flex-1 bg-transparent outline-none text-white"
                  />
                </div>
              </label>
              <label className="block">
                <span className="text-white/60 text-xs">Confirm new password</span>
                <div className="mt-1 flex items-center gap-2 bg-black/40 border border-white/15 rounded-2xl px-3 h-12 focus-within:border-[#FF2A9D]">
                  <LockKey size={16} weight="duotone" className="text-white/50" />
                  <input
                    data-testid="reset-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={pw2}
                    onChange={(e) => setPw2(e.target.value)}
                    className="flex-1 bg-transparent outline-none text-white"
                  />
                </div>
              </label>
              <button
                data-testid="reset-submit"
                disabled={busy}
                className="w-full h-12 rounded-full brand-gradient text-white font-black disabled:opacity-60"
              >{busy ? "Saving…" : "Save new password"}</button>
            </form>
          </>
        ) : (
          <div className="text-center py-4">
            <div className="w-14 h-14 rounded-full bg-[#00E676]/15 grid place-items-center mx-auto">
              <CheckCircle size={28} weight="duotone" className="text-[#00E676]" />
            </div>
            <h1 className="font-display text-2xl font-black text-white mt-3">Password updated</h1>
            <p data-testid="reset-done-msg" className="text-white/60 text-sm mt-2">Redirecting you to sign in…</p>
          </div>
        )}
      </div>
    </div>
  );
}
