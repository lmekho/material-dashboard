import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Envelope, ArrowLeft, CheckCircle } from "@phosphor-icons/react";

export default function ForgotPassword() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const role = params.get("role") === "model" ? "model" : "user";
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    try {
      await api.post("/auth/forgot", { email: email.trim().toLowerCase(), role });
      setSent(true);
    } catch (err) {
      // Backend always returns 200 to prevent enumeration, but just in case
      toast.error(err.response?.data?.detail || "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen grid place-items-center bg-[#0b0b12] px-4">
      <div className="w-full max-w-md bg-[#121217] border border-white/[0.06] rounded-3xl p-6">
        <button
          data-testid="forgot-back"
          onClick={() => nav(role === "model" ? "/model/login" : "/login")}
          className="inline-flex items-center gap-1.5 text-white/60 text-sm mb-4"
        >
          <ArrowLeft size={14} weight="bold" /> Back to sign in
        </button>

        {!sent ? (
          <>
            <h1 className="font-display text-3xl font-black text-white">Forgot password?</h1>
            <p className="text-white/60 text-sm mt-2">
              Enter the email you used to sign up as a <b>{role === "model" ? "model" : "user"}</b> and we'll send you a link to choose a new one.
            </p>

            <form onSubmit={submit} className="mt-6 space-y-3">
              <label className="block">
                <span className="text-white/60 text-xs">Email</span>
                <div className="mt-1 flex items-center gap-2 bg-black/40 border border-white/15 rounded-2xl px-3 h-12 focus-within:border-[#FF2A9D]">
                  <Envelope size={16} weight="duotone" className="text-white/50" />
                  <input
                    data-testid="forgot-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@email.com"
                    className="flex-1 bg-transparent outline-none text-white placeholder:text-white/30"
                  />
                </div>
              </label>
              <button
                data-testid="forgot-submit"
                disabled={busy}
                className="w-full h-12 rounded-full brand-gradient text-white font-black disabled:opacity-60"
              >{busy ? "Sending…" : "Send reset link"}</button>
            </form>
          </>
        ) : (
          <div className="text-center py-4">
            <div className="w-14 h-14 rounded-full bg-[#00E676]/15 grid place-items-center mx-auto">
              <CheckCircle size={28} weight="duotone" className="text-[#00E676]" />
            </div>
            <h1 className="font-display text-2xl font-black text-white mt-3">Check your inbox</h1>
            <p data-testid="forgot-sent-msg" className="text-white/60 text-sm mt-2 leading-relaxed">
              If an account exists for <b>{email}</b>, we've just sent a reset link. It expires in 2 hours.
            </p>
            <p className="text-white/40 text-[11px] mt-3">
              Didn't get it? Check spam, or try again in a minute.
            </p>
            <Link
              to={role === "model" ? "/model/login" : "/login"}
              className="inline-block mt-5 h-11 px-6 leading-[44px] rounded-full bg-white/10 text-white font-bold text-sm"
            >Back to sign in</Link>
          </div>
        )}
      </div>
    </div>
  );
}
