"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CallRole = "agent" | "visitor";

export type CallSignal = {
  action:
    | "invite"
    | "accept"
    | "decline"
    | "offer"
    | "answer"
    | "ice"
    | "end"
    | "claimed"
    | "transfer";
  callId: string;
  conversationId?: string;
  targetUserId?: string;
  targetAgent?: string;
  targetAgentName?: string;
  sdp?: string;
  candidate?: RTCIceCandidateInit | null;
  candidates?: RTCIceCandidateInit[];
  iceRestart?: boolean;
  from?: CallRole | "system" | "automation";
  reason?: string;
  durationSec?: number;
  seq?: number;
};

export type CallPhase =
  "idle" | "outgoing" | "incoming" | "connecting" | "active";

const ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
      "stun:stun.cloudflare.com:3478",
    ],
  },
];

const RING_TIMEOUT_MS = 60_000;
/**
 * How long to wait for ICE gathering before sending SDP (candidates are
 * embedded). Host candidates are instant and STUN usually answers well under
 * this; anything left over trickles in via the batched ICE path, so a short
 * window keeps call setup fast without hurting reachability.
 */
const ICE_GATHER_TIMEOUT_MS = 800;
/** Give up if the peer connection never reaches "connected". */
const CONNECT_TIMEOUT_MS = 20_000;
/** Batch trickled candidates left over after the gather timeout. */
const ICE_BATCH_MS = 150;
/** Allow a short ICE-recovery window before treating "disconnected" as fatal. */
const DISCONNECT_GRACE_MS = 6_000;

