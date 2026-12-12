import { useState, useRef, useEffect, Suspense } from "react";
import { Capacitor } from "@capacitor/core";
import { PulseBackground } from "../lib/backgroundSync";
import { useChatStore } from "../store/useChatStore";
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
const ImageModal = lazyWithRetry(() => import("./ImageModal"));
const GifPicker = lazyWithRetry(() => import("./GifPicker"));
const EmojiPicker = lazyWithRetry(() => import("emoji-picker-react"));
// Heavy composer modals are code-split: their chunks load only on first open,
// keeping the main chat bundle (and first paint) lean.
const DrawSketchModal = lazyWithRetry(() => import("./DrawSketchModal"));
const CodeSnippetModal = lazyWithRetry(() => import("./CodeSnippetModal"));
const ContactModal = lazyWithRetry(() => import("./ContactModal"));
const CreatePollModal = lazyWithRetry(() => import("./CreatePollModal"));
const LocationPickerModal = lazyWithRetry(() => import("./LocationPickerModal"));
import { reverseGeocode } from "../utils/location";
import { emitPulseShockwave } from "../lib/pulseShockwave";
import { triggerTypingHaptic, triggerHaptic } from "../lib/haptics";
import { useBackHandler } from "../lib/backNavigation";
import { imageSnippet } from "../lib/attachments";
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

