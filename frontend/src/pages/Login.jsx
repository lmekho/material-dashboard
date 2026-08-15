import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { GoogleLogo, Envelope, DeviceMobile } from "@phosphor-icons/react";
import { GoogleLogin } from "@react-oauth/google";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";

export default function Login() {
  const nav = useNavigate();
  const { setSession, user, loading: authLoading } = useAuth();
  const { setLang } = useT();
  const [mode, setMode] = useState("login"); // login|register
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);

  // If an already-signed-in user (or model / admin) lands here (Android back
  // navigating over the login screen), skip straight to their home.
  useEffect(() => {
    if (authLoading || !user) return;
    if (user.role === "admin") nav("/admin", { replace: true });
    else if (user.role === "model") nav(user.kyc_status !== "approved" ? "/model/onboarding" : "/model/dashboard", { replace: true });
    else nav("/app/discover", { replace: true });
  }, [authLoading, user, nav]);

  const handleEmail = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/auth/login" : "/auth/register";
      const payload = mode === "login" ? { email, password } : { email, password, display_name: name };
      const { data } = await api.post(endpoint, payload);
      setSession(data.token, data.user);
      if (data.user?.language) setLang(data.user.language);
      nav("/app/discover", { replace: true });
    } catch (err) {
      toast.error(explainAuthError(err), { duration: 6000 });
    } finally { setLoading(false); }
  };

  const explainAuthError = (err) => {
    const detail = err?.response?.data?.detail;
    if (detail) {
      // Pydantic returns arrays of {msg,loc,...}; String(array) would give
      // "[object Object]". Extract readable messages instead.
      if (typeof detail === "string") return detail;
      if (Array.isArray(detail)) return detail.map((d) => d?.msg || JSON.stringify(d)).join("; ");
      if (typeof detail === "object") return detail.msg || JSON.stringify(detail);
    }
    if (err?.response) return `Login failed (HTTP ${err.response.status}). Try again in a minute.`;
    if (err?.message?.match(/network|timeout|cors/i)) return `Network error — check your connection. If Google or our servers are blocked in your country, try email login instead.`;
    return "Network error — the server didn't respond. Please retry or use email login.";
  };

  const handleGoogle = async (credentialResponse) => {
    // Native Google Identity Services callback — receives a signed id_token
    // (JWT) from Google. Backend verifies the signature via GOOGLE_CLIENT_ID
    // (server.py L996) and links or creates the user by verified email.
    // REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
    const idToken = credentialResponse?.credential;
    if (!idToken) {
      toast.error("Google didn't return a credential — please retry.");
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post("/auth/google", { id_token: idToken });
      setSession(data.token, data.user);
      nav("/app/discover", { replace: true });
    } catch (err) {
      toast.error(explainAuthError(err), { duration: 6000 });
    } finally { setLoading(false); }
  };

  const handleAdmin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const { data } = await api.post("/auth/admin/login", { email, password });
      setSession(data.token, data.user);
      nav("/admin", { replace: true });
    } catch (err) {
      toast.error(explainAuthError(err), { duration: 6000 });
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
          <div className="w-12 h-12 rounded-2xl brand-gradient grid place-items-center shadow-xl">
            <span className="font-display text-white text-2xl font-black">G</span>
          </div>
          <h1 className="font-display text-4xl font-black text-white tracking-tighter">
            GoMeet<span className="text-brand-gradient">.today</span>
          </h1>
        </div>
        <p className="text-white/60 text-sm mt-3">Live video calls with real models — top up coins to start</p>
      </motion.div>

      <Tabs defaultValue="user" className="w-full">
        <TabsList data-testid="login-tabs" className="grid grid-cols-3 w-full bg-[#121217] border border-white/10 rounded-full p-1 h-12">
          <TabsTrigger data-testid="tab-user" value="user" className="rounded-full data-[state=active]:bg-white data-[state=active]:text-black font-bold">
            User
          </TabsTrigger>
          <TabsTrigger data-testid="tab-model" value="model" className="rounded-full data-[state=active]:bg-white data-[state=active]:text-black font-bold">
            Model
          </TabsTrigger>
          <TabsTrigger data-testid="tab-admin" value="admin" className="rounded-full data-[state=active]:bg-white data-[state=active]:text-black font-bold">
            Admin
          </TabsTrigger>
        </TabsList>

        <TabsContent value="user" className="mt-6 space-y-4">
          {/* Native Google button — served by Google Identity Services.
              Renders fully Google-branded (no Emergent logo on consent).
              REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR
              REDIRECT URLS, THIS BREAKS THE AUTH. */}
          <div data-testid="btn-google-signin" className="w-full flex justify-center">
            <GoogleLogin
              onSuccess={handleGoogle}
              onError={() => toast.error("Google sign-in failed — please retry.")}
              theme="filled_black"
              text="signin_with"
              shape="pill"
              size="large"
              width="320"
              useOneTap={false}
            />
          </div>

          <div className="flex items-center gap-3 text-white/40 text-xs">
            <div className="flex-1 h-px bg-white/10" />
            <span>or</span>
            <div className="flex-1 h-px bg-white/10" />
          </div>

          <div className="flex gap-2">
            <button
              data-testid="mode-login"
              onClick={() => setMode("login")}
              className={`flex-1 h-10 rounded-full font-semibold text-sm ${mode === "login" ? "bg-white/10 text-white border border-white/20" : "text-white/50"}`}
            >Sign in</button>
            <button
              data-testid="mode-register"
              onClick={() => setMode("register")}
              className={`flex-1 h-10 rounded-full font-semibold text-sm ${mode === "register" ? "bg-white/10 text-white border border-white/20" : "text-white/50"}`}
            >Create account</button>
          </div>

          <form onSubmit={handleEmail} className="space-y-3">
            {mode === "register" && (
              <Input
                data-testid="input-display-name"
                placeholder="Display name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
              />
            )}
            <Input
              data-testid="input-email"
              type="email" required autoComplete="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
            />
            <Input
              data-testid="input-password"
              type="password" required
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
            />
            <Button
              data-testid="btn-email-submit"
              type="submit" disabled={loading}
              className="w-full h-12 rounded-full brand-gradient text-white font-bold border-t border-white/30 shadow-lg hover:opacity-95"
            >
              <Envelope size={20} weight="bold" className="mr-2" />
              {mode === "login" ? "Sign in with Email" : "Create account"}
            </Button>
          </form>

          {mode === "login" && (
            <div className="text-center">
              <button
                type="button"
                data-testid="link-forgot-password"
                onClick={() => nav("/forgot-password?role=user")}
                className="text-white/60 hover:text-white text-xs underline"
              >Forgot password?</button>
            </div>
          )}

          <p className="text-white/40 text-[11px] text-center leading-relaxed">
            By continuing, you confirm you are 18+ and agree to our <button type="button" onClick={() => nav('/legal/terms')} className="underline">Terms</button> & <button type="button" onClick={() => nav('/legal/privacy')} className="underline">Privacy Policy</button>.
          </p>
        </TabsContent>

        <TabsContent value="admin" className="mt-6 space-y-4">
          <form onSubmit={handleAdmin} className="space-y-3">
            <Input
              data-testid="input-admin-email"
              type="email" required
              placeholder="admin@gomeet.com"
              value={email} onChange={(e) => setEmail(e.target.value)}
              className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
            />
            <Input
              data-testid="input-admin-password"
              type="password" required
              placeholder="Password"
              value={password} onChange={(e) => setPassword(e.target.value)}
              className="h-12 bg-[#121217] border-white/10 rounded-full px-5"
            />
            <Button
              data-testid="btn-admin-submit"
              type="submit" disabled={loading}
              className="w-full h-12 rounded-full bg-[#F59E0B] hover:bg-[#D97706] text-black font-bold"
            >
              Enter Admin Panel
            </Button>
          </form>
          <p className="text-white/40 text-[11px] text-center leading-relaxed">
            Admins add models, view earnings, and manage users.
          </p>
        </TabsContent>

        <TabsContent value="model" className="mt-6 space-y-4">
          <div className="text-center">
            <p className="text-white/70 text-sm">Sign in to your Model Studio to go live, set your price, and see earnings.</p>
            <Button
              data-testid="btn-goto-model-login"
              onClick={() => nav("/model/login")}
              className="w-full h-12 mt-4 rounded-full brand-gradient text-white font-bold shadow-lg"
            >
              Open Model Studio →
            </Button>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
