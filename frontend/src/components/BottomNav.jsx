import React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { VideoCamera, Planet, FireSimple, ChatCircleDots, User } from "@phosphor-icons/react";
import { useUnread } from "@/context/UnreadContext";
import { useT } from "@/lib/i18n";

export default function BottomNav() {
  const { unread, reset } = useUnread();
  const { t } = useT();
  const loc = useLocation();
  React.useEffect(() => {
    if (loc.pathname.startsWith("/app/messages") || loc.pathname.startsWith("/app/chat")) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname]);

  const items = [
    { to: "/app/live", icon: VideoCamera, label: t("nav.live", "Live"), tid: "nav-live" },
    { to: "/app/discover", icon: Planet, label: t("nav.discover", "Discover"), tid: "nav-discover" },
    { to: "/app/match", icon: FireSimple, label: t("nav.latest", "Latest"), tid: "nav-match" },
    { to: "/app/messages", icon: ChatCircleDots, label: t("nav.chat", "Chat"), tid: "nav-messages", badgeKey: "messages" },
    { to: "/app/profile", icon: User, label: t("nav.me", "Me"), tid: "nav-profile" },
  ];

  return (
    <nav
      data-testid="bottom-nav"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] z-40 glass border-t border-white/10 px-2 pb-safe"
    >
      <ul className="flex justify-around items-center h-16">
        {items.map(({ to, icon: Icon, label, tid, badgeKey }) => (
          <li key={to}>
            <NavLink
              to={to}
              data-testid={tid}
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center gap-0.5 w-14 h-14 rounded-2xl transition-colors ${
                  isActive ? "text-[#FF2A9D]" : "text-white/50 hover:text-white/80"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={24} weight={isActive ? "duotone" : "regular"} />
                  <span className="text-[10px] font-semibold tracking-wide">{label}</span>
                  {badgeKey === "messages" && unread > 0 && (
                    <span
                      data-testid="nav-messages-badge"
                      className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF2A9D] text-[10px] font-black text-white grid place-items-center shadow-lg"
                    >{unread > 9 ? "9+" : unread}</span>
                  )}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
