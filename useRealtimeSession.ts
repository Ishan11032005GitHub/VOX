import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentState, Diagnostics, TranscriptEntry } from "../types";

type SessionResult = {
  state: AgentState; error: string | null; transcript: TranscriptEntry[]; muted: boolean;
  level: number; diagnostics: Diagnostics; startedAt: number | null;
  start: () => Promise<void>; end: () => void; toggleMute: () => void; interrupt: () => void;
};

const emptyDiagnostics: Diagnostics = { rttMs: null, packetsLost: null, bitrateKbps: null, connection: "Offline", startedAt: null };
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

export function useRealtimeSession(): SessionResult {
  const [state, setState] = useState<AgentState>("disconnected");
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [diagnostics, setDiagnostics] = useState<Diagnostics>(emptyDiagnostics);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);
  const statsTimerRef = useRef<number>(0);
  const transcriptBuffers = useRef<Map<string, string>>(new Map());
  const previousOutbound = useRef<{ bytes: number; timestamp: number } | null>(null);
  const frameCounter = useRef(0);
  const startingRef = useRef(false);
  const startRef = useRef<(() => Promise<void>) | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const restoreContextRef = useRef(false);
  const transcriptRef = useRef<TranscriptEntry[]>([]);

  const addTranscript = useCallback((entry: TranscriptEntry) => {
    setTranscript((current) => {
      const index = current.findIndex((item) => item.id === entry.id);
      const next = index < 0 ? [...current, entry].slice(-100) : current.map((item, i) => i === index ? { ...item, ...entry } : item);
      transcriptRef.current = next;
      return next;
    });
  }, []);

  const sendEvent = useCallback((event: Record<string, unknown>) => {
    const channel = dcRef.current;
    if (channel?.readyState === "open") channel.send(JSON.stringify(event));
  }, []);

  const cleanup = useCallback(() => {
    window.cancelAnimationFrame(rafRef.current);
    window.clearInterval(statsTimerRef.current);
    if (retryTimerRef.current !== null) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    startingRef.current = false;
    dcRef.current?.close(); dcRef.current = null;
    pcRef.current?.getSenders().forEach((sender) => sender.track?.stop());
    pcRef.current?.close(); pcRef.current = null;
    micRef.current?.getTracks().forEach((track) => track.stop()); micRef.current = null;
    if (remoteAudioRef.current) { remoteAudioRef.current.pause(); remoteAudioRef.current.srcObject = null; remoteAudioRef.current.remove(); remoteAudioRef.current = null; }
    analyserRef.current?.disconnect(); analyserRef.current = null;
    void audioContextRef.current?.close(); audioContextRef.current = null;
    setLevel(0); setMuted(false); setDiagnostics(emptyDiagnostics);
  }, []);

  const end = useCallback(() => {
    cleanup(); previousOutbound.current = null; retryCountRef.current = 0; restoreContextRef.current = false; transcriptRef.current = []; setState("disconnected"); setError(null); setStartedAt(null);
  }, [cleanup]);

  const start = useCallback(async () => {
    if (startingRef.current || pcRef.current) return;
    startingRef.current = true;
    cleanup(); startingRef.current = true; setError(null); setState("connecting");
    if (!restoreContextRef.current) { setTranscript([]); transcriptRef.current = []; }
    transcriptBuffers.current.clear();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone access requires HTTPS or localhost and a supported browser.");
      // Ask for mic permission before minting credentials, so permission failures don't consume a token.
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
      micRef.current = mic;
      const tokenResponse = await fetch("/api/realtime/token", { method: "POST", headers: { "Content-Type": "application/json" } });
      const tokenPayload = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok) throw new Error(tokenPayload.error || `Could not create session (${tokenResponse.status}).`);
      const ephemeralKey = tokenPayload.value as string;
      if (!ephemeralKey) throw new Error("The server did not return a client credential.");

      const pc = new RTCPeerConnection(); pcRef.current = pc;
      const audio = document.createElement("audio"); audio.autoplay = true; audio.setAttribute("playsinline", ""); audio.setAttribute("aria-hidden", "true"); audio.style.display = "none"; document.body.appendChild(audio);
      remoteAudioRef.current = audio;
      pc.ontrack = (event) => {
        audio.srcObject = event.streams[0];
        void audio.play().catch(() => setError("Audio playback is blocked. Interact with the page and try again."));
        const context = new AudioContext(); audioContextRef.current = context;
        const source = context.createMediaStreamSource(event.streams[0]);
        const analyser = context.createAnalyser(); analyser.fftSize = 256; analyser.smoothingTimeConstant = 0.82;
        source.connect(analyser); analyserRef.current = analyser;
        const data = new Uint8Array(analyser.frequencyBinCount);
        const draw = () => {
          if (!analyserRef.current) return;
          analyserRef.current.getByteTimeDomainData(data);
          let sum = 0; for (const sample of data) { const value = (sample - 128) / 128; sum += value * value; }
          if (frameCounter.current++ % 3 === 0) setLevel(Math.min(1, Math.sqrt(sum / data.length) * 3.2));
          rafRef.current = requestAnimationFrame(draw);
        };
        draw();
      };
      pc.onconnectionstatechange = () => {
        const connection = pc.connectionState;
        setDiagnostics((d) => ({ ...d, connection: connection[0]?.toUpperCase() + connection.slice(1) }));
        if (connection === "connected") { setState((s) => s === "connecting" ? "listening" : s); retryCountRef.current = 0; }
        if (connection === "failed" || connection === "disconnected") {
          if (retryCountRef.current < 1 && retryTimerRef.current === null) {
            retryCountRef.current += 1; restoreContextRef.current = true;
            setState("connecting"); setError("Connection interrupted. Reconnecting…");
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              if (pcRef.current?.connectionState === "connected") { restoreContextRef.current = false; setError(null); setState("listening"); return; }
              cleanup(); void startRef.current?.();
            }, 1800);
          } else {
            cleanup(); setState("error"); setError(connection === "failed" ? "Connection failed. Check your network and try again." : "Connection interrupted. Please reconnect.");
          }
        }
      };
      mic.getTracks().forEach((track) => pc.addTrack(track, mic));
      const channel = pc.createDataChannel("realtime-events"); dcRef.current = channel;
      channel.onopen = () => {
        setState("listening");
        if (restoreContextRef.current) {
          const context = transcriptRef.current.slice(-12).map((item) => `${item.role === "user" ? "User" : "Assistant"}: ${item.text}`).join("\n");
          if (context) channel.send(JSON.stringify({ type: "session.update", session: { instructions: `You are an AI voice assistant; be transparent that you are AI, never imply you are human. Speak naturally and concisely, and code-switch naturally between English, Hindi and Hinglish to match the user. The connection has been restored. Use this recent transcript only as continuity context; do not repeat it unless asked.\n${context}` } }));
          restoreContextRef.current = false;
        }
      };
      channel.onmessage = (message) => {
        let event: any; try { event = JSON.parse(message.data); } catch { return; }
        switch (event.type) {
          case "input_audio_buffer.speech_started": setState("listening"); break;
          case "input_audio_buffer.speech_stopped": setState("thinking"); break;
          case "conversation.item.input_audio_transcription.completed":
            if (event.transcript?.trim()) addTranscript({ id: event.item_id || makeId(), role: "user", text: event.transcript.trim(), time: Date.now() });
            break;
          case "conversation.item.input_audio_transcription.failed":
            console.warn("Input transcription unavailable", event.error?.code || "unknown"); break;
          case "response.created": setState("thinking"); break;
          case "response.output_audio.delta": setState("speaking"); break;
          case "response.output_audio_transcript.delta": {
            const id = event.item_id || event.response_id || "assistant-live";
            const text = (transcriptBuffers.current.get(id) || "") + (event.delta || "");
            transcriptBuffers.current.set(id, text);
            addTranscript({ id, role: "assistant", text, time: Date.now(), partial: true }); break;
          }
          case "response.output_audio_transcript.done": {
            const id = event.item_id || event.response_id || "assistant-live";
            const text = event.transcript || transcriptBuffers.current.get(id) || "";
            if (text.trim()) addTranscript({ id, role: "assistant", text: text.trim(), time: Date.now(), partial: false });
            transcriptBuffers.current.delete(id); break;
          }
          case "response.output_text.delta": {
            const id = event.item_id || event.response_id || "assistant-live";
            const text = (transcriptBuffers.current.get(id) || "") + (event.delta || "");
            transcriptBuffers.current.set(id, text);
            addTranscript({ id, role: "assistant", text, time: Date.now(), partial: true }); break;
          }
          case "response.done": setState("listening"); break;
          case "error": cleanup(); setState("error"); setError(event.error?.message || "Realtime session error."); break;
          default: break;
        }
      };
      channel.onerror = () => { cleanup(); setState("error"); setError("Realtime event channel encountered an error."); };

      const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      const sdpResponse = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST", body: offer.sdp, headers: { Authorization: `Bearer ${ephemeralKey}`, "Content-Type": "application/sdp" }
      });
      if (!sdpResponse.ok) {
        const detail = await sdpResponse.text(); throw new Error(`Realtime connection rejected (${sdpResponse.status}): ${detail.slice(0, 240)}`);
      }
      await pc.setRemoteDescription({ type: "answer", sdp: await sdpResponse.text() });
      startingRef.current = false;
      const now = Date.now(); setStartedAt(now); setDiagnostics({ ...emptyDiagnostics, connection: "Connecting", startedAt: now });
      statsTimerRef.current = window.setInterval(async () => {
        const connection = pcRef.current; if (!connection) return;
        try {
          const stats = await connection.getStats(); let rtt: number | null = null; let lost: number | null = null; let bitrate: number | null = null;
          stats.forEach((report) => {
            if (report.type === "candidate-pair" && report.state === "succeeded" && report.currentRoundTripTime != null) rtt = Math.round(report.currentRoundTripTime * 1000);
            if (report.type === "inbound-rtp" && report.kind === "audio") lost = report.packetsLost ?? 0;
            if (report.type === "outbound-rtp" && report.kind === "audio" && report.bytesSent != null) {
              const previous = previousOutbound.current;
              if (previous && report.timestamp > previous.timestamp && report.bytesSent >= previous.bytes) bitrate = Math.round((report.bytesSent - previous.bytes) * 8 / (report.timestamp - previous.timestamp));
              previousOutbound.current = { bytes: report.bytesSent, timestamp: report.timestamp };
            }
          });
          setDiagnostics((d) => ({ ...d, rttMs: rtt, packetsLost: lost, bitrateKbps: bitrate }));
        } catch { /* Stats are best-effort; never invent values. */ }
      }, 2500);
    } catch (caught) {
      startingRef.current = false;
      cleanup(); setState("error");
      const err = caught instanceof Error ? caught : new Error("Unable to start the voice session.");
      if (err.name === "NotAllowedError") setError("Microphone permission was denied. Allow microphone access in your browser settings.");
      else if (err.name === "NotFoundError") setError("No microphone was found. Connect a microphone and try again.");
      else setError(err.message);
    }
  }, [addTranscript, cleanup]);

  const toggleMute = useCallback(() => {
    const next = !muted; micRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; }); setMuted(next);
  }, [muted]);

  const interrupt = useCallback(() => {
    sendEvent({ type: "response.cancel" });
    sendEvent({ type: "output_audio_buffer.clear" });
    setState("listening");
  }, [sendEvent]);

  useEffect(() => { startRef.current = start; }, [start]);
  useEffect(() => () => cleanup(), [cleanup]);
  return { state, error, transcript, muted, level, diagnostics, startedAt, start, end, toggleMute, interrupt };
}
