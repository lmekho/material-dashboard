import React from "react";
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import "@/App.css";
import { AuthProvider, useAuth } from "@/context/AuthContext";

import Login from "@/pages/Login";
import Discover from "@/pages/Discover";
import Live from "@/pages/Live";
import FirstImpressions from "@/pages/FirstImpressions";
import Messages from "@/pages/Messages";
import Chat from "@/pages/Chat";
import ModelProfile from "@/pages/ModelProfile";
import CallRoom from "@/pages/CallRoom";
import Wallet from "@/pages/Wallet";
import Profile from "@/pages/Profile";
import Support from "@/pages/Support";
import AdminPanel from "@/pages/AdminPanel";
import ModelLogin from "@/pages/ModelLogin";
import ModelDashboard from "@/pages/ModelDashboard";
import ModelCallRoom from "@/pages/ModelCallRoom";
import ModelOnboarding from "@/pages/ModelOnboarding";
import BottomNav from "@/components/BottomNav";
import TopBar from "@/components/TopBar";

function ProtectedShell({ hideChrome = false }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="min-h-screen grid place-items-center text-white/60">Loading…</div>;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.role === "admin") return <Navigate to="/admin" replace />;
  if (user.role === "model") return <Navigate to="/model/dashboard" replace />;
  return (
    <div className="mobile-shell">
      {!hideChrome && <TopBar />}
      <Outlet />
      {!hideChrome && <BottomNav />}
    </div>
  );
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
  return (
    <AuthProvider>
      <BrowserRouter>
        <Toaster theme="dark" position="top-center" richColors />
        <Routes>
          <Route path="/" element={<LandingRedirect />} />
          <Route path="/login" element={<Login />} />
          <Route path="/model/login" element={<ModelLogin />} />

          {/* Chromed user app */}
          <Route element={<ProtectedShell />}>
            <Route path="/app/discover" element={<Discover />} />
            <Route path="/app/live" element={<Live />} />
            <Route path="/app/match" element={<FirstImpressions />} />
            <Route path="/app/messages" element={<Messages />} />
            <Route path="/app/wallet" element={<Wallet />} />
            <Route path="/app/profile" element={<Profile />} />
            <Route path="/app/support" element={<Support />} />
            <Route path="/app/model/:modelId" element={<ModelProfile />} />
          </Route>

          {/* Chromeless (full-screen) */}
          <Route element={<ProtectedShell hideChrome={true} />}>
            <Route path="/app/chat/:modelId" element={<Chat />} />
            <Route path="/app/call/:callId" element={<CallRoom />} />
            <Route path="/app/call/new/:modelId" element={<CallRoom />} />
          </Route>

          <Route element={<AdminGuard />}>
            <Route path="/admin" element={<AdminPanel />} />
          </Route>

          <Route element={<ModelGuard />}>
            <Route path="/model/dashboard" element={<ModelDashboard />} />
            <Route path="/model/onboarding" element={<ModelOnboarding />} />
            <Route path="/model/call/:callId" element={<ModelCallRoom />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
