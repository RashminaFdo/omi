"use client";

import {
  onChildAdded,
  onDisconnect,
  push,
  ref,
  remove,
} from "firebase/database";
import { getFirebaseDb } from "./firebase";

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

interface SignalPayload {
  from: string;
  type: "join" | "offer" | "answer" | "ice";
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  ts: number;
}

/**
 * Peer-to-peer WebRTC mesh voice chat manager.
 * Uses ephemeral Firebase RTDB inbox signals under `/rooms/{code}/rtc/{targetUid}`
 * that are immediately deleted upon receipt -> ZERO database storage retained!
 */
export class VoiceChatSession {
  private roomCode: string;
  private myUid: string;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private audioElements = new Map<string, HTMLAudioElement>();
  private unsubInbox: (() => void) | null = null;
  private muted = false;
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

  public async start(peerUids: string[]): Promise<void> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error("Microphone not supported on this browser.");
    }

    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    const db = getFirebaseDb();
    const myInboxRef = ref(db, `rooms/${this.roomCode}/rtc/${this.myUid}`);
    onDisconnect(myInboxRef).remove().catch(() => {});

    this.unsubInbox = onChildAdded(myInboxRef, async (snap) => {
      const msg = snap.val() as SignalPayload | null;
      // Delete signal immediately so RTDB stays at 0 bytes!
      remove(snap.ref).catch(() => {});
      if (!msg || !msg.from || msg.from === this.myUid) return;

      try {
        await this.handleSignal(msg);
      } catch {
        // ignore transient WebRTC glare/race
      }
    });

    // Announce presence to all other human UIDs currently in the room
    for (const targetUid of peerUids) {
      if (targetUid && targetUid !== this.myUid) {
        await this.sendSignal(targetUid, {
          from: this.myUid,
          type: "join",
          ts: Date.now(),
        });
      }
    }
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
      if (ev.candidate) {
        this.sendSignal(remoteUid, {
          from: this.myUid,
          type: "ice",
          candidate: ev.candidate.toJSON(),
          ts: Date.now(),
        }).catch(() => {});
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0];
      if (!stream) return;
      let audio = this.audioElements.get(remoteUid);
      if (!audio) {
        audio = document.createElement("audio");
        audio.autoplay = true;
        audio.setAttribute("playsinline", "true");
        this.audioElements.set(remoteUid, audio);
      }
      audio.srcObject = stream;
      audio.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === "failed" ||
        pc.connectionState === "closed" ||
        pc.connectionState === "disconnected"
      ) {
        this.cleanupPeer(remoteUid);
      }
    };

    return pc;
  }

  private async handleSignal(msg: SignalPayload): Promise<void> {
    const remoteUid = msg.from;

    if (msg.type === "join") {
      // Existing voice member initiates an offer to the newly joined voice peer
      const pc = this.getOrCreatePeer(remoteUid);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.sendSignal(remoteUid, {
        from: this.myUid,
        type: "offer",
        sdp: pc.localDescription ?? offer,
        ts: Date.now(),
      });
      return;
    }

    if (msg.type === "offer" && msg.sdp) {
      const pc = this.getOrCreatePeer(remoteUid);
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.sendSignal(remoteUid, {
        from: this.myUid,
        type: "answer",
        sdp: pc.localDescription ?? answer,
        ts: Date.now(),
      });
      return;
    }

    if (msg.type === "answer" && msg.sdp) {
      const pc = this.peers.get(remoteUid);
      if (pc && pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      }
      return;
    }

    if (msg.type === "ice" && msg.candidate) {
      const pc = this.peers.get(remoteUid);
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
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
      this.audioElements.delete(remoteUid);
    }
    this.emitPeers();
  }

  public stop(): void {
    if (this.unsubInbox) {
      this.unsubInbox();
      this.unsubInbox = null;
    }
    for (const remoteUid of Array.from(this.peers.keys())) {
      this.cleanupPeer(remoteUid);
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    const db = getFirebaseDb();
    remove(ref(db, `rooms/${this.roomCode}/rtc/${this.myUid}`)).catch(() => {});
  }
}
