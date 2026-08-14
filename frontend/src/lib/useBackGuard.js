import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * TikTok/Instagram-style two-step back handler.
 *
 * If a user is on any nested page (chat, live-room, profile, settings, etc.)
 * and hits the browser / Android back button, we intercept it and send them
 * to the app's home tab FIRST — instead of leaving the site entirely.
 * Only when they're ALREADY on the home tab does back behave normally.
 */
const USER_HOME = "/app/discover";
const MODEL_HOME = "/model/dashboard";
const ADMIN_HOME = "/admin";
const USER_MESSAGES = "/app/messages";

function homeFor(role, pathname) {
  // When inside a chat THREAD (user side), back returns to the Chat tab list —
  // NOT the home tab. This matches iOS/Instagram back semantics.
  if (pathname.startsWith("/app/chat/")) return USER_MESSAGES;
  if (pathname.startsWith("/model")) return MODEL_HOME;
  if (pathname.startsWith("/admin")) return ADMIN_HOME;
  if (role === "model") return MODEL_HOME;
  if (role === "admin") return ADMIN_HOME;
  return USER_HOME;
}

export default function useBackGuard(role) {
  const location = useLocation();
  const nav = useNavigate();

  useEffect(() => {
    // Only guard authenticated app routes
    const p = location.pathname;
    const inApp = p.startsWith("/app") || p.startsWith("/model") || p.startsWith("/admin");
    if (!inApp) return;

    const home = homeFor(role, p);
    const onHome = p === home;

    // Push a sentinel entry so the next Back event triggers popstate first
    if (!onHome) {
      window.history.pushState({ backGuard: true }, "");
    }

    const onPop = () => {
      const cur = window.location.pathname;
      const homeNow = homeFor(role, cur);
      if (cur !== homeNow) {
        // Redirect to home tab and push another sentinel
        nav(homeNow, { replace: true });
        window.history.pushState({ backGuard: true }, "");
      }
    };

    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [location.pathname, role, nav]);
}
