import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackHandler } from "../lib/backNavigation";
import { useMenuPresence } from "../hooks/useMenuPresence";
import { Capacitor } from "@capacitor/core";
import {
  ChevronRight, ContactRound, Download, Ellipsis, History, LogOut, Megaphone,
  Settings, Smile, Star, Tags, Ticket, UsersRound, X,
} from "lucide-react";
import ChatAvatar from "./ChatAvatar";

// Keep the trigger and its exit animation independent of the four inbox lists.
export default function InboxMenu(props) {
  const [open, setOpen] = useState(false);
  const anchor = useRef(null);
  const dialog = useRef(null);
  const present = useMenuPresence(open, dialog);
  const close = () => setOpen(false);
  useBackHandler(open, close, "sidebar-options-dropdown");

  return (
    <div className="relative" ref={anchor}>
      <button
        onClick={() => setOpen(true)}
        className="p-2 md:p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/5 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 bouncy-icon"
        aria-haspopup="dialog" aria-expanded={open} aria-label="More options" title="More options"
        type="button"
      >
        <Ellipsis aria-hidden="true" size={24} />
      </button>
      {present && createPortal(
        <InboxDialog {...props} dialog={dialog} closing={!open} anchor={anchor} close={close} />,
        document.body
      )}
    </div>
  );
}

function InboxDialog({
  dialog, closing, anchor, close, user, contacts, pending, profile, starred, calls, friends, status, labels,
  createGroup, joinGroup, broadcasts, install, settings, logout, version,
}) {
  useLayoutEffect(() => {
    const panel = dialog.current;
    const desktop = window.matchMedia("(min-width: 768px)");
    const position = () => {
      // Mobile uses a bottom sheet. Reading the anchor forces a full layout.
      if (!desktop.matches) return;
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
          <button type="button" className="inbox-identity" disabled={!profile} onClick={run(profile)}>
            <ChatAvatar name={user?.username} src={user?.profilePic} />
            <span><strong dir="auto">{user?.username}</strong><small>My Profile <ChevronRight /></small></span>
          </button>
          <button type="button" className="inbox-close" aria-label="Close options" onClick={close}><X /></button>
        </header>
        <div className="inbox-shortcuts">
          {shortcuts.map(([label, Icon, action, title]) => action && (
            <button type="button" key={label} title={title} onClick={run(action)} aria-label={title}>
              <Icon aria-hidden="true" />{label}
              {action === friends && pending > 0 && <b aria-label={pending + " pending requests"}>{pending}</b>}
            </button>
          ))}
        </div>
        <div className="inbox-links">
          {items.map(([label, Icon, action]) => action && (
            <button type="button" key={label} onClick={run(action)}>
              <Icon aria-hidden="true" />{label}<ChevronRight aria-hidden="true" />
            </button>
          ))}
        </div>
        <footer>
          <button type="button" onClick={run(settings)}><Settings />Settings</button>
          {logout && <button type="button" className="inbox-signout" onClick={run(logout)}><LogOut />Sign Out</button>}
        </footer>
        <small>{version}</small>
      </div>
    </dialog>
  );
}
