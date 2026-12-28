import { useGroupCallStore } from "./useGroupCallStore";
import { useChatStore } from "./useChatStore";
import { axiosInstance } from "../lib/axios";
import { create } from "zustand";
import { Capacitor } from "@capacitor/core";
import { setNativeCallAudioRoute } from "../lib/backgroundSync";
import { soundManager } from "../lib/sound";
import { notificationManager, showInAppBanner } from "../lib/notification";
import { useAuthStore } from "./useAuthStore";
import {
  getCallConfig,
  addCallTracks,
  createCallAnswer,
  findVideoSender,
  acquireCamera,
  applyTrackOrientation,
  getVideoConstraints,
  getDeviceLayout,
  acquireCallMediaStream,
  bindRemoteTracks,
  formatCallTimer,
} from "../lib/webrtcConfig";

let timerInterval = null;
let statsInterval = null;
let pendingIceCandidates = [];
let iceDisconnectTimeout = null;
let endBannerTimeout = null;
let noticeTimeout = null;
let makingOffer = false;
let lastAppliedOrientationKey = null;

const MAX_ICE_RESTARTS = 3;

const clearTimers = (get) => {
  try {
    const t = get()._timerInterval;
    if (t) clearInterval(t);
  } catch {}
  if (timerInterval) {
    try {
      clearInterval(timerInterval);
    } catch {}
    timerInterval = null;
  }
  if (statsInterval) {
    try {
      clearInterval(statsInterval);
    } catch {}
    statsInterval = null;
  }
  if (iceDisconnectTimeout) {
    try {
      clearTimeout(iceDisconnectTimeout);
    } catch {}
    iceDisconnectTimeout = null;
  }
};

const startStatsMonitor = (pc, get, set) => {
  if (statsInterval) {
    clearInterval(statsInterval);
    statsInterval = null;
  }
  let prevLost = 0;
  let prevPackets = 0;
  statsInterval = setInterval(async () => {
    if (!pc || pc.connectionState === "closed" || get().callState !== "connected") return;
    try {
      const stats = await pc.getStats();
      let rtt = null;
      let lost = 0;
      let total = 0;
      stats.forEach((report) => {
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.nominated) {
          if (typeof report.currentRoundTripTime === "number") {
            rtt = report.currentRoundTripTime;
          }
        }
        if (report.type === "inbound-rtp" && (report.kind === "audio" || report.kind === "video")) {
          lost += report.packetsLost || 0;
          total += (report.packetsReceived || 0) + (report.packetsLost || 0);
        }
      });
      const dLost = Math.max(0, lost - prevLost);
      const dTotal = Math.max(0, total - prevPackets);
      prevLost = lost;
      prevPackets = total;
      const lossRatio = dTotal > 0 ? dLost / dTotal : 0;

      let quality = "good";
      if ((rtt !== null && rtt > 0.42) || lossRatio > 0.08) quality = "poor";
      else if ((rtt !== null && rtt > 0.2) || lossRatio > 0.03) quality = "fair";

      if (get().connectionQuality !== quality) {
        set({ connectionQuality: quality });
      }
    } catch {}
  }, 3000);
};

const setupIceMonitoring = (pc, peerId, get, set) => {
  const attemptRestart = async () => {
    const { callState, _iceRestarts, activeSocket } = get();
    if (callState === "idle" || callState === "ended" || !pc || pc.signalingState === "closed") {
      return false;
    }
    if ((_iceRestarts || 0) >= MAX_ICE_RESTARTS || !activeSocket?.connected || !peerId) {
      return false;
    }
    set({ _iceRestarts: (_iceRestarts || 0) + 1, isReconnecting: true });
    try {
      if (pc.restartIce) pc.restartIce();
      makingOffer = true;
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      activeSocket.emit("renegotiateOffer", {
        to: peerId,
        signal: pc.localDescription,
      });
      return true;
    } catch (err) {
      console.warn("[PulseCall] ICE restart offer failed:", err);
      return false;
    } finally {
      makingOffer = false;
    }
  };

  const recoverOrEnd = async (title, subtitle) => {
    if (await attemptRestart()) return;
    const { peerConnection, activeSocket, callId, finishCallWithBanner } = get();
    if (peerConnection !== pc) return;
    activeSocket?.emit("endCall", { to: peerId, callId });
    finishCallWithBanner({ title, subtitle, tone: "warning" });
  };

  pc.oniceconnectionstatechange = async () => {
    if (get().peerConnection !== pc) return;
    const st = pc.iceConnectionState;
    if (st === "connected" || st === "completed") {
      if (iceDisconnectTimeout) {
        clearTimeout(iceDisconnectTimeout);
        iceDisconnectTimeout = null;
      }
      set({ _iceRestarts: 0, isReconnecting: false });
    } else if (st === "disconnected") {
      set({ isReconnecting: true });
      if (!iceDisconnectTimeout) {
        iceDisconnectTimeout = setTimeout(async () => {
          iceDisconnectTimeout = null;
          if (pc.iceConnectionState === "disconnected" || pc.iceConnectionState === "failed") {
            await recoverOrEnd("Connection lost", "Network dropped during the call");
          }
        }, 7000);
      }
    } else if (st === "failed") {
      if (iceDisconnectTimeout) {
        clearTimeout(iceDisconnectTimeout);
        iceDisconnectTimeout = null;
      }
      await recoverOrEnd("Connection failed", "Unable to establish media path");
    } else if (st === "closed") {
      if (iceDisconnectTimeout) {
        clearTimeout(iceDisconnectTimeout);
        iceDisconnectTimeout = null;
      }
      if (get().callState !== "idle" && get().callState !== "ended") {
        get().cleanupCall();
      }
    }
  };
};

