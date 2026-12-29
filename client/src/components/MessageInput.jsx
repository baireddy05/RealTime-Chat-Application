import { showNotice } from "../lib/prompts";
import { useExitMotion } from "../hooks/useExitMotion";
import { prefersReducedMotion } from "../lib/motion";
import { memo, useCallback, useState, useRef, useEffect, useLayoutEffect, Suspense } from "react";
import { Capacitor } from "@capacitor/core";
import { PulseBackground } from "../lib/backgroundSync";
import { isComposerBusy, useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useThemeStore } from "../store/useThemeStore";
import { 
  X, 
  Loader, 
  Smile, 
  Trash2, 
  Check, 
  Plus,
  Image as ImageIcon, 
  Camera, 
  FileText, 
  User,
  Reply,
  Edit3,
  File,
  Clock,
  Flame,
  Delete,
  Sparkles,
  MapPin,
  MonitorPlay,
  PenTool,
  Code2,
  AudioLines,
} from "lucide-react";
import { axiosInstance } from "../lib/axios";
import { lazyWithRetry } from "../lib/lazyWithRetry";
import { canUseV2ForChat } from "../lib/e2eeClient";
import { encryptBlob, generateEncryptedThumbnail } from "../lib/e2eeMedia";
import { lazyPanel } from "./lazyPanel";
const MediaViewer = lazyWithRetry(() => import("./MediaViewer"));
const GifPicker = lazyWithRetry(() => import("./GifPicker"));
const EmojiPicker = lazyWithRetry(() => import("emoji-picker-react"));
// Heavy composer modals are code-split: their chunks load only on first open,
// keeping the main chat bundle (and first paint) lean.
const DrawSketchModal = lazyPanel(() => import("./DrawSketchModal"));
const CodeSnippetModal = lazyPanel(() => import("./CodeSnippetModal"));
const ContactModal = lazyPanel(() => import("./ContactModal"));
const CreatePollModal = lazyPanel(() => import("./CreatePollModal"));
const LocationPickerModal = lazyWithRetry(() => import("./LocationPickerModal"));
import { LiveShareBar } from "./LocationStatus";
import { emitPulseShockwave } from "../lib/pulseShockwave";
import { triggerTypingHaptic, triggerHaptic } from "../lib/haptics";
import { useBackHandler } from "../lib/backNavigation";
import { imageSnippet } from "../lib/attachments";
import { getAppleEmojiUrl } from "../lib/emoji";
import { useComposerEmojiMirror } from "../hooks/useComposerEmojiMirror";
import EmojiSpan from "./EmojiSpan";
import { useSlidingIndicator } from "../hooks/useSlidingIndicator";

const COMMON_EMOJIS = [
  "😀", "😂", "😍", "🔥", "👍", "❤️", "🎉", "🚀", 
  "💯", "👏", "✨", "🤔", "🥳", "😎", "🙌", "🙏", 
  "💪", "👀", "⭐", "💡", "☕", "🍕", "🎈", "✅"
];