const MessageInput = ({ droppedFile, onClearDroppedFile, isKeyboardOpen = false }) => {
  const { theme } = useThemeStore();
  const [text, setText] = useState("");
  const [isFocused, setIsFocused] = useState(false);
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
  const [isTypingPulse, setIsTypingPulse] = useState(false);
  const [composerEchoes, setComposerEchoes] = useState([]);
  const [isWhisperMode, setIsWhisperMode] = useState(false);
  const [isAnnouncementMode, setIsAnnouncementMode] = useState(false);
  const [isHD, setIsHD] = useState(false);
  const [isViewOnce, setIsViewOnce] = useState(false);
  const [showDrawModal, setShowDrawModal] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [isDictating, setIsDictating] = useState(false);
  const speechRecognitionRef = useRef(null);
  const pulseTimeoutRef = useRef(null);
  const echoIdRef = useRef(0);
  const lastEchoAtRef = useRef(0);
  const echoTimeoutsRef = useRef(new Set());

  // Mobile Back Navigation handlers for input popups and previews
  useBackHandler(showLocationPickerModal, () => setShowLocationPickerModal(false), "input-location-modal");
  useBackHandler(showContactModal, () => setShowContactModal(false), "input-contact-modal");
  useBackHandler(showPollModal, () => setShowPollModal(false), "input-poll-modal");
  useBackHandler(showMediaPicker, () => setShowMediaPicker(false), "input-media-picker");
  useBackHandler(showAttachMenu, () => setShowAttachMenu(false), "input-attach-menu");
  useBackHandler(showTimerMenu, () => setShowTimerMenu(false), "input-timer-menu");
  useBackHandler(showScheduleMenu, () => setShowScheduleMenu(false), "input-schedule-menu");
  useBackHandler(showDrawModal, () => setShowDrawModal(false), "input-draw-modal");
  useBackHandler(showCodeModal, () => setShowCodeModal(false), "input-code-modal");
  useBackHandler(!!previewModalImage, () => setPreviewModalImage(null), "input-preview-modal");
  useBackHandler(!!imagePreview, () => setImagePreview(null), "input-image-preview");
  useBackHandler(!!documentFile, () => setDocumentFile(null), "input-doc-preview");

  useEffect(() => {
    if (!droppedFile) return;
    if (droppedFile.type && droppedFile.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview({ file: droppedFile, preview: reader.result });
      };
      reader.readAsDataURL(droppedFile);
    } else {
      const reader = new FileReader();
      reader.onloadend = () => {
        setDocumentFile({
          file: droppedFile,
          name: droppedFile.name,
          size: droppedFile.size,
          type: droppedFile.type || "application/octet-stream",
          dataUrl: reader.result,
        });
      };
      reader.readAsDataURL(droppedFile);
    }
    onClearDroppedFile?.();
  }, [droppedFile, onClearDroppedFile]);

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
  const wasFocusedBeforeSendRef = useRef(false);

  const {
    sendMessage,
    editMessage,
    isSending,
    selectedChat,
    replyingTo,
    setReplyingTo,
    editingMessage,
    setEditingMessage,
    disappearingTimer,
    setDisappearingTimer,
    setChatDisappearing,
    drafts,
    setDraft,
    updateLiveLocation,
    stopLiveLocation,
    typingShockwavesEnabled,
    typingAnimationStyle,
    typingHapticsMode,
  } = useChatStore();
  const { authUser, socket } = useAuthStore();
  const socketRef = useRef(socket);
  useEffect(() => {
    socketRef.current = socket;
  }, [socket]);
  const selectedChatRef = useRef(selectedChat);
  useEffect(() => {
    selectedChatRef.current = selectedChat;
  }, [selectedChat]);
  const draftTextRef = useRef("");
  const isEditingRef = useRef(false);
  const hydratedDraftChatRef = useRef(null);
  const isComposingRef = useRef(false);

  // Live location sharing session (GPS watch pushing fixes to our live message)
  const [showLiveMenu, setShowLiveMenu] = useState(false);
  const [liveShare, setLiveShare] = useState(null); // { messageId }
  const liveWatchIdRef = useRef(null);
  const liveLastPushRef = useRef(0);
  const liveShareRef = useRef(null);
  liveShareRef.current = liveShare;

  const clearLiveWatch = () => {
    if (liveWatchIdRef.current !== null && navigator.geolocation?.clearWatch) {
      try {
        navigator.geolocation.clearWatch(liveWatchIdRef.current);
      } catch {}
    }
    liveWatchIdRef.current = null;
  };

  // Stop pushing fixes on unmount; the share itself stays live server-side
  // until it expires or is stopped explicitly.
  useEffect(() => {
    return () => {
      if (liveWatchIdRef.current !== null && navigator.geolocation?.clearWatch) {
        try {
          navigator.geolocation.clearWatch(liveWatchIdRef.current);
        } catch {}
      }
    };
  }, []);

  useBackHandler(showLiveMenu, () => setShowLiveMenu(false), "input-live-menu");

  // Populate text when editing a message
  useEffect(() => {
    if (editingMessage) {
      queueMicrotask(() => {
        setText(editingMessage.decryptedText || editingMessage.text || "");
        setReplyingTo(null);
      });
    }
  }, [editingMessage, setReplyingTo]);

  // Auto-focus input when replying to a message or on swipe-reply
  useEffect(() => {
    if (replyingTo) {
      inputRef.current?.focus();
    }
  }, [replyingTo]);

  useEffect(() => {
    const handleFocus = () => {
      inputRef.current?.focus();
    };
    window.addEventListener("pulse:focus-input", handleFocus);
    return () => window.removeEventListener("pulse:focus-input", handleFocus);
  }, []);

  // Close popup menus, reset attachments, and load draft when switching chats
  // NOTE: deps intentionally exclude `drafts` — including it would clobber
  // in-flight typing on every keystroke (setDraft -> drafts change -> reset text).
  const chatKey = selectedChat?.id || selectedChat?._id;
  useEffect(() => {
    draftTextRef.current = text;
    isEditingRef.current = Boolean(editingMessage);
  }, [text, editingMessage]);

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
        const savedDraft = drafts[chatKey] || "";
        draftTextRef.current = savedDraft;
        hydratedDraftChatRef.current = chatKey;
        setText(savedDraft);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatKey, editingMessage]);

  // Save draft on text change
  useEffect(() => {
    if (selectedChat?.id && !editingMessage && !isSending) {
      const timeout = setTimeout(() => {
        setDraft(selectedChat.id, text);
      }, 500);
      return () => clearTimeout(timeout);
    }
  }, [text, selectedChat?.id, editingMessage, setDraft, isSending]);

  // A draft mirrored from my other device (phone <-> laptop): fill the empty
  // composer so I can continue there. Never clobbers in-flight typing.
  const remoteDraftForChat = (chatKey && drafts[chatKey]) || "";
  useEffect(() => {
    if (!editingMessage && remoteDraftForChat && text === "") {
      setText(remoteDraftForChat);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteDraftForChat]);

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
      if (pulseTimeoutRef.current) clearTimeout(pulseTimeoutRef.current);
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

  // Auto-resize the composer for ANY text change — typing, pasting,
  // dictation, draft restore, or edit prefill. Typing alone used to be the
  // only path that resized, so programmatic sets left long text clipped.
  const BASE_TEXTAREA_HEIGHT = 38;
  const autoResizeInput = (el) => {
    const target = el || inputRef.current;
    if (!target) return;
    try {
      const hasVal = target.value && target.value.trim().length > 0;
      if (!hasVal) {
        target.style.height = `${BASE_TEXTAREA_HEIGHT}px`;
        return;
      }
      target.style.height = `${BASE_TEXTAREA_HEIGHT}px`;
      const scrollH = target.scrollHeight;
      target.style.height = `${Math.min(Math.max(scrollH, BASE_TEXTAREA_HEIGHT), 136)}px`;
    } catch {}
  };

  useEffect(() => {
    autoResizeInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  useEffect(() => {
    const echoTimeouts = echoTimeoutsRef.current;
    return () => {
      if (pulseTimeoutRef.current) clearTimeout(pulseTimeoutRef.current);
      echoTimeouts.forEach((t) => clearTimeout(t));
      echoTimeouts.clear();
    };
  }, []);

  const triggerComposerEcho = () => {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - lastEchoAtRef.current < 160) return;
    lastEchoAtRef.current = now;
    const id = ++echoIdRef.current;
    setComposerEchoes((prev) => [...prev.slice(-1), id]);
    const t = setTimeout(() => {
      echoTimeoutsRef.current.delete(t);
      setComposerEchoes((prev) => prev.filter((item) => item !== id));
    }, 420);
    echoTimeoutsRef.current.add(t);
  };

  const handleTextChange = (e) => {
    const val = e.target.value;
    const prevText = text;
    const isAddingChar = val.length > prevText.length;
    setText(val);
    autoResizeInput(e.target);

    if (typingShockwavesEnabled) {
      // Satisfying, localized tactile keystroke pulse
      setIsTypingPulse(true);
      if (pulseTimeoutRef.current) clearTimeout(pulseTimeoutRef.current);
      pulseTimeoutRef.current = setTimeout(() => {
        setIsTypingPulse(false);
      }, 260);

      if (
        isAddingChar &&
        (typingAnimationStyle === "ripple" ||
          typingAnimationStyle === "sonic" ||
          typingAnimationStyle === "minimal")
      ) {
        triggerComposerEcho();
      }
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
    if (typingShockwavesEnabled && inputRef.current) emitPulseShockwave(inputRef.current);
  };

  const handleImageChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      alert("Please select an image file");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview({ file, preview: reader.result });
      setShowAttachMenu(false);
    };
    reader.onerror = () => alert("Failed to read selected image");
    reader.readAsDataURL(file);
  };

  const handleDocumentChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      setDocumentFile({
        file,
        name: file.name,
        size: file.size,
        type: file.type || "application/octet-stream",
        dataUrl: reader.result,
      });
      setShowAttachMenu(false);
    };
    reader.onerror = () => alert("Failed to read selected document");
    reader.readAsDataURL(file);
  };

  const removeImage = () => {
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeDocument = () => {
    setDocumentFile(null);
    if (documentInputRef.current) documentInputRef.current.value = "";
  };

  const compressImage = (file, hd) => {
    return new Promise((resolve) => {
      if (hd) return resolve(file);
      const done = (fallback) => resolve(fallback || file);
      try {
        const reader = new FileReader();
        reader.onerror = () => done();
        reader.onload = (event) => {
          try {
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
                  resolve(file);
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
                  // toBlob yields null on oversized/tainted canvases — keep original.
                  if (!blob) {
                    done();
                    return;
                  }
                  try {
                    resolve(new File([blob], file.name, { type: "image/jpeg" }));
                  } catch {
                    done();
                  }
                }, "image/jpeg", 0.7);
              } catch {
                done();
              }
            };
            img.src = event.target.result;
          } catch {
            done();
          }
        };
        reader.readAsDataURL(file);
      } catch {
        done();
      }
    });
  };

  const uploadToCloudinary = async (file) => {
    try {
      const { data } = await axiosInstance.get("/upload/signature");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", data.apiKey);
      formData.append("timestamp", data.timestamp);
      formData.append("signature", data.signature);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${data.cloudName}/image/upload`, {
        method: "POST",
        body: formData,
      });
      const uploadData = await res.json();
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
  const uploadRawFile = async (fileObj) => {
    const formData = new FormData();
    formData.append("file", fileObj.file, fileObj.name || "document");
    try {
      const { data } = await axiosInstance.post("/upload/document", formData, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 120000,
      });
      if (data?.url) {
        return { url: data.url, fileId: data.fileId || null };
      }
    } catch (err) {
      console.warn("Backend document upload failed:", err?.response?.data || err.message);
    }
    // Last resort for tiny files only: embed as data URL (must fit the ~1MB
    // JSON body limit or the message send itself will fail).
    const approxBytes = Math.floor((fileObj.dataUrl?.length || 0) * 0.75);
    if (fileObj.dataUrl && approxBytes > 0 && approxBytes < 700 * 1024) {
      return { url: fileObj.dataUrl, fileId: null };
    }
    throw new Error("couldn't upload the document (check your connection and retry)");
  };

  const uploadAudioToCloudinary = async (audioBlob) => {
    try {
      const { data } = await axiosInstance.get("/upload/signature");
      const formData = new FormData();
      formData.append("file", audioBlob, "voice-note.webm");
      formData.append("api_key", data.apiKey);
      formData.append("timestamp", data.timestamp);
      formData.append("signature", data.signature);

      const res = await fetch(`https://api.cloudinary.com/v1_1/${data.cloudName}/video/upload`, {
        method: "POST",
        body: formData,
      });
      const uploadData = await res.json();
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
      console.error("Failed to access microphone", err);
      alert("Microphone permission was denied or is not available.");
    }
  };

  const startVideoRecording = async () => {
    stopPreviousCapture();
    try {
      audioChunksRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: "user" } });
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
      console.error("Failed to access camera/microphone", err);
      alert("Camera/Microphone permission was denied or is not available.");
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

  const handleShareLocation = () => {
    setShowAttachMenu(false);
    setShowLocationPickerModal(true);
  };

  const startLiveShare = (minutes) => {
    setShowLiveMenu(false);
    setShowAttachMenu(false);
    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }
    if (liveShare) {
      alert("You are already sharing live location. Stop it first to start a new share.");
      return;
    }
    const liveUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        let placeName = "Current Location";
        let placeAddress = "";
        try {
          const geo = await reverseGeocode(latitude, longitude);
          if (geo) {
            placeName = geo.name || placeName;
            placeAddress = geo.fullAddress || "";
          }
        } catch {}

        window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
        const res = await sendMessage({
          text: "",
          location: { lat: latitude, lng: longitude, name: placeName, address: placeAddress },
          liveUntil,
        });
        window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
        const messageId = res?.data?._id;
        if (!res.success || !messageId) return;
        setLiveShare({ messageId });
        liveLastPushRef.current = Date.now();
        try {
          liveWatchIdRef.current = navigator.geolocation.watchPosition(
            async (pos) => {
              // Throttle fixes to one push per 8s
              if (Date.now() - liveLastPushRef.current < 8000) return;
              liveLastPushRef.current = Date.now();
              const id = liveShareRef.current?.messageId;
              if (!id) return;
              const out = await updateLiveLocation(id, pos.coords.latitude, pos.coords.longitude);
              if (!out.success && out.expired) {
                clearLiveWatch();
                setLiveShare(null);
              }
            },
            () => {},
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
          );
        } catch {}
      },
      (error) => {
        alert("Unable to retrieve your location: " + error.message);
      }
    );
  };

  const stopLiveShare = async () => {
    const id = liveShare?.messageId;
    clearLiveWatch();
    setLiveShare(null);
    setShowLiveMenu(false);
    if (id) await stopLiveLocation(id);
  };

  const handleSendSketch = async (dataUrl) => {
    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
    await sendMessage({ text: "", image: dataUrl });
    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
  };

  const handleSendCodeSnippet = async (formattedCode) => {
    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
    await sendMessage({ text: formattedCode });
    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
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
      alert("Voice typing is not supported in this browser. Please try Chrome or Edge.");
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
        try {
          const mimeType = recorder.mimeType || (isVideo ? "video/webm" : "audio/webm");
          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
          if (audioBlob.size > 0) {
            setIsUploading(true);
            const mediaUrl = await uploadAudioToCloudinary(audioBlob);
            if (mediaUrl) {
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              const payload = { text: "" };
              if (isVideo) {
                payload.videoNote = mediaUrl;
              } else {
                payload.audio = mediaUrl;
              }
              await sendMessage(payload);
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
            } else {
              alert("Failed to upload recording. Please try again.");
            }
          }
        } catch (err) {
          console.error("Failed to send recording:", err);
          alert("Failed to send recording. Please try again.");
        } finally {
          setIsUploading(false);
          try {
            recorder.stream?.getTracks()?.forEach((track) => track.stop());
          } catch {}
          if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
          }
          audioChunksRef.current = [];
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
    if (isSending) return; // Prevent rapid fire sending duplicates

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
        alert("Invalid scheduled time.");
        return;
      }
      if (d.getTime() <= Date.now()) {
        alert("Scheduled time must be in the future.");
        return;
      }
      scheduledDateIso = d.toISOString();
    }

    if (typingShockwavesEnabled) {
      if (sendBtnRef.current) {
        emitPulseShockwave(sendBtnRef.current, undefined, "send");
      } else if (inputRef.current) {
        emitPulseShockwave(inputRef.current, undefined, "send");
      }
    }
    triggerHaptic("confirm");
    
    draftTextRef.current = "";
    setText("");
    if (selectedChat?.id) {
      setDraft(selectedChat.id, "");
    }
    if (inputRef.current) {
      inputRef.current.style.height = `${BASE_TEXTAREA_HEIGHT}px`;
    }
    removeImage();
    removeDocument();
    setIsViewOnce(false);
    setShowMediaPicker(false);
    setReplyingTo(null);
    setScheduledFor(null);

    // Keep mobile virtual keyboard open and input field focused
    inputRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });

    if (currentImage) {
      setIsUploading(true);
      const finalFile = await compressImage(currentImage.file, isHD);
      imageUrl = await uploadToCloudinary(finalFile);
      setIsUploading(false);
      if (!imageUrl) {
        if (currentText) setText(currentText);
        setImagePreview(currentImage);
        if (currentReply) setReplyingTo(currentReply);
        alert("Couldn't upload the photo. Please check your connection and retry.");
        return;
      }
    }

    if (currentDoc) {
      setIsUploading(true);
      try {
        const uploaded = await uploadRawFile(currentDoc);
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
      } catch (err) {
        setIsUploading(false);
        if (currentText) setText(currentText);
        setDocumentFile(currentDoc);
        if (currentReply) setReplyingTo(currentReply);
        alert(`Couldn't send "${currentDoc.name || "document"}": ${err?.message || "upload failed"}`);
        return;
      }
      setIsUploading(false);
    }

    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
    await sendMessage({
      text: currentText,
      image: imageUrl,
      viewOnce: currentViewOnce,
      file: filePayload,
      scheduledFor: scheduledDateIso,
      replyTo: currentReply ? {
        messageId: currentReply._id,
        senderName: currentReply.senderId?.username || currentReply.senderName || "User",
        text: currentReply.decryptedText || currentReply.text || (currentReply.image ? imageSnippet(currentReply) : currentReply.file ? `📎️ ${currentReply.file.name}` : "Attachment"),
        image: currentReply.viewOnce ? null : currentReply.image || null,
        file: currentReply.file || null,
      } : undefined,
      isWhisper: isWhisperMode,
      isAnnouncement: isAnnouncementMode,
    });

    // Reset whisper mode
    if (isWhisperMode) setIsWhisperMode(false);
    // Reset announcement mode
    if (isAnnouncementMode) setIsAnnouncementMode(false);

    // Fire after React state updates the DOM
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
    }, 100);
  };

  const hasContent = Boolean(text.trim().length > 0 || imagePreview || documentFile);
  const isComposerActive = isFocused || isKeyboardOpen;
  const canSend = hasContent || Boolean(editingMessage);

  return (
    <div
      data-kb-open={isKeyboardOpen ? "true" : "false"}
      className="composer-dock-wrapper bg-transparent px-2.5 sm:px-4 md:px-6 pt-1.5 relative select-none flex flex-col gap-1.5 shrink-0 z-30"
    >
      {/* Replying Banner */}
      {replyingTo && (
        <div className="flex items-center justify-between px-3.5 py-2 rounded-2xl bg-[var(--glass-heavy)] backdrop-blur-xl border border-[var(--glass-border)] shadow-sm animate-composer-tray gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="w-[3px] self-stretch rounded-full bg-accent-primary shrink-0" />
            {replyingTo.image ? (
              <img src={replyingTo.image} alt="Reply preview" className="w-8 h-8 rounded-lg object-cover flex-shrink-0 bg-black/10 dark:bg-white/10" />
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
                {replyingTo.decryptedText || replyingTo.text || (replyingTo.image ? imageSnippet(replyingTo) : replyingTo.file ? replyingTo.file.name : "Attachment")}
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
            <img
              src={imagePreview.preview}
              alt="Preview"
              onClick={() => setPreviewModalImage(imagePreview.preview)}
              className="w-14 h-14 object-cover rounded-xl border border-[var(--glass-border)] cursor-pointer hover:opacity-80 transition-opacity"
              title="Click to expand"
            />
            <button
              type="button"
              onClick={removeImage}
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
                className={`w-fit px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide transition-all shadow-sm cursor-pointer ${
                  isHD
                    ? "bg-accent-primary text-white ring-1 ring-accent-primary"
                    : "bg-black/10 text-zinc-500 dark:bg-white/10 dark:text-zinc-400 hover:bg-black/20 dark:hover:bg-white/20"
                }`}
                title={isHD ? "Sending in High Quality" : "Sending compressed"}
              >
                HD
              </button>
              <button
                type="button"
                onClick={() => setIsViewOnce((v) => !v)}
                className={`w-fit px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide transition-all shadow-sm flex items-center gap-0.5 cursor-pointer ${
                  isViewOnce
                    ? "bg-accent-primary text-white ring-1 ring-accent-primary"
                    : "bg-black/10 text-zinc-500 dark:bg-white/10 dark:text-zinc-400 hover:bg-black/20 dark:hover:bg-white/20"
                }`}
                title={isViewOnce ? "View-once ON: photo vanishes after opening" : "Send as view-once photo"}
              >
                <span className="material-symbols-outlined text-[12px]">counter_1</span>
                1×
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Emojis, GIFs & Stickers Popover */}
      {showMediaPicker && (
        <div
          ref={mediaPickerRef}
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
                  className={`pointer-events-none absolute top-0 left-0 rounded-lg bg-zinc-900 dark:bg-white shadow-sm z-0 ${
                    mediaTabIndicator.animate ? "sliding-indicator" : "sliding-indicator-static"
                  }`}
                  style={{
                    width: `${mediaTabIndicator.width}px`,
                    height: `${mediaTabIndicator.height}px`,
                    transform: `translate3d(${mediaTabIndicator.left}px, ${mediaTabIndicator.top}px, 0)`,
                  }}
                />
              )}
              <button
                data-media-tab="emojis"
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
                data-media-tab="gifs"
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
                data-media-tab="stickers"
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
                >
                  <Delete size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowMediaPicker(false)}
                className="text-theme-muted hover:text-theme-main p-1 rounded-full hover:bg-[var(--glass-hover)] transition-colors"
                title="Close picker"
              >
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
                    className="hover:scale-125 active:scale-95 transition-transform p-1 rounded-lg hover:bg-[var(--glass-hover)] text-sm sm:text-base flex-shrink-0 flex items-center justify-center emoji-text"
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <div className="emoji-picker-container w-full overflow-hidden flex-1 min-h-0 flex flex-col">
                <Suspense fallback={<div className="flex flex-col items-center justify-center flex-1 min-h-[240px]"><Loader className="size-6 animate-spin text-theme-muted mb-2" /><span className="text-xs text-theme-muted">Loading emojis...</span></div>}>
                  <EmojiPicker
                    theme={theme === "dark" ? "dark" : "light"}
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
                    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
                    await sendMessage({ text: "", image: gifUrl, isSticker });
                    window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
                  }}
                />
              </Suspense>
            </div>
          )}
        </div>
      )}

      {/* Redesigned 3-Column Attachment Grid Popover */}
      {showAttachMenu && (
        <div
          ref={attachMenuRef}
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
              { label: "Photos", icon: <ImageIcon size={17} />, tint: "bg-accent-primary/15 text-accent-primary", onClick: () => { fileInputRef.current?.click(); setShowAttachMenu(false); } },
              { label: "Camera", icon: <Camera size={17} />, tint: "bg-accent-secondary/15 text-accent-secondary", onClick: () => { fileInputRef.current?.click(); setShowAttachMenu(false); } },
              { label: "Document", icon: <FileText size={17} />, tint: "bg-black/[0.06] dark:bg-white/10 text-theme-main", onClick: () => { documentInputRef.current?.click(); setShowAttachMenu(false); } },
              { label: "Location", icon: <MapPin size={17} />, tint: "bg-emerald-500/15 text-emerald-500", onClick: handleShareLocation },
              { label: "Live location", icon: <span className="material-symbols-outlined text-[18px]">share_location</span>, tint: "bg-rose-500/15 text-rose-500", onClick: () => { setShowLiveMenu(true); setShowAttachMenu(false); } },
              { label: "Contact", icon: <User size={17} />, tint: "bg-sky-500/15 text-sky-500", onClick: () => { setShowContactModal(true); setShowAttachMenu(false); } },
              { label: "Poll", icon: <span className="material-symbols-outlined text-[18px]">poll</span>, tint: "bg-purple-500/15 text-purple-400", onClick: () => { setShowPollModal(true); setShowAttachMenu(false); } },
              { label: "Sketch", icon: <PenTool size={17} />, tint: "bg-amber-500/15 text-amber-400", onClick: () => { setShowDrawModal(true); setShowAttachMenu(false); } },
              { label: "Code", icon: <Code2 size={17} />, tint: "bg-cyan-500/15 text-cyan-400", onClick: () => { setShowCodeModal(true); setShowAttachMenu(false); } },
              ...(disappearingTimer ? [{ label: "Dictate", icon: <AudioLines size={17} />, tint: "bg-accent-primary/15 text-accent-primary", onClick: () => { setShowAttachMenu(false); toggleDictation(); } }] : []),
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1.5 rounded-2xl hover:bg-[var(--glass-hover)] active:scale-95 transition-all cursor-pointer ${item.label === "Dictate" ? "min-[370px]:hidden" : ""}`}
              >
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${item.tint}`}>
                  {item.icon}
                </div>
                <span className="text-[11px] font-medium text-theme-main truncate max-w-full">{item.label}</span>
              </button>
            ))}
          </div>

          <div className="h-px bg-[var(--glass-border)]" />

          <div className="flex flex-wrap items-center gap-1.5">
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
              className="flex-1 min-w-[90px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl bg-[var(--glass-hover)] hover:bg-blue-500/15 text-theme-main text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Clock size={13} className="text-blue-400" />
              <span>Schedule</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsWhisperMode(!isWhisperMode);
                setShowAttachMenu(false);
              }}
              className={`flex-1 min-w-[90px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-2xl text-[11px] font-semibold transition-colors cursor-pointer ${
                isWhisperMode ? "bg-rose-500/20 text-rose-400 ring-1 ring-rose-500/35" : "bg-[var(--glass-hover)] hover:bg-pink-500/15 text-theme-main"
              }`}
            >
              <span className="material-symbols-outlined text-[14px] text-pink-500">{isWhisperMode ? "visibility_off" : "visibility"}</span>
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

      {/* Live Location Duration Picker */}
      {showLiveMenu && (
        <div data-composer-options="" className="absolute bottom-full mb-2 left-2 sm:left-12 md:left-14 z-50 bg-[var(--glass-heavy)] backdrop-blur-2xl border border-[var(--glass-border)] rounded-3xl p-2 shadow-glass w-56 max-w-[calc(100vw-16px)] animate-scaleIn space-y-1">
          <div className="px-2.5 py-1 text-[10px] font-semibold text-theme-muted uppercase tracking-wider flex items-center justify-between">
            <span>Share live location for</span>
            <button
              type="button"
              onClick={() => setShowLiveMenu(false)}
              className="text-theme-muted hover:text-theme-main transition-colors"
              title="Close"
            >
              <X size={13} />
            </button>
          </div>
          {[
            { label: "15 minutes", minutes: 15 },
            { label: "1 hour", minutes: 60 },
            { label: "8 hours", minutes: 480 },
          ].map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => startLiveShare(opt.minutes)}
              className="w-full text-left px-2.5 py-2 rounded-2xl hover:bg-[var(--glass-hover)] text-theme-main text-xs font-medium transition-colors flex items-center justify-between"
            >
              <span>{opt.label}</span>
              <span className="material-symbols-outlined text-[15px] text-red-500">share_location</span>
            </button>
          ))}
          <p className="px-2.5 pb-1 text-[10px] text-theme-muted">
            Your position updates live until time runs out or you stop it.
          </p>
        </div>
      )}

      {/* Active live-share banner */}
      {liveShare && (
        <div className="mb-2 px-3 py-1.5 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-between text-xs text-red-400 animate-fadeIn">
          <div className="flex items-center gap-1.5 font-medium">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span>Sharing live location</span>
          </div>
          <button
            type="button"
            onClick={stopLiveShare}
            className="px-2.5 py-1 rounded-full bg-red-500/20 hover:bg-red-500/30 font-bold transition-colors"
          >
            Stop
          </button>
        </div>
      )}

      {/* Disappearing Timer Menu Popover */}
      {showTimerMenu && (
        <div data-composer-options="" ref={timerMenuRef} className="absolute bottom-full mb-2 right-2 sm:right-24 z-50 bg-[var(--glass-heavy)] backdrop-blur-2xl border border-[var(--glass-border)] rounded-2xl p-2 shadow-glass w-48 max-w-[calc(100vw-16px)] animate-scaleIn space-y-1 text-theme-main text-xs">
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
              className={`w-full text-left px-2.5 py-1.5 rounded-xl transition-all flex items-center justify-between ${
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
                  className="w-full text-left px-2.5 py-1.5 rounded-xl transition-all flex items-center justify-between hover:bg-[var(--glass-hover)] text-theme-main disabled:opacity-40"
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
      {showScheduleMenu && (
        <div data-composer-options="" ref={scheduleMenuRef} className="absolute bottom-full mb-2 right-2 sm:right-16 z-50 bg-[var(--glass-heavy)] backdrop-blur-2xl border border-[var(--glass-border)] rounded-2xl p-3 shadow-glass w-64 max-w-[calc(100vw-16px)] animate-scaleIn space-y-2 text-theme-main text-xs">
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
                className="px-2.5 py-1 rounded-xl bg-accent-primary text-white text-[11px] font-medium disabled:opacity-40"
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
          >
            <X size={13} />
          </button>
        </div>
      )}

      {previewModalImage && (
        <Suspense fallback={null}>
          <ImageModal
            imageUrl={previewModalImage}
            onClose={() => setPreviewModalImage(null)}
          />
        </Suspense>
      )}

      {showContactModal && (
        <Suspense fallback={null}>
          <ContactModal
            isOpen={showContactModal}
            onClose={() => setShowContactModal(false)}
            onSendContact={async (contact) => {
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              await sendMessage({ contact, text: "" });
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
            }}
          />
        </Suspense>
      )}

      {showPollModal && (
        <Suspense fallback={null}>
          <CreatePollModal
            isOpen={showPollModal}
            onClose={() => setShowPollModal(false)}
            onSubmit={async (pollData) => {
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              const res = await sendMessage({ text: "", poll: pollData });
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              return res;
            }}
          />
        </Suspense>
      )}

      {showLocationPickerModal && (
        <Suspense fallback={null}>
          <LocationPickerModal
            isOpen={showLocationPickerModal}
            onClose={() => setShowLocationPickerModal(false)}
            isLiveSharingAlready={Boolean(liveShare)}
            onSendLocation={async (data) => {
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              await sendMessage({
                text: data.caption || "",
                location: {
                  lat: data.lat,
                  lng: data.lng,
                  name: data.name,
                  address: data.address,
                },
              });
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
            }}
            onStartLiveShare={async (data) => {
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              const liveUntil = new Date(Date.now() + data.minutes * 60 * 1000).toISOString();
              const res = await sendMessage({
                text: data.caption || "",
                location: {
                  lat: data.coords.lat,
                  lng: data.coords.lng,
                  name: data.name,
                  address: data.address,
                },
                liveUntil,
              });
              window.dispatchEvent(new CustomEvent("pulse:scroll-to-bottom"));
              const messageId = res?.data?._id;
              if (!res.success || !messageId) return;
              setLiveShare({ messageId });
              liveLastPushRef.current = Date.now();
              try {
                liveWatchIdRef.current = navigator.geolocation.watchPosition(
                  async (pos) => {
                    if (Date.now() - liveLastPushRef.current < 8000) return;
                    liveLastPushRef.current = Date.now();
                    const id = liveShareRef.current?.messageId;
                    if (!id) return;
                    const out = await updateLiveLocation(id, pos.coords.latitude, pos.coords.longitude);
                    if (!out.success && out.expired) {
                      clearLiveWatch();
                      setLiveShare(null);
                    }
                  },
                  () => {},
                  { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
                );
              } catch {}
            }}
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
            >
              <Trash2 size={15} />
            </button>
            <button
              type="button"
              onClick={stopAndSendRecording}
              className="px-3.5 py-1 rounded-full bg-accent-primary hover:bg-accent-primary/80 text-white font-medium text-xs flex items-center gap-1 shadow-md shadow-accent-primary/25 transition-transform active:scale-95"
              title="Send voice note"
            >
              <Check size={14} />
              <span>Send</span>
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSendMessage} className="flex flex-col gap-1">
          <div className="relative">
            {typingShockwavesEnabled &&
              composerEchoes.map((echoId) => (
                <span
                  key={echoId}
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 border-2 animate-composer-echo ${
                    isComposerActive ? "rounded-[22px] sm:rounded-[26px]" : "rounded-[26px]"
                  }`}
                  style={{ borderColor: "rgb(var(--accent-primary-rgb) / 0.68)" }}
                />
              ))}
          <div
            data-focused={isComposerActive ? "true" : "false"}
            className={`composer-shell relative flex items-end gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1.5 min-h-[48px] capsule-typing-pulse ${
              isComposerActive ? "rounded-[22px] sm:rounded-[26px]" : "rounded-[26px]"
            } ${
              isTypingPulse && typingShockwavesEnabled ? "active" : ""
            }`}
          >
            {/* Rotating + Attachment Button */}
            <button
              ref={attachBtnRef}
              id="attach-button"
              type="button"
              onClick={() => {
                if (!showAttachMenu && isComposerActive) {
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
              onClick={() => {
                if (!showMediaPicker && isComposerActive) {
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

            {/* Text Input Field with Smooth Growth & Typing Rhythm Dot */}
            <div className="flex-1 flex items-center px-1 sm:px-2 min-w-0 relative">
              <textarea
                aria-label="Message"
                ref={inputRef}
                rows={1}
                onFocus={() => {
                  setIsFocused(true);
                  setShowAttachMenu(false);
                  setShowMediaPicker(false);
                  setShowTimerMenu(false);
                  setShowScheduleMenu(false);
                  setShowLiveMenu(false);
                }}
                onBlur={() => setIsFocused(false)}
                className="w-full bg-transparent py-2 px-1 text-theme-main placeholder:text-theme-muted/65 text-[15px] leading-[22px] focus:outline-none resize-none overflow-y-auto min-h-[38px] max-h-[136px] custom-scrollbar transition-[height] duration-100 ease-out"
                style={{ height: '38px' }}
                placeholder={
                  scheduledFor
                    ? "Schedule a message..."
                    : disappearingTimer
                    ? `Ephemeral (${disappearingTimer}s)...`
                    : editingMessage
                    ? "Edit message..."
                    : "Message..."
                }
                value={text}
                onChange={handleTextChange}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (text.trim() || imagePreview || documentFile) {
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
              {text.length > 0 && (
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full mx-1 shrink-0 transition-all duration-200 pointer-events-none ${
                    isTypingPulse && typingShockwavesEnabled
                      ? "scale-125 opacity-95"
                      : "bg-zinc-400 dark:bg-zinc-600 scale-90 opacity-25"
                  }`}
                  style={
                    isTypingPulse && typingShockwavesEnabled
                      ? { backgroundColor: "rgb(var(--accent-primary-rgb))" }
                      : undefined
                  }
                />
              )}
            </div>

            {/* In-capsule right actions: smooth morph between Mic/Camera and Send */}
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
              >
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
              >
                <Clock size={16} />
              </button>

              {/* Video Memo (laptop/tablet when empty) */}
              <button
                type="button"
                onClick={startVideoRecording}
                className={`w-9 h-9 rounded-full text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon items-center justify-center cursor-pointer ${
                  canSend ? "hidden" : "hidden sm:flex"
                }`}
                title="Record Video Note"
              >
                <MonitorPlay size={18} />
              </button>

              {/* Voice Typing / Dictation Button (graceful collapse on mobile when typing) */}
              <button
                type="button"
                onClick={toggleDictation}
                aria-label="Dictate message"
                className={`h-9 rounded-full flex items-center justify-center transition-all duration-300 ease-bounce-soft shrink-0 cursor-pointer overflow-hidden ${
                  isDictating
                    ? "w-9 bg-red-500 text-white animate-pulse shadow-glow ring-2 ring-red-400 opacity-100 scale-100"
                    : canSend
                    ? "w-0 sm:w-9 opacity-0 sm:opacity-100 scale-75 sm:scale-100 pointer-events-none sm:pointer-events-auto text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon"
                    : "w-9 opacity-100 scale-100 text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon"
                }`}
                title={isDictating ? "Listening... Click to stop" : "Dictate (voice to text)"}
              >
                <AudioLines size={18} className={isDictating ? "animate-bounce" : ""} />
              </button>

              {/* Voice Memo (animated collapse on mobile when Send expands) */}
              <button
                type="button"
                onClick={startRecording}
                data-primary="record"
                className={`h-9 rounded-full flex items-center justify-center transition-all duration-300 ease-bounce-soft shrink-0 cursor-pointer overflow-hidden ${
                  canSend
                    ? "w-0 sm:w-9 opacity-0 sm:opacity-100 scale-75 sm:scale-100 pointer-events-none sm:pointer-events-auto text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon"
                    : "w-9 opacity-100 scale-100 text-theme-muted hover:text-theme-main hover:bg-[var(--glass-hover)] bouncy-icon"
                }`}
                aria-label="Record Audio Note" title="Record Audio Note"
              >
                <span className="material-symbols-outlined text-[20px]">mic</span>
              </button>

              {/* Morphing Send Button */}
              <button
                ref={sendBtnRef}
                data-primary="send"
                type="submit"
                aria-disabled={!canSend}
                onMouseDown={(e) => {
                  wasFocusedBeforeSendRef.current = document.activeElement === inputRef.current;
                  e.preventDefault();
                }}
                onTouchStart={() => {
                  wasFocusedBeforeSendRef.current = document.activeElement === inputRef.current;
                }}
                onTouchEnd={() => {
                  if (canSend && wasFocusedBeforeSendRef.current) {
                    inputRef.current?.focus({ preventScroll: true });
                  }
                }}
                onClick={(e) => {
                  if (!canSend) {
                    e.preventDefault();
                    return;
                  }
                  if (wasFocusedBeforeSendRef.current) {
                    inputRef.current?.focus({ preventScroll: true });
                  }
                }}
                className={`h-9 rounded-full flex items-center justify-center transition-all duration-300 ease-bounce-soft overflow-hidden shrink-0 ${
                  canSend
                    ? "w-9 opacity-100 scale-100 bg-zinc-900 text-white dark:bg-white dark:text-[#0d0c11] shadow-[0_4px_16px_rgba(0,0,0,0.22)] dark:shadow-[0_4px_16px_rgba(255,255,255,0.2)] bouncy-icon cursor-pointer mr-0.5"
                    : "w-0 sm:w-9 opacity-0 sm:opacity-30 scale-75 sm:scale-95 pointer-events-none sm:pointer-events-auto bg-zinc-900/60 text-white dark:bg-white/40 dark:text-[#0d0c11] cursor-default"
                }`}
                aria-label="Send message" title="Send message"
              >
                {isSending || isUploading ? (
                  <Loader size={16} className="animate-spin" />
                ) : (
                  <span className="material-symbols-outlined text-[20px]">send</span>
                )}
              </button>
            </div>
          </div>
          </div>
        </form>
      )}

      {/* Interactive Whiteboard / Drawing Modal (lazy chunk, mounts only when opened) */}
      {showDrawModal && (
        <Suspense fallback={null}>
          <DrawSketchModal
            isOpen={showDrawModal}
            onClose={() => setShowDrawModal(false)}
            onSendSketch={handleSendSketch}
          />
        </Suspense>
      )}

      {/* Syntax-Highlighted Code Snippet Composer Modal (lazy chunk, mounts only when opened) */}
      {showCodeModal && (
        <Suspense fallback={null}>
          <CodeSnippetModal
            isOpen={showCodeModal}
            onClose={() => setShowCodeModal(false)}
            onSendSnippet={handleSendCodeSnippet}
          />
        </Suspense>
      )}
    </div>
  );
};

export default MessageInput;
