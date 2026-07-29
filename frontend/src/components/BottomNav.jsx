import React from "react";
import { NavLink } from "react-router-dom";
import { VideoCamera, Planet, Heartbeat, ChatCircleDots, User } from "@phosphor-icons/react";

const items = [
  { to: "/app/live", icon: VideoCamera, label: "Live", tid: "nav-live" },
  { to: "/app/discover", icon: Planet, label: "Discover", tid: "nav-discover" },
  { to: "/app/match", icon: Heartbeat, label: "Match", tid: "nav-match" },
  { to: "/app/messages", icon: ChatCircleDots, label: "Chat", tid: "nav-messages" },
  { to: "/app/profile", icon: User, label: "Me", tid: "nav-profile" },
];

export default function BottomNav() {
  return (
    <nav
      data-testid="bottom-nav"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] z-40 glass border-t border-white/10 px-2 pb-safe"
    >
      <ul className="flex justify-around items-center h-16">
        {items.map(({ to, icon: Icon, label, tid }) => (
          <li key={to}>
            <NavLink
              to={to}
              data-testid={tid}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 w-14 h-14 rounded-2xl transition-colors ${
                  isActive ? "text-[#FF2A9D]" : "text-white/50 hover:text-white/80"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={24} weight={isActive ? "duotone" : "regular"} />
                  <span className="text-[10px] font-semibold tracking-wide">{label}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
