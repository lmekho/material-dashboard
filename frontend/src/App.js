import React, { useState, useEffect, useRef } from "react";
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Toaster, toast } from "sonner";
import "@/App.css";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { useAppWebSocket } from "@/lib/useAppWebSocket";
import { api } from "@/lib/api";
import { playRingtone } from "@/lib/ringtone";
import IncomingCallModal from "@/components/IncomingCallModal";
import { UnreadProvider, useUnread } from "@/context/UnreadContext";
import { LangProvider } from "@/lib/i18n";

import Login from "@/pages/Login";
import AuthCallback from "@/pages/AuthCallback";
import Discover from "@/pages/Discover";
import Live from "@/pages/Live";
import LiveRoom from "@/pages/LiveRoom";
import BroadcastRoom from "@/pages/BroadcastRoom";
import Leaderboard from "@/pages/Leaderboard";
import GiftSoundPlayer from "@/components/GiftSoundPlayer";
import FirstImpressions from "@/pages/FirstImpressions";
import LatestFeed from "@/pages/LatestFeed";
import Messages from "@/pages/Messages";
import Chat from "@/pages/Chat";
import ModelProfile from "@/pages/ModelProfile";
import CallRoom from "@/pages/CallRoom";
import Wallet from "@/pages/Wallet";
import Purchases from "@/pages/Purchases";
import Profile from "@/pages/Profile";
import Support from "@/pages/Support";
import AdminPanel from "@/pages/AdminPanel";
import ModelLogin from "@/pages/ModelLogin";
import ModelDashboard from "@/pages/ModelDashboard";
import ModelStudio from "@/pages/ModelStudio";
import ModelCallRoom from "@/pages/ModelCallRoom";
import ModelOnboarding from "@/pages/ModelOnboarding";
import BottomNav from "@/components/BottomNav";
import TopBar from "@/components/TopBar";
import Settings from "@/pages/Settings";
import BlockedModels from "@/pages/BlockedModels";
import Legal from "@/pages/Legal";
import ForgotPassword from "@/pages/ForgotPassword";
import ResetPassword from "@/pages/ResetPassword";
import Games from "@/pages/Games";
import MultiBeamRoom from "@/pages/MultiBeamRoom";
import Store from "@/pages/Store";
import MyBag from "@/pages/MyBag";
import PwaInstallPrompt from "@/components/PwaInstallPrompt";
import ModelMultiBeam from "@/pages/ModelMultiBeam";
import useBackGuard from "@/lib/useBackGuard";

