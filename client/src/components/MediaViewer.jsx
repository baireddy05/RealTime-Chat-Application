import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft, ChevronRight, Download, ExternalLink, Forward, Image as Photo,
  Loader2, Play, RotateCcw, RotateCw, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { useAuthStore } from "../store/useAuthStore";
import { useBackHandler } from "../lib/backNavigation";
import { usePanelMotion } from "../hooks/usePanelMotion";
import { getVisibleMessageText } from "../lib/e2eeV2";
import { downloadFile } from "../lib/download";
import { decryptMediaToObjectUrl } from "../lib/e2eeMedia";
import { axiosInstance } from "../lib/axios";
import { buildGallery } from "../lib/mediaViewer";
import { prefersReducedMotion } from "../lib/motion";
import MediaPhoto from "./MediaPhoto";
import MediaShare from "./MediaShare";
import "./mediaViewer.css";

const kinds = { gif: "GIF", sticker: "Sticker", photo: "Photo", video: "Video" };
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Action({ label, children, ...props }) {
  return <button type="button" aria-label={label} title={label} {...props}>{children}</button>;
}

function Slide({ item, index, gallery, step, close, initialTime, chat }) {
  const me = useAuthStore(state => state.authUser);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [blob, setBlob] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [retry, setRetry] = useState(0);
  const photo = useRef(null);
  const player = useRef(null);
  const { message, kind, uploadId, encryptedMedia } = item;
  const needsEncFetch = Boolean(encryptedMedia && (!item.url || item.url.startsWith("data:")));
  const src = (needsEncFetch || uploadId) ? blob : item.url;
  const video = kind === "video";
  const label = kinds[kind];
  const sender = message.senderId;
  const own = me?._id && (sender?._id || sender) === me._id;
  const name = own ? "You" : sender?.username || chat?.name || chat?.username;
  const caption = getVisibleMessageText(message);
  const date = new Date(message.createdAt);
  const multiple = gallery.length > 1;
  const thumbStart = Math.max(0, Math.min(index - 2, gallery.length - 5));

  useEffect(() => {
    if (!encryptedMedia && !uploadId) return;
    const controller = new AbortController();
    let local;
    if (encryptedMedia && needsEncFetch) {
      decryptMediaToObjectUrl(encryptedMedia, async (m) => {
        const res = await axiosInstance.get(`/upload/file/${encodeURIComponent(m.fileId)}`, {
          responseType: "arraybuffer",
          signal: controller.signal,
          timeout: 120000,
        });
        return res.data;
      })
        .then((objectUrl) => {
          if (!controller.signal.aborted && objectUrl) setBlob(objectUrl);
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        });
      return () => controller.abort();
    }
    if (!uploadId) return;
    // Only the active item needs authenticated bytes. Never send credentials
    // to a URL supplied by the sender or load every movie in the filmstrip.
    axiosInstance.get("/upload/file/" + uploadId, {
      responseType: "blob", signal: controller.signal, timeout: 120000,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      local = URL.createObjectURL(data);
      setBlob(local);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (local) URL.revokeObjectURL(local);
    };
  }, [encryptedMedia, needsEncFetch, uploadId, retry]);

  useEffect(() => {
    if (sharing) return;
    function onKey(event) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target === player.current) return;
      const command = {
        ArrowLeft: () => step(-1), ArrowRight: () => step(1),
        "+": () => photo.current?.zoom(.5), "=": () => photo.current?.zoom(.5),
        "-": () => photo.current?.zoom(-.5), "0": () => photo.current?.reset(),
        r: () => photo.current?.rotate(90),
      }[event.key];
      if (command) { event.preventDefault(); command(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sharing, step]);

  async function save() {
    if (item.private || !src || busy) return;
    setBusy(true);
    setSaveError(false);
    try { await downloadFile(src, item.name); }
    catch { setSaveError(true); }
    finally { setBusy(false); }
  }

  return <>
    <header className="mv-head">
      <div className="mv-info">
        <strong dir="auto">{name || (message._id ? label : "Preview")}</strong>
        <span>{message.viewOnce ? "View once" : message.isWhisper ? "Whisper" : label}
          {Number.isFinite(date.getTime()) && " · " + dateFormat.format(date)}</span>
      </div>
      <div className="mv-count" role="status">{multiple && (index + 1 + " of " + gallery.length)}</div>
      <div className="mv-glass mv-actions">
        {!item.private && <>
          <Action label="Download" onClick={save} disabled={busy || !src}>
            {busy ? <Loader2 className="animate-spin" /> : <Download />}
          </Action>
          <Action label="Forward" onClick={() => { player.current?.pause(); setSharing(true); }}><Forward /></Action>
          {!uploadId && !encryptedMedia && /^https?:/i.test(src) &&
            <a href={src} target="_blank" rel="noopener noreferrer" title="Open original" aria-label="Open original"><ExternalLink /></a>}
          <i />
        </>}
        <Action label="Close viewer" onClick={close}><X /></Action>
      </div>
    </header>
    <div className="mv-stage" data-zoomed={zoom > 1 || undefined} data-ready={ready || undefined}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      onContextMenu={e => { if (item.private) e.preventDefault(); }}>
      {!failed && src && (video ? (
        <video key={retry} ref={player} src={src} aria-label="Video" controls playsInline
          controlsList={item.private ? "nodownload noremoteplayback" : undefined} disablePictureInPicture={item.private}
          autoPlay={!prefersReducedMotion()} preload="metadata" loop={Boolean(message.videoNote)}
          onLoadedMetadata={e => {
            if (initialTime > 0 && Number.isFinite(initialTime)) e.currentTarget.currentTime = initialTime;
            setReady(true);
          }} onError={() => setFailed(true)} />
      ) : (
        <MediaPhoto key={retry} ref={photo} src={src} label={label} sticker={kind === "sticker"}
          onZoom={setZoom} onStep={step} onDismiss={close} onReady={() => setReady(true)}
          onError={() => setFailed(true)} />
      ))}
      {!ready && !failed && <Loader2 aria-label="Loading media" className="mv-loader animate-spin" />}
      {failed && <div className="mv-error" role="alert">
        <Photo /><span>This {label.toLowerCase()} couldn’t be loaded.</span>
        <button type="button" onClick={() => { setFailed(false); setReady(false); setZoom(1); setBlob(""); setRetry(n => n + 1); }}>Try again</button>
      </div>}
    </div>
    {multiple && <>
      <Action label="Previous media" className="mv-glass mv-prev" onClick={() => step(-1)}><ChevronLeft /></Action>
      <Action label="Next media" className="mv-glass mv-next" onClick={() => step(1)}><ChevronRight /></Action>
    </>}
    <footer className="mv-foot">
      {saveError && <p role="alert">Couldn’t save this file. Try again.</p>}
      {caption && <p dir="auto">{caption}</p>}
      {!video && <div className="mv-glass mv-tools" style={{ visibility: ready && !failed ? "visible" : "hidden" }}>
        <Action label="Zoom out" disabled={zoom <= 1} onClick={() => photo.current?.zoom(-.5)}><ZoomOut /></Action>
        <Action label="Reset view" onClick={() => photo.current?.reset()}>{Math.round(zoom * 100)}%</Action>
        <Action label="Zoom in" disabled={zoom >= 5} onClick={() => photo.current?.zoom(.5)}><ZoomIn /></Action>
        <i />
        <Action label="Rotate left" onClick={() => photo.current?.rotate(-90)}><RotateCcw /></Action>
        <Action label="Rotate right" onClick={() => photo.current?.rotate(90)}><RotateCw /></Action>
      </div>}
      {multiple && <div className="mv-strip" aria-label="Gallery" role="group">
        {gallery.slice(thumbStart, thumbStart + 5).map((entry, i) => (
          <button type="button" key={entry.id} aria-current={entry.id === item.id ? "true" : undefined}
            onClick={() => step(thumbStart + i - index)}
            aria-label={kinds[entry.kind] + " " + (thumbStart + i + 1) + " of " + gallery.length}>
            {entry.kind === "video" ? <Play /> : entry.uploadId || (entry.encryptedMedia && !entry.encryptedMedia.thumb && !entry.url) ? <Photo /> :
              <img src={entry.url || entry.encryptedMedia?.thumb} alt="" decoding="async" draggable={false} />}
          </button>
        ))}
      </div>}
    </footer>
    {sharing && <MediaShare item={item} onClose={() => setSharing(false)} />}
  </>;
}

export default function MediaViewer({ selected, messages, chat, onClose }) {
  const gallery = useMemo(() => buildGallery(messages || [selected], selected), [messages, selected]);
  const initialId = selected.tempId || selected._id || "preview";
  const [id, setId] = useState(initialId);
  const [direction, setDirection] = useState(0);
  const { panelRef: dialog, dismiss } = usePanelMotion(onClose);
  const index = gallery.findIndex(entry => entry.id === id);
  const item = gallery[index];
  const step = useCallback(delta => {
    if (!delta || gallery.length < 2) return;
    setDirection(Math.sign(delta));
    setId(gallery[(index + delta + gallery.length) % gallery.length].id);
  }, [gallery, index]);

  useBackHandler(true, dismiss, "media-viewer");
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, [dialog]);
  useLayoutEffect(() => {
    if (!item) onClose();
  }, [item, onClose]);
  useLayoutEffect(() => {
    dialog.current.querySelector('[aria-label="Close viewer"]')?.focus({ preventScroll: true });
  }, [id, dialog]);

  return createPortal(
    <dialog ref={dialog} className="media-viewer motion-panel" aria-label="Media viewer" data-direction={direction}
      onCancel={e => { e.preventDefault(); dismiss(); }}>
      {item && <Slide key={id} item={item} index={index} gallery={gallery} chat={chat}
        initialTime={id === initialId ? selected.startTime : 0} step={step} close={dismiss} />}
    </dialog>, document.body
  );
}