let historyRequest = 0;

export const useCallStore = create((set, get) => ({
  callState: "idle", // 'idle' | 'calling' | 'incoming' | 'connected' | 'ended'
  callType: "video", // 'audio' | 'video'
  peerUser: null, // { _id, name, username, profilePic }
  localStream: null,
  remoteStream: null,
  isMuted: false,
  isVideoOff: false,
  isPeerMuted: false,
  isPeerVideoOff: false,
  isSpeakerOn: true,
  isScreenSharing: false,
  screenStream: null,
  currentFacingMode: "user", // 'user' | 'environment'
  hasMultipleCameras: false,
  isSwapped: false,
  isMinimized: false,
  isReconnecting: false,
  connectionQuality: "good", // 'good' | 'fair' | 'poor' | 'checking'
  callNotice: null,
  callEndBanner: null,
  liveReactions: [],
  peerIsPortrait: null,
  peerIsMobile: false,
  callDuration: 0,
  incomingSignal: null,
  callId: null,
  isAnswering: false,
  isStarting: false,
  peerConnection: null,
  activeSocket: null,
  _timerInterval: null,
  _iceRestarts: 0,

  setMinimized: (minimized) => set({ isMinimized: !!minimized }),

  showCallNotice: (msg) => {
    if (noticeTimeout) clearTimeout(noticeTimeout);
    set({ callNotice: msg || null });
    if (msg) {
      noticeTimeout = setTimeout(() => {
        set({ callNotice: null });
      }, 3600);
    }
  },

  clearNotice: () => get().showCallNotice(null),

  dismissEndBanner: () => {
    if (endBannerTimeout) {
      clearTimeout(endBannerTimeout);
      endBannerTimeout = null;
    }
    if (get().callState === "ended") {
      set({ callState: "idle", callEndBanner: null, peerUser: null });
    } else {
      set({ callEndBanner: null });
    }
  },

  finishCallWithBanner: ({ title, subtitle, tone = "neutral", delayMs = 1750 }) => {
    const snapshotPeer = get().peerUser;
    const duration = get().callDuration;
    const resolvedSubtitle =
      subtitle || (duration > 0 ? `Duration ${formatCallTimer(duration)}` : "");
    get().cleanupCall({ keepEndedBanner: true });
    if (endBannerTimeout) clearTimeout(endBannerTimeout);
    set({
      callState: "ended",
      peerUser: snapshotPeer,
      callEndBanner: {
        title: title || "Call ended",
        subtitle: resolvedSubtitle,
        tone,
      },
    });
    endBannerTimeout = setTimeout(() => {
      endBannerTimeout = null;
      if (get().callState === "ended") {
        set({ callState: "idle", peerUser: null, callEndBanner: null });
      }
    }, delayMs);
  },

  pushLocalReaction: (emoji, from = "self") => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const left = Math.floor(Math.random() * 58) + 21;
    set((state) => ({
      liveReactions: [...state.liveReactions.slice(-10), { id, emoji, left, from }],
    }));
    setTimeout(() => {
      set((state) => ({
        liveReactions: state.liveReactions.filter((r) => r.id !== id),
      }));
    }, 1700);
  },

  sendReaction: (emoji) => {
    if (!emoji) return;
    get().pushLocalReaction(emoji, "self");
    const { activeSocket, peerUser } = get();
    if (activeSocket?.connected && peerUser?._id) {
      activeSocket.emit("callReaction", { to: peerUser._id, emoji });
    }
  },

  sendLayoutUpdate: () => {
    const { activeSocket, peerUser, callState } = get();
    if (!activeSocket || !peerUser?._id || (callState !== "calling" && callState !== "connected")) return;
    const { isPortrait, isMobile } = getDeviceLayout();
    try {
      activeSocket.emit("peerLayout", {
        to: peerUser._id,
        isPortrait,
        isMobile,
      });
    } catch {}
  },

  syncVideoOrientation: async () => {
    const { callType, localStream, isScreenSharing, isVideoOff, currentFacingMode, callState } = get();
    if (callType !== "video" || isScreenSharing || isVideoOff || (callState !== "calling" && callState !== "connected")) return;
    const track = localStream?.getVideoTracks?.()?.[0];
    if (!track || track.readyState !== "live") return;
    const layout = getDeviceLayout();
    if (!layout.isMobile) return;
    const key = `${track.id}:${layout.isPortrait}`;
    if (lastAppliedOrientationKey === key) return;
    lastAppliedOrientationKey = key;
    await applyTrackOrientation(track, currentFacingMode, layout);
  },

  checkMultipleCameras: async () => {
    try {
      if (!navigator?.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === "videoinput");
      set({ hasMultipleCameras: videoInputs.length > 1 });
    } catch {
      set({ hasMultipleCameras: false });
    }
  },

  toggleSwapVideo: () => {
    set((state) => ({ isSwapped: !state.isSwapped }));
  },

  switchCamera: async () => {
    const { currentFacingMode, localStream, peerConnection, callType, isVideoOff } = get();
    if (callType !== "video") return;
    const nextFacing = currentFacingMode === "user" ? "environment" : "user";

    let newStream = null;
    let releasedOldFirst = false;
    try {
      if (!navigator?.mediaDevices?.getUserMedia || get().isScreenSharing || !localStream) return;
      const orientedConstraints = getVideoConstraints(nextFacing);
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          video: { ...orientedConstraints, facingMode: { exact: nextFacing } },
        });
      } catch {
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: orientedConstraints,
          });
        } catch {
          releasedOldFirst = true;
          const oldTrack = localStream?.getVideoTracks?.()?.[0];
          if (oldTrack) {
            try {
              oldTrack.stop();
            } catch {}
          }
          try {
            newStream = await navigator.mediaDevices.getUserMedia({
              video: { ...orientedConstraints, facingMode: { exact: nextFacing } },
            });
          } catch {
            newStream = await navigator.mediaDevices.getUserMedia({
              video: orientedConstraints,
            });
          }
        }
      }

      const newVideoTrack = newStream?.getVideoTracks()?.[0];
      if (get().localStream !== localStream || get().isScreenSharing) {
        newStream.getTracks().forEach(t => t.stop());
        return;
      }
      if (newVideoTrack) {
        newVideoTrack.enabled = !isVideoOff;
        if (localStream) {
          const oldVideoTrack = localStream.getVideoTracks()[0];
          if (oldVideoTrack && oldVideoTrack !== newVideoTrack) {
            try {
              oldVideoTrack.stop();
            } catch {}
            try {
              localStream.removeTrack(oldVideoTrack);
            } catch {}
          }
          try {
            localStream.addTrack(newVideoTrack);
          } catch {}
        }
        try {
          newStream.getTracks().forEach((t) => {
            if (t !== newVideoTrack) t.stop();
          });
        } catch {}

        if (peerConnection) {
          const senders = peerConnection.getSenders();
          const videoSender = senders.find((s) => s.track && s.track.kind === "video");
          if (videoSender) {
            await videoSender.replaceTrack(newVideoTrack);
          }
        }

        set({
          currentFacingMode: nextFacing,
          localStream: new MediaStream(localStream ? localStream.getTracks() : [newVideoTrack]),
        });
      } else {
        try {
          newStream?.getTracks()?.forEach((t) => t.stop());
        } catch {}
      }
    } catch (err) {
      try {
        newStream?.getTracks()?.forEach((t) => t.stop());
      } catch {}
      // Recover previous camera if Android HAL released old track before failing
      if (releasedOldFirst && !isVideoOff && get().localStream === localStream) {
        try {
          const fallback = await navigator.mediaDevices.getUserMedia({
            video: getVideoConstraints(currentFacingMode),
          });
          const restored = fallback?.getVideoTracks()?.[0];
          if (restored && localStream) {
            localStream.getVideoTracks().forEach((t) => {
              try {
                t.stop();
                localStream.removeTrack(t);
              } catch {}
            });
            localStream.addTrack(restored);
            const sender = peerConnection?.getSenders?.().find((s) => s.track?.kind === "video");
            await sender?.replaceTrack?.(restored);
            set({ localStream: new MediaStream(localStream.getTracks()) });
          }
        } catch {}
      }
      get().showCallNotice("Only one camera is accessible on this device");
      console.warn("[PulseCall] Failed to switch camera facingMode:", err);
    }
  },

  initSocketListeners: (socket) => {
    if (!socket) return;
    const prevSocket = get().activeSocket;
    if (prevSocket && prevSocket !== socket) {
      try {
        prevSocket.off("incomingCall");
        prevSocket.off("callAccepted");
        prevSocket.off("callRejected");
        prevSocket.off("callEnded");
        prevSocket.off("callHandledElsewhere");
        prevSocket.off("callUnavailable");
        prevSocket.off("iceCandidate");
        prevSocket.off("renegotiateOffer");
        prevSocket.off("renegotiateAnswer");
        prevSocket.off("peerToggleVideo");
        prevSocket.off("peerToggleMute");
        prevSocket.off("callReaction");
        prevSocket.off("peerLayout");
      } catch {}
    }
    set({ activeSocket: socket });

    socket.off("incomingCall");
    socket.off("callAccepted");
    socket.off("callRejected");
    socket.off("callEnded");
    socket.off("callHandledElsewhere");
    socket.off("callUnavailable");
    socket.off("iceCandidate");
    socket.off("renegotiateOffer");
    socket.off("renegotiateAnswer");
    socket.off("peerToggleVideo");
    socket.off("peerToggleMute");
    socket.off("callReaction");
    socket.off("peerLayout");

    socket.on("incomingCall", ({ signal, from, callType, callerInfo, deviceInfo, callId }) => {
      if (!signal || !from) return;
      if (get().callState === "incoming" && from === get().peerUser?._id &&
          (!callId || get().callId === callId)) return;
      const stateNow = get().callState;
      // Busy on an active call (dismiss brief 'ended' banner if a new call arrives)
      if ((stateNow !== "idle" && stateNow !== "ended") || useGroupCallStore.getState().localStream || useGroupCallStore.getState().joining) {
        socket.emit("rejectCall", { to: from, callId, reason: "busy" });
        return;
      }
      if (stateNow === "ended") {
        get().dismissEndBanner();
      }

      if (iceDisconnectTimeout) {
        try {
          clearTimeout(iceDisconnectTimeout);
        } catch {}
        iceDisconnectTimeout = null;
      }
      pendingIceCandidates = [];
      soundManager.playIncomingRing();
      if (!Capacitor.isNativePlatform()) notificationManager.sendNotification({
        title: `Incoming ${callType === "video" ? "Video" : "Voice"} Call`,
        body: `${callerInfo?.name || callerInfo?.username || "Someone"} is calling you...`,
        channelId: "pulse_calls_v2",
        tag: `call_${from}`,
        force: true,
        data: {
          type: "call",
          callType,
          callerId: from,
          callerName: callerInfo?.name || callerInfo?.username || "Someone",
        },
        onClick: () => window.focus(),
      });

      set({
        callState: "incoming",
        callType: callType || "video",
        peerUser: {
          _id: from,
          name: callerInfo?.name || callerInfo?.username || "Caller",
          username: callerInfo?.username || "Caller",
          profilePic: callerInfo?.profilePic,
        },
        incomingSignal: signal,
        callId: callId || null,
        isPeerMuted: false,
        isPeerVideoOff: false,
        isMinimized: false,
        isReconnecting: false,
        callEndBanner: null,
        callNotice: null,
        peerIsPortrait: deviceInfo?.isPortrait ?? callerInfo?.deviceInfo?.isPortrait ?? null,
        peerIsMobile: deviceInfo?.isMobile ?? callerInfo?.deviceInfo?.isMobile ?? false,
      });
    });

    socket.on("callAccepted", async ({ from, signal, deviceInfo, isVideoOff }) => {
      if (get().callState !== "calling" || !get().peerConnection || !signal ||
          (from && from !== get().peerUser?._id)) return;
      soundManager.stopRinging();
      const pc = get().peerConnection;
      if (pc && signal) {
        try {
          if (pc.signalingState !== "closed") {
            await pc.setRemoteDescription(new RTCSessionDescription(signal));
            while (pendingIceCandidates.length > 0) {
              const candidate = pendingIceCandidates.shift();
              try {
                await pc.addIceCandidate(new RTCIceCandidate(candidate));
              } catch (e) {
                console.warn("[PulseCall] Error adding queued ICE candidate:", e);
              }
            }
          }
        } catch (err) {
          console.error("[PulseCall] Error setting remote description on caller:", err);
          if (get().peerConnection === pc) get().endCall();
          return;
        }
      }

      if (get().peerConnection !== pc || get().callState !== "calling") return;
      if (Capacitor.isNativePlatform()) {
        setNativeCallAudioRoute(true);
      }

      try {
        if (timerInterval) clearInterval(timerInterval);
        const prev = get()._timerInterval;
        if (prev) clearInterval(prev);
      } catch {}

      set({
        callState: "connected",
        callDuration: 0,
        isReconnecting: false,
        connectionQuality: "good",
        ...(typeof isVideoOff === "boolean" ? { isPeerVideoOff: isVideoOff } : {}),
        ...(deviceInfo ? { peerIsPortrait: deviceInfo.isPortrait ?? null, peerIsMobile: !!deviceInfo.isMobile } : {}),
      });
      timerInterval = setInterval(() => {
        set((state) => ({ callDuration: state.callDuration + 1 }));
      }, 1000);
      set({ _timerInterval: timerInterval });

      if (pc) startStatsMonitor(pc, get, set);
    });

    socket.on("callRejected", (payload = {}) => {
      if (get().callState !== "calling" || (payload.from && payload.from !== get().peerUser?._id)) return;
      soundManager.stopRinging();
      soundManager.playCallEndSound();
      const reason = payload?.reason;
      get().finishCallWithBanner({
        title: reason === "busy" ? "Busy on another call" : "Call declined",
        subtitle: reason === "busy" ? "Try again in a moment" : "Recipient declined the call",
        tone: "danger",
      });
    });

    socket.on("callEnded", (payload = {}) => {
      if (!get().peerUser || (payload.from && payload.from !== get().peerUser._id)) return;
      soundManager.stopRinging();
      soundManager.playCallEndSound();
      const reason = payload?.reason;
      const wasIncomingOrCalling = get().callState === "incoming" || get().callState === "calling";
      if (reason === "timeout") {
        get().finishCallWithBanner({
          title: "No answer",
          subtitle: "Recipient didn't answer",
          tone: "warning",
        });
      } else if (wasIncomingOrCalling) {
        get().finishCallWithBanner({
          title: "Call cancelled",
          subtitle: "Caller hung up",
          tone: "neutral",
        });
      } else {
        get().finishCallWithBanner({
          title: "Call ended",
          tone: "neutral",
        });
      }
    });

    socket.on("callHandledElsewhere", ({ from } = {}) => {
      if (from && from !== get().peerUser?._id) return;
      if (get().callState !== "incoming") return;
      try {
        soundManager.stopRinging();
      } catch {}
      get().cleanupCall();
    });

    socket.on("callUnavailable", ({ message }) => {
      soundManager.stopRinging();
      soundManager.playCallEndSound();
      get().finishCallWithBanner({
        title: "Unavailable",
        subtitle: message || "User is currently offline or unavailable.",
        tone: "warning",
      });
    });

    socket.on("iceCandidate", async ({ candidate, from }) => {
      if (!candidate || (from && from !== get().peerUser?._id)) return;
      const pc = get().peerConnection;
      if (pc && pc.remoteDescription && pc.remoteDescription.type && pc.signalingState !== "closed") {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (err) {
          console.warn("[PulseCall] Error adding ICE candidate:", err);
        }
      } else {
        pendingIceCandidates.push(candidate);
      }
    });

    socket.on("renegotiateOffer", async ({ from, signal }) => {
      const pc = get().peerConnection;
      const activeSock = get().activeSocket;
      if (!pc || !signal || !activeSock || pc.signalingState === "closed") return;
      const myId = useAuthStore.getState().authUser?._id?.toString() || "";
      const polite = myId < String(from);
      const offerCollision = makingOffer || pc.signalingState !== "stable";
      if (offerCollision && !polite) {
        return;
      }
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        while (pendingIceCandidates.length > 0) {
          const c = pendingIceCandidates.shift();
          try {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          } catch {}
        }
        const answer = await createCallAnswer(pc);
        await pc.setLocalDescription(answer);
        activeSock.emit("renegotiateAnswer", {
          to: from,
          signal: pc.localDescription,
        });
      } catch (err) {
        console.warn("[PulseCall] Failed handling renegotiateOffer:", err);
      }
    });

    socket.on("renegotiateAnswer", async ({ signal }) => {
      const pc = get().peerConnection;
      if (!pc || !signal || pc.signalingState === "closed") return;
      try {
        if (pc.signalingState === "have-local-offer") {
          await pc.setRemoteDescription(new RTCSessionDescription(signal));
        }
      } catch (err) {
        console.warn("[PulseCall] Failed handling renegotiateAnswer:", err);
      }
    });

    socket.on("peerToggleVideo", ({ isVideoOff }) => {
      set((state) => ({
        isPeerVideoOff: !!isVideoOff,
        ...(!isVideoOff && state.callType === "audio" ? { callType: "video" } : {}),
      }));
    });

    socket.on("peerToggleMute", ({ isMuted }) => {
      set({ isPeerMuted: !!isMuted });
    });

    socket.on("callReaction", ({ from, emoji }) => {
      if (!emoji) return;
      get().pushLocalReaction(emoji, from || "peer");
    });

    socket.on("peerLayout", ({ isPortrait, isMobile }) => {
      set({
        peerIsPortrait: typeof isPortrait === "boolean" ? isPortrait : null,
        peerIsMobile: !!isMobile,
      });
    });
  },

  startCall: async ({ targetUser, callType = "video" }) => {
    if (get().isStarting) return;
    if (useGroupCallStore.getState().localStream || useGroupCallStore.getState().joining) {
      showInAppBanner({ title: "Group call active", body: "Leave the group call first." });
      return;
    }
    const stateNow = get().callState;
    if (stateNow === "ended") {
      get().dismissEndBanner();
    } else if (stateNow !== "idle") {
      return;
    }

    const currentAuthUser = useAuthStore.getState().authUser;
    const targetId = (targetUser?._id || targetUser?.id)?.toString();
    const myId = (currentAuthUser?._id || currentAuthUser?.id)?.toString();
    if (!targetUser || !targetId) return;

    if (myId && targetId === myId) {
      showInAppBanner({
        title: "Cannot place call",
        body: "Voice and video calls aren't available inside Saved Messages.",
      });
      return;
    }

    let socket = get().activeSocket || useAuthStore.getState().socket;
    if (!socket || !socket.connected) {
      try {
        useAuthStore.getState().connectSocket?.();
      } catch {}
      socket = get().activeSocket || useAuthStore.getState().socket;
      if (!socket || !socket.connected) {
        showInAppBanner({
          title: "Connection unavailable",
          body: "Reconnecting to Pulse network — please try again in a second.",
        });
        return;
      }
    }

    if (get().callState !== "idle") return;

    if (iceDisconnectTimeout) {
      try {
        clearTimeout(iceDisconnectTimeout);
      } catch {}
      iceDisconnectTimeout = null;
    }
    pendingIceCandidates = [];
    set({ isStarting: true });

    const wantVideo = callType === "video";
    const [{ stream, hasVideo, notice, error }, config] = await Promise.all([
      acquireCallMediaStream({
        wantVideo,
        facingMode: get().currentFacingMode,
      }),
      getCallConfig(),
    ]);

    set({ isStarting: false });
    if (get().callState !== "idle" || !socket.connected || get().activeSocket !== socket) {
      stream?.getTracks().forEach(t => t.stop());
      return;
    }
    if (error || !stream) {
      soundManager.stopRinging();
      showInAppBanner({
        title: "Call permission required",
        body: error || "Unable to access microphone or camera.",
      });
      return;
    }

    if (hasVideo) get().checkMultipleCameras();
    const effectiveType = hasVideo ? "video" : "audio";
    const currentSocket = get().activeSocket || socket;
    if (get().callState !== "idle" || !currentSocket) {
      stream.getTracks().forEach((t) => t.stop());
      soundManager.stopRinging();
      return;
    }

    soundManager.playOutgoingRing();
    const pc = new RTCPeerConnection(config);
    set({ _iceRestarts: 0 });
    addCallTracks(pc, stream, true);

    const remoteStream = new MediaStream();
    const refreshRemote = () => {
      if (get().peerConnection === pc) set({ remoteStream: new MediaStream(remoteStream.getTracks()) });
    };
    pc.ontrack = (event) => bindRemoteTracks(event, remoteStream, refreshRemote);

    pc.onicecandidate = (event) => {
      const activeSock = get().activeSocket || currentSocket;
      if (event.candidate && activeSock?.connected) {
        activeSock.emit("iceCandidate", {
          to: targetId,
          candidate: event.candidate,
        });
      }
    };

    setupIceMonitoring(pc, targetId, get, set);

    const peerObj = {
      _id: targetId,
      name: targetUser.name || targetUser.username,
      username: targetUser.username,
      profilePic: targetUser.profilePic,
    };

    set({
      callState: "calling",
      callType: effectiveType,
      peerUser: peerObj,
      localStream: stream,
      remoteStream,
      peerConnection: pc,
      isMuted: false,
      isVideoOff: effectiveType !== "video",
      isPeerMuted: false,
      isPeerVideoOff: effectiveType !== "video",
      isMinimized: false,
      isReconnecting: false,
      connectionQuality: "checking",
      callEndBanner: null,
      callDuration: 0,
    });

    if (notice) get().showCallNotice(notice);
    if (Capacitor.isNativePlatform()) {
      setNativeCallAudioRoute(true);
    }

    try {
      makingOffer = true;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (get().peerConnection !== pc || !currentSocket.connected) {
        if (get().peerConnection === pc) get().cleanupCall();
        return;
      }
      const deviceInfo = getDeviceLayout();
      currentSocket.emit("callUser", {
        userToCall: targetId,
        signalData: offer,
        callType: effectiveType,
        deviceInfo,
        callerInfo: {
          _id: currentAuthUser?._id,
          name: currentAuthUser?.username || "Pulse User",
          username: currentAuthUser?.username || "Pulse User",
          profilePic: currentAuthUser?.profilePic || "",
          deviceInfo,
        },
      });
    } catch (err) {
      console.error("[PulseCall] Error creating WebRTC offer:", err);
      get().cleanupCall();
    } finally {
      makingOffer = false;
    }
  },

  answerCall: async ({ audioOnly = false } = {}) => {
    if (get().callState !== "incoming" || get().isAnswering) return;
    soundManager.stopRinging();
    const { activeSocket, peerUser, incomingSignal, callType } = get();
    if (!activeSocket || !peerUser || !incomingSignal) return;
    set({ isAnswering: true });

    const wantVideo = callType === "video" && !audioOnly;
    const [{ stream, hasVideo, notice, error }, config] = await Promise.all([
      acquireCallMediaStream({
        wantVideo,
        facingMode: get().currentFacingMode,
      }),
      getCallConfig(),
    ]);

    if (get().incomingSignal !== incomingSignal) {
      stream?.getTracks().forEach(t => t.stop());
      set({ isAnswering: false });
      return;
    }
    if (error || !stream) {
      showInAppBanner({
        title: "Cannot answer call",
        body: error || "Microphone or camera unavailable.",
      });
      get().rejectCall();
      return;
    }

    if (hasVideo) get().checkMultipleCameras();
    if (get().callState !== "incoming" || !get().activeSocket) {
      stream.getTracks().forEach((t) => t.stop());
      set({ isAnswering: false });
      return;
    }

    const pc = new RTCPeerConnection(config);
    set({ _iceRestarts: 0 });
    addCallTracks(pc, stream, false);

    const remoteStream = new MediaStream();
    const refreshRemote = () => {
      if (get().peerConnection === pc) set({ remoteStream: new MediaStream(remoteStream.getTracks()) });
    };
    pc.ontrack = (event) => bindRemoteTracks(event, remoteStream, refreshRemote);

    pc.onicecandidate = (event) => {
      const activeSock = get().activeSocket || activeSocket;
      if (event.candidate && activeSock?.connected) {
        activeSock.emit("iceCandidate", {
          to: peerUser._id,
          candidate: event.candidate,
        });
      }
    };

    setupIceMonitoring(pc, peerUser._id, get, set);
    set({ peerConnection: pc, localStream: stream });

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(incomingSignal));

      while (pendingIceCandidates.length > 0) {
        const candidate = pendingIceCandidates.shift();
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (e) {
          console.warn("[PulseCall] Error adding buffered candidate on callee:", e);
        }
      }

      const answer = await createCallAnswer(pc);
      await pc.setLocalDescription(answer);

      const latestSocket = get().activeSocket;
      if (get().peerConnection !== pc || get().callState !== "incoming" || !latestSocket) {
        stream.getTracks().forEach((t) => t.stop());
        try {
          pc.close();
        } catch {}
        set({ isAnswering: false });
        return;
      }

      // If caller placed a video call, preserve video call mode so callee still watches caller's video
      // while reporting local camera off when answered audio-only or without a camera.
      const resolvedCallType = callType === "video" ? "video" : "audio";
      const localVideoOff = resolvedCallType !== "video" || !hasVideo;

      latestSocket.emit("answerCall", {
        to: peerUser._id,
        signal: answer,
        callId: get().callId,
        deviceInfo: getDeviceLayout(),
        isVideoOff: localVideoOff,
      });

      if (Capacitor.isNativePlatform()) {
        setNativeCallAudioRoute(true);
      }

      try {
        if (timerInterval) clearInterval(timerInterval);
        const prev = get()._timerInterval;
        if (prev) clearInterval(prev);
      } catch {}

      timerInterval = setInterval(() => {
        set((state) => ({ callDuration: state.callDuration + 1 }));
      }, 1000);

      set({
        callState: "connected",
        callType: resolvedCallType,
        localStream: stream,
        remoteStream,
        peerConnection: pc,
        callDuration: 0,
        isMuted: false,
        isVideoOff: localVideoOff,
        isPeerMuted: false,
        isPeerVideoOff: callType !== "video",
        isMinimized: false,
        isReconnecting: false,
        connectionQuality: "good",
        _timerInterval: timerInterval,
      });

      set({ isAnswering: false });
      notificationManager.clearNotification("call_" + peerUser._id);
      if (notice) get().showCallNotice(notice);
      startStatsMonitor(pc, get, set);
    } catch (err) {
      console.error("[PulseCall] Error answering WebRTC call:", err);
      if (get().peerConnection === pc) get().rejectCall();
    }
  },

  rejectCall: (reason = "declined") => {
    soundManager.stopRinging();
    const { activeSocket, peerUser } = get();
    if (activeSocket && peerUser) {
      activeSocket.emit("rejectCall", { to: peerUser._id, callId: get().callId, reason });
    }
    get().cleanupCall();
  },

  rejectCallWithMessage: async (text) => {
    const { peerUser } = get();
    const targetId = peerUser?._id;
    get().rejectCall("declined");
    if (!targetId || !text?.trim()) return;
    try {
      const { encryptMessage, getConversationKey, isEncryptedMessage } = await import("../lib/crypto");
      const authUser = useAuthStore.getState().authUser;
      const chatObj = { id: targetId, _id: targetId, type: "user" };
      let encryptedText = text.trim();
      let isEncrypted = false;
      if (authUser?._id) {
        const key = getConversationKey(chatObj, authUser._id);
        encryptedText = await encryptMessage(encryptedText, key);
        isEncrypted = isEncryptedMessage(encryptedText);
      }
      await axiosInstance.post(`/chat/send/${targetId}`, {
        text: encryptedText,
        isEncrypted,
      });
      useChatStore.getState().openChatById?.(targetId, "user", peerUser);
    } catch (err) {
      console.warn("[PulseCall] Quick-reply message failed:", err);
    }
  },

  endCall: () => {
    soundManager.stopRinging();
    soundManager.playCallEndSound();
    const { activeSocket, peerUser, callState, callDuration } = get();
    if (activeSocket && peerUser) {
      activeSocket.emit("endCall", { to: peerUser._id, callId: get().callId });
    }
    if (callState === "connected" && callDuration > 0) {
      get().finishCallWithBanner({
        title: "Call ended",
        subtitle: `Duration ${formatCallTimer(callDuration)}`,
        tone: "neutral",
      });
    } else {
      get().cleanupCall();
    }
  },

  toggleMute: () => {
    const { localStream, isMuted, activeSocket, peerUser } = get();
    const nextMuted = !isMuted;
    if (localStream) {
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    set({ isMuted: nextMuted });
    if (activeSocket && peerUser?._id) {
      activeSocket.emit("peerToggleMute", { to: peerUser._id, isMuted: nextMuted });
    }
  },

  toggleVideo: async () => {
    const { localStream, isVideoOff, activeSocket, peerUser, callType, peerConnection, currentFacingMode } = get();
    const existingVideoTracks = localStream?.getVideoTracks?.() || [];

    // Turning camera ON when we only had audio (voice call or audio-only answer fallback)
    if (isVideoOff && existingVideoTracks.length === 0) {
      if (!peerConnection || !localStream || get().isScreenSharing) return;
      const newVideoTrack = await acquireCamera(currentFacingMode);
      if (!newVideoTrack) {
        get().showCallNotice("Camera unavailable on this device");
        return;
      }
      if (get().peerConnection !== peerConnection || get().localStream !== localStream ||
          localStream.getVideoTracks().length || get().isScreenSharing) {
        newVideoTrack.stop();
        return;
      }

      const updatedLocal = localStream || new MediaStream();
      updatedLocal.addTrack(newVideoTrack);

      if (peerConnection && peerConnection.signalingState !== "closed") {
        const videoSender = findVideoSender(peerConnection);
        if (videoSender) {
          try {
            await videoSender.replaceTrack(newVideoTrack);
          } catch {
            updatedLocal.removeTrack(newVideoTrack);
            newVideoTrack.stop();
            get().showCallNotice("Unable to start video");
            return;
          }
        } else {
          peerConnection.addTrack(newVideoTrack, updatedLocal);
          if (activeSocket?.connected && peerUser?._id) {
            try {
              makingOffer = true;
              const offer = await peerConnection.createOffer();
              await peerConnection.setLocalDescription(offer);
              activeSocket.emit("renegotiateOffer", {
                to: peerUser._id,
                signal: peerConnection.localDescription,
              });
            } catch (err) {
              console.warn("[PulseCall] Renegotiate for camera upgrade failed:", err);
            } finally {
              makingOffer = false;
            }
          }
        }
      }

      set({
        callType: "video",
        isVideoOff: false,
        localStream: new MediaStream(updatedLocal.getTracks()),
      });
      if (activeSocket && peerUser?._id) {
        activeSocket.emit("peerToggleVideo", { to: peerUser._id, isVideoOff: false });
      }
      return;
    }

    if (callType !== "video" && existingVideoTracks.length === 0) return;

    const nextVideoOff = !isVideoOff;
    existingVideoTracks.forEach((track) => {
      track.enabled = !nextVideoOff;
    });
    set({ isVideoOff: nextVideoOff });
    if (activeSocket && peerUser?._id) {
      activeSocket.emit("peerToggleVideo", { to: peerUser._id, isVideoOff: nextVideoOff });
    }
  },

  toggleSpeaker: () => {
    // Browser playback mute only. Native calls use the Android output picker.
    set({ isSpeakerOn: !get().isSpeakerOn });
  },

  toggleScreenShare: async () => {
    const { isScreenSharing, peerConnection } = get();

    if (!isScreenSharing) {
      try {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          get().showCallNotice("Screen sharing isn't supported on this browser");
          return;
        }

        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        if (get().callState === "idle" || get().callState === "ended" || !get().peerConnection) {
          displayStream.getTracks().forEach((t) => t.stop());
          return;
        }
        const screenTrack = displayStream.getVideoTracks()[0];
        const wasVideoOff = get().isVideoOff;

        if (peerConnection) {
          const videoSender = findVideoSender(peerConnection);
          if (videoSender) {
            await videoSender.replaceTrack(screenTrack);
          } else {
            peerConnection.addTrack(screenTrack, displayStream);
            if (get().activeSocket?.connected && get().peerUser?._id) {
              try {
                makingOffer = true;
                const offer = await peerConnection.createOffer();
                await peerConnection.setLocalDescription(offer);
                get().activeSocket.emit("renegotiateOffer", {
                  to: get().peerUser._id,
                  signal: peerConnection.localDescription,
                });
              } catch {} finally {
                makingOffer = false;
              }
            }
          }
        }

        screenTrack.onended = () => {
          get().stopScreenShare();
        };

        set({
          callType: "video",
          isScreenSharing: true,
          screenStream: displayStream,
        });
        if (wasVideoOff && get().activeSocket?.connected && get().peerUser?._id) {
          get().activeSocket.emit("peerToggleVideo", { to: get().peerUser._id, isVideoOff: false });
        }
      } catch (err) {
        if (err.name !== "NotAllowedError") {
          console.error("Error starting screen share:", err);
        }
      }
    } else {
      get().stopScreenShare();
    }
  },

  stopScreenShare: async () => {
    const { screenStream, localStream, peerConnection, activeSocket, peerUser, isVideoOff } = get();
    const cameraTrack = localStream?.getVideoTracks?.()[0] || null;
    const hasCamera = Boolean(cameraTrack);

    if (peerConnection && peerConnection.signalingState !== "closed") {
      const videoSender = findVideoSender(peerConnection);
      if (videoSender) {
        try {
          await videoSender.replaceTrack(hasCamera ? cameraTrack : null);
        } catch {}
      }
    }

    if (screenStream) {
      screenStream.getTracks().forEach((track) => track.stop());
    }

    set({
      isScreenSharing: false,
      screenStream: null,
      ...(hasCamera ? {} : { isVideoOff: true }),
    });

    if ((!hasCamera || isVideoOff) && activeSocket?.connected && peerUser?._id) {
      activeSocket.emit("peerToggleVideo", { to: peerUser._id, isVideoOff: true });
    }
  },

  cleanupCall: ({ keepEndedBanner = false } = {}) => {
    clearTimers(get);
    if (noticeTimeout) {
      clearTimeout(noticeTimeout);
      noticeTimeout = null;
    }
    if (!keepEndedBanner && endBannerTimeout) {
      clearTimeout(endBannerTimeout);
      endBannerTimeout = null;
    }

    pendingIceCandidates = [];
    makingOffer = false;

    try {
      soundManager.stopRinging?.();
      const pId = get().peerUser?._id;
      if (pId) notificationManager.clearNotification(`call_${pId}`);
    } catch {}

    if (Capacitor.isNativePlatform()) {
      setNativeCallAudioRoute(false);
    }

    const { localStream, screenStream, remoteStream, peerConnection } = get();
    if (localStream) {
      try {
        localStream.getTracks().forEach((track) => track.stop());
      } catch {}
    }
    if (screenStream) {
      try {
        screenStream.getTracks().forEach((track) => track.stop());
      } catch {}
    }
    if (remoteStream) {
      try {
        remoteStream.getTracks().forEach((track) => track.stop());
      } catch {}
    }
    if (peerConnection) {
      try {
        peerConnection.ontrack = null;
        peerConnection.onicecandidate = null;
        peerConnection.oniceconnectionstatechange = null;
        peerConnection.onconnectionstatechange = null;
        peerConnection.close();
      } catch {}
    }

    set({
      callState: keepEndedBanner ? "ended" : "idle",
      ...(keepEndedBanner ? {} : { peerUser: null, callEndBanner: null }),
      localStream: null,
      remoteStream: null,
      screenStream: null,
      peerConnection: null,
      incomingSignal: null,
      isAnswering: false,
      isStarting: false,
      callId: null,
      callDuration: 0,
      isMuted: false,
      isVideoOff: false,
      isPeerMuted: false,
      isPeerVideoOff: false,
      isScreenSharing: false,
      currentFacingMode: "user",
      isSwapped: false,
      isMinimized: false,
      isReconnecting: false,
      connectionQuality: "good",
      callNotice: null,
      liveReactions: [],
      isSpeakerOn: true,
      peerIsPortrait: null,
      peerIsMobile: false,
      _timerInterval: null,
      _iceRestarts: 0,
    });

    if (useAuthStore.getState().authUser) get().getCallHistory();
    else historyRequest++;
  },

  callHistory: [],
  isCallHistoryLoading: false,

  getCallHistory: async () => {
    if (!useAuthStore.getState().authUser) return [];
    const request = ++historyRequest;
    set({ isCallHistoryLoading: true });
    try {
      const res = await axiosInstance.get("/calls?limit=50");
      if (request !== historyRequest) return [];
      set({ callHistory: res.data || [] });
      return res.data;
    } catch (error) {
      if (request === historyRequest) console.error("[PulseCall] Error fetching call history:", error);
      return [];
    } finally {
      if (request === historyRequest) set({ isCallHistoryLoading: false });
    }
  },

  clearCallHistory: async () => {
    const userId = useAuthStore.getState().authUser?._id;
    if (!userId) return { success: false };
    try {
      await axiosInstance.delete("/calls");
      if (userId !== useAuthStore.getState().authUser?._id) return { success: false };
      historyRequest++;
      set({ callHistory: [], isCallHistoryLoading: false });
      return { success: true };
    } catch (error) {
      console.error("[PulseCall] Error clearing call history:", error);
      return { success: false };
    }
  },
}));