function newCallId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  return `call-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Wait until ICE gathering finishes or the timeout elapses. Sending one SDP
 * with the gathered candidates avoids dozens of per-candidate HTTP requests
 * (which made call setup slow) and makes signaling resilient to dropped SSE
 * events.
 */
function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs: number,
): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener("icegatheringstatechange", onChange);
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    pc.addEventListener("icegatheringstatechange", onChange);
    const timer = setTimeout(finish, timeoutMs);
  });
}

/**
 * WebRTC audio call state machine for the DeskNaija live chat.
 * Signaling is relayed over the existing per-conversation SSE bus.
 */
export function useVoiceCall({
  role,
  sendSignal,
  currentUserId,
}: {
  role: CallRole;
  sendSignal: (signal: CallSignal) => void | Promise<void>;
  /** Agent id, used to recognise transfer signals addressed to this client. */
  currentUserId?: string | null;
}) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [muted, setMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [callId, setCallId] = useState<string | null>(null);

  const phaseRef = useRef<CallPhase>("idle");
  const callIdRef = useRef<string | null>(null);
  const callConversationRef = useRef<string | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingOutIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteSetRef = useRef(false);
  const sdpSentRef = useRef(false);
  const offererRef = useRef(false);
  const restartAttemptedRef = useRef(false);
  const lastOfferSdpRef = useRef<string | null>(null);
  const lastAnswerSdpRef = useRef<string | null>(null);
  const secondsRef = useRef(0);
  const ringTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iceBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signalQueueRef = useRef<Promise<void>>(Promise.resolve());
  const sendRef = useRef(sendSignal);
  sendRef.current = sendSignal;
  const roleRef = useRef(role);
  roleRef.current = role;
  const currentUserIdRef = useRef(currentUserId ?? null);
  currentUserIdRef.current = currentUserId ?? null;
  /** Call ids this client was transferred away from (never re-join them). */
  const transferredAwayRef = useRef<Set<string>>(new Set());

  const updatePhase = useCallback((next: CallPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearRingTimer = useCallback(() => {
    if (ringTimerRef.current) {
      clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
  }, []);

  const clearConnectTimer = useCallback(() => {
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
  }, []);

  const clearDisconnectTimer = useCallback(() => {
    if (disconnectTimerRef.current) {
      clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }
  }, []);

  const clearIceBatchTimer = useCallback(() => {
    if (iceBatchTimerRef.current) {
      clearTimeout(iceBatchTimerRef.current);
      iceBatchTimerRef.current = null;
    }
  }, []);

  const teardown = useCallback(() => {
    clearRingTimer();
    clearConnectTimer();
    clearDisconnectTimer();
    clearIceBatchTimer();
    const pc = pcRef.current;
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        /* ignore */
      }
      pcRef.current = null;
    }
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    pendingIceRef.current = [];
    pendingOutIceRef.current = [];
    remoteSetRef.current = false;
    sdpSentRef.current = false;
    offererRef.current = false;
    restartAttemptedRef.current = false;
    lastOfferSdpRef.current = null;
    lastAnswerSdpRef.current = null;
    callIdRef.current = null;
    setCallId(null);
    callConversationRef.current = null;
    secondsRef.current = 0;
    setSeconds(0);
    setMuted(false);
  }, [
    clearConnectTimer,
    clearDisconnectTimer,
    clearIceBatchTimer,
    clearRingTimer,
  ]);

  const finish = useCallback(
    (message: string | null = null) => {
      teardown();
      updatePhase("idle");
      setError(message);
    },
    [teardown, updatePhase],
  );

  const send = useCallback((signal: CallSignal) => {
    const enriched: CallSignal = {
      ...signal,
      conversationId:
        signal.conversationId ?? callConversationRef.current ?? undefined,
    };
    try {
      void Promise.resolve(sendRef.current(enriched)).catch(() => {});
    } catch {
      /* signaling is best-effort */
    }
  }, []);

  const scheduleIceFlush = useCallback(
    (forCallId: string) => {
      if (iceBatchTimerRef.current) return;
      iceBatchTimerRef.current = setTimeout(() => {
        iceBatchTimerRef.current = null;
        const batch = pendingOutIceRef.current.splice(0);
        if (batch.length > 0 && callIdRef.current === forCallId) {
          send({ action: "ice", callId: forCallId, candidates: batch });
        }
      }, ICE_BATCH_MS);
    },
    [send],
  );

  const publishLocalOffer = useCallback(
    async (pc: RTCPeerConnection, forCallId: string, iceRestart: boolean) => {
      offererRef.current = true;
      sdpSentRef.current = false;
      pendingOutIceRef.current = [];
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        ...(iceRestart ? { iceRestart: true } : {}),
      });
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc, ICE_GATHER_TIMEOUT_MS);
      const sdp = JSON.stringify(pc.localDescription);
      // Candidates gathered so far are embedded in the SDP above.
      pendingOutIceRef.current = [];
      sdpSentRef.current = true;
      send({
        action: "offer",
        callId: forCallId,
        sdp,
        ...(iceRestart ? { iceRestart: true } : {}),
      });
    },
    [send],
  );

  const startConnectTimer = useCallback(
    (forCallId: string) => {
      clearConnectTimer();
      connectTimerRef.current = setTimeout(() => {
        connectTimerRef.current = null;
        if (
          phaseRef.current === "connecting" &&
          callIdRef.current === forCallId
        ) {
          send({
            action: "end",
            callId: forCallId,
            reason: "connection_timeout",
          });
          finish("Could not connect the call. Please try again.");
        }
      }, CONNECT_TIMEOUT_MS);
    },
    [clearConnectTimer, finish, send],
  );

  const tryIceRestart = useCallback(
    (pc: RTCPeerConnection, forCallId: string): boolean => {
      if (!offererRef.current || restartAttemptedRef.current) return false;
      if (pc.signalingState !== "stable") return false;
      restartAttemptedRef.current = true;
      updatePhase("connecting");
      startConnectTimer(forCallId);
      void (async () => {
        try {
          await publishLocalOffer(pc, forCallId, true);
        } catch {
          if (callIdRef.current === forCallId) finish("Call disconnected.");
        }
      })();
      return true;
    },
    [finish, publishLocalOffer, startConnectTimer, updatePhase],
  );

  const createPeer = useCallback(
    (forCallId: string) => {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        const candidate = e.candidate.toJSON();
        pendingOutIceRef.current.push(candidate);
        // Before the SDP is sent, candidates are embedded in localDescription.
        if (sdpSentRef.current) scheduleIceFlush(forCallId);
      };
      pc.ontrack = (e) => {
        const el = remoteAudioRef.current;
        if (el) {
          el.srcObject = e.streams[0] ?? new MediaStream([e.track]);
          void el.play().catch(() => {});
        }
      };
      pc.onconnectionstatechange = () => {
        if (pcRef.current !== pc) return;
        const state = pc.connectionState;
        if (state === "connected") {
          clearConnectTimer();
          clearDisconnectTimer();
          updatePhase("active");
        } else if (state === "disconnected") {
          if (!disconnectTimerRef.current) {
            disconnectTimerRef.current = setTimeout(() => {
              disconnectTimerRef.current = null;
              if (pcRef.current !== pc || phaseRef.current === "idle") return;
              if (
                pc.connectionState === "disconnected" ||
                pc.connectionState === "failed"
              ) {
                if (!tryIceRestart(pc, forCallId)) finish("Call disconnected.");
              }
            }, DISCONNECT_GRACE_MS);
          }
        } else if (state === "failed") {
          clearDisconnectTimer();
          if (!tryIceRestart(pc, forCallId)) finish("Call disconnected.");
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (pcRef.current !== pc) return;
        if (pc.iceConnectionState === "failed") {
          clearDisconnectTimer();
          if (!tryIceRestart(pc, forCallId)) finish("Call disconnected.");
        }
      };
      pcRef.current = pc;
      return pc;
    },
    [
      clearConnectTimer,
      clearDisconnectTimer,
      finish,
      scheduleIceFlush,
      tryIceRestart,
      updatePhase,
    ],
  );

  const attachLocalMedia = useCallback(async (pc: RTCPeerConnection) => {
    if (localStreamRef.current) return localStreamRef.current;
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error("Voice calling is not supported in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    localStreamRef.current = stream;
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    return stream;
  }, []);

  const flushIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !remoteSetRef.current) return;
    const queued = pendingIceRef.current;
    pendingIceRef.current = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(c);
      } catch {
        /* ignore stale candidates */
      }
    }
  }, []);

  const startCall = useCallback(
    async (conversationId?: string) => {
      if (phaseRef.current !== "idle") return;
      setError(null);
      const newId = newCallId();
      callIdRef.current = newId;
      setCallId(newId);
      if (conversationId) callConversationRef.current = conversationId;
      offererRef.current = false;
      restartAttemptedRef.current = false;
      updatePhase("outgoing");
      send({
        action: "invite",
        callId: newId,
        conversationId:
          conversationId ?? callConversationRef.current ?? undefined,
      });
      clearRingTimer();
      ringTimerRef.current = setTimeout(() => {
        if (phaseRef.current === "outgoing" && callIdRef.current === newId) {
          send({ action: "end", callId: newId, reason: "timeout" });
          finish("No answer. The other party did not pick up.");
        }
      }, RING_TIMEOUT_MS);
    },
    [clearRingTimer, finish, send, updatePhase],
  );

  const acceptCall = useCallback(async () => {
    const activeId = callIdRef.current;
    if (phaseRef.current !== "incoming" || !activeId) return;
    setError(null);
    updatePhase("connecting");
    startConnectTimer(activeId);
    try {
      const pc = createPeer(activeId);
      await attachLocalMedia(pc);
      send({ action: "accept", callId: activeId });
    } catch (e: unknown) {
      send({ action: "decline", callId: activeId, reason: "media_error" });
      finish(
        e instanceof Error ? e.message : "Could not access your microphone.",
      );
    }
  }, [
    attachLocalMedia,
    createPeer,
    finish,
    send,
    startConnectTimer,
    updatePhase,
  ]);

  const declineCall = useCallback(() => {
    const activeId = callIdRef.current;
    if (activeId) send({ action: "decline", callId: activeId });
    finish(null);
  }, [finish, send]);

  const hangup = useCallback(() => {
    const activeId = callIdRef.current;
    if (activeId)
      send({
        action: "end",
        callId: activeId,
        durationSec: secondsRef.current,
      });
    finish(null);
  }, [finish, send]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !muted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  }, [muted]);

  const processSignal = useCallback(
    async (signal: CallSignal) => {
      if (!signal || !signal.action) return;
      // Ignore our own broadcasts echoed back from the server.
      if (signal.from && signal.from === roleRef.current) return;

      const currentPhase = phaseRef.current;
      const activeId = callIdRef.current;

      if (signal.action === "invite") {
        // Duplicate invite for the call we are already handling (e.g. delivered
        // on both the conversation and tenant channels) - never decline it.
        if (activeId === signal.callId) return;
        if (currentPhase !== "idle") {
          send({ action: "decline", callId: signal.callId, reason: "busy" });
          return;
        }
        callIdRef.current = signal.callId;
        setCallId(signal.callId);
        callConversationRef.current = signal.conversationId ?? null;
        offererRef.current = false;
        restartAttemptedRef.current = false;
        lastOfferSdpRef.current = null;
        lastAnswerSdpRef.current = null;
        setError(null);
        updatePhase("incoming");
        return;
      }

      if (signal.action === "claimed") {
        if (currentPhase === "incoming" && signal.callId === activeId) {
          finish(null);
        }
        return;
      }

      if (signal.action === "transfer") {
        const me = currentUserIdRef.current;
        if (activeId === signal.callId && currentPhase !== "idle") {
          // I am on this call and it is being moved to someone else: leave
          // quietly. No "end" signal is sent - the visitor re-offers to the
          // new agent, and ending here would hang up on them.
          transferredAwayRef.current.add(signal.callId);
          finish(
            signal.targetAgentName
              ? `Call transferred to ${signal.targetAgentName}.`
              : "Call transferred.",
          );
          return;
        }
        const isTarget =
          !!me &&
          (signal.targetUserId === me || signal.targetAgent === me);
        if (
          isTarget &&
          currentPhase === "idle" &&
          !transferredAwayRef.current.has(signal.callId)
        ) {
          // I am the transfer target: stand by on this call id so the
          // visitor's re-offer is answered instead of dropped.
          callIdRef.current = signal.callId;
          setCallId(signal.callId);
          callConversationRef.current = signal.conversationId ?? null;
          offererRef.current = false;
          restartAttemptedRef.current = false;
          lastOfferSdpRef.current = null;
          lastAnswerSdpRef.current = null;
          setError(null);
          updatePhase("connecting");
          startConnectTimer(signal.callId);
        }
        return;
      }

      if (!activeId || signal.callId !== activeId) return;

      switch (signal.action) {
        case "accept": {
          if (currentPhase !== "outgoing") return;
          clearRingTimer();
          updatePhase("connecting");
          startConnectTimer(activeId);
          try {
            const pc = createPeer(activeId);
            await attachLocalMedia(pc);
            await publishLocalOffer(pc, activeId, false);
          } catch (e: unknown) {
            send({ action: "end", callId: activeId, reason: "media_error" });
            finish(
              e instanceof Error
                ? e.message
                : "Could not access your microphone.",
            );
          }
          return;
        }
        case "decline": {
          if (
            currentPhase === "outgoing" ||
            currentPhase === "incoming" ||
            currentPhase === "connecting"
          ) {
            finish(
              signal.reason === "busy"
                ? "The other party is busy."
                : "Call declined.",
            );
          }
          return;
        }
        case "offer": {
          try {
            const desc = JSON.parse(
              signal.sdp ?? "null",
            ) as RTCSessionDescriptionInit | null;
            if (!desc) return;
            // Duplicate delivery of an offer we already answered.
            if (signal.sdp && lastOfferSdpRef.current === signal.sdp) return;
            let pc = pcRef.current;
            if (pc) {
              if (pc.signalingState === "have-remote-offer") return;
              // Only a fresh (ICE-restart) offer is valid while stable.
              if (pc.signalingState !== "stable") return;
            } else {
              pc = createPeer(activeId);
              await attachLocalMedia(pc);
            }
            if (phaseRef.current === "incoming") {
              updatePhase("connecting");
            }
            if (!connectTimerRef.current && phaseRef.current !== "active") {
              startConnectTimer(activeId);
            }
            lastOfferSdpRef.current = signal.sdp ?? null;
            sdpSentRef.current = false;
            pendingOutIceRef.current = [];
            await pc.setRemoteDescription(desc);
            remoteSetRef.current = true;
            await flushIce();
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await waitForIceGathering(pc, ICE_GATHER_TIMEOUT_MS);
            const sdp = JSON.stringify(pc.localDescription);
            pendingOutIceRef.current = [];
            sdpSentRef.current = true;
            send({ action: "answer", callId: activeId, sdp });
          } catch {
            send({
              action: "end",
              callId: activeId,
              reason: "negotiation_failed",
            });
            finish("Could not establish the call.");
          }
          return;
        }
        case "answer": {
          try {
            const pc = pcRef.current;
            if (!pc) return;
            if (signal.sdp && lastAnswerSdpRef.current === signal.sdp) return;
            // Ignore duplicate or out-of-order answers instead of failing the call.
            if (pc.signalingState !== "have-local-offer") return;
            const desc = JSON.parse(
              signal.sdp ?? "null",
            ) as RTCSessionDescriptionInit | null;
            if (!desc) return;
            lastAnswerSdpRef.current = signal.sdp ?? null;
            await pc.setRemoteDescription(desc);
            remoteSetRef.current = true;
            await flushIce();
          } catch {
            send({
              action: "end",
              callId: activeId,
              reason: "negotiation_failed",
            });
            finish("Could not establish the call.");
          }
          return;
        }
        case "ice": {
          const incoming =
            signal.candidates && signal.candidates.length > 0
              ? signal.candidates
              : signal.candidate
                ? [signal.candidate]
                : [];
          if (incoming.length === 0) return;
          const pc = pcRef.current;
          if (pc && remoteSetRef.current) {
            for (const candidate of incoming) {
              try {
                await pc.addIceCandidate(candidate);
              } catch {
                /* ignore stale candidates */
              }
            }
          } else {
            pendingIceRef.current.push(...incoming);
          }
          return;
        }
        case "end": {
          finish(signal.reason === "busy" ? "The other party is busy." : null);
          return;
        }
        default:
          return;
      }
    },
    [
      attachLocalMedia,
      clearRingTimer,
      createPeer,
      finish,
      flushIce,
      publishLocalOffer,
      send,
      startConnectTimer,
      updatePhase,
    ],
  );

  // Serialize signal handling so SDP/ICE messages are applied strictly in order.
  const handleSignal = useCallback(
    (signal: CallSignal): Promise<void> => {
      const run = () => processSignal(signal);
      const next = signalQueueRef.current.then(run, run);
      signalQueueRef.current = next.catch(() => {});
      return next;
    },
    [processSignal],
  );

  // Active-call duration timer
  useEffect(() => {
    if (phase !== "active") return;
    const id = setInterval(() => {
      secondsRef.current += 1;
      setSeconds(secondsRef.current);
    }, 1000);
    return () => clearInterval(id);
  }, [phase]);

  // Release microphone/camera if the component unmounts mid-call.
  useEffect(() => {
    return () => {
      const activeId = callIdRef.current;
      if (activeId && phaseRef.current !== "idle") {
        send({
          action: "end",
          callId: activeId,
          durationSec: secondsRef.current,
        });
      }
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    phase,
    muted,
    seconds,
    error,
    callId,
    remoteAudioRef,
    startCall,
    acceptCall,
    declineCall,
    hangup,
    toggleMute,
    handleSignal,
    clearError: () => setError(null),
  };
}
