"use client";

import {
  onChildAdded,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
} from "firebase/database";
import { getFirebaseDb } from "./firebase";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
];

interface SignalPayload {
  from: string;
  type: "offer" | "answer" | "ice";
  sdp?: { type: RTCSdpType; sdp: string };
  candidate?: RTCIceCandidateInit;
  ts: number;
}

/**
 * Reliable Peer-to-Peer WebRTC mesh voice chat manager.
 * - Uses ephemeral `/rooms/{code}/voicePeers/{uid}` (with onDisconnect cleanup)
 *   for deterministic peer discovery (larger UID initiates offer -> zero glare).
 * - Uses ephemeral `/rooms/{code}/rtc/{targetUid}` inbox signals deleted immediately
 *   on receipt -> ZERO database storage retained.
 * - Buffers early ICE candidates until remoteDescription is set.
 * - Attaches hidden <audio> elements to document.body for reliable mobile/desktop playback.
 */
export class VoiceChatSession {
  private roomCode: string;
  private myUid: string;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
  private audioElements = new Map<string, HTMLAudioElement>();
  private unsubInbox: (() => void) | null = null;
  private unsubPeers: (() => void) | null = null;
  private muted = false;
  private stopped = false;
  private onPeersChange: (connectedPeerUids: string[]) => void;

  constructor(
    roomCode: string,
    myUid: string,
    onPeersChange: (connectedPeerUids: string[]) => void
  ) {
    this.roomCode = roomCode;
    this.myUid = myUid;
    this.onPeersChange = onPeersChange;
  }

  private emitPeers() {
    this.onPeersChange(Array.from(this.peers.keys()));
  }

