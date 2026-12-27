import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X, Image as ImageIcon, FileText, Link2, Download, ExternalLink, CornerUpRight, Play } from "lucide-react";
import { usePanelMotion } from "../hooks/usePanelMotion";
import { useBackHandler } from "../lib/backNavigation";
import { collectSharedItems } from "../lib/sharedItems";
import { downloadFile } from "../lib/download";

const TABS = [
  { id: "media", label: "Media", Icon: ImageIcon },
  { id: "docs", label: "Docs", Icon: FileText },
  { id: "links", label: "Links", Icon: Link2 },
];

const formatSize = (bytes) => {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDate = (value) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
};

const SharedMediaDrawer = ({ chat, messages, onOpenMedia, onJumpToMessage, onClose }) => {
  const [tab, setTab] = useState("media");
  const { panelRef, dismiss } = usePanelMotion(onClose);
  useBackHandler(true, dismiss, "shared-media-drawer");

  const { media, docs, links } = useMemo(() => collectSharedItems(messages), [messages]);
  const counts = { media: media.length, docs: docs.length, links: links.length };

  return createPortal(
    <div
      onClick={dismiss}
      ref={panelRef}
      className="panel-overlay fixed inset-0 z-50 bg-[var(--modal-backdrop)] flex justify-end motion-panel"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-panel="SharedMedia"
        role="dialog"
        aria-modal="true"
        aria-label="Shared media, files, and links"
        className="w-full max-w-sm sm:max-w-md bg-[var(--glass-heavy-opaque)] h-full sm:h-auto sm:max-h-[92dvh] sm:m-3 sm:rounded-3xl shadow-glass border-l sm:border border-[var(--glass-border)] flex flex-col text-theme-main overflow-hidden"
      >
        <div className="px-4 sm:px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 border-b border-[var(--glass-divider)] flex items-center justify-between bg-[var(--glass-header)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-accent-primary/15 text-accent-primary border border-accent-primary/30 shrink-0">
              <ImageIcon size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm text-theme-main leading-tight">Media, Docs &amp; Links</h3>
              <p className="text-[11px] text-theme-muted truncate">
                {chat?.name ? `${chat.name} • ` : ""}
                {counts.media + counts.docs + counts.links} shared
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close"
            title="Close"
            className="w-9 h-9 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-3 pt-2.5 pb-2 border-b border-[var(--glass-divider)] flex gap-1.5 shrink-0" role="tablist" aria-label="Shared content categories">
          {TABS.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`flex-1 py-2 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-[background-color,border-color,color] cursor-pointer ${
                  active
                    ? "bg-[var(--mobile-action)] text-white shadow-sm"
                    : "bg-[var(--glass-hover)] text-theme-muted hover:text-theme-main"
                }`}
              >
                <Icon size={14} />
                <span>{label}</span>
                <span className={`text-[10px] font-mono ${active ? "text-white/85" : "opacity-70"}`}>
                  {counts[id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-3">
          {tab === "media" && (
            media.length === 0 ? (
              <div className="py-14 text-center text-xs text-theme-muted space-y-2">
                <ImageIcon size={28} className="mx-auto opacity-40" />
                <p>No shared photos or videos yet.</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {media.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      dismiss();
                      onOpenMedia?.(item.message);
                    }}
                    aria-label={`Open ${item.kind} ${item.name}`}
                    className="relative aspect-square rounded-xl overflow-hidden bg-black/15 border border-[var(--glass-border)] hover:opacity-90 active:scale-[0.98] transition-[opacity,transform] cursor-pointer"
                  >
                    {item.kind === "video" ? (
                      <div className="w-full h-full flex items-center justify-center bg-black/40 text-white">
                        <Play size={22} className="fill-white" />
                      </div>
                    ) : (
                      <img
                        src={item.url}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    )}
                    {item.kind === "gif" && (
                      <span className="absolute bottom-1 left-1 px-1.5 py-px rounded bg-black/65 text-white text-[9px] font-bold">
                        GIF
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )
          )}

          {tab === "docs" && (
            docs.length === 0 ? (
              <div className="py-14 text-center text-xs text-theme-muted space-y-2">
                <FileText size={28} className="mx-auto opacity-40" />
                <p>No shared documents yet.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {docs.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center gap-2.5 p-2.5 rounded-2xl border border-[var(--glass-border)] bg-[var(--glass-surface)]"
                  >
                    <div className="w-9 h-9 rounded-xl bg-accent-primary/15 text-accent-primary flex items-center justify-center shrink-0">
                      <FileText size={16} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate text-theme-main">{doc.name}</p>
                      <p className="text-[10.5px] text-theme-muted truncate">
                        {[formatSize(doc.size), formatDate(doc.createdAt)].filter(Boolean).join(" • ")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadFile(doc.url, doc.name)}
                      aria-label={`Download ${doc.name}`}
                      title="Download"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-theme-muted hover:text-accent-primary hover:bg-[var(--glass-hover)] transition-colors cursor-pointer shrink-0"
                    >
                      <Download size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )
          )}

          {tab === "links" && (
            links.length === 0 ? (
              <div className="py-14 text-center text-xs text-theme-muted space-y-2">
                <Link2 size={28} className="mx-auto opacity-40" />
                <p>No shared links yet.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {links.map((link) => (
                  <div
                    key={link.id}
                    className="flex items-center gap-2.5 p-2.5 rounded-2xl border border-[var(--glass-border)] bg-[var(--glass-surface)]"
                  >
                    <div className="w-9 h-9 rounded-xl bg-accent-primary/15 text-accent-primary flex items-center justify-center shrink-0">
                      <Link2 size={16} />
                    </div>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 group"
                    >
                      <p className="text-xs font-semibold truncate text-accent-primary group-hover:underline">
                        {link.host}
                      </p>
                      <p className="text-[10.5px] text-theme-muted truncate">{link.url}</p>
                    </a>
                    {link.messageId && onJumpToMessage && (
                      <button
                        type="button"
                        onClick={() => {
                          dismiss();
                          onJumpToMessage(link.messageId);
                        }}
                        aria-label="Jump to message"
                        title="Jump to message"
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-theme-muted hover:text-accent-primary hover:bg-[var(--glass-hover)] transition-colors cursor-pointer shrink-0"
                      >
                        <CornerUpRight size={15} />
                      </button>
                    )}
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open link"
                      title="Open link"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-theme-muted hover:text-accent-primary hover:bg-[var(--glass-hover)] transition-colors cursor-pointer shrink-0"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default SharedMediaDrawer;
