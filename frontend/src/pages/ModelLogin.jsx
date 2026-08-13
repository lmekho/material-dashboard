import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Star, Broadcast } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";

export default function ModelLogin() {
  const nav = useNavigate();
  const { setSession, user, loading: authLoading } = useAuth();
  const { setLang } = useT();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  // If a model is already signed in (e.g. Android back navigated here), skip
  // straight back into the dashboard instead of showing the login form.
  useEffect(() => {
    if (authLoading) return;
    if (user?.role === "model") {
      nav(user.kyc_status !== "approved" ? "/model/onboarding" : "/model/dashboard", { replace: true });
    }
  }, [authLoading, user, nav]);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { data } = await api.post("/model/auth/login", { email, password });
      const modelUser = { ...data.model, role: "model" };
      setSession(data.token, modelUser);
      // Sync UI language to what the model saved server-side, so switching
      // languages via LanguagePicker persists across sessions.
      if (data.model.language) setLang(data.model.language);
      if (data.model.kyc_status !== "approved") {
        nav("/model/onboarding", { replace: true });
      } else {
        nav("/model/dashboard", { replace: true });
      }
    } catch (err) {
      const msg =
        err?.response?.data?.detail
          ? String(err.response.data.detail)
          : err?.response
          ? `Login failed (HTTP ${err.response.status}). Please retry.`
          : "Network error — the server didn't respond. If our site is blocked in your region, try a VPN.";
      toast.error(msg, { duration: 6000 });
    } finally { setLoading(false); }
  };

  return (
    <div className="mobile-shell flex flex-col items-center pt-10 px-6 pb-16">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="text-center mb-8"
      >
        <div className="inline-flex items-center gap-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#FF2A9D] to-[#F59E0B] grid place-items-center shadow-xl">
            <Star size={26} weight="fill" className="text-white" />
          </div>
          <h1 className="font-display text-4xl font-black text-white tracking-tighter">
            Model<span className="text-brand-gradient"> Studio</span>
          </h1>
        </div>
        <p className="text-white/60 text-sm mt-3">Sign in to your creator dashboard</p>
      </motion.div>

      <form onSubmit={submit} className="w-full space-y-3">
        <Input
          data-testid="model-login-email"
          type="email" required autoComplete="email"
          placeholder="Your creator email"
          value={email} onChange={(e) => setEmail(e.target.value)}
          className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
        />
        <Input
          data-testid="model-login-password"
          type="password" required
          placeholder="Password"
          value={password} onChange={(e) => setPassword(e.target.value)}
          className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
        />
        <Button
          data-testid="model-login-submit"
          type="submit" disabled={loading}
          className="w-full h-12 rounded-full brand-gradient text-white font-bold shadow-lg"
        >
          <Broadcast size={20} weight="fill" className="mr-2" />
          Enter Model Studio
        </Button>
      </form>

      <button
        data-testid="model-forgot-password"
        onClick={() => nav("/forgot-password?role=model")}
        className="mt-3 text-white/70 hover:text-white text-xs underline"
      >Forgot password?</button>

      <button
        onClick={() => nav("/login")}
        className="mt-4 text-white/40 text-xs hover:text-white/70"
      >
        ← Back to main login
      </button>
    </div>
  );
}