  public async start(initialMuted = false): Promise<void> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error("Microphone is not supported on this browser or requires HTTPS.");
    }

    this.stopped = false;
    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    this.setMuted(initialMuted);

    const db = getFirebaseDb();
    const myInboxRef = ref(db, `rooms/${this.roomCode}/rtc/${this.myUid}`);
    const myPeerRef = ref(db, `rooms/${this.roomCode}/voicePeers/${this.myUid}`);
    const allPeersRef = ref(db, `rooms/${this.roomCode}/voicePeers`);

    // Clear any leftover inbox signals from a previous session
    await remove(myInboxRef).catch(() => {});

    onDisconnect(myInboxRef).remove().catch(() => {});
    onDisconnect(myPeerRef).remove().catch(() => {});

    // 1. Listen for incoming WebRTC signals
    this.unsubInbox = onChildAdded(myInboxRef, async (snap) => {
      const msg = snap.val() as SignalPayload | null;
      // Delete signal immediately so RTDB stays at 0 bytes
      remove(snap.ref).catch(() => {});
      if (this.stopped || !msg || !msg.from || msg.from === this.myUid) return;

      try {
        await this.handleSignal(msg);
      } catch {
        // Ignore transient WebRTC race
      }
    });

    // 2. Register myself in active voicePeers
    await set(myPeerRef, true);

    // 3. Watch active voicePeers and deterministically connect
    this.unsubPeers = onValue(allPeersRef, (snap) => {
      if (this.stopped) return;
      const val = (snap.val() as Record<string, boolean> | null) ?? {};
      const activeRemoteUids = new Set(
        Object.keys(val).filter((uid) => uid && uid !== this.myUid)
      );

      // Clean up peers who left voice
      for (const existingUid of Array.from(this.peers.keys())) {
        if (!activeRemoteUids.has(existingUid)) {
          this.cleanupPeer(existingUid);
        }
      }

      // Deterministic offerer: larger UID initiates offer to smaller UID
      for (const remoteUid of activeRemoteUids) {
        if (!this.peers.has(remoteUid) && this.myUid > remoteUid) {
          this.initiateOffer(remoteUid).catch(() => {});
        }
      }
    });
  }

  private async initiateOffer(remoteUid: string): Promise<void> {
    const pc = this.getOrCreatePeer(remoteUid);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const desc = pc.localDescription ?? offer;
    if (!desc.sdp) return;
    await this.sendSignal(remoteUid, {
      from: this.myUid,
      type: "offer",
      sdp: { type: desc.type, sdp: desc.sdp },
      ts: Date.now(),
    });
  }

  private async sendSignal(
    targetUid: string,
    payload: SignalPayload
  ): Promise<void> {
    const db = getFirebaseDb();
    const targetInbox = ref(db, `rooms/${this.roomCode}/rtc/${targetUid}`);
    await push(targetInbox, payload);
  }

  private getOrCreatePeer(remoteUid: string): RTCPeerConnection {
    const existing = this.peers.get(remoteUid);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.peers.set(remoteUid, pc);
    this.emitPeers();

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate && !this.stopped) {
        const json = ev.candidate.toJSON();
        this.sendSignal(remoteUid, {
          from: this.myUid,
          type: "ice",
          candidate: {
            candidate: json.candidate,
            sdpMid: json.sdpMid ?? undefined,
            sdpMLineIndex: json.sdpMLineIndex ?? undefined,
          },
          ts: Date.now(),
        }).catch(() => {});
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      let audio = this.audioElements.get(remoteUid);
      if (!audio) {
        audio = document.createElement("audio");
        audio.autoplay = true;
        audio.setAttribute("playsinline", "true");
        audio.style.display = "none";
        document.body.appendChild(audio);
        this.audioElements.set(remoteUid, audio);
      }
      audio.srcObject = stream;
      audio.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
        this.cleanupPeer(remoteUid);
      }
    };

    return pc;
  }

  private async flushPendingIce(remoteUid: string, pc: RTCPeerConnection) {
    const queued = this.pendingIce.get(remoteUid);
    if (!queued || queued.length === 0) return;
    this.pendingIce.delete(remoteUid);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidate
      }
    }
  }

  private async handleSignal(msg: SignalPayload): Promise<void> {
    const remoteUid = msg.from;

    if (msg.type === "offer" && msg.sdp) {
      const pc = this.getOrCreatePeer(remoteUid);
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      await this.flushPendingIce(remoteUid, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const desc = pc.localDescription ?? answer;
      if (!desc.sdp) return;
      await this.sendSignal(remoteUid, {
        from: this.myUid,
        type: "answer",
        sdp: { type: desc.type, sdp: desc.sdp },
        ts: Date.now(),
      });
      return;
    }

    if (msg.type === "answer" && msg.sdp) {
      const pc = this.peers.get(remoteUid);
      if (pc && pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        await this.flushPendingIce(remoteUid, pc);
      }
      return;
    }

    if (msg.type === "ice" && msg.candidate) {
      const pc = this.peers.get(remoteUid);
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
      } else {
        const list = this.pendingIce.get(remoteUid) ?? [];
        list.push(msg.candidate);
        this.pendingIce.set(remoteUid, list);
      }
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !mute;
      }
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private cleanupPeer(remoteUid: string): void {
    this.pendingIce.delete(remoteUid);
    const pc = this.peers.get(remoteUid);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // ignore
      }
      this.peers.delete(remoteUid);
    }
    const audio = this.audioElements.get(remoteUid);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      this.audioElements.delete(remoteUid);
    }
    this.emitPeers();
  }

  public stop(): void {
    this.stopped = true;
    if (this.unsubInbox) {
      this.unsubInbox();
      this.unsubInbox = null;
    }
    if (this.unsubPeers) {
      this.unsubPeers();
      this.unsubPeers = null;
    }
    for (const remoteUid of Array.from(this.peers.keys())) {
      this.cleanupPeer(remoteUid);
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    const db = getFirebaseDb();
    remove(ref(db, `rooms/${this.roomCode}/voicePeers/${this.myUid}`)).catch(() => {});
    remove(ref(db, `rooms/${this.roomCode}/rtc/${this.myUid}`)).catch(() => {});
  }
}
