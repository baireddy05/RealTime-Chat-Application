import { useLayoutEffect } from "react";
import { Capacitor } from "@capacitor/core";
import {
  ChevronRight, ContactRound, Download, History, LogOut, Megaphone,
  Settings, Smile, Star, Tags, Ticket, UsersRound, X,
} from "lucide-react";
import ChatAvatar from "./ChatAvatar";

export default function InboxMenu({
  dialog, closing, anchor, close, user, contacts, pending, profile, starred, calls, friends, status, labels,
  createGroup, joinGroup, broadcasts, install, settings, logout, version,
}) {
  useLayoutEffect(() => {
    const panel = dialog.current;
    const position = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      panel.style.setProperty("--menu-top", Math.min(rect.bottom + 6, window.innerHeight / 5) + "px");
      panel.style.setProperty("--menu-right", Math.max(12, window.innerWidth - rect.right) + "px");
    };
    position();
    panel.showModal();
    window.addEventListener("resize", position);
    return () => {
      panel.close();
      window.removeEventListener("resize", position);
    };
  }, [anchor, dialog]);

  const run = action => () => {
    // Release the native modal and its backdrop before the next panel
    // opens. A normal dismissal still plays the menu exit animation.
    dialog.current.close();
    close();
    action();
  };
  const shortcuts = [
    ["Starred", Star, starred, "Starred messages"],
    ["Contacts", ContactRound, friends, "Contacts (" + contacts + ")"],
    ["Calls", History, calls, "Call history"],
  ];
  const items = [
    ["Set status", Smile, status],
    ["Chat labels", Tags, labels],
    ["New group", UsersRound, createGroup],
    ["Join group with code", Ticket, joinGroup],
    ["Broadcast lists", Megaphone, broadcasts],
    ["Install Pulse", Download, !Capacitor.isNativePlatform() && install],
  ];

  return (
    <dialog data-inbox-menu="" inert={closing} ref={dialog} aria-label="Inbox options"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
      <div className="inbox-menu-content">
        <header>
          <button className="inbox-identity" disabled={!profile} onClick={run(profile)}>
            <ChatAvatar name={user?.username} src={user?.profilePic} />
            <span><strong dir="auto">{user?.username}</strong><small>My Profile <ChevronRight /></small></span>
          </button>
          <button className="inbox-close" aria-label="Close options" onClick={close}><X /></button>
        </header>
        <div className="inbox-shortcuts">
          {shortcuts.map(([label, Icon, action, title]) => action && (
            <button key={label} title={title} onClick={run(action)}>
              <Icon aria-hidden="true" />{label}
              {action === friends && pending > 0 && <b aria-label={pending + " pending requests"}>{pending}</b>}
            </button>
          ))}
        </div>
        <div className="inbox-links">
          {items.map(([label, Icon, action]) => action && (
            <button key={label} onClick={run(action)}>
              <Icon aria-hidden="true" />{label}<ChevronRight aria-hidden="true" />
            </button>
          ))}
        </div>
        <footer>
          <button onClick={run(settings)}><Settings />Settings</button>
          {logout && <button className="inbox-signout" onClick={run(logout)}><LogOut />Sign Out</button>}
        </footer>
        <small>{version}</small>
      </div>
    </dialog>
  );
}
