import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Download, Loader2, X } from "lucide-react";
import { useBackHandler } from "../lib/backNavigation";
import { downloadFile } from "../lib/download";

export default function ProfilePhotoViewer({ src, name, onClose, onChangePhoto }) {
  const dialogRef = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const [saveError, setSaveError] = useState("");
  useBackHandler(true, onClose, "profile-photo-viewer");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  const handleDownload = async () => {
    if (!src || downloading) return;
    setDownloading(true);
    setSaveError("");
    try {
      const safeName = (name || "profile").replace(/[^a-z0-9_-]+/gi, "-").toLowerCase();
      await downloadFile(src, `${safeName}-photo.jpg`);
    } catch {
      setSaveError("Couldn’t download photo.");
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label="Profile photo"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === dialogRef.current) onClose();
      }}
      className="fixed inset-0 m-0 h-dvh w-full max-h-none max-w-none bg-black/92 text-white border-0 p-0 flex flex-col backdrop:bg-black/85 select-none"
    >
      <header className="flex items-center justify-between gap-3 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-gradient-to-b from-black/70 to-transparent shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold truncate">{name || "Profile photo"}</h3>
          <p className="text-[11px] text-white/65">Profile photo</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onChangePhoto && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onChangePhoto();
              }}
              aria-label="Change profile photo"
              title="Change photo"
              className="flex items-center gap-1.5 h-10 px-3 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Camera size={15} />
              <span className="hidden sm:inline">Change</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            aria-label="Download profile photo"
            title="Download"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors disabled:opacity-50 cursor-pointer"
          >
            {downloading ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo viewer"
            title="Close"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div
        className="flex-1 min-h-0 flex flex-col items-center justify-center p-4 sm:p-8"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={src}
          alt={name ? `${name}'s profile photo` : "Profile photo"}
          className="max-w-full max-h-full rounded-2xl object-contain shadow-2xl"
        />
        {saveError && (
          <p role="alert" className="mt-3 text-xs text-rose-300 font-medium">
            {saveError}
          </p>
        )}
      </div>
    </dialog>,
    document.body
  );
}