const formatBytes = (bytes) => {
  if (!bytes || bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
};

const nativeFieldSizing = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

// A live location watch spans conversations. Drafts, picker state and capture
// permissions belong to the individual composer that started them.
const MessageInput = (props) => {
  const chat = useChatStore(state => state.selectedChat);
  return <ChatComposer key={chat?.type + ":" + chat?.id} {...props} />;
};

const ChatComposer = ({ droppedFile, onClearDroppedFile }) => {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const theme = useThemeStore(state => state.theme);
  const [hasText, setHasText] = useState(false);
  const [imagePreview, setImagePreview] = useState(null);
  const [documentFile, setDocumentFile] = useState(null); // { file, name, size, type, dataUrl }
  const [previewModalImage, setPreviewModalImage] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [showMediaPicker, setShowMediaPicker] = useState(false);
  const [mediaTab, setMediaTab] = useState("emojis"); // "emojis" | "gifs" | "stickers"
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [showLocationPickerModal, setShowLocationPickerModal] = useState(false);
  const [showTimerMenu, setShowTimerMenu] = useState(false);
  const [showScheduleMenu, setShowScheduleMenu] = useState(false);
  const [showPollModal, setShowPollModal] = useState(false);
  const [scheduledFor, setScheduledFor] = useState(null);
  const [customScheduleDate, setCustomScheduleDate] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const echoRef = useRef(null);
  const [isWhisperMode, setIsWhisperMode] = useState(false);
  const [isAnnouncementMode, setIsAnnouncementMode] = useState(false);
  const [isHD, setIsHD] = useState(false);
  const [isViewOnce, setIsViewOnce] = useState(false);
  const [showDrawModal, setShowDrawModal] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const speechRecognitionRef = useRef(null);
  const lastEchoAtRef = useRef(0);

  // Mobile Back Navigation handlers for input popups and previews
  useBackHandler(showMediaPicker, () => setShowMediaPicker(false), "input-media-picker");
  useBackHandler(showAttachMenu, () => setShowAttachMenu(false), "input-attach-menu");
  useBackHandler(showTimerMenu, () => setShowTimerMenu(false), "input-timer-menu");
  useBackHandler(showScheduleMenu, () => setShowScheduleMenu(false), "input-schedule-menu");
  useBackHandler(!!imagePreview, () => setImagePreview(null), "input-image-preview");
  useBackHandler(!!documentFile, () => setDocumentFile(null), "input-doc-preview");

  const revokePreviewUrl = useCallback((previewObj) => {
    const url = previewObj?.preview;
    if (typeof url === "string" && url.startsWith("blob:")) {
      try { URL.revokeObjectURL(url); } catch {}
    }
  }, []);

  const imagePreviewRef = useRef(null);
  useEffect(() => {
    imagePreviewRef.current = imagePreview;
  }, [imagePreview]);
  useEffect(() => () => revokePreviewUrl(imagePreviewRef.current), [revokePreviewUrl]);

  useEffect(() => {
    if (!droppedFile) return;
    if (droppedFile.type && droppedFile.type.startsWith("image/")) {
      const preview = URL.createObjectURL(droppedFile);
      setImagePreview((prev) => {
        revokePreviewUrl(prev);
        return { file: droppedFile, preview };
      });
    } else {
      setDocumentFile({
        file: droppedFile,
        name: droppedFile.name,
        size: droppedFile.size,
        type: droppedFile.type || "application/octet-stream",
      });
    }
    onClearDroppedFile?.();
  }, [droppedFile, onClearDroppedFile, revokePreviewUrl]);

  const fileInputRef = useRef(null);
  const documentInputRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const lastTypingEmitRef = useRef(0);
  const TYPING_EMIT_THROTTLE_MS = 1500;
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const streamRef = useRef(null);

  const attachMenuRef = useRef(null);
  const attachBtnRef = useRef(null);
  const mediaPickerRef = useRef(null);
  const mediaTabsRef = useRef(null);
  const mediaBtnRef = useRef(null);
  const mediaTabIndicator = useSlidingIndicator(
    mediaTabsRef,
    showMediaPicker ? mediaTab : null,
    "data-media-tab",
    showMediaPicker ? "open" : "closed"
  );
  const timerMenuRef = useRef(null);
  const timerBtnRef = useRef(null);
  const scheduleMenuRef = useRef(null);
  const scheduleBtnRef = useRef(null);
  const inputRef = useRef(null);
  const sendBtnRef = useRef(null);
  const sendPulse = useRef(null);

  const {
    sendMessage: sendToChat, editMessage, setReplyingTo, setEditingMessage,
    setDisappearingTimer, setChatDisappearing, setDraft, shareLiveLocation,
    addOptimisticUpload, updateOptimisticUpload, removeOptimisticUpload,
  } = useChatStore.getState();
  const selectedChat = useChatStore(state => state.selectedChat);
  const replyingTo = useChatStore(state => state.replyingTo);
  const editingMessage = useChatStore(state => state.editingMessage);
  const disappearingTimer = useChatStore(state => state.disappearingTimer);
  const typingShockwavesEnabled = useChatStore(state => state.typingShockwavesEnabled);
  const typingAnimationStyle = useChatStore(state => state.typingAnimationStyle);
  const typingHapticsMode = useChatStore(state => state.typingHapticsMode);
  const authUser = useAuthStore(state => state.authUser);
  const socket = useAuthStore(state => state.socket);
  const isSending = useChatStore(isComposerBusy);
  const sendMessage = (data, extraOpts) => sendToChat(data, {
    selectedChat, replyingTo, disappearingTimer, senderId: authUser?._id,
    ...extraOpts,
  });
  const socketRef = useRef(socket);
  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);
  const selectedChatRef = useRef(selectedChat);
  useEffect(() => {
    selectedChatRef.current = selectedChat;
  }, [selectedChat]);
  const chatKey = selectedChat?.id || selectedChat?._id;
  const hasTextRef = useRef(false);
  const unsentText = useChatStore(state => state.unsentTexts[chatKey]?.[0]);
  const draftTextRef = useRef("");
  const measureRef = useRef(null);
  const { mirrorRef, syncEmojiMirror, syncMirrorScroll } = useComposerEmojiMirror(inputRef);
  const resetFieldSize = useRef(null);
  const draftTimer = useRef(null);
  const isEditingRef = useRef(false);
  const hydratedDraftChatRef = useRef(null);
  const isComposingRef = useRef(false);

  const renderAttachMenu = useExitMotion(showAttachMenu, attachMenuRef);
  const renderMediaPicker = useExitMotion(showMediaPicker, mediaPickerRef);
  const renderTimerMenu = useExitMotion(showTimerMenu, timerMenuRef);
  const renderScheduleMenu = useExitMotion(showScheduleMenu, scheduleMenuRef);

  // The native input owns the caret and IME composition. React only needs
  // to change controls when the draft crosses the empty/non-empty boundary.
  const setText = useCallback(update => {
    const value = typeof update === "function" ? update(draftTextRef.current) : update;
    draftTextRef.current = value;
    const input = inputRef.current;
    if (input && input.value !== value) input.value = value;
    if (measureRef.current) measureRef.current.dataset.value = value;
    syncEmojiMirror(value);
    if (!value) resetFieldSize.current?.();
    const ready = /\S/.test(value);
    if (ready !== hasTextRef.current) {
      hasTextRef.current = ready;
      setHasText(ready);
    }
    clearTimeout(draftTimer.current);
    if (chatKey && !isEditingRef.current && hydratedDraftChatRef.current === chatKey) {
      draftTimer.current = setTimeout(() => setDraft(chatKey, value), 500);
    }
  }, [chatKey, setDraft, syncEmojiMirror]);

  useLayoutEffect(() => {
    isEditingRef.current = Boolean(editingMessage);
    return () => clearTimeout(draftTimer.current);
  }, [editingMessage]);

  // Populate text when editing a message
  useEffect(() => {
    if (editingMessage) {
      queueMicrotask(() => {
        setText(editingMessage.decryptedText || editingMessage.text || "");
        setReplyingTo(null);
      });
    }
  }, [editingMessage, setReplyingTo, setText]);

  // Auto-focus input when replying to a message or on swipe-reply
  useEffect(() => {
    if (replyingTo) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [replyingTo]);

  useEffect(() => {
    const handleFocus = () => {
      inputRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("pulse:focus-input", handleFocus);
    return () => window.removeEventListener("pulse:focus-input", handleFocus);
  }, []);

  // Flush the active chat's unsent text as a draft immediately when switching
  // to another chat or leaving on mobile (even if switched faster than 500ms).
  useEffect(() => {
    const activeId = chatKey;
    return () => {
      if (activeId && hydratedDraftChatRef.current === activeId && !isEditingRef.current) {
        setDraft(activeId, draftTextRef.current);
        hydratedDraftChatRef.current = null;
      }
    };
  }, [chatKey, setDraft]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setShowAttachMenu(false);
      setShowMediaPicker(false);
      setImagePreview(null);
      setDocumentFile(null);
      setIsViewOnce(false);

      if (chatKey && !editingMessage) {
        const savedDraft = useChatStore.getState().drafts[chatKey] || "";
        hydratedDraftChatRef.current = chatKey;
        setText(savedDraft);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatKey, editingMessage]);

  // A draft mirrored from my other device (phone <-> laptop): fill the empty
  // composer so I can continue there. Never clobbers in-flight typing.
  // A local autosave also changes drafts. Don't re-render the entire input
  // for that write or run this effect again on unrelated store changes.
  useEffect(() => useChatStore.subscribe((state, previous) => {
    if (state.drafts === previous.drafts || !chatKey || isEditingRef.current ||
        isComposingRef.current || draftTextRef.current) return;
    const incoming = state.drafts[chatKey];
    if (incoming && incoming !== previous.drafts[chatKey]) setText(incoming);
  }), [chatKey, setText]);

  // Global outside click handler to close popups
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (
        showAttachMenu &&
        attachMenuRef.current &&
        !attachMenuRef.current.contains(e.target) &&
        attachBtnRef.current &&
        !attachBtnRef.current.contains(e.target)
      ) {
        setShowAttachMenu(false);
      }

      if (
        showMediaPicker &&
        mediaPickerRef.current &&
        !mediaPickerRef.current.contains(e.target) &&
        mediaBtnRef.current &&
        !mediaBtnRef.current.contains(e.target)
      ) {
        setShowMediaPicker(false);
      }

      if (
        showTimerMenu &&
        timerMenuRef.current &&
        !timerMenuRef.current.contains(e.target) &&
        timerBtnRef.current &&
        !timerBtnRef.current.contains(e.target)
      ) {
        setShowTimerMenu(false);
      }

      if (
        showScheduleMenu &&
        scheduleMenuRef.current &&
        !scheduleMenuRef.current.contains(e.target) &&
        scheduleBtnRef.current &&
        !scheduleBtnRef.current.contains(e.target)
      ) {
        setShowScheduleMenu(false);
      }
    };

    if (showAttachMenu || showMediaPicker || showTimerMenu || showScheduleMenu) {
      document.addEventListener("mousedown", handleClickOutside, true);
      document.addEventListener("touchstart", handleClickOutside, true);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside, true);
      document.removeEventListener("touchstart", handleClickOutside, true);
    };
  }, [showAttachMenu, showMediaPicker, showTimerMenu, showScheduleMenu]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        try {
          socketRef.current?.emit?.("stopTyping", {
            targetId: selectedChatRef.current?.id,
            targetType: selectedChatRef.current?.type,
          });
        } catch {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (speechRecognitionRef.current) {
        try { speechRecognitionRef.current.stop(); } catch {}
      }
    };
  }, []);

  // Let the browser wrap and size the textarea in one layout pass. Older
  // WebViews use a hidden copy to measure without collapsing the live field.
  useLayoutEffect(() => {
    const measure = measureRef.current;
    const input = inputRef.current;
    if (!input) return;
    input.value = draftTextRef.current;
    if (measure) measure.dataset.value = input.value;
    syncEmojiMirror(input.value);
    const field = input.parentElement;
    let frame;
    let lastHeight = 38;
    let applied = 38;
    let lift;
    // Collapse a cleared multiline draft in the same layout as the new
    // bubble. A pending measurement must not resize the thread again.
    resetFieldSize.current = () => {
      cancelAnimationFrame(frame);
      lift?.cancel();
      lastHeight = applied = 38;
      if (measure) field.style.removeProperty("--field-height");
    };
    // CSS reduced-motion rules don't stop Web Animations already in flight.
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stopEffects = () => {
      if (!reduced.matches) return;
      lift?.cancel();
      echoRef.current?.getAnimations().forEach(animation => animation.cancel());
      sendPulse.current?.cancel();
    };
    reduced.addEventListener("change", stopEffects);
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height + 16;
      if (height === lastHeight) return;
      lastHeight = height;
      // Resizing the composer changes another observed element (the thread).
      // Apply once outside this observer delivery, including in reduced motion.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const delta = height - applied;
        applied = height;
        if (measure) field.style.setProperty("--field-height", height + "px");
        lift?.cancel();
        // Commit the new line count once, then ease the text into its new position.
        if (delta && input.value && !reduced.matches) {
          lift = field.animate([
            { transform: "translateY(" + Math.sign(delta) * Math.min(14, Math.abs(delta) / 2) + "px)" },
            { transform: "translateY(0)" },
          ], { duration: 175, easing: "cubic-bezier(.2,.82,.22,1)" });
        }
      });
    });
    observer.observe(measure || input, { box: "border-box" });
    return () => {
      resetFieldSize.current = null;
      reduced.removeEventListener("change", stopEffects);
      cancelAnimationFrame(frame);
      lift?.cancel();
      sendPulse.current?.cancel();
      observer.disconnect();
    };
  }, [isRecording, syncEmojiMirror]);

  const triggerComposerEcho = () => {
    const now = performance.now();
    const duration = 440;
    if (now - lastEchoAtRef.current < duration) return;
    lastEchoAtRef.current = now;
    echoRef.current?.animate([
      { opacity: .52, transform: "scale(.998,1)" },
      { opacity: 0, transform: "translateY(-3px) scale(1.014,1.17)" },
    ], { duration, easing: "cubic-bezier(.16,1,.3,1)" });
  };

  const handleTextChange = (e) => {
    const val = e.target.value;
    const prevText = draftTextRef.current;
    const isAddingChar = val.length > prevText.length;
    // Release the send target as soon as the next draft starts.
    if (!prevText && val) sendPulse.current?.cancel();
    setText(val);

    if (typingShockwavesEnabled && isAddingChar && !isComposingRef.current &&
        (typingAnimationStyle === "ripple" || typingAnimationStyle === "minimal") &&
        !prefersReducedMotion()) {
      triggerComposerEcho();
    }

    triggerTypingHaptic({
      mode: typingHapticsMode,
      prevText,
      nextText: val,
      isComposing: isComposingRef.current,
    });

    try {
      if (!socket || !selectedChat) return;

      // Throttle `typing` emits: at most one per 1.5s while typing.
      // Previously every keystroke emitted, flooding the socket server and
      // re-rendering every client on each keypress.
      const now = Date.now();
      if (now - lastTypingEmitRef.current >= TYPING_EMIT_THROTTLE_MS) {
        lastTypingEmitRef.current = now;
        socket.emit("typing", {
          targetId: selectedChat.id,
          targetType: selectedChat.type,
          username: authUser?.username || "User",
        });
      }

      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        try {
          socket.emit("stopTyping", {
            targetId: selectedChat.id,
            targetType: selectedChat.type,
            username: authUser?.username || "User",
          });
        } catch {}
      }, 1500);
    } catch {}
  };

  const handleEmojiSelect = (emoji) => {
    setText((prev) => prev + emoji);
    if (typingShockwavesEnabled && !prefersReducedMotion() && inputRef.current) emitPulseShockwave(inputRef.current);
  };

  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showNotice("Please select an image file");
      return;
    }

    const preview = URL.createObjectURL(file);
    setImagePreview((prev) => {
      revokePreviewUrl(prev);
      return { file, preview };
    });
    setShowAttachMenu(false);
  };

  const handleDocumentChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setDocumentFile({
      file,
      name: file.name,
      size: file.size,
      type: file.type || "application/octet-stream",
    });
    setShowAttachMenu(false);
  };

  const removeImage = (revoke = true) => {
    setImagePreview((prev) => {
      if (revoke) revokePreviewUrl(prev);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeDocument = () => {
    setDocumentFile(null);
    if (documentInputRef.current) documentInputRef.current.value = "";
  };

  const compressImage = (file, hd) => {
    return new Promise((resolve) => {
      if (hd) return resolve(file);
      let tempUrl = null;
      const cleanup = () => {
        if (tempUrl) {
          try { URL.revokeObjectURL(tempUrl); } catch {}
          tempUrl = null;
        }
      };
      const done = (fallback) => {
        cleanup();
        resolve(fallback || file);
      };
    try {
      tempUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onerror = () => done();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          const MAX_WIDTH = 1280;
          const MAX_HEIGHT = 1280;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height *= MAX_WIDTH / width;
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width *= MAX_HEIGHT / height;
              height = MAX_HEIGHT;
            }
          }

          // if already small enough, just return original
          if (width === img.width && height === img.height) {
            done(file);
            return;
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            done();
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob((blob) => {
            if (!blob) {
              done();
              return;
            }
            try {
              done(new File([blob], file.name, { type: "image/jpeg" }));
            } catch {
              done();
            }
          }, "image/jpeg", 0.7);
        } catch {
          done();
        }
      };
      img.src = tempUrl;
    } catch {
      done();
    }
    });
  };

  const uploadFormDataWithProgress = (url, formData, onProgress) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.timeout = 120000;
      let lastPct = -1;
      if (typeof onProgress === "function" && xhr.upload) {
        xhr.upload.onprogress = (ev) => {
          if (!ev.lengthComputable || ev.total <= 0) return;
          const pct = Math.min(99, Math.max(1, Math.round((ev.loaded / ev.total) * 100)));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(pct);
          }
        };
      }
      xhr.onload = () => {
        try {
          const uploadData = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300) resolve(uploadData);
          else reject(new Error(uploadData?.error?.message || `Upload failed (${xhr.status})`));
        } catch (err) {
          reject(err);
        }
      };
      xhr.onerror = () => reject(new Error("Network error during upload"));
      xhr.ontimeout = () => reject(new Error("Upload timed out"));
      xhr.send(formData);
    });

  const uploadEncryptedBlob = async (fileOrBlob, { kind, name = "", mime = "", isSticker = false }, onProgress) => {
    const enc = await encryptBlob(fileOrBlob, { name, mime });
    const thumb = kind === "image" ? await generateEncryptedThumbnail(fileOrBlob) : null;
    const formData = new FormData();
    formData.append("file", enc.cipherBlob, "blob.bin");
    let lastPct = -1;
    const { data } = await axiosInstance.post("/upload/encrypted-blob", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 120000,
      onUploadProgress: (ev) => {
        if (typeof onProgress !== "function" || !ev?.total) return;
        const pct = Math.min(99, Math.max(1, Math.round((ev.loaded / ev.total) * 100)));
        if (pct !== lastPct) {
          lastPct = pct;
          onProgress(pct);
        }
      },
    });
    if (!data?.fileId) throw new Error("Encrypted blob upload failed");
    return {
      pointer: { fileId: data.fileId, url: data.url, size: data.size, kind },
      descriptor: {
        kind,
        fileId: data.fileId,
        url: data.url,
        key: enc.keyB64u,
        iv: enc.ivB64u,
        mime: enc.mime,
        size: enc.size,
        name: enc.name,
        ...(isSticker ? { isSticker: true } : {}),
        ...(thumb ? { thumb } : {}),
      },
    };
  };

  const uploadToCloudinary = async (file, onProgress) => {
    try {
      const { data } = await axiosInstance.get("/upload/signature");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", data.apiKey);
      formData.append("timestamp", data.timestamp);
      formData.append("signature", data.signature);

      const uploadData = await uploadFormDataWithProgress(
        `https://api.cloudinary.com/v1_1/${data.cloudName}/image/upload`,
        formData,
        onProgress
      );
      return uploadData.secure_url;
    } catch (error) {
      console.error("Upload failed", error);
      return null;
    }
  };

  // Documents go to our own backend store (Cloudinary blocks document
  // delivery with 401s, producing links that can never be downloaded again).
  // Returns { url, fileId }. Throws when the file cannot be stored, so the
  // sender knows instead of sending a dead link.
  const uploadRawFile = async (fileObj, onProgress) => {
    const formData = new FormData();
    formData.append("file", fileObj.file, fileObj.name || "document");
    let lastPct = -1;
    try {
      const { data } = await axiosInstance.post("/upload/document", formData, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 120000,
        onUploadProgress: (ev) => {
          if (typeof onProgress !== "function" || !ev?.total) return;
          const pct = Math.min(99, Math.max(1, Math.round((ev.loaded / ev.total) * 100)));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(pct);
          }
        },
      });
      if (data?.url) {
        return { url: data.url, fileId: data.fileId || null };
      }
    } catch (err) {
      console.warn("Backend document upload failed:", err?.response?.data || err.message);
    }
    // Last resort for tiny files only: read data URL on demand (avoids eager
    // ~67MB base64 strings in memory when attaching large documents).
    if (fileObj.file && fileObj.file.size > 0 && fileObj.file.size < 700 * 1024) {
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(fileObj.file);
      });
      if (dataUrl) return { url: dataUrl, fileId: null };
    }
    throw new Error("couldn't upload the document (check your connection and retry)");
  };

  const uploadAudioToCloudinary = async (audioBlob, onProgress) => {
    try {
      const { data } = await axiosInstance.get("/upload/signature");
      const formData = new FormData();
      formData.append("file", audioBlob, "voice-note.webm");
      formData.append("api_key", data.apiKey);
      formData.append("timestamp", data.timestamp);
      formData.append("signature", data.signature);

      const uploadData = await uploadFormDataWithProgress(
        `https://api.cloudinary.com/v1_1/${data.cloudName}/video/upload`,
        formData,
        onProgress
      );
      return uploadData.secure_url;
    } catch (error) {
      console.error("Audio upload failed", error);
      return null;
    }
  };

  // Stop any in-progress capture before starting a new one: re-tapping
  // record otherwise leaks the previous interval + mic/camera stream.
  const stopPreviousCapture = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    try {
      mediaRecorderRef.current?.stream?.getTracks()?.forEach((t) => t.stop());
    } catch {}
    try {
      streamRef.current?.getTracks()?.forEach((t) => t.stop());
    } catch {}
    mediaRecorderRef.current = null;
    streamRef.current = null;
  };

  const startRecording = async () => {
    stopPreviousCapture();
    try {
      audioChunksRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mediaRecorder.start(100);
      setIsRecording(true);
      setRecordingSeconds(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      stopPreviousCapture();
      if (!mounted.current) return;
      console.error("Failed to access microphone", err);
      showNotice("Microphone permission was denied or is not available.");
    }
  };

  const startVideoRecording = async () => {
    stopPreviousCapture();
    try {
      audioChunksRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: "user" } });
      if (!mounted.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mediaRecorder.start(100);
      setIsRecording(true);
      setIsRecordingVideo(true);
      setRecordingSeconds(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      stopPreviousCapture();
      if (!mounted.current) return;
      console.error("Failed to access camera/microphone", err);
      showNotice("Camera/Microphone permission was denied or is not available.");
    }
  };

  const cancelRecording = () => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    setRecordingSeconds(0);
    setIsRecordingVideo(false);
    if (mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.onstop = null;
        if (mediaRecorderRef.current.state !== "inactive") {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      try {
        const tracks = mediaRecorderRef.current.stream?.getTracks();
        if (tracks) {
          tracks.forEach(track => track.stop());
        }
      } catch {}
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
    }
    audioChunksRef.current = [];
  };

  const handleShareLocation = mode => {
    setShowAttachMenu(false);
    setShowLocationPickerModal(mode);
  };

  const handleSendSketch = async (dataUrl) => {
    await sendMessage({ text: "", image: dataUrl });
  };

  const handleSendCodeSnippet = async (formattedCode) => {
    await sendMessage({ text: formattedCode });
  };

  const toggleDictation = async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        setIsDictating(true);
        const res = await PulseBackground?.startSpeechRecognition();
        if (res && res.transcript) {
          setText((prev) => {
            const separator = prev && !prev.endsWith(" ") ? " " : "";
            return prev + separator + res.transcript.trim();
          });
        }
      } catch (err) {
        console.warn("Native speech error or cancelled:", err);
      } finally {
        setIsDictating(false);
      }
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showNotice("Voice typing is not supported in this browser. Please try Chrome or Edge.");
      return;
    }
    if (isDictating) {
      if (speechRecognitionRef.current) {
        speechRecognitionRef.current.stop();
      }
      setIsDictating(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = navigator.language || "en-US";

      recognition.onresult = (event) => {
        // Only FINAL results are committed: interim hypotheses re-fire on
        // every event and would otherwise be appended over and over.
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            transcript += event.results[i][0].transcript;
          }
        }
        if (transcript.trim()) {
          setText((prev) => {
            const separator = prev && !prev.endsWith(" ") ? " " : "";
            return prev + separator + transcript.trim();
          });
        }
      };

      recognition.onerror = (err) => {
        console.warn("Speech recognition error:", err);
        setIsDictating(false);
      };

      recognition.onend = () => {
        setIsDictating(false);
      };

      speechRecognitionRef.current = recognition;
      recognition.start();
      setIsDictating(true);
    } catch (err) {
      console.error("Failed to start voice dictation:", err);
      setIsDictating(false);
    }
  };

  const stopAndSendRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    const isVideo = isRecordingVideo;
    if (recorder && isRecording) {
      recorder.onstop = async () => {
        let previewBlobUrl = null;
        let tempId = null;
        try {
          const mimeType = recorder.mimeType || (isVideo ? "video/webm" : "audio/webm");
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
          audioChunksRef.current = [];
          try {
            recorder.stream?.getTracks()?.forEach((track) => track.stop());
          } catch {}
          if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
          }
          setIsRecording(false);
          setIsRecordingVideo(false);
          setRecordingSeconds(0);

          if (audioBlob.size > 0) {
            setIsUploading(true);
            previewBlobUrl = URL.createObjectURL(audioBlob);
            tempId = addOptimisticUpload({
              selectedChat,
              senderId: authUser?._id,
              messageData: {
                text: "",
                ...(isVideo ? { videoNote: previewBlobUrl } : { audio: previewBlobUrl }),
                uploadPhase: "uploading",
              },
              replyTo: null,
            });
            const useV2Rec = await canUseV2ForChat(selectedChat);
            if (useV2Rec) {
              const kind = isVideo ? "videoNote" : "audio";
              const encRes = await uploadEncryptedBlob(
                audioBlob,
                { kind, name: isVideo ? "video-note.webm" : "voice-note.webm", mime: audioBlob.type || "audio/webm" },
                (pct) => {
                  if (tempId) updateOptimisticUpload(tempId, { uploadProgress: pct, uploadPhase: "uploading" });
                }
              );
              await sendMessage(
                { text: "", encryptedMedia: encRes.pointer, encryptedMediaDescriptor: encRes.descriptor },
                tempId ? { existingTempId: tempId } : undefined
              );
            } else {
              const mediaUrl = await uploadAudioToCloudinary(audioBlob, (pct) => {
                if (tempId) updateOptimisticUpload(tempId, { uploadProgress: pct, uploadPhase: "uploading" });
              });
              if (mediaUrl) {
                const payload = { text: "" };
                if (isVideo) {
                  payload.videoNote = mediaUrl;
                } else {
                  payload.audio = mediaUrl;
                }
                await sendMessage(payload, tempId ? { existingTempId: tempId } : undefined);
              } else {
                if (tempId) removeOptimisticUpload(tempId);
                showNotice("Failed to upload recording. Please try again.");
              }
            }
          }
        } catch (err) {
          if (tempId) removeOptimisticUpload(tempId);
          console.error("Failed to send recording:", err);
          showNotice("Failed to send recording. Please try again.");
        } finally {
          if (previewBlobUrl) {
            try { URL.revokeObjectURL(previewBlobUrl); } catch {}
          }
          setIsUploading(false);
          setIsRecording(false);
          setIsRecordingVideo(false);
          setRecordingSeconds(0);
        }
      };

      recorder.stop();
    }
  };

  const formatRecordingTime = (secs) => {
    const mins = Math.floor(secs / 60);
    const s = secs % 60;
    return `${mins}:${s < 10 ? "0" : ""}${s}`;
  };

  const handleSendMessage = async (e, presetText) => {
    e?.preventDefault();
    if (isSending || isUploading) return;

    const text = draftTextRef.current;
    // If editing existing message
    if (editingMessage) {
      if (!text.trim()) return;
      const res = await editMessage(editingMessage._id, text.trim());
      if (res?.success) {
        setText("");
        setEditingMessage(null);
      }
      return;
    }

    if (!text.trim() && !imagePreview && !documentFile && !presetText) return;

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    lastTypingEmitRef.current = 0;
    if (socket && selectedChat) {
      socket.emit("stopTyping", {
        targetId: selectedChat.id,
        targetType: selectedChat.type,
        username: authUser?.username,
      });
    }

    let imageUrl = null;
    let filePayload = null;
    
    // Save current values and validate schedule before clearing UI
    // A presetText (smart quick reply) always wins over attachments/drafts.
    const currentText = (presetText || text).trim();
    const currentImage = presetText ? null : imagePreview;
    const currentDoc = presetText ? null : documentFile;
    const currentSchedule = scheduledFor;
    const currentReply = replyingTo;
    const currentViewOnce = !!currentImage && isViewOnce;

    let scheduledDateIso = null;
    if (currentSchedule) {
      const d = new Date(currentSchedule);
      if (isNaN(d.getTime())) {
        showNotice("Invalid scheduled time.");
        return;
      }
      if (d.getTime() <= Date.now()) {
        showNotice("Scheduled time must be in the future.");
        return;
      }
      scheduledDateIso = d.toISOString();
    }

    if (typingShockwavesEnabled && !prefersReducedMotion()) {
      if (typingAnimationStyle === "ripple") {
        sendPulse.current?.cancel();
        sendPulse.current = sendBtnRef.current?.parentElement?.animate([
          { transform: "scale(.9)" }, { transform: "scale(1)" },
        ], { duration: 190, easing: "cubic-bezier(.2,.85,.25,1)" });
      } else if (window.innerWidth >= 768 && sendBtnRef.current) {
        emitPulseShockwave(sendBtnRef.current, undefined, "send");
      }
    }
    triggerHaptic("confirm");
    
    setText("");
    clearTimeout(draftTimer.current);
    if (chatKey) setDraft(chatKey, "");

    removeImage(false);
    removeDocument();
    setIsViewOnce(false);
    setShowMediaPicker(false);
    if (currentReply) setReplyingTo(null);
    setScheduledFor(null);

    const optimisticReply = currentReply ? {
      messageId: currentReply._id,
      senderName: currentReply.senderId?.username || currentReply.senderName || "User",
      text: currentReply.decryptedText || currentReply.text || (currentReply.image ? imageSnippet(currentReply) : currentReply.file ? `📎️ ${currentReply.file.name}` : "Attachment"),
      image: currentReply.viewOnce ? null : currentReply.image || null,
      file: currentReply.file || null,
    } : undefined;

    const restoreFailedSend = () => {
      if (useAuthStore.getState().authUser?._id !== authUser?._id) return false;
      const state = useChatStore.getState();
      if (!mounted.current) {
        if (currentText && !state.drafts[chatKey]) setDraft(chatKey, currentText);
        else if (currentText) state.keepUnsentText(chatKey, currentText);
        return false;
      }
      // A second draft may already be in progress by the time the request fails.
      if (draftTextRef.current || state.editingMessage || isComposingRef.current) {
        if (currentText) state.keepUnsentText(chatKey, currentText);
        return false;
      }
      setText(currentText);
      setDraft(chatKey, currentText);
      setImagePreview(currentImage);
      setDocumentFile(currentDoc);
      setIsViewOnce(currentViewOnce);
      setScheduledFor(currentSchedule);
      if (currentReply && !state.replyingTo) setReplyingTo(currentReply);
      return true;
    };

    let uploadTempId = null;
    if (currentImage || currentDoc) {
      uploadTempId = addOptimisticUpload({
        selectedChat,
        senderId: authUser?._id,
        messageData: {
          text: currentText,
          image: currentImage ? currentImage.preview : null,
          viewOnce: currentViewOnce,
          file: currentDoc
            ? {
                url: null,
                name: currentDoc.name,
                size: currentDoc.size,
                fileType: currentDoc.type,
              }
            : null,
          uploadPhase: currentImage ? "preparing" : "uploading",
        },
        replyTo: optimisticReply || null,
      });
    }

    let encryptedMediaPointer = null;
    let encryptedMediaDescriptor = null;
    const allowV2Media = !scheduledDateIso && !currentViewOnce && (currentImage || currentDoc)
      ? await canUseV2ForChat(selectedChat)
      : false;

    if (currentImage) {
      setIsUploading(true);
      const finalFile = await compressImage(currentImage.file, isHD);
      if (uploadTempId) updateOptimisticUpload(uploadTempId, { uploadPhase: "uploading", uploadProgress: 0 });
      if (allowV2Media) {
        try {
          const kind = finalFile.type === "image/gif" ? "gif" : "image";
          const encRes = await uploadEncryptedBlob(
            finalFile,
            { kind, name: finalFile.name || "photo.jpg", mime: finalFile.type || "image/jpeg" },
            (pct) => {
              if (uploadTempId) updateOptimisticUpload(uploadTempId, { uploadProgress: pct, uploadPhase: "uploading" });
            }
          );
          encryptedMediaPointer = encRes.pointer;
          encryptedMediaDescriptor = encRes.descriptor;
        } catch (err) {
          setIsUploading(false);
          if (uploadTempId) removeOptimisticUpload(uploadTempId);
          if (!restoreFailedSend()) revokePreviewUrl(currentImage);
          showNotice(`Couldn't encrypt & upload photo: ${err?.message || "upload failed"}`);
          return;
        }
      } else {
        imageUrl = await uploadToCloudinary(finalFile, (pct) => {
          if (uploadTempId) updateOptimisticUpload(uploadTempId, { uploadProgress: pct, uploadPhase: "uploading" });
        });
        if (!imageUrl) {
          setIsUploading(false);
          if (uploadTempId) removeOptimisticUpload(uploadTempId);
          if (!restoreFailedSend()) revokePreviewUrl(currentImage);
          showNotice("Couldn't upload the photo. Please check your connection and retry.");
          return;
        }
      }
      setIsUploading(false);
    }

    if (currentDoc) {
      setIsUploading(true);
      try {
        if (uploadTempId) updateOptimisticUpload(uploadTempId, { uploadPhase: "uploading", uploadProgress: 0 });
        if (allowV2Media) {
          const encRes = await uploadEncryptedBlob(
            currentDoc.file,
            { kind: "file", name: currentDoc.name, mime: currentDoc.type || "application/octet-stream" },
            (pct) => {
              if (uploadTempId) updateOptimisticUpload(uploadTempId, { uploadProgress: pct, uploadPhase: "uploading" });
            }
          );
          encryptedMediaPointer = encRes.pointer;
          encryptedMediaDescriptor = encRes.descriptor;
        } else {
          const uploaded = await uploadRawFile(currentDoc, (pct) => {
            if (uploadTempId) updateOptimisticUpload(uploadTempId, { uploadProgress: pct, uploadPhase: "uploading" });
          });
          const url = typeof uploaded === "string" ? uploaded : uploaded?.url;
          const fileId = typeof uploaded === "object" ? uploaded?.fileId || null : null;
          if (!url) throw new Error("upload failed");
          filePayload = {
            url,
            ...(fileId ? { fileId } : {}),
            name: currentDoc.name,
            size: currentDoc.size,
            fileType: currentDoc.type,
          };
        }
      } catch (err) {
        setIsUploading(false);
        if (uploadTempId) removeOptimisticUpload(uploadTempId);
        if (!restoreFailedSend()) revokePreviewUrl(currentImage);
        showNotice(`Couldn't send "${currentDoc.name || "document"}": ${err?.message || "upload failed"}`);
        return;
      }
      setIsUploading(false);
    }

    const result = await sendMessage(
      {
        text: currentText,
        image: imageUrl,
        viewOnce: currentViewOnce,
        file: filePayload,
        ...(encryptedMediaPointer ? { encryptedMedia: encryptedMediaPointer, encryptedMediaDescriptor } : {}),
        scheduledFor: scheduledDateIso,
        replyTo: optimisticReply,
        isWhisper: isWhisperMode,
        isAnnouncement: isAnnouncementMode,
      },
      {
        replyingTo: currentReply,
        ...(uploadTempId ? { existingTempId: uploadTempId } : {}),
      }
    );

    if (!result.success) {
      if (!restoreFailedSend()) revokePreviewUrl(currentImage);
      return;
    }
    revokePreviewUrl(currentImage);

    // Reset whisper mode
    if (isWhisperMode) setIsWhisperMode(false);
    // Reset announcement mode
    if (isAnnouncementMode) setIsAnnouncementMode(false);
  };

  const hasContent = Boolean(hasText || imagePreview || documentFile);
  const canSend = hasContent || Boolean(editingMessage);

  return (
    <div
      className="composer-dock-wrapper bg-transparent px-2.5 sm:px-4 md:px-6 pt-1.5 relative select-none flex flex-col gap-1.5 shrink-0 z-30"
    >
      {unsentText && !editingMessage && (
        <div className="flex items-center gap-2 rounded-2xl px-3 text-sm bg-[var(--glass-heavy)] border border-[var(--glass-border)]">
          <span role="status" className="min-w-0 flex-1 truncate">Unsent · {unsentText}</span>
          <button type="button" className="h-11 font-semibold text-accent-primary"
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              setText(value => value ? value + "\n" + unsentText : unsentText);
              useChatStore.getState().clearUnsentText(chatKey);
            }}>Add to draft</button>
          <button type="button" aria-label="Discard unsent text" className="grid size-11 place-items-center"
            onMouseDown={event => event.preventDefault()}
            onClick={() => useChatStore.getState().clearUnsentText(chatKey)}><X size={16} /></button>
        </div>
      )}
      {/* Replying Banner */}
      {replyingTo && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-[var(--glass-heavy)] backdrop-blur-xl border border-[var(--glass-border)] shadow-sm animate-composer-tray gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-[3px] self-stretch rounded-full bg-accent-primary shrink-0" />
            {replyingTo.image ? (
              <img loading="lazy" src={replyingTo.image} alt="Reply preview" decoding="async" className="w-8 h-8 rounded-lg object-cover flex-shrink-0 bg-black/10 dark:bg-white/10" />
            ) : (
              <div className="p-1.5 rounded-xl bg-accent-primary/15 text-accent-primary flex-shrink-0">
                <Reply size={12} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-semibold text-accent-primary truncate block">
                Replying to {replyingTo.senderId?.username || replyingTo.senderName || "User"}
              </span>
              <p className="text-xs text-theme-muted truncate">
                <EmojiSpan text={replyingTo.decryptedText || replyingTo.text || (replyingTo.image ? imageSnippet(replyingTo) : replyingTo.file ? replyingTo.file.name : "Attachment")} />
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReplyingTo(null)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Editing Banner */}
      {editingMessage && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-[var(--glass-heavy)] backdrop-blur-xl border border-[var(--glass-border)] shadow-sm animate-composer-tray gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-[3px] self-stretch rounded-full bg-accent-secondary shrink-0" />
            <div className="p-1.5 rounded-xl bg-accent-secondary/15 text-accent-secondary flex-shrink-0">
              <Edit3 size={12} />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-[11px] font-semibold text-accent-secondary block">Editing message</span>
              <p className="text-xs text-theme-muted truncate">{editingMessage.decryptedText || editingMessage.text}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingMessage(null);
              setText("");
            }}
            className="w-7 h-7 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Announcement Banner */}
      {isAnnouncementMode && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-amber-500/10 backdrop-blur-xl border border-amber-500/25 shadow-sm animate-composer-tray gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-[3px] self-stretch rounded-full bg-amber-500 shrink-0" />
            <div className="p-1.5 rounded-xl bg-amber-500/20 text-amber-500 flex-shrink-0">
              <span className="material-symbols-outlined text-[14px]">campaign</span>
            </div>
            <div className="min-w-0">
              <span className="text-[11px] font-bold text-amber-500 block">Announcement — visible to the whole group</span>
              <p className="text-xs text-theme-muted truncate">Only admins can post announcements</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsAnnouncementMode(false)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Document File Attachment Preview Card */}
      {documentFile && (
        <div className="flex items-center justify-between px-3 py-2 rounded-2xl bg-[var(--glass-heavy)] backdrop-blur-xl border border-[var(--glass-border)] text-theme-main max-w-sm animate-composer-tray shadow-glass">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-xl bg-accent-primary/20 text-accent-primary flex-shrink-0">
              <File size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-theme-main truncate">{documentFile.name}</p>
              <p className="text-[10px] text-theme-muted">{formatBytes(documentFile.size)}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={removeDocument}
            className="w-7 h-7 rounded-full flex items-center justify-center text-theme-muted hover:text-red-400 hover:bg-[var(--glass-hover)] transition-colors ml-2 cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Selected Image Thumbnail Preview */}
      {imagePreview && (
        <div className="flex items-center gap-2.5 bg-[var(--glass-heavy)] backdrop-blur-xl p-1.5 rounded-2xl border border-[var(--glass-border)] w-fit shadow-glass animate-composer-tray">
          <div className="relative inline-block group/thumb">
            <img loading="lazy" decoding="async"
              src={imagePreview.preview}
              alt="Preview"
              role="button" tabIndex={0} aria-label="Expand preview"
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }}
              onClick={() => setPreviewModalImage(imagePreview.preview)}
              className="w-14 h-14 object-cover rounded-xl border border-[var(--glass-border)] cursor-pointer hover:opacity-80 transition-opacity"
              title="Click to expand"
            />
            <button
              type="button"
              onClick={() => removeImage(true)}
              className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white flex items-center justify-center hover:bg-red-600 transition-colors shadow cursor-pointer"
            >
              <X size={10} />
            </button>
          </div>
          <div className="flex flex-col gap-1 pr-2">
            <span className="text-xs text-theme-muted font-medium">Photo attached</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsHD(!isHD)}
                className={`w-fit px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide transition-[background-color,border-color,color,opacity,transform] shadow-sm cursor-pointer ${
                  isHD
                    ? "bg-[var(--mobile-action)] text-white ring-1 ring-accent-primary"
                    : "bg-black/10 text-zinc-500 dark:bg-white/10 dark:text-zinc-400 hover:bg-black/20 dark:hover:bg-white/20"
                }`}
                title={isHD ? "Sending in High Quality" : "Sending compressed"}
               aria-label={isHD ? "Sending in High Quality" : "Sending compressed"}>
                HD
              </button>
              <button
                type="button"
                onClick={() => setIsViewOnce((v) => !v)}
                className={`w-fit px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide transition-[background-color,border-color,color,opacity,transform] shadow-sm flex items-center gap-0.5 cursor-pointer ${
                  isViewOnce
                    ? "bg-[var(--mobile-action)] text-white ring-1 ring-accent-primary"
                    : "bg-black/10 text-zinc-500 dark:bg-white/10 dark:text-zinc-400 hover:bg-black/20 dark:hover:bg-white/20"
                }`}
                title={isViewOnce ? "View-once ON: photo vanishes after opening" : "Send as view-once photo"}
               aria-label={isViewOnce ? "View-once ON: photo vanishes after opening" : "Send as view-once photo"}>
                <span className="material-symbols-outlined text-[12px]">counter_1</span>
                1×
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Emojis, GIFs & Stickers Popover */}
      {renderMediaPicker && (
        <div
          ref={mediaPickerRef} inert={!showMediaPicker}
          id="media-picker-popover"
          className="absolute bottom-full mb-2.5 left-2 right-2 sm:left-4 sm:right-auto sm:w-[368px] h-[min(520px,72dvh)] max-h-[calc(100dvh-118px)] sm:h-[470px] sm:max-h-[68dvh] flex flex-col z-50 rounded-3xl shadow-glass animate-composer-tray overflow-hidden border border-[var(--glass-border)] backdrop-blur-2xl bg-[var(--glass-heavy-opaque)]"
        >
          {/* Unified Header with 3 Segmented Tabs & Controls */}
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 sm:py-2 border-b border-[var(--glass-border)] bg-[var(--glass-header)] shrink-0">
            <div
              ref={mediaTabsRef}
              className="relative flex items-center gap-1 p-0.5 rounded-xl bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10 flex-1"
            >
              {mediaTabIndicator.visible && (
                <span
                  aria-hidden="true"
                  className={`media-tab-highlight pointer-events-none absolute top-0 left-0 rounded-lg bg-zinc-900 dark:bg-white shadow-sm z-0 ${
                    mediaTabIndicator.animate ? "sliding-indicator" : "sliding-indicator-static"
                  }`}
                  style={mediaTabIndicator.style}
                />
              )}
              <button
                data-media-tab="emojis" aria-pressed={mediaTab === "emojis"}
                type="button"
                onClick={() => setMediaTab("emojis")}
                className={`relative z-10 flex-1 py-1 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                  mediaTab === "emojis"
                    ? "text-white dark:text-[#0d0c11]"
                    : "text-theme-muted hover:text-theme-main"
                }`}
              >
                <Smile size={14} />
                <span>Emoji</span>
              </button>
              <button
                data-media-tab="gifs" aria-pressed={mediaTab === "gifs"}
                type="button"
                onClick={() => setMediaTab("gifs")}
                className={`relative z-10 flex-1 py-1 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                  mediaTab === "gifs"
                    ? "text-white dark:text-[#0d0c11]"
                    : "text-theme-muted hover:text-theme-main"
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">gif_box</span>
                <span>GIFs</span>
              </button>
              <button
                data-media-tab="stickers" aria-pressed={mediaTab === "stickers"}
                type="button"
                onClick={() => setMediaTab("stickers")}
                className={`relative z-10 flex-1 py-1 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                  mediaTab === "stickers"
                    ? "text-white dark:text-[#0d0c11]"
                    : "text-theme-muted hover:text-theme-main"
                }`}
              >
                <Sparkles size={13} />
                <span>Stickers</span>
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {mediaTab === "emojis" && (
                <button
                  type="button"
                  onClick={() => {
                    setText((prev) => {
                      const chars = Array.from(prev);
                      chars.pop();
                      return chars.join('');
                    });
                  }}
                  className="text-theme-muted hover:text-red-400 p-1 rounded-full hover:bg-[var(--glass-hover)] transition-colors"
                  title="Backspace"
                 aria-label="Backspace">
                  <Delete size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowMediaPicker(false)}
                className="text-theme-muted hover:text-theme-main p-1 rounded-full hover:bg-[var(--glass-hover)] transition-colors"
                title="Close picker"
               aria-label="Close picker">
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Tab 1: Emojis */}
          {mediaTab === "emojis" && (
            <div className="flex flex-col min-h-0 flex-1 overflow-hidden animate-tab-flow">
              {/* Quick reactions strip */}
              <div className="px-2.5 py-1 border-b border-[var(--glass-border)] flex items-center gap-1 overflow-x-auto no-scrollbar bg-[var(--glass-surface)] shrink-0">
                <span className="text-[10px] uppercase font-medium text-theme-muted px-1">Quick:</span>
                {COMMON_EMOJIS.slice(0, 10).map((emoji, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleEmojiSelect(emoji)}
                    className="hover:scale-125 active:scale-95 transition-transform p-1 rounded-lg hover:bg-[var(--glass-hover)] text-lg sm:text-xl flex-shrink-0 flex items-center justify-center"
                  >
                    <EmojiSpan text={emoji} />
                  </button>
                ))}
              </div>

              <div className="emoji-picker-container w-full overflow-hidden flex-1 min-h-0 flex flex-col">
                <Suspense fallback={<div className="flex flex-col items-center justify-center flex-1 min-h-[240px]"><Loader className="size-6 animate-spin text-theme-muted mb-2" /><span className="text-xs text-theme-muted">Loading emojis...</span></div>}>
                  <EmojiPicker
                    theme={theme === "dark" ? "dark" : "light"}
                    emojiStyle="apple"
                    getEmojiUrl={getAppleEmojiUrl}
                    onEmojiClick={(emojiData) => handleEmojiSelect(emojiData.emoji)}
                    autoFocusSearch={false}
                    searchPlaceHolder="Search all emojis..."
                    width="100%"
                    height="100%"
                    lazyLoadEmojis={true}
                    previewConfig={{ showPreview: false }}
                    skinTonesDisabled={false}
                  />
                </Suspense>
              </div>
            </div>
          )}

          {/* Tab 2 & 3: GIFs & Stickers */}
          {(mediaTab === "gifs" || mediaTab === "stickers") && (
            <div key={mediaTab} className="flex flex-col min-h-0 flex-1 animate-tab-flow">
              <Suspense fallback={<div className="flex flex-col items-center justify-center h-[300px] sm:h-[380px]"><Loader className="size-6 animate-spin text-theme-muted mb-2" /><span className="text-xs text-theme-muted">Loading {mediaTab}...</span></div>}>
                <GifPicker
                  initialTab={mediaTab}
                  hideTopTabs={true}
                  onGifSelect={async (gifUrl) => {
                    const isSticker = mediaTab === "stickers" || (gifUrl && (gifUrl.includes("/stickers/") || gifUrl.includes("sticker")));
                    setShowMediaPicker(false);
                    await sendMessage({ text: "", image: gifUrl, isSticker });
                  }}
                />
              </Suspense>
            </div>
          )}
        </div>
      )}

      {/* Redesigned 3-Column Attachment Grid Popover */}
      {renderAttachMenu && (
        <div
          ref={attachMenuRef} inert={!showAttachMenu}
          id="attach-menu-popover"
          className="absolute bottom-full mb-2.5 left-2.5 sm:left-5 z-50 bg-[var(--glass-heavy-opaque)] backdrop-blur-2xl border border-[var(--glass-border)] rounded-3xl p-2.5 shadow-2xl w-[min(328px,calc(100vw-20px))] animate-composer-tray space-y-2"
        >
          <div className="attach-heading">
            <h2>Share in chat</h2>
            <button type="button" aria-label="Close attachments" onClick={() => setShowAttachMenu(false)}>
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: "Photos", icon: <ImageIcon size={17} />, onClick: () => { fileInputRef.current?.click(); setShowAttachMenu(false); } },
              { label: "Camera", icon: <Camera size={17} />, onClick: () => { fileInputRef.current?.click(); setShowAttachMenu(false); } },
              { label: "Document", icon: <FileText size={17} />, onClick: () => { documentInputRef.current?.click(); setShowAttachMenu(false); } },
              { label: "Location", icon: <MapPin size={17} />, onClick: () => handleShareLocation("current") },
              { label: "Live location", icon: <span aria-hidden="true" className="material-symbols-outlined text-[18px]">share_location</span>, onClick: () => handleShareLocation("live") },
              { label: "Contact", icon: <User size={17} />, onClick: () => { setShowContactModal(true); setShowAttachMenu(false); } },
              { label: "Poll", icon: <span className="material-symbols-outlined text-[18px]">poll</span>, onClick: () => { setShowPollModal(true); setShowAttachMenu(false); } },
              { label: "Sketch", icon: <PenTool size={17} />, onClick: () => { setShowDrawModal(true); setShowAttachMenu(false); } },
              { label: "Code", icon: <Code2 size={17} />, onClick: () => { setShowCodeModal(true); setShowAttachMenu(false); } },
              ...(disappearingTimer ? [{ label: "Dictate", icon: <AudioLines size={17} />, onClick: () => { setShowAttachMenu(false); toggleDictation(); } }] : []),
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1.5 rounded-2xl hover:bg-[var(--glass-hover)] active:scale-95 transition-[background-color,border-color,color,opacity,transform] cursor-pointer ${item.label === "Dictate" ? "min-[370px]:hidden" : ""}`}
              >
                <div className="flex items-center justify-center text-accent-primary">
                  {item.icon}
                </div>
                <span className="text-[11px] font-medium text-theme-main truncate max-w-full">{item.label}</span>
              </button>
            ))}
          </div>

          <div className="h-px bg-[var(--glass-border)]" />

          <div className="attach-options flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowTimerMenu(true);
                setShowAttachMenu(false);
              }}
              className="flex-1 min-w-[90px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl bg-[var(--glass-hover)] hover:bg-orange-500/15 text-theme-main text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Flame size={13} className="text-orange-400" />
              <span>Timer</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowScheduleMenu(true);
                setShowAttachMenu(false);
              }}
              className="flex-1 min-w-[90px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl bg-[var(--glass-hover)] hover:bg-accent-primary/10 text-theme-main text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Clock size={13} className="text-accent-primary" />
              <span>Schedule</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsWhisperMode(!isWhisperMode);
                setShowAttachMenu(false);
              }}
              className={`flex-1 min-w-[90px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl text-[11px] font-semibold transition-colors cursor-pointer ${
                isWhisperMode ? "bg-rose-500/20 text-rose-400 ring-1 ring-rose-500/35" : "bg-[var(--glass-hover)] hover:bg-[var(--mobile-tint)] text-theme-main"
              }`}
            >
              <span className="material-symbols-outlined text-[14px] text-[var(--mobile-accent)]">{isWhisperMode ? "visibility_off" : "visibility"}</span>
              <span>{isWhisperMode ? "Whisper ON" : "Whisper"}</span>
            </button>
          </div>

          {(() => {
            const myId = authUser?._id?.toString();
            const admins = selectedChat?.admins || [];
            const creatorId = (selectedChat?.createdBy?._id || selectedChat?.createdBy)?.toString();
            const amIAdmin = selectedChat?.type === "room" && (
              creatorId === myId || admins.some((a) => (a?._id || a)?.toString() === myId)
            );
            if (!amIAdmin) return null;
            return (
              <button
                type="button"
                onClick={() => {
                  setIsAnnouncementMode(!isAnnouncementMode);
                  setShowAttachMenu(false);
                }}
                className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-2xl text-[11.5px] font-semibold transition-colors cursor-pointer ${
                  isAnnouncementMode ? "bg-amber-500/20 text-amber-500 ring-1 ring-amber-500/35" : "bg-[var(--glass-hover)] hover:bg-amber-500/15 text-theme-main"
                }`}
              >
                <span className="material-symbols-outlined text-[15px] text-amber-500">campaign</span>
                <span>{isAnnouncementMode ? "Announcement Mode (ON)" : "Post as Group Announcement"}</span>
              </button>
            );
          })()}
        </div>
      )}

      <LiveShareBar />

      {/* Disappearing Timer Menu Popover */}
      {renderTimerMenu && (
        <div data-composer-options="" ref={timerMenuRef} inert={!showTimerMenu} className="absolute bottom-full mb-2 right-2 sm:right-24 z-50 bg-[var(--glass-heavy)] backdrop-blur-2xl border border-[var(--glass-border)] rounded-2xl p-2 shadow-glass w-48 max-w-[calc(100vw-16px)] animate-scaleIn space-y-1 text-theme-main text-xs">
          <div className="px-2.5 py-1 text-[10px] font-semibold text-theme-muted uppercase tracking-wider flex items-center justify-between">
            <span>Disappearing Timer</span>
            <Flame size={12} className="text-orange-400" />
          </div>
          {[
            { label: "Off", value: null },
            { label: "5 seconds (burn)", value: 5 },
            { label: "1 minute", value: 60 },
            { label: "1 hour", value: 3600 },
            { label: "24 hours", value: 86400 },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              onClick={() => {
                setDisappearingTimer(option.value);
                setShowTimerMenu(false);
              }}
              className={`w-full text-left px-2.5 py-1.5 rounded-xl transition-[background-color,border-color,color,opacity,transform] flex items-center justify-between ${
                disappearingTimer === option.value
                  ? "bg-orange-500/20 text-orange-400 font-semibold"
                  : "hover:bg-[var(--glass-hover)] text-theme-main"
              }`}
            >
              <span>{option.label}</span>
              {disappearingTimer === option.value && <Check size={12} strokeWidth={3} />}
            </button>
          ))}
          <div className="h-px bg-[var(--glass-border)] my-1" />
          {(() => {
            const chatDefault = authUser?.chatPreferences?.[selectedChat?.id]?.disappearing ?? null;
            const labelFor = (v) =>
              v === 5 ? "5 seconds" : v === 60 ? "1 minute" : v === 3600 ? "1 hour" : v === 86400 ? "24 hours" : null;
            return (
              <>
                {chatDefault && chatDefault !== disappearingTimer && (
                  <p className="px-2.5 py-1 text-[10px] text-theme-muted">
                    Chat default: {labelFor(chatDefault) || `${chatDefault}s`}
                  </p>
                )}
                <button
                  type="button"
                  disabled={!selectedChat?.id}
                  onClick={async () => {
                    if (selectedChat?.id) await setChatDisappearing(selectedChat.id, disappearingTimer);
                    setShowTimerMenu(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-xl transition-[background-color,border-color,color,opacity,transform] flex items-center justify-between hover:bg-[var(--glass-hover)] text-theme-main disabled:opacity-40"
                >
                  <span>
                    {chatDefault === disappearingTimer && disappearingTimer
                      ? "✓ Default for this chat"
                      : "Set as default for this chat"}
                  </span>
                </button>
              </>
            );
          })()}
        </div>
      )}

      {/* Schedule Message Popover */}
      {renderScheduleMenu && (
        <div data-composer-options="" ref={scheduleMenuRef} inert={!showScheduleMenu} className="absolute bottom-full mb-2 right-2 sm:right-16 z-50 bg-[var(--glass-heavy)] backdrop-blur-2xl border border-[var(--glass-border)] rounded-2xl p-3 shadow-glass w-64 max-w-[calc(100vw-16px)] animate-scaleIn space-y-2 text-theme-main text-xs">
          <div className="px-1 text-[11px] font-semibold text-accent-primary flex items-center justify-between">
            <span>Schedule Send</span>
            <Clock size={12} />
          </div>
          <div className="space-y-1">
            {[
              {
                label: "In 15 minutes",
                getTime: () => new Date(Date.now() + 15 * 60 * 1000),
              },
              {
                label: "In 1 hour",
                getTime: () => new Date(Date.now() + 60 * 60 * 1000),
              },
              {
                label: "Tomorrow 9:00 AM",
                getTime: () => {
                  const d = new Date();
                  d.setDate(d.getDate() + 1);
                  d.setHours(9, 0, 0, 0);
                  return d;
                },
              },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setScheduledFor(preset.getTime());
                  setShowScheduleMenu(false);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-xl hover:bg-[var(--glass-hover)] text-theme-main transition-colors flex items-center justify-between"
              >
                <span>{preset.label}</span>
                <Clock size={11} className="text-theme-muted" />
              </button>
            ))}
          </div>
          <div className="pt-2 border-t border-[var(--glass-border)]">
            <label className="block text-[10px] text-theme-muted mb-1">Or Pick Date & Time:</label>
            <div className="flex gap-1.5">
              <input
                type="datetime-local"
                value={customScheduleDate}
                onChange={(e) => setCustomScheduleDate(e.target.value)}
                className="w-full glass-input rounded-xl px-2 py-1 text-[11px] text-theme-main border border-[var(--glass-border)]"
              />
              <button
                type="button"
                disabled={!customScheduleDate}
                onClick={() => {
                  setScheduledFor(new Date(customScheduleDate));
                  setShowScheduleMenu(false);
                  setCustomScheduleDate("");
                }}
                className="px-2.5 py-1 rounded-xl bg-[var(--mobile-action)] text-white text-[11px] font-medium disabled:opacity-40"
              >
                Set
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scheduled message badge if active */}
      {scheduledFor && (
        <div className="mb-2 px-3 py-1.5 rounded-2xl bg-accent-primary/15 border border-accent-primary/30 flex items-center justify-between text-xs text-accent-primary animate-fadeIn">
          <div className="flex items-center gap-1.5 font-medium">
            <Clock size={13} />
            <span>
              Will send:{" "}
              {new Date(scheduledFor).toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setScheduledFor(null)}
            className="p-1 text-accent-primary hover:text-red-400 transition-colors"
            title="Cancel schedule"
           aria-label="Cancel schedule">
            <X size={13} />
          </button>
        </div>
      )}

      {previewModalImage && (
        <Suspense fallback={null}>
          <MediaViewer
            selected={{ image: previewModalImage, viewOnce: isViewOnce, isWhisper: isWhisperMode }}
            onClose={() => setPreviewModalImage(null)}
          />
        </Suspense>
      )}

      {showContactModal && (
        <ContactModal
          isOpen={showContactModal}
          onClose={() => setShowContactModal(false)}
          onSendContact={async (contact) => {
            await sendMessage({ contact, text: "" });
          }}
        />
      )}

      {showPollModal && (
        <CreatePollModal
          isOpen={showPollModal}
          onClose={() => setShowPollModal(false)}
          onSubmit={async (pollData) => {
            const res = await sendMessage({ text: "", poll: pollData });
            return res;
          }}
        />
      )}

      {showLocationPickerModal && (
        <Suspense fallback={null}>
          <LocationPickerModal
            initialMode={showLocationPickerModal}
            expiresIn={disappearingTimer || useChatStore.getState().getChatDefaultDisappearing(selectedChat.id)}
            recipient={selectedChat.name || selectedChat.username || "this chat"}
            onClose={() => setShowLocationPickerModal(false)}
            onSend={payload => payload.liveUntil
              ? shareLiveLocation(sendMessage, payload, selectedChat.name || selectedChat.username || "this chat")
              : sendMessage(payload)}
          />
        </Suspense>
      )}

      {/* Voice Recording Bar UI */}
      {isRecording ? (
        <div className="flex items-center justify-between bg-[var(--glass-surface)] border border-red-500/30 rounded-full px-4 py-2 shadow-glass animate-fadeIn">
          <div className="flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
            <span className="text-xs font-medium text-red-400">
              {isRecordingVideo ? "Recording video note..." : "Recording audio..."}
            </span>
            <span className="text-xs text-theme-main font-mono bg-[var(--glass-hover)] px-2 py-0.5 rounded-full border border-[var(--glass-border)]">
              {formatRecordingTime(recordingSeconds)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cancelRecording}
              className="p-1.5 rounded-full bg-[var(--glass-hover)] hover:bg-red-500/20 text-theme-muted hover:text-red-400 transition-colors"
              title="Discard"
             aria-label="Discard">
              <Trash2 size={15} />
            </button>
            <button
              type="button"
              onClick={stopAndSendRecording}
              className="px-3.5 py-1 rounded-full bg-[var(--mobile-action)] hover:bg-[var(--mobile-action)] hover:opacity-90 text-white font-medium text-xs flex items-center gap-1 shadow-md shadow-accent-primary/25 transition-transform active:scale-95"
              title="Send voice note">
              <Check size={14} />
              <span>Send</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSendMessage} className="flex flex-col gap-1">
          <div className="relative">
          <div
            data-ready={canSend}
            className="composer-shell relative flex items-end min-h-[48px] capsule-typing-pulse"
          >
            {typingShockwavesEnabled && <span ref={echoRef} aria-hidden="true" className="composer-echo opacity-0" />}
            {/* Rotating + Attachment Button */}
            <button
              ref={attachBtnRef}
              id="attach-button"
              type="button"
              onClick={() => {
                if (!showAttachMenu) {
                  inputRef.current?.blur();
                }
                setShowAttachMenu((prev) => !prev);
                setShowMediaPicker(false);
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center bouncy-icon shrink-0 cursor-pointer ${
                showAttachMenu
                  ? "bg-accent-primary/20 text-accent-primary"
                  : "text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)]"
              }`}
              aria-label="Attach file or media" title="Attach file or media"
            >
              <Plus
                size={20}
                strokeWidth={2.2}
                className="transition-transform duration-300 ease-bounce-soft"
                style={{ transform: showAttachMenu ? "rotate(45deg)" : "rotate(0deg)" }}
              />
            </button>

            {/* Unified Emoji, GIF & Sticker Trigger Button */}
            <button
              ref={mediaBtnRef}
              id="media-picker-button"
              type="button"
              onPointerEnter={EmojiPicker.preload}
              onFocus={EmojiPicker.preload}
              onClick={() => {
                if (!showMediaPicker) {
                  inputRef.current?.blur();
                }
                setShowMediaPicker((prev) => !prev);
                setShowAttachMenu(false);
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center bouncy-icon shrink-0 cursor-pointer ${
                showMediaPicker
                  ? "text-accent-primary bg-accent-primary/15"
                  : "text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)]"
              }`}
              aria-label="Emojis, GIFs & Stickers" title="Emojis, GIFs & Stickers"
            >
              <span className="material-symbols-outlined text-[20px]">mood</span>
            </button>

            <input
              type="file"
              accept="image/*"
              className="hidden"
              ref={fileInputRef}
              onChange={handleImageChange}
            />

            <input
              type="file"
              accept=".pdf,.doc,.docx,.txt,.zip,.csv,.xlsx,.json,.js,.py,.html,.css"
              className="hidden"
              ref={documentInputRef}
              onChange={handleDocumentChange}
            />

            <div className="composer-field">
              {!nativeFieldSizing && <div ref={measureRef} aria-hidden="true" className="composer-measure py-2 px-1" />}
              <div ref={mirrorRef} aria-hidden="true" className="composer-emoji-mirror py-2 px-1" />
              <textarea
                aria-label="Message"
                ref={inputRef}
                rows={1}
                onFocus={() => {
                  setShowAttachMenu(false);
                  setShowMediaPicker(false);
                  setShowTimerMenu(false);
                  setShowScheduleMenu(false);
                }}
                onScroll={syncMirrorScroll}
                className="w-full bg-transparent py-2 px-1 text-theme-main leading-[22px] focus:outline-none resize-none overflow-y-auto no-scrollbar"
                placeholder={
                  scheduledFor
                    ? "Schedule a message..."
                    : disappearingTimer
                    ? `Ephemeral (${disappearingTimer}s)...`
                    : editingMessage
                    ? "Edit message..."
                    : "Message..."
                }
                onChange={handleTextChange}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && e.nativeEvent.keyCode !== 229 && !isComposingRef.current && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (draftTextRef.current.trim() || imagePreview || documentFile) {
                      handleSendMessage(e);
                    }
                  }
                }}
              />
              {isWhisperMode && (
                <div className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 bg-rose-500/15 text-rose-500 rounded-full flex items-center justify-center pointer-events-none" title="Whisper Mode ON">
                  <span className="material-symbols-outlined text-[14px]">visibility_off</span>
                </div>
              )}
            </div>

            <div className="composer-actions flex items-center gap-0.5 shrink-0">
              {/* Disappearing Timer (active everywhere, or visible on desktop) */}
              <button
                ref={timerBtnRef}
                data-timer={disappearingTimer || undefined}
                type="button"
                onClick={() => {
                  setShowTimerMenu((prev) => !prev);
                  setShowScheduleMenu(false);
                }}
                className={`h-9 rounded-full bouncy-icon items-center justify-center gap-1 cursor-pointer ${
                  disappearingTimer
                    ? "flex px-2.5 text-amber-500 bg-amber-500/15 dark:text-amber-400 dark:bg-amber-500/20 font-bold"
                    : "hidden md:flex w-9 text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)]"
                }`}
                title={disappearingTimer ? `Disappearing timer: ${disappearingTimer}s` : "Set Disappearing Message Timer"}
               aria-label={disappearingTimer ? `Disappearing timer: ${disappearingTimer}s` : "Set Disappearing Message Timer"}>
                <Flame size={16} className={disappearingTimer ? "animate-pulse" : ""} />
                {disappearingTimer && (
                  <span className="text-[10px] pr-0.5">{disappearingTimer < 60 ? `${disappearingTimer}s` : `${Math.floor(disappearingTimer / 60)}m`}</span>
                )}
              </button>

              {/* Schedule Button (laptop/tablet bar) */}
              <button
                ref={scheduleBtnRef}
                type="button"
                onClick={() => {
                  setShowScheduleMenu((prev) => !prev);
                  setShowTimerMenu(false);
                }}
                className={`w-9 h-9 rounded-full bouncy-icon hidden lg:flex items-center justify-center cursor-pointer ${
                  scheduledFor
                    ? "text-accent-primary bg-accent-primary/15 font-bold"
                    : "text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)]"
                }`}
                title="Schedule Message"
               aria-label="Schedule Message">
                <Clock size={16} />
              </button>

              <button
                type="button"
                onClick={startVideoRecording}
                className="composer-secondary video-note hidden sm:flex rounded-full bouncy-icon items-center justify-center cursor-pointer"
                title="Record Video Note"
                inert={canSend} aria-hidden={canSend}
               aria-label="Record Video Note">
                <MonitorPlay size={18} />
              </button>
              <button
                type="button"
                onClick={toggleDictation}
                aria-label="Dictate message"
                className={`composer-secondary dictate rounded-full flex items-center justify-center bouncy-icon cursor-pointer ${isDictating ? "bg-red-500 text-white animate-pulse" : ""}`}
                title={isDictating ? "Listening... Click to stop" : "Dictate (voice to text)"}
                inert={canSend && !isDictating} aria-hidden={canSend && !isDictating}
              >
                <AudioLines size={18} />
              </button>

              {/* Keep one fixed glass surface under both actions. */}
              <div className="composer-primary">
                <button
                  type="button"
                  onClick={startRecording}
                  data-primary="record"
                  inert={canSend} aria-hidden={canSend}
                  aria-label="Record Audio Note" title="Record Audio Note"
                >
                  <span className="material-symbols-outlined">mic</span>
                </button>
                <button
                  ref={sendBtnRef}
                  data-primary="send"
                  type="submit"
                  inert={!canSend} aria-hidden={!canSend}
                  aria-disabled={!canSend || isSending || isUploading}
                  // Cancel only mouse focus transfer. Cancelling pointerdown
                  // can also suppress the synthesized tap/click in WebKit.
                  onMouseDown={event => {
                    if (event.button === 0 && document.activeElement === inputRef.current) {
                      event.preventDefault();
                    }
                  }}
                  aria-label="Send message" title="Send message"
                >
                  {canSend && (isSending || isUploading) ? (
                    <Loader size={18} className="animate-spin" />
                  ) : (
                    <span className="material-symbols-outlined">send</span>
                  )}
                </button>
              </div>
            </div>
          </div>
          </div>
        </form>
      )}

      {/* Interactive Whiteboard / Drawing Modal (lazy chunk, mounts only when opened) */}
      {showDrawModal && (
        <DrawSketchModal
          isOpen={showDrawModal}
          onClose={() => setShowDrawModal(false)}
          onSendSketch={handleSendSketch}
        />
      )}

      {/* Syntax-Highlighted Code Snippet Composer Modal (lazy chunk, mounts only when opened) */}
      {showCodeModal && (
        <CodeSnippetModal
          isOpen={showCodeModal}
          onClose={() => setShowCodeModal(false)}
          onSendSnippet={handleSendCodeSnippet}
        />
      )}
    </div>
  );
};

export default memo(MessageInput);
