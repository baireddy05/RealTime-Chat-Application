import { create } from "zustand";
import { Capacitor } from "@capacitor/core";
import { soundManager } from "../lib/sound";
import { showInAppBanner } from "../lib/notification";
import { requestNativeCallPermissions, setNativeCallAudioRoute } from "../lib/backgroundSync";
import { useAuthStore } from "./useAuthStore";
import {
  ICE_SERVERS,
  acquireCallMediaStream,
  bindRemoteTracks,
  getVideoConstraints,
} from "../lib/webrtcConfig";

let groupTimer = null;

export const useGroupCallStore = create((set, get) => ({
  groupCallState: "idle", // 'idle' | 'connected'
  callType: "video", // 'audio' | 'video'
  roomId: null,
  roomName: "",
  peers: {}, // { [userId]: RTCPeerConnection }
  participants: {}, // { [userId]: { userId, username, profilePic, isMuted, isVideoOff } }
  remoteStreams: {}, // { [userId]: MediaStream }
  activeGroupCalls: {}, // { [roomId]: { count, callType, participants } }
  localStream: null,
  screenStream: null,
  activeSocket: null,
  isMuted: false,
  isVideoOff: false,
  isSpeakerOn: true,
  isScreenSharing: false,
  isMinimized: false,
  currentFacingMode: "user",
  callDuration: 0,
  liveReactions: [],
  _iceQueue: {},

  setMinimized: (minimized) => set({ isMinimized: !!minimized }),

  pushReaction: (emoji, senderName = "You", userId = "self") => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const left = Math.floor(Math.random() * 58) + 21;
    set((state) => ({
      liveReactions: [...state.liveReactions.slice(-10), { id, emoji, senderName, userId, left }],
    }));
    setTimeout(() => {
      set((state) => ({
        liveReactions: state.liveReactions.filter((r) => r.id !== id),
      }));
    }, 1700);
  },

  sendGroupReaction: (emoji) => {
    const { activeSocket, roomId } = get();
    if (!emoji || !roomId) return;
    const me = useAuthStore.getState().authUser;
    get().pushReaction(emoji, me?.username || "You", me?._id || "self");
    activeSocket?.emit("groupCallReaction", { roomId, emoji });
  },

  initSocketListeners: (socket) => {
    if (!socket) return;
    const prev = get().activeSocket;
    if (prev && prev !== socket) {
      try {
        prev.off("allUsersInCall");
        prev.off("userJoinedGroupCall");
        prev.off("receivingReturnedGroupSignal");
        prev.off("userLeftGroupCall");
        prev.off("groupCallStarted");
        prev.off("groupCallEnded");
        prev.off("groupCallParticipantUpdated");
        prev.off("groupCallReaction");
      } catch {}
    }
    set({ activeSocket: socket });

    socket.off("allUsersInCall");
    socket.off("userJoinedGroupCall");
    socket.off("receivingReturnedGroupSignal");
    socket.off("userLeftGroupCall");
    socket.off("groupCallStarted");
    socket.off("groupCallEnded");
    socket.off("groupCallParticipantUpdated");
    socket.off("groupCallReaction");

    socket.on("groupCallStarted", ({ roomId, count, callType, participants }) => {
      if (!roomId) return;
      const rKey = String(roomId);
      set((state) => ({
        activeGroupCalls: {
          ...state.activeGroupCalls,
          [rKey]: {
            count: typeof count === "number" ? count : Math.max(1, state.activeGroupCalls[rKey]?.count || 1),
            callType: callType || state.activeGroupCalls[rKey]?.callType || "video",
            participants: participants || state.activeGroupCalls[rKey]?.participants || [],
          },
        },
      }));
    });

    socket.on("groupCallEnded", ({ roomId }) => {
      if (!roomId) return;
      const rKey = String(roomId);
      set((state) => {
        const next = { ...state.activeGroupCalls };
        delete next[rKey];
        return { activeGroupCalls: next };
      });
    });

    socket.on("groupCallParticipantUpdated", (meta) => {
      if (!meta?.userId) return;
      const uid = String(meta.userId);
      set((state) => ({
        participants: {
          ...state.participants,
          [uid]: { ...(state.participants[uid] || {}), ...meta, userId: uid },
        },
      }));
    });

    socket.on("groupCallReaction", ({ userId, username, emoji }) => {
      if (!emoji) return;
      get().pushReaction(emoji, username || "Member", userId || "peer");
    });

    socket.on("allUsersInCall", ({ users, participants }) => {
      const { localStream } = get();
      if (!localStream) return;
      const metaMap = { ...get().participants };
      (participants || []).forEach((p) => {
        if (p?.userId) metaMap[String(p.userId)] = { ...p, userId: String(p.userId) };
      });
      set({ participants: metaMap });

      (users || []).forEach((uidRaw) => {
        const userId = String(uidRaw);
        if (get().peers[userId]) return;
        try {
          const peer = get().createPeer(userId, true, localStream);
          set((state) => ({ peers: { ...state.peers, [userId]: peer } }));
        } catch {}
      });
    });

    socket.on("userJoinedGroupCall", async ({ signal, callerId, callerMeta }) => {
      const { localStream, activeSocket, roomId } = get();
      if (!localStream || !callerId) return;
      const cid = String(callerId);
      if (callerMeta) {
        set((state) => ({
          participants: {
            ...state.participants,
            [cid]: { ...(state.participants[cid] || {}), ...callerMeta, userId: cid },
          },
        }));
      }

      let peer = get().peers[cid];
      if (!peer) {
        try {
          peer = get().createPeer(cid, false, localStream);
        } catch {
          return;
        }
        set((state) => ({ peers: { ...state.peers, [cid]: peer } }));
      }

      try {
        if (signal?.candidate) {
          if (!peer.remoteDescription) {
            const q = { ...(get()._iceQueue || {}) };
            (q[cid] = q[cid] || []).push(new RTCIceCandidate(signal.candidate));
            set({ _iceQueue: q });
          } else {
            await peer.addIceCandidate(new RTCIceCandidate(signal.candidate));
          }
        } else if (signal?.sdp || signal?.type) {
          await peer.setRemoteDescription(new RTCSessionDescription(signal.sdp || signal));
          try {
            const q = { ...(get()._iceQueue || {}) };
            const pending = q[cid] || [];
            if (pending.length) {
              delete q[cid];
              set({ _iceQueue: q });
              for (const c of pending) {
                try {
                  await peer.addIceCandidate(c);
                } catch {}
              }
            }
          } catch {}
          if (signal.type === "offer" || signal.sdp?.type === "offer") {
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            activeSocket?.emit("returnGroupSignal", {
              signal: answer,
              callerId: cid,
              roomId,
            });
          }
        }
      } catch (err) {
        console.error("[PulseGroupCall] Error handling incoming group signal:", err);
      }
    });

    socket.on("receivingReturnedGroupSignal", async ({ signal, id, participantMeta }) => {
      if (!id) return;
      const uid = String(id);
      if (participantMeta) {
        set((state) => ({
          participants: {
            ...state.participants,
            [uid]: { ...(state.participants[uid] || {}), ...participantMeta, userId: uid },
          },
        }));
      }
      const peer = get().peers[uid];
      if (!peer) return;
      try {
        if (signal?.candidate) {
          if (!peer.remoteDescription) {
            const q = { ...(get()._iceQueue || {}) };
            (q[uid] = q[uid] || []).push(new RTCIceCandidate(signal.candidate));
            set({ _iceQueue: q });
          } else {
            await peer.addIceCandidate(new RTCIceCandidate(signal.candidate));
          }
        } else if (signal?.sdp || signal?.type) {
          await peer.setRemoteDescription(new RTCSessionDescription(signal.sdp || signal));
          try {
            const q = { ...(get()._iceQueue || {}) };
            const pending = q[uid] || [];
            if (pending.length) {
              delete q[uid];
              set({ _iceQueue: q });
              for (const c of pending) {
                try {
                  await peer.addIceCandidate(c);
                } catch {}
              }
            }
          } catch {}
        }
      } catch (err) {
        console.error("[PulseGroupCall] Error setting remote description:", err);
      }
    });

    socket.on("userLeftGroupCall", ({ userId }) => {
      if (!userId) return;
      const uid = String(userId);
      const { peers, remoteStreams, participants } = get();
      if (peers[uid]) {
        try {
          peers[uid].ontrack = null;
          peers[uid].onicecandidate = null;
          peers[uid].onnegotiationneeded = null;
          peers[uid].close();
        } catch {}
      }
      try {
        remoteStreams[uid]?.getTracks()?.forEach((t) => t.stop());
      } catch {}
      const newPeers = { ...peers };
      delete newPeers[uid];

      const newStreams = { ...remoteStreams };
      delete newStreams[uid];

      const newParticipants = { ...participants };
      delete newParticipants[uid];

      set({ peers: newPeers, remoteStreams: newStreams, participants: newParticipants });
    });
  },

  createPeer: (userToSignal, isInitiator, stream) => {
    if (!stream) throw new Error("No local stream");
    const uid = String(userToSignal);
    const peer = new RTCPeerConnection(ICE_SERVERS);

    try {
      stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    } catch {}

    const targetStream = new MediaStream();
    const notify = () => {
      set((state) => ({
        remoteStreams: {
          ...state.remoteStreams,
          [uid]: new MediaStream(targetStream.getTracks()),
        },
      }));
    };

    peer.ontrack = (e) => {
      bindRemoteTracks(e, targetStream, notify);
      try {
        const q = get()._iceQueue?.[uid] || [];
        if (q.length && peer.remoteDescription) {
          q.splice(0).forEach((c) => peer.addIceCandidate(c).catch(() => {}));
        }
      } catch {}
    };

    peer.onicecandidate = (event) => {
      const sock = get().activeSocket;
      if (event.candidate && sock?.connected) {
        sock.emit("signalGroupUser", {
          userToSignal: uid,
          roomId: get().roomId,
          signal: { candidate: event.candidate },
        });
      }
    };

    peer.oniceconnectionstatechange = async () => {
      if (peer.iceConnectionState === "failed" && peer.restartIce) {
        try {
          peer.restartIce();
          const offer = await peer.createOffer({ iceRestart: true });
          await peer.setLocalDescription(offer);
          get().activeSocket?.emit("signalGroupUser", {
            userToSignal: uid,
            roomId: get().roomId,
            signal: peer.localDescription,
          });
        } catch {}
      }
    };

    if (isInitiator) {
      peer.onnegotiationneeded = async () => {
        try {
          const offer = await peer.createOffer();
          await peer.setLocalDescription(offer);
          get().activeSocket?.emit("signalGroupUser", {
            userToSignal: uid,
            roomId: get().roomId,
            signal: offer,
          });
        } catch (err) {
          console.error("[PulseGroupCall] Error creating offer:", err);
        }
      };
    }

    return peer;
  },

  joinGroupCall: async (roomIdOrObj, options = {}) => {
    const roomId = typeof roomIdOrObj === "object" ? (roomIdOrObj.id || roomIdOrObj._id) : roomIdOrObj;
    const roomName =
      options.roomName ||
      (typeof roomIdOrObj === "object" ? roomIdOrObj.name : "") ||
      "Group Call";
    const requestedType = options.callType === "audio" ? "audio" : "video";

    if (!roomId) return;
    const cur = get();
    if (cur.groupCallState === "connected" && cur.roomId?.toString() === roomId?.toString()) {
      set({ isMinimized: false });
      return;
    }

    let socket = cur.activeSocket || useAuthStore.getState().socket;
    if (!socket || !socket.connected) {
      try {
        useAuthStore.getState().connectSocket?.();
      } catch {}
      socket = get().activeSocket || useAuthStore.getState().socket;
      if (!socket || !socket.connected) {
        showInAppBanner({
          title: "Connection unavailable",
          body: "Unable to join group call while offline.",
        });
        return;
      }
    }

    if (!cur.activeSocket) {
      get().initSocketListeners(socket);
    }

    if (cur.localStream) {
      try {
        cur.localStream.getTracks().forEach((t) => t.stop());
      } catch {}
    }

    await requestNativeCallPermissions();
    const { stream, hasVideo, notice, error } = await acquireCallMediaStream({
      wantVideo: requestedType === "video",
      facingMode: "user",
    });

    if (error || !stream) {
      showInAppBanner({
        title: "Permission required",
        body: error || "Microphone or camera unavailable for group calls.",
      });
      return;
    }

    const effectiveType = hasVideo ? "video" : "audio";
    const initialVideoOff = requestedType !== "video" || !hasVideo;

    soundManager.initContext();
    if (Capacitor.isNativePlatform()) {
      setNativeCallAudioRoute(true, true);
    }

    if (groupTimer) clearInterval(groupTimer);
    groupTimer = setInterval(() => {
      set((state) => ({ callDuration: state.callDuration + 1 }));
    }, 1000);

    set({
      localStream: stream,
      roomId: String(roomId),
      roomName,
      groupCallState: "connected",
      callType: requestedType === "video" ? "video" : effectiveType,
      isMuted: false,
      isVideoOff: initialVideoOff,
      isSpeakerOn: true,
      isScreenSharing: false,
      isMinimized: false,
      callDuration: 0,
      liveReactions: [],
    });

    if (notice) {
      showInAppBanner({ title: "Group Call", body: notice });
    }

    socket.emit("joinGroupCall", {
      roomId: String(roomId),
      callType: requestedType,
      isMuted: false,
      isVideoOff: initialVideoOff,
    });
  },

  leaveGroupCall: () => {
    const { activeSocket, roomId, localStream, screenStream, peers, remoteStreams } = get();
    if (groupTimer) {
      clearInterval(groupTimer);
      groupTimer = null;
    }

    if (activeSocket && roomId) {
      try {
        activeSocket.emit("leaveGroupCall", { roomId });
      } catch {}
    }

    try {
      localStream?.getTracks()?.forEach((t) => t.stop());
    } catch {}
    try {
      screenStream?.getTracks()?.forEach((t) => t.stop());
    } catch {}
    try {
      Object.values(remoteStreams || {}).forEach((s) => s?.getTracks()?.forEach((t) => t.stop()));
    } catch {}

    Object.values(peers).forEach((peer) => {
      try {
        peer.ontrack = null;
        peer.onicecandidate = null;
        peer.onnegotiationneeded = null;
        peer.oniceconnectionstatechange = null;
        peer.close();
      } catch {}
    });

    if (Capacitor.isNativePlatform()) {
      setNativeCallAudioRoute(false, false);
    }

    set({
      groupCallState: "idle",
      roomId: null,
      roomName: "",
      localStream: null,
      screenStream: null,
      peers: {},
      participants: {},
      remoteStreams: {},
      isMuted: false,
      isVideoOff: false,
      isSpeakerOn: true,
      isScreenSharing: false,
      isMinimized: false,
      callDuration: 0,
      liveReactions: [],
      _iceQueue: {},
    });
  },

  toggleMute: () => {
    const { localStream, isMuted, activeSocket, roomId } = get();
    const nextMuted = !isMuted;
    if (localStream) {
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    set({ isMuted: nextMuted });
    activeSocket?.emit("groupCallToggleMedia", { roomId, isMuted: nextMuted });
  },

  toggleVideo: async () => {
    const { localStream, isVideoOff, activeSocket, roomId, peers, currentFacingMode } = get();
    const videoTracks = localStream?.getVideoTracks?.() || [];

    if (isVideoOff && videoTracks.length === 0) {
      const { stream, hasVideo } = await acquireCallMediaStream({
        wantVideo: true,
        facingMode: currentFacingMode,
      });
      if (!hasVideo || !stream) {
        stream?.getTracks()?.forEach((t) => t.stop());
        showInAppBanner({ title: "Camera unavailable", body: "Cannot enable camera on this device." });
        return;
      }
      const newTrack = stream.getVideoTracks()[0];
      stream.getTracks().forEach((t) => {
        if (t !== newTrack) t.stop();
      });
      const updatedLocal = localStream || new MediaStream();
      updatedLocal.addTrack(newTrack);
      Object.values(peers || {}).forEach((peer) => {
        try {
          const sender = peer.getSenders().find((s) => s.track?.kind === "video");
          if (sender) sender.replaceTrack(newTrack);
          else peer.addTrack(newTrack, updatedLocal);
        } catch {}
      });
      set({
        callType: "video",
        isVideoOff: false,
        localStream: new MediaStream(updatedLocal.getTracks()),
      });
      activeSocket?.emit("groupCallToggleMedia", { roomId, isVideoOff: false });
      return;
    }

    const nextVideoOff = !isVideoOff;
    videoTracks.forEach((track) => {
      track.enabled = !nextVideoOff;
    });
    set({ isVideoOff: nextVideoOff });
    activeSocket?.emit("groupCallToggleMedia", { roomId, isVideoOff: nextVideoOff });
  },

  toggleSpeaker: () => {
    const next = !get().isSpeakerOn;
    set({ isSpeakerOn: next });
    if (Capacitor.isNativePlatform()) {
      setNativeCallAudioRoute(true, next);
    }
  },

  switchCamera: async () => {
    const { currentFacingMode, localStream, peers, isVideoOff } = get();
    const nextFacing = currentFacingMode === "user" ? "environment" : "user";
    let newStream = null;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: getVideoConstraints(nextFacing),
      });
      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) return;
      newTrack.enabled = !isVideoOff;
      if (localStream) {
        localStream.getVideoTracks().forEach((t) => {
          try {
            t.stop();
            localStream.removeTrack(t);
          } catch {}
        });
        localStream.addTrack(newTrack);
      }
      newStream.getTracks().forEach((t) => {
        if (t !== newTrack) t.stop();
      });
      Object.values(peers || {}).forEach((peer) => {
        try {
          const sender = peer.getSenders().find((s) => s.track?.kind === "video");
          sender?.replaceTrack(newTrack);
        } catch {}
      });
      set({
        currentFacingMode: nextFacing,
        localStream: new MediaStream(localStream ? localStream.getTracks() : [newTrack]),
      });
    } catch {
      try {
        newStream?.getTracks()?.forEach((t) => t.stop());
      } catch {}
    }
  },
}));
