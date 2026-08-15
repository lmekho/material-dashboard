import React, { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

/**
 * Emergent-managed Google Auth landing page.
 *
 * Flow:
 *   1. User clicks "Continue with Google" on /login.
 *   2. auth.emergentagent.com redirects here with `#session_id=<uuid>`.
 *   3. We POST that session_id to /api/auth/emergent/session; backend resolves
 *      the real Google identity, upserts a user, returns a normal JWT.
 *   4. We store the session (existing setSession) and navigate to /app/discover.
 *
 * REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS,
 * THIS BREAKS THE AUTH.
 */
export default function AuthCallback() {
  const location = useLocation();
  const nav = useNavigate();
  const { setSession } = useAuth();
  const processedRef = useRef(false);

  useEffect(() => {
    // useRef guard prevents StrictMode double-invocation from consuming the
    // one-shot session_id twice (would 401 on the second call).
    if (processedRef.current) return;
    const raw = (location.hash || window.location.hash || "").replace(/^#/, "");
    const params = new URLSearchParams(raw);
    const sessionId = params.get("session_id");
    if (!sessionId) {
      toast.error("Google sign-in didn't complete — please try again.");
      nav("/login", { replace: true });
      return;
    }
    processedRef.current = true;

    (async () => {
      try {
        const { data } = await api.post("/auth/emergent/session", { session_id: sessionId });
        setSession(data.token, data.user);
        // Clear the hash so a manual refresh doesn't retry the exchange.
        try { window.history.replaceState({}, "", "/app/discover"); } catch {}
        toast.success(`Welcome back, ${data.user?.display_name || "friend"}!`);
        nav("/app/discover", { replace: true });
      } catch (err) {
        const msg = err?.response?.data?.detail || "Google sign-in failed. Please try again.";
        toast.error(msg, { duration: 6000 });
        nav("/login", { replace: true });
      }
    })();
  }, [location.hash, nav, setSession]);

  return (
    <div className="fixed inset-0 grid place-items-center bg-[#050507]">
      <div className="text-center space-y-4" data-testid="auth-callback-loading">
        <div className="w-14 h-14 mx-auto rounded-full border-2 border-[#FF2A9D]/30 border-t-[#FF2A9D] animate-spin" />
        <p className="text-white/80 font-semibold">Signing you in…</p>
        <p className="text-white/40 text-xs">One moment while we verify with Google</p>
      </div>
    </div>
  );
}