function ProtectedShell({ hideChrome = false }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const nav = useNavigate();
  const [modelCall, setModelCall] = useState(null);
  const ringStopRef = useRef(null);
  const { bump } = useUnread();
  // Two-step exit: Android/browser back on nested pages sends the user to
  // their home tab first, so they don't accidentally leave the site.
  useBackGuard(user?.role);

  // Request browser notification permission once per user
  useEffect(() => {
    if (user?.role === "user" && "Notification" in window && Notification.permission === "default") {
      Notification.requestPermission();
    }
  }, [user?.role]);

  // Users listen for model-initiated FREE calls + new messages
  useAppWebSocket((event) => {
    if (!user || user.role !== "user") return;
    if (event.type === "model_calling") {
      setModelCall(event);
      ringStopRef.current?.();
      ringStopRef.current = playRingtone();
      showOsNotification(`📹 ${event.model?.name} is calling you`, "Free video call · Tap to answer");
    } else if (event.type === "new_message") {
      // Bump the unread counter; suppress on-screen toast — the bottom-nav
      // Chat badge is enough signal. Off-tab OS-level notification kept.
      bump();
      if (document.hidden) {
        showOsNotification(`💬 New message from ${event.from_model_name}`, event.text || "Tap to open chat");
      }
    } else if (event.type === "coins_adjusted") {
      const delta = event.delta;
      if (delta > 0) toast.success(`+${delta} coins added by support 🎁`);
      else toast.info(`${delta} coins adjusted (${event.reason || ""})`);
    } else if (event.type === "ticket_reply") {
      toast.info(`🎫 Support replied: ${(event.message || "").slice(0, 80)}`, { duration: 6000 });
      if (document.hidden) {
        showOsNotification("🎫 Support replied", (event.message || "").slice(0, 120));
      }
    } else if (event.type === "session_killed") {
      toast.error(`⛔ ${event.reason || "Your session was terminated"}`);
      setTimeout(() => {
        localStorage.removeItem("gm_token");
        window.location.href = "/login";
      }, 1500);
    } else if (event.type === "followed_model_live") {
      // Tap-to-join toast — one of the user's followed models just went LIVE
      toast(
        <div className="flex items-center gap-3">
          <img
            src={event.photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${event.model_id}`}
            alt=""
            className="w-10 h-10 rounded-full object-cover ring-2 ring-[#FF2A9D]"
          />
          <div>
            <p className="font-black">🔴 {event.model_name} is LIVE</p>
            <p className="text-xs opacity-70">Tap to join her live room</p>
          </div>
        </div>,
        {
          duration: 8000,
          onClick: () => nav(`/app/live/${event.model_id}`),
        }
      );
      if (document.hidden) {
        showOsNotification(`🔴 ${event.model_name} is LIVE`, "Tap to join her live room");
      }
    }
  });

  const acceptModelCall = () => {
    if (!modelCall) return;
    ringStopRef.current?.();
    sessionStorage.setItem(`gm_agora_${modelCall.call_id}`, JSON.stringify(modelCall.agora));
    setModelCall(null);
    nav(`/app/call/${modelCall.call_id}`);
  };
  const declineModelCall = async () => {
    ringStopRef.current?.();
    const callId = modelCall?.call_id;
    setModelCall(null);
    if (callId) {
      // Tell backend + model so ModelCallRoom exits (not just the user's modal).
      try { await api.post(`/calls/${callId}/end`); } catch {}
    }
  };

  if (loading) return <div className="min-h-screen grid place-items-center text-white/60">Loading…</div>;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (user.role === "model") return <Navigate to="/model/dashboard" replace />;
  return (
    <div className="mobile-shell">
      {!hideChrome && <TopBar />}
      <Outlet />
      {!hideChrome && <BottomNav />}
      <GiftSoundPlayer />
      <IncomingCallModal
        call={modelCall ? {
          call_id: modelCall.call_id,
          kind: "free_model_initiated",
          rate_per_min: 0,
          caller: {
            id: modelCall.model?.id,
            display_name: modelCall.model?.name,
            avatar_url: modelCall.model?.photo_url,
          },
        } : null}
        onAccept={acceptModelCall}
        onDecline={declineModelCall}
      />
    </div>
  );
}

function showOsNotification(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, { body, icon: "/favicon.ico", tag: title });
    n.onclick = () => { window.focus(); n.close(); };
  } catch {}
}

function AdminGuard() {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-screen grid place-items-center text-white/60">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "admin") return <Navigate to="/app/discover" replace />;
  return <Outlet />;
}

function ModelGuard() {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-screen grid place-items-center text-white/60">Loading…</div>;
  if (!user) return <Navigate to="/model/login" replace />;
  if (user.role !== "model") return <Navigate to="/app/discover" replace />;
  return <Outlet />;
}

function LandingRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (user.role === "model") return <Navigate to="/model/dashboard" replace />;
  return <Navigate to="/app/discover" replace />;
}

function App() {
  // REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
  // Native Google Sign-In (Google Identity Services). The button is fully
  // Google-branded (no Emergent logo); GIS runs on the user's device and
  // returns an id_token JWT that our backend verifies via GOOGLE_CLIENT_ID.
  const gid = process.env.REACT_APP_GOOGLE_CLIENT_ID;
  return (
    <GoogleOAuthProvider clientId={gid || ""}>
    <AuthProvider>
      <UnreadProvider>
        <LangProvider>
          <BrowserRouter>
          <Toaster theme="dark" position="top-center" richColors />
          <PwaInstallPrompt />
        <Routes>
          <Route path="/" element={<LandingRedirect />} />
          <Route path="/login" element={<Login />} />
          <Route path="/app/auth/callback" element={<AuthCallback />} />
          <Route path="/model/login" element={<ModelLogin />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/legal/:doc" element={<Legal />} />

          {/* Chromed user app */}
          <Route element={<ProtectedShell />}>
            <Route path="/app/discover" element={<Discover />} />
            <Route path="/app/live" element={<Live />} />
            <Route path="/app/match" element={<LatestFeed />} />
            <Route path="/app/first-impressions" element={<FirstImpressions />} />
            <Route path="/app/messages" element={<Messages />} />
            <Route path="/app/leaderboard" element={<Leaderboard />} />
            <Route path="/app/wallet" element={<Wallet />} />
            <Route path="/app/purchases" element={<Purchases />} />
            <Route path="/app/games" element={<Games />} />
            <Route path="/app/store" element={<Store />} />
            <Route path="/app/bag" element={<MyBag />} />
            <Route path="/app/profile" element={<Profile />} />
            <Route path="/app/settings" element={<Settings />} />
            <Route path="/app/settings/blocked" element={<BlockedModels />} />
            <Route path="/app/support" element={<Support />} />
            <Route path="/app/model/:modelId" element={<ModelProfile />} />
          </Route>

          {/* Chromeless (full-screen) */}
          <Route element={<ProtectedShell hideChrome={true} />}>
            <Route path="/app/chat/:modelId" element={<Chat />} />
            <Route path="/app/call/:callId" element={<CallRoom />} />
            <Route path="/app/call/new/:modelId" element={<CallRoom />} />
            <Route path="/app/live/:modelId" element={<LiveRoom />} />
            <Route path="/app/multi_beam/:roomId" element={<MultiBeamRoom />} />
          </Route>

          <Route element={<AdminGuard />}>
            <Route path="/admin" element={<AdminPanel />} />
          </Route>

          <Route element={<ModelGuard />}>
            <Route path="/model/dashboard" element={<ModelDashboard />} />
            <Route path="/model/studio" element={<ModelStudio />} />
            <Route path="/model/onboarding" element={<ModelOnboarding />} />
            <Route path="/model/call/:callId" element={<ModelCallRoom />} />
            <Route path="/model/broadcast" element={<BroadcastRoom />} />
            <Route path="/model/multi_beam/:roomId" element={<ModelMultiBeam />} />
            <Route path="/model/support" element={<Support />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
          </BrowserRouter>
        </LangProvider>
      </UnreadProvider>
    </AuthProvider>
    </GoogleOAuthProvider>
  );
}

export default App;
