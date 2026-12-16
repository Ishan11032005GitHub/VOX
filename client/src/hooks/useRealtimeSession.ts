import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentState, Diagnostics, TranscriptEntry } from "../types";
import { detectResponseModeCommand, detectStopCommand } from "../responseMode.mjs";
import type { ResponseMode } from "../responseMode.mjs";
import { cleanUserName, createAmbience, joinTranscript, MicNoiseGate, SpeechResampler } from "../audioFx";
import { buildDeviceLink } from "../deviceActions.mjs";
import type { Ambience } from "../audioFx";

type SessionSetup = {
  model: string;
  generationConfig: { responseModalities: string[] };
  systemInstruction?: { parts: Array<{ text: string }> };
  inputAudioTranscription?: Record<string, never>;
  outputAudioTranscription?: Record<string, never>;
  tools?: Array<Record<string, unknown>>;
  enableAffectiveDialog?: boolean;
  realtimeInputConfig?: unknown;
};

type TokenResponse = {
  token?: unknown;
  setup?: unknown;
  error?: unknown;
};

type GeminiServerMessage = {
  setupComplete?: object;
  error?: { message?: string };
  toolCall?: {
    functionCalls?: Array<{ id?: string; name?: string; args?: unknown }>;
  };
  serverContent?: {
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: { parts?: Array<{ inlineData?: { data?: string } }> };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
};

type SessionResult = {
  state: AgentState;
  error: string | null;
  transcript: TranscriptEntry[];
  muted: boolean;
  responseMode: ResponseMode;
  level: number;
  diagnostics: Diagnostics;
  startedAt: number | null;
  start: (userName?: string) => Promise<void>;
  ambienceOn: boolean;
  liveNews: boolean;
  userName: string;
  forgetName: () => void;
  replyLanguage: string;
  voice: VoiceName;
  agentPickerOpen: boolean;
  guests: VoiceName[];
  speakingAgent: VoiceName | null;
  dismissGuest: (agent: VoiceName) => void;
  prefetchToken: () => void;
  inviteAgent: (agent: VoiceName) => void;
  chooseAgent: (voice: VoiceName) => void;
  closeAgentPicker: () => void;
  setVoice: (voice: VoiceName, notice?: string) => void;
  pendingLink: { url: string; label: string } | null;
  clearLink: () => void;
  setLiveNews: (on: boolean) => void;
  toggleAmbience: () => void;
  end: () => void;
  toggleMute: () => void;
  toggleResponseMode: () => void;
  interrupt: () => void;
};

type SessionOptions = {
  runBrowserTool: (name: string, args: unknown) => Promise<unknown>;
};

const emptyDiagnostics: Diagnostics = { connection: "No active call", startedAt: null };
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const INPUT_RATE = 16_000;
const OUTPUT_RATE = 24_000;
// Follow-ups when the user goes quiet: after 9 s, then 15 s later, then 25 s later.
const IDLE_NUDGE_DELAYS = [9_000, 15_000, 25_000];
const IDLE_NUDGES = [
  "(The user hasn't answered for a few seconds. Follow up naturally in one short line: gently re-ask or rephrase what you last asked, or offer a relevant thought. Don't mention the silence.)",
  "(Still no answer. Check in briefly and warmly, by name if you know it, e.g. ask if they're still there. One short line.)",
  "(Still quiet. Say in one short line that you'll be right here whenever they need you.)"
];

function describeNow(date = new Date()) {
  const hour = date.getHours();
  const part = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 21 ? "evening" : "night";
  const when = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  return `${when} (${part}), time zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
}
const NEWS_KEY = "vox.liveNews";
const readLiveNews = () => { try { return localStorage.getItem(NEWS_KEY) !== "off"; } catch { return true; } };

export const VOICES = {
  Charon: { gender: "male", style: "Deep and calm" },
  Algieba: { gender: "male", style: "Smooth" },
  Puck: { gender: "male", style: "Upbeat" },
  Fenrir: { gender: "male", style: "Energetic" },
  Sulafat: { gender: "female", style: "Warm" },
  Aoede: { gender: "female", style: "Breezy" },
  Kore: { gender: "female", style: "Confident" },
  Leda: { gender: "female", style: "Youthful" }
} as const;
export type VoiceName = keyof typeof VOICES;
const VOICE_KEY = "vox.voice";
const AFFECTIVE_KEY = "vox.noAffective";
const NAME_KEY = "vox.userName";
const LANGUAGE_KEY = "vox.language";
const readStored = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const store = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage unavailable */ } };
const argsOf = (args: unknown) => (args && typeof args === "object" ? args : {}) as Record<string, unknown>;

function cleanLanguage(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/[^\p{L}\s()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 30) : "";
  return !text || /^(auto|automatic|default|normal|match)/i.test(text) ? "auto" : text;
}

function playChime(context: AudioContext | null) {
  if (!context) return;
  const now = context.currentTime;
  [880, 1320].forEach((frequency, i) => {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, now + i * 0.18);
    gain.gain.linearRampToValueAtTime(0.12, now + i * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.5);
    osc.connect(gain).connect(context.destination);
    osc.start(now + i * 0.18); osc.stop(now + i * 0.18 + 0.55);
  });
}

async function fetchWeather(args: unknown) {
  const place = argsOf(args).place;
  if (typeof place !== "string" || !place.trim()) return { error: "Ask the user which place they mean." };
  const response = await fetch(`/api/weather?place=${encodeURIComponent(place.trim())}`, { signal: AbortSignal.timeout(12_000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return { error: typeof payload.error === "string" ? payload.error : "The weather service is unavailable." };
  return payload;
}

async function fetchNews(args: unknown) {
  const input = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  const params = new URLSearchParams();
  if (typeof input.query === "string" && input.query.trim()) params.set("q", input.query.trim());
  if (typeof input.language === "string") params.set("lang", input.language);
  if (typeof input.country === "string") params.set("country", input.country);
  const response = await fetch(`/api/news?${params}`, { signal: AbortSignal.timeout(10_000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("[VOX] news feed failed", response.status, payload);
    return { error: "The live news feed could not be reached. Use Google Search for this instead." };
  }
  return payload;
}


function encodeBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i += 1) view.setInt16(i * 2, samples[i], true);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function decodePcm16(base64: string): Float32Array {
  const binary = atob(base64);
  const view = new DataView(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) view.setUint8(i, binary.charCodeAt(i));
  const samples = new Float32Array(Math.floor(binary.length / 2));
  for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 0x8000;
  return samples;
}

export function useRealtimeSession({ runBrowserTool }: SessionOptions): SessionResult {
  const [state, setState] = useState<AgentState>("disconnected");
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [muted, setMuted] = useState(false);
  const [responseMode, setResponseMode] = useState<ResponseMode>("voice");
  const [level, setLevel] = useState(0);
  const [diagnostics, setDiagnostics] = useState<Diagnostics>(emptyDiagnostics);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const socketReadyRef = useRef(false);
  const micRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<AudioNode | null>(null);
  const outLevelRef = useRef(0);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const activeRef = useRef(false);
  const answerPendingRef = useRef(false);
  // A session token fetched ahead of time (valid ~60 s for a new session) so dialling skips a round trip.
  const tokenCacheRef = useRef<{ voice: string; at: number; request: Promise<Response> } | null>(null);
  const requestToken = () => {
    const request = fetch("/api/realtime/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eligibilityConfirmed: true, voice: voiceRef.current }) });
    request.catch(() => undefined);
    return request;
  };
  const prefetchToken = useCallback(() => {
    const cached = tokenCacheRef.current;
    if (activeRef.current || (cached && cached.voice === voiceRef.current && Date.now() - cached.at < 40_000)) return;
    tokenCacheRef.current = { voice: voiceRef.current, at: Date.now(), request: requestToken() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const takeToken = () => {
    const cached = tokenCacheRef.current; tokenCacheRef.current = null;
    if (cached && cached.voice === voiceRef.current && Date.now() - cached.at < 45_000 && !restoreContextRef.current) return cached.request.then((r) => (r.ok ? r : requestToken()));
    return requestToken();
  };
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playbackSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlaybackTimeRef = useRef(0);
  const ignoreOutputRef = useRef(false);
  const responseModeRef = useRef<ResponseMode>("voice");
  const runBrowserToolRef = useRef(runBrowserTool);
  const rafRef = useRef<number>(0);
  const levelFrameRef = useRef(0);
  const connectionTimerRef = useRef<number | null>(null);
  const transcriptBuffersRef = useRef<{ user: { id: string; text: string } | null; assistant: { id: string; text: string } | null }>({ user: null, assistant: null });
  const startingRef = useRef(false);
  const startRef = useRef<(() => Promise<void>) | null>(null);
  const endRef = useRef<(() => void) | null>(null);
  const toggleMuteRef = useRef<(() => void) | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const restoreContextRef = useRef(false);
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const mountedRef = useRef(false);
  const sessionIdRef = useRef(0);
  const ambienceRef = useRef<Ambience | null>(null);
  const [ambienceOn, setAmbienceOn] = useState(true);
  const ambienceOnRef = useRef(true);
  const gateRef = useRef(new MicNoiseGate());
  const userNameRef = useRef(cleanUserName(readStored(NAME_KEY, "")));
  const [userName, setUserName] = useState(userNameRef.current);
  const languageRef = useRef(cleanLanguage(readStored(LANGUAGE_KEY, "auto")));
  const [replyLanguage, setReplyLanguage] = useState(languageRef.current);
  const [pendingLink, setPendingLink] = useState<{ url: string; label: string } | null>(null);
  const linkTimerRef = useRef<number | null>(null);
  const storedVoice = readStored(VOICE_KEY, "Charon");
  const voiceRef = useRef<VoiceName>(Object.hasOwn(VOICES, storedVoice) ? storedVoice as VoiceName : "Charon");
  const [voice, setVoiceState] = useState<VoiceName>(voiceRef.current);
  const affectiveOffRef = useRef(readStored(AFFECTIVE_KEY, "") === "1");
  const usedAffectiveRef = useRef(false);
  const guestResolversRef = useRef(new Set<() => void>());
  const guestsRef = useRef<VoiceName[]>([]);
  const [guests, setGuests] = useState<VoiceName[]>([]);
  const [speakingAgent, setSpeakingAgent] = useState<VoiceName | null>(null);
  const guestPlayingRef = useRef(false);
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const chooseAgentRef = useRef<(voice: VoiceName) => void>(() => undefined);
  const timersRef = useRef(new Map<number, { label: string; endsAt: number }>());
  const lastActivityRef = useRef(Date.now());
  const idleNudgesRef = useRef(0);
  const idleTimerRef = useRef<number | null>(null);
  const stateRef = useRef<AgentState>("disconnected");
  const mutedRef = useRef(false);
  const [liveNews, setLiveNewsState] = useState(readLiveNews);
  const liveNewsRef = useRef(liveNews);
  const pendingNoticeRef = useRef<string | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const duckTimerRef = useRef<number | null>(null);
  const speechChunksRef = useRef(0);
  const heldRef = useRef<Int16Array[]>([]);
  const bargeInRef = useRef(false);
  const playEndAtRef = useRef(0);
  stateRef.current = state;
  mutedRef.current = muted;
  runBrowserToolRef.current = runBrowserTool;

  const addTranscript = useCallback((entry: TranscriptEntry) => {
    setTranscript((current) => {
      const index = current.findIndex((item) => item.id === entry.id);
      const next = index < 0 ? [...current, entry].slice(-100) : current.map((item, i) => i === index ? { ...item, ...entry } : item);
      transcriptRef.current = next;
      return next;
    });
  }, []);

  const appendTranscript = useCallback((role: "user" | "assistant", delta: string) => {
    if (!delta.trim()) return;
    let buffer = transcriptBuffersRef.current[role];
    if (!buffer) {
      buffer = { id: makeId(), text: "" };
      transcriptBuffersRef.current[role] = buffer;
    }
    buffer.text = joinTranscript(buffer.text, delta);
    addTranscript({ id: buffer.id, role, speaker: role === "assistant" ? voiceRef.current : undefined, text: buffer.text.trimStart(), time: Date.now(), partial: true });
  }, [addTranscript]);

  const finalizeTranscript = useCallback((role: "user" | "assistant") => {
    const buffer = transcriptBuffersRef.current[role];
    if (buffer?.text.trim()) addTranscript({ id: buffer.id, role, speaker: role === "assistant" ? voiceRef.current : undefined, text: buffer.text.trim(), time: Date.now(), partial: false });
    transcriptBuffersRef.current[role] = null;
  }, [addTranscript]);

  const stopPlayback = useCallback(() => {
    if (playbackSourcesRef.current.size) playEndAtRef.current = Date.now();
    for (const resolve of guestResolversRef.current) resolve();
    guestResolversRef.current.clear();
    for (const source of playbackSourcesRef.current) {
      source.onended = null;
      try { source.stop(); } catch { /* The source may already have ended. */ }
      source.disconnect();
    }
    playbackSourcesRef.current.clear();
    ambienceRef.current?.setSpeaking(false);
    if (duckTimerRef.current !== null) { window.clearTimeout(duckTimerRef.current); duckTimerRef.current = null; }
    if (outputGainRef.current && audioContextRef.current) outputGainRef.current.gain.setTargetAtTime(1, audioContextRef.current.currentTime, 0.02);
    nextPlaybackTimeRef.current = audioContextRef.current?.currentTime ?? 0;
  }, []);

  const applyResponseMode = useCallback((mode: ResponseMode) => {
    responseModeRef.current = mode;
    if (mountedRef.current) setResponseMode(mode);
    if (mode === "text") stopPlayback();
    ambienceRef.current?.setEnabled(mode === "voice" && ambienceOnRef.current);
  }, [stopPlayback]);

  const cleanup = useCallback(() => {
    window.cancelAnimationFrame(rafRef.current);
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (connectionTimerRef.current !== null) {
      window.clearTimeout(connectionTimerRef.current);
      connectionTimerRef.current = null;
    }
    if (idleTimerRef.current !== null) {
      window.clearInterval(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    ambienceRef.current?.stop();
    ambienceRef.current = null;
    gateRef.current.reset();
    const socket = socketRef.current;
    socketRef.current = null;
    socketReadyRef.current = false;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    if (processorRef.current) {
      const node = processorRef.current as AudioNode & { onaudioprocess?: unknown; port?: MessagePort };
      if ("onaudioprocess" in node) node.onaudioprocess = null;
      if (node.port) node.port.onmessage = null;
      node.disconnect();
      processorRef.current = null;
    }
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    stopPlayback();
    analyserRef.current?.disconnect();
    analyserRef.current = null;
    outputGainRef.current?.disconnect();
    outputGainRef.current = null;
    speechChunksRef.current = 0;
    micRef.current?.getTracks().forEach((track) => track.stop());
    micRef.current = null;
    void audioContextRef.current?.close();
    audioContextRef.current = null;
    ignoreOutputRef.current = false;
  }, [stopPlayback]);

  // Keep the screen awake during a call (stops the phone auto-locking, which pauses the mic in many browsers).
  const holdWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } };
      if (!nav.wakeLock || document.visibilityState !== "visible" || wakeLockRef.current) return;
      const lock = await nav.wakeLock.request("screen");
      wakeLockRef.current = lock;
      (lock as unknown as EventTarget).addEventListener?.("release", () => { if (wakeLockRef.current === lock) wakeLockRef.current = null; });
    } catch { /* not supported or denied (e.g. battery saver) */ }
  }, []);
  const releaseWakeLock = useCallback(() => {
    const lock = wakeLockRef.current; wakeLockRef.current = null;
    void lock?.release().catch(() => undefined);
  }, []);

  const end = useCallback(() => {
    activeRef.current = false;
    releaseWakeLock();
    try { if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "none"; } catch { /* ignore */ }
    sessionIdRef.current += 1;
    for (const id of timersRef.current.keys()) window.clearTimeout(id);
    setAgentPickerOpen(false);
    guestsRef.current = [];
    setGuests([]);
    timersRef.current.clear();
    cleanup();
    startingRef.current = false;
    retryCountRef.current = 0;
    restoreContextRef.current = false;
    transcriptRef.current = [];
    transcriptBuffersRef.current = { user: null, assistant: null };
    applyResponseMode("voice");
    if (!mountedRef.current) return;
    setState("disconnected");
    setError(null);
    setStartedAt(null);
    setMuted(false);
    setLevel(0);
    setDiagnostics(emptyDiagnostics);
    setTranscript([]);
  }, [applyResponseMode, cleanup]);

  // Plays a guest agent's TTS audio (24 kHz PCM) through the same output chain; resolves when done or interrupted.
  const playGuestAudio = (base64: string) => new Promise<void>((resolve) => {
    const context = audioContextRef.current;
    const analyser = analyserRef.current;
    if (!context || !analyser || responseModeRef.current === "text") { resolve(); return; }
    const samples = decodePcm16(base64);
    if (!samples.length) { resolve(); return; }
    const buffer = context.createBuffer(1, samples.length, OUTPUT_RATE);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);
    const done = () => { guestResolversRef.current.delete(done); guestPlayingRef.current = false; resolve(); };
    guestResolversRef.current.add(done);
    source.onended = () => { playbackSourcesRef.current.delete(source); if (!playbackSourcesRef.current.size) playEndAtRef.current = Date.now(); source.disconnect(); ambienceRef.current?.setSpeaking(false); lastActivityRef.current = Date.now(); done(); };
    const startAt = Math.max(context.currentTime + 0.15, nextPlaybackTimeRef.current);
    source.start(startAt);
    nextPlaybackTimeRef.current = startAt + buffer.duration;
    playbackSourcesRef.current.add(source);
    guestPlayingRef.current = true;
    ambienceRef.current?.setSpeaking(true);
  });

  const askAgent = async (args: unknown, hops = 0): Promise<unknown> => {
    const input = argsOf(args);
    const agent = Object.keys(VOICES).find((v) => typeof input.agent === "string" && v.toLowerCase() === input.agent.trim().toLowerCase()) as VoiceName | undefined;
    const host = voiceRef.current;
    if (!agent) return { error: `Unknown agent. Agents: ${Object.keys(VOICES).join(", ")}.` };
    if (agent === host) return { error: `You are ${host}; answer yourself.` };
    if (!guestsRef.current.includes(agent)) {
      if (guestsRef.current.length >= 4) return { error: "The call is full (four guests). Dismiss someone first." };
      guestsRef.current = [...guestsRef.current, agent];
      setGuests(guestsRef.current);
    }
    setSpeakingAgent(agent);
    setState("thinking");
    try {
      const response = await fetch("/api/agents/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          agent, host, request: typeof input.request === "string" ? input.request : "",
          roster: guestsRef.current, userName: userNameRef.current, language: languageRef.current, liveNews: liveNewsRef.current,
          transcript: transcriptRef.current.slice(-24).map((entry) => ({ speaker: entry.role === "user" ? (userNameRef.current || "User") : entry.speaker ?? host, text: entry.text }))
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload.text !== "string") return { error: typeof payload.error === "string" ? payload.error : `${agent} couldn't respond.` };
      addTranscript({ id: makeId(), role: "assistant", speaker: agent, text: payload.text, time: Date.now() });
      setState("speaking");
      if (typeof payload.audio === "string") await playGuestAudio(payload.audio);
      lastActivityRef.current = Date.now();
      const passTo = typeof payload.passTo === "string" ? payload.passTo as VoiceName : null;
      if (passTo && passTo !== host && hops < 2) {
        const next = await askAgent({ agent: passTo, request: `${agent} passed this to you.` }, hops + 1);
        return { agent, said: payload.text, then: next };
      }
      return {
        agent, said: payload.text,
        note: payload.audio ? `${agent} has spoken in their own voice. Don't repeat it.${passTo === host ? ` ${agent} passed it back to you; respond briefly.` : ""}` : `${agent}'s voice is unavailable; their reply is shown on screen. Mention it in one line.`
      };
    } catch {
      return { error: `${agent} couldn't respond right now.` };
    } finally {
      setSpeakingAgent(null);
    }
  };
  const askAgentRef = useRef(askAgent);
  askAgentRef.current = askAgent;

  const dismissGuest = useCallback((agent: VoiceName) => {
    guestsRef.current = guestsRef.current.filter((g) => g !== agent);
    setGuests(guestsRef.current);
  }, []);

  const fireTimer = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (!timer) return;
    timersRef.current.delete(id);
    playChime(audioContextRef.current);
    const socket = socketRef.current;
    if (socket && socketReadyRef.current && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: `(Timer finished: "${timer.label}". Tell the user right now, in one short line.)` }] }], turnComplete: true } }));
    }
  }, []);

  // Local assistant tools. Returns undefined for tools handled elsewhere (browser tools).
  const assistantTool = (name: string, args: unknown): unknown => {
    const input = argsOf(args);
    if (name === "set_timer") {
      const seconds = Math.round(Number(input.seconds));
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86_400) return { error: "Timers must be between 1 second and 24 hours." };
      if (timersRef.current.size >= 10) return { error: "Ten timers are already running." };
      const label = typeof input.label === "string" && input.label.trim() ? input.label.trim().slice(0, 60) : `${seconds} second timer`;
      const id = window.setTimeout(() => fireTimer(id), seconds * 1000);
      timersRef.current.set(id, { label, endsAt: Date.now() + seconds * 1000 });
      return { ok: true, label, seconds };
    }
    if (name === "cancel_timers") {
      const match = typeof input.label === "string" ? input.label.toLowerCase() : "";
      const cancelled: string[] = [];
      for (const [id, timer] of timersRef.current) {
        if (!match || timer.label.toLowerCase().includes(match)) { window.clearTimeout(id); timersRef.current.delete(id); cancelled.push(timer.label); }
      }
      return { ok: true, cancelled };
    }
    if (name === "open_on_device") {
      const link = buildDeviceLink(args);
      if ("error" in link) return link;
      // Browsers only allow pop-ups and app links from a tap. Try directly; otherwise show a one-tap button.
      let opened = false;
      if (/^https?:/.test(link.url)) {
        try { const win = window.open(link.url, "_blank"); if (win) { win.opener = null; opened = true; } } catch { opened = false; }
      }
      if (!opened) {
        setPendingLink(link);
        if (linkTimerRef.current !== null) window.clearTimeout(linkTimerRef.current);
        linkTimerRef.current = window.setTimeout(() => setPendingLink(null), 90_000);
      }
      return { ok: true, label: link.label, opened, note: opened ? "Opened in a new tab or the app." : "A button is on screen; ask the user to tap it." };
    }
    if (name === "remember_user_name") {
      const clean = cleanUserName(typeof input.name === "string" ? input.name : "");
      if (!clean) return { error: "That name could not be saved." };
      userNameRef.current = clean; setUserName(clean); store(NAME_KEY, clean);
      return { ok: true, name: clean };
    }
    if (name === "choose_agent") {
      const choice = typeof input.voice === "string" ? Object.keys(VOICES).find((v) => v.toLowerCase() === (input.voice as string).trim().toLowerCase()) as VoiceName | undefined : undefined;
      if (!choice) return { error: `Unknown voice. Options: ${Object.keys(VOICES).join(", ")}.` };
      // Let the tool response reach Gemini, then switch (which reconnects with the new voice).
      window.setTimeout(() => chooseAgentRef.current(choice), 300);
      return { ok: true, voice: choice, note: choice === voiceRef.current ? "Already using this voice; carry on." : "Switching now. Say nothing more; the new voice will introduce itself." };
    }
    if (name === "dismiss_agent") {
      const agent = guestsRef.current.find((g) => typeof input.agent === "string" && g.toLowerCase() === input.agent.toLowerCase());
      if (!agent) return { error: "That agent isn't in the call." };
      dismissGuest(agent);
      return { ok: true, left: agent };
    }
    if (name === "set_reply_language") {
      const language = cleanLanguage(input.language);
      languageRef.current = language; setReplyLanguage(language); store(LANGUAGE_KEY, language === "auto" ? null : language);
      return { ok: true, language };
    }
    return undefined;
  };
  const assistantToolRef = useRef(assistantTool);
  assistantToolRef.current = assistantTool;

  const start = useCallback(async (userName?: string) => {
    activeRef.current = true;
    void holdWakeLock();
    // Show the call on the lock screen / notification shade with mute and hang-up controls where supported.
    try {
      if ("mediaSession" in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: `Call with ${voiceRef.current}`, artist: "Vox" });
        navigator.mediaSession.playbackState = "playing";
        const ms = navigator.mediaSession as MediaSession & { setActionHandler: (a: string, h: (() => void) | null) => void };
        try { ms.setActionHandler("hangup", () => endRef.current?.()); } catch { /* unsupported action */ }
        try { ms.setActionHandler("togglemicrophone", () => toggleMuteRef.current?.()); } catch { /* unsupported action */ }
      }
    } catch { /* ignore */ }
    if (startingRef.current || socketRef.current) return;
    if (typeof userName === "string") userNameRef.current = cleanUserName(userName);
    const attemptId = ++sessionIdRef.current;
    startingRef.current = true;
    cleanup();
    startingRef.current = true;
    if (!mountedRef.current) {
      startingRef.current = false;
      return;
    }
    setError(null);
    setState("connecting");
    setMuted(false);
    if (!restoreContextRef.current) applyResponseMode("voice");
    setLevel(0);
    setStartedAt(null);
    setDiagnostics({ connection: "Connecting", startedAt: null });
    if (!restoreContextRef.current) {
      setTranscript([]);
      transcriptRef.current = [];
    }
    transcriptBuffersRef.current = { user: null, assistant: null };
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone access requires HTTPS or localhost and a supported browser.");
      // Faster dialling: ask for the mic, fetch the session token and warm up the audio engine at the same time.
      const earlyContext = new AudioContext();
      audioContextRef.current = earlyContext;
      void earlyContext.resume().catch(() => undefined);
      void earlyContext.audioWorklet?.addModule("/mic-worklet.js").catch(() => undefined);
      const tokenRequest = takeToken();
      const mic = await navigator.mediaDevices.getUserMedia({
        // voiceIsolation is Chrome's stronger ML noise removal; browsers that lack it ignore it.
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, voiceIsolation: true } as MediaTrackConstraints,
        video: false
      });
      if (!mountedRef.current || attemptId !== sessionIdRef.current) {
        mic.getTracks().forEach((track) => track.stop());
        return;
      }
      micRef.current = mic;

      const tokenResponse = await tokenRequest;
      const tokenPayload = await tokenResponse.json().catch((): TokenResponse => ({}));
      if (!mountedRef.current || attemptId !== sessionIdRef.current) return;
      if (!tokenResponse.ok) {
        const message = typeof tokenPayload.error === "string" ? tokenPayload.error : `Could not create session (${tokenResponse.status}).`;
        throw new Error(message);
      }
      if (typeof tokenPayload.token !== "string" || !tokenPayload.token || !tokenPayload.setup || typeof tokenPayload.setup !== "object") {
        throw new Error("The server returned an invalid Gemini Live credential.");
      }
      if (!mountedRef.current) {
        startingRef.current = false;
        return;
      }

      const setup = structuredClone(tokenPayload.setup) as SessionSetup;
      if (affectiveOffRef.current) { delete setup.enableAffectiveDialog; delete setup.realtimeInputConfig; }
      usedAffectiveRef.current = setup.enableAffectiveDialog === true || setup.realtimeInputConfig !== undefined;
      const isRestore = restoreContextRef.current;
      const userName = userNameRef.current;
      if (setup.systemInstruction?.parts[0]) {
        setup.systemInstruction.parts[0].text += userName
          ? `\nTHE USER: they want to be called "${userName}". Use it naturally, not in every reply.`
          : "\nTHE USER: you don't know their name yet. Ask for it out loud early, then call remember_user_name.";
        setup.systemInstruction.parts[0].text += languageRef.current === "auto"
          ? "\nREPLY LANGUAGE: auto. Reply in whatever language the user is speaking."
          : `\nREPLY LANGUAGE: ${languageRef.current}, as the user requested. Reply only in ${languageRef.current} until they ask for another language.`;
        const timers = [...timersRef.current.values()].map((t) => `${t.label} (${Math.max(0, Math.round((t.endsAt - Date.now()) / 1000))}s left)`);
        if (timers.length) setup.systemInstruction.parts[0].text += `\nRunning timers: ${timers.join("; ")}.`;
        if (guestsRef.current.length) setup.systemInstruction.parts[0].text += `\nAgents currently in this group call with you: ${guestsRef.current.join(", ")}.`;
        setup.systemInstruction.parts[0].text += `\nUSER'S LOCAL TIME: ${describeNow()}. Use this for greetings like good morning or good evening.`;
        setup.systemInstruction.parts[0].text += liveNewsRef.current
          ? "\nLIVE NEWS: ON. Use get_latest_news and Google Search for anything recent."
          : "\nLIVE NEWS: OFF. You have no internet access right now. For recent events, say so briefly, give what you know with a clear 'as far as I know', and mention they can turn on Live news with the news button.";
      }
      if (!liveNewsRef.current && Array.isArray(setup.tools)) {
        setup.tools = setup.tools
          .filter((tool) => !("googleSearch" in tool))
          .map((tool) => Array.isArray(tool.functionDeclarations)
            ? { ...tool, functionDeclarations: (tool.functionDeclarations as Array<{ name?: string }>).filter((fn) => fn.name !== "get_latest_news") }
            : tool);
      }
      if (restoreContextRef.current && setup.systemInstruction?.parts[0]) {
        const context = transcriptRef.current.slice(-12).map((item) => `${item.role === "user" ? "User" : item.speaker ?? "Assistant"}: ${item.text}`).join("\n");
        if (context) setup.systemInstruction.parts[0].text += `\nThe connection was restored. Use this recent transcript only as continuity context; do not repeat it unless asked.\n${context}`;
      }
      const socketUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tokenPayload.token)}`;
      const context = earlyContext.state === "closed" ? new AudioContext() : earlyContext;
      audioContextRef.current = context;
      await context.resume();
      if (!mountedRef.current || attemptId !== sessionIdRef.current) return;
      const socket = new WebSocket(socketUrl);
      socket.binaryType = "arraybuffer";
      socketRef.current = socket;
      const inputSource = context.createMediaStreamSource(mic);
      const silentGain = context.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(context.destination);
      sourceRef.current = inputSource;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      const outputGain = context.createGain();
      analyser.connect(outputGain);
      outputGain.connect(context.destination);
      outputGainRef.current = outputGain;
      analyserRef.current = analyser;
      const levelData = new Uint8Array(analyser.frequencyBinCount);
      const ambience = createAmbience(context);
      ambience.setEnabled(ambienceOnRef.current && responseModeRef.current === "voice");
      ambienceRef.current = ambience;
      lastActivityRef.current = Date.now();
      idleNudgesRef.current = 0;

      const resampler = new SpeechResampler(context.sampleRate);
      const outBuf = new Float32Array(analyser.fftSize);
      const processMic = (input: Float32Array) => {
        if (!socketReadyRef.current || socket.readyState !== WebSocket.OPEN) return;
        // How loud the agent's own voice is right now: its echo scales with this.
        analyser.getFloatTimeDomainData(outBuf);
        let outSum = 0; for (let i = 0; i < outBuf.length; i++) outSum += outBuf[i] * outBuf[i];
        outLevelRef.current = Math.max(Math.sqrt(outSum / outBuf.length), outLevelRef.current * 0.85);
        // Echo guard: while an agent is talking (and briefly after), its voice leaks from the speaker into the mic.
        // If Gemini hears that, it thinks the user interrupted and cuts the sentence off. So during playback we send
        // silence, and only let the mic through once the user is clearly speaking over it (loud, ~0.25 s sustained).
        const playing = playbackSourcesRef.current.size > 0 || Date.now() - playEndAtRef.current < 350;
        const gate = gateRef.current;
        const cleaned = gate.process(input, context.sampleRate, playing);
        let samples = resampler.process(cleaned);
        if (!samples.length) return;
        const sendPcm = (pcm: Int16Array) => socket.send(JSON.stringify({ realtimeInput: { audio: { data: encodeBase64(pcm), mimeType: `audio/pcm;rate=${INPUT_RATE}` } } }));
        if (playing && !bargeInRef.current) {
          // Barge-in only when the mic is clearly louder than the agent's own echo would be (~0.35 s sustained).
          const strong = !mutedRef.current && gate.rms > Math.max(Math.min(gate.floor, 0.01) * 8, 0.065, outLevelRef.current * 0.35);
          speechChunksRef.current = strong ? speechChunksRef.current + 1 : 0;
          heldRef.current.push(samples);
          if (heldRef.current.length > 4) heldRef.current.shift();
          if (speechChunksRef.current >= 4) {
            // Real barge-in: duck (or stop a guest) at once, then give Gemini the words we held back.
            bargeInRef.current = true;
            if (guestPlayingRef.current) stopPlayback();
            if (outputGainRef.current) {
              outputGainRef.current.gain.setTargetAtTime(0.12, context.currentTime, 0.03);
              if (duckTimerRef.current !== null) window.clearTimeout(duckTimerRef.current);
              duckTimerRef.current = window.setTimeout(() => {
                duckTimerRef.current = null;
                outputGainRef.current?.gain.setTargetAtTime(1, context.currentTime, 0.15);
              }, 1_600);
            }
            heldRef.current.forEach(sendPcm);
            heldRef.current = [];
            return;
          }
          samples = new Int16Array(samples.length); // silence keeps the stream steady without the echo
        } else if (!playing) {
          bargeInRef.current = false;
          speechChunksRef.current = 0;
          heldRef.current = [];
        }
        sendPcm(samples);
      };
      let captureNode: AudioNode;
      try {
        if (!context.audioWorklet) throw new Error("no AudioWorklet");
        await context.audioWorklet.addModule("/mic-worklet.js");
        const worklet = new AudioWorkletNode(context, "mic-capture", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => processMic(event.data);
        captureNode = worklet;
      } catch {
        const processor = context.createScriptProcessor(2048, 1, 1); // ~43 ms at 48 kHz; older-browser fallback
        processor.onaudioprocess = (event) => { processMic(event.inputBuffer.getChannelData(0)); event.outputBuffer.getChannelData(0).fill(0); };
        captureNode = processor;
      }
      inputSource.connect(captureNode);
      captureNode.connect(silentGain);
      processorRef.current = captureNode;

      const drawLevel = () => {
        if (!analyserRef.current || !mountedRef.current) return;
        analyserRef.current.getByteTimeDomainData(levelData);
        let sum = 0;
        for (const sample of levelData) {
          const value = (sample - 128) / 128;
          sum += value * value;
        }
        if (levelFrameRef.current++ % 3 === 0) setLevel(Math.min(1, Math.sqrt(sum / levelData.length) * 3.2));
        rafRef.current = requestAnimationFrame(drawLevel);
      };
      drawLevel();

      const playAudio = (base64: string) => {
        if (ignoreOutputRef.current || responseModeRef.current === "text" || !audioContextRef.current || !analyserRef.current) return;
        const audioContext = audioContextRef.current;
        const samples = decodePcm16(base64);
        if (!samples.length) return;
        const buffer = audioContext.createBuffer(1, samples.length, OUTPUT_RATE);
        buffer.getChannelData(0).set(samples);
        const source = audioContext.createBufferSource();
        source.buffer = buffer;
        source.connect(analyserRef.current);
        source.onended = () => {
          playbackSourcesRef.current.delete(source);
          source.disconnect();
          if (playbackSourcesRef.current.size === 0) {
            playEndAtRef.current = Date.now();
            ambienceRef.current?.setSpeaking(false);
            lastActivityRef.current = Date.now();
            if (socketReadyRef.current && mountedRef.current) setState("listening");
          }
        };
        if (audioContext.state === "suspended") {
          void audioContext.resume().catch(error => console.error("[VOX] resume failed", error));
        }
        // Jitter buffer: start each reply ~0.28 s ahead, and if the network falls behind mid-reply,
        // re-buffer 0.18 s instead of playing chunk-by-chunk with gaps (which sounds broken and halting).
        const nowT = audioContext.currentTime;
        const underrun = nextPlaybackTimeRef.current < nowT + 0.03;
        const playAt = underrun ? nowT + (playbackSourcesRef.current.size === 0 ? 0.28 : 0.18) : nextPlaybackTimeRef.current;
        try { source.start(playAt); } catch (error) {
          source.disconnect();
          console.error("[VOX] playback scheduling failed", error);
          return;
        }
        nextPlaybackTimeRef.current = playAt + buffer.duration;
        playbackSourcesRef.current.add(source);
        ambienceRef.current?.setSpeaking(true);
        lastActivityRef.current = Date.now();
      };

      // If the model rejects affective dialog during setup, remember that and reconnect without it.
      const retryWithoutAffective = () => {
        if (!usedAffectiveRef.current || socketReadyRef.current || affectiveOffRef.current) return false;
        affectiveOffRef.current = true;
        store(AFFECTIVE_KEY, "1");
        console.warn("[VOX] Optional setup fields (affective dialog / turn detection) rejected; reconnecting without them.");
        sessionIdRef.current += 1;
        cleanup();
        startingRef.current = false;
        void startRef.current?.();
        return true;
      };

      socket.onopen = () => {
        if (socketRef.current !== socket) return;
        socket.send(JSON.stringify({ setup }));
      };
      socket.onmessage = (message) => {
        if (socketRef.current !== socket || !mountedRef.current) return;
        const raw = typeof message.data === "string"
          ? message.data
          : message.data instanceof ArrayBuffer
            ? new TextDecoder().decode(message.data)
            : null;
        if (raw === null) {
          setError("Gemini Live returned an unsupported message format.");
          return;
        }
        let event: GeminiServerMessage;
        try {
          event = JSON.parse(raw) as GeminiServerMessage;
        } catch {
          setError("Gemini Live returned an unreadable event.");
          return;
        }
        if (event.error?.message) {
          if (retryWithoutAffective()) return;
          cleanup();
          startingRef.current = false;
          setState("error");
          setError(event.error.message);
          return;
        }
        if (event.setupComplete) {
          if (connectionTimerRef.current !== null) {
            window.clearTimeout(connectionTimerRef.current);
            connectionTimerRef.current = null;
          }
          socketReadyRef.current = true;
          startingRef.current = false;
          retryCountRef.current = 0;
          restoreContextRef.current = false;
          setError(null);
          const now = Date.now();
          if (isRestore) {
            setState("listening");
            setStartedAt(now);
            setDiagnostics({ connection: "Connected", startedAt: now });
          } else {
            // Keep ringing until the agent picks up (its first audio); fall back after a few seconds.
            answerPendingRef.current = true;
            window.setTimeout(() => {
              if (!answerPendingRef.current || socketRef.current !== socket) return;
              answerPendingRef.current = false;
              setState("listening"); setStartedAt(Date.now()); setDiagnostics({ connection: "Connected", startedAt: Date.now() });
            }, 7_000);
          }
          lastActivityRef.current = now;
          if (isRestore && pendingNoticeRef.current) {
            socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: pendingNoticeRef.current }] }], turnComplete: true } }));
          }
          pendingNoticeRef.current = null;
          if (!isRestore) {
            // Vox speaks first: greet the user and open the conversation.
            // The user already picked who to call on the dial screen: just answer like a person picking up.
            const current = voiceRef.current;
            const opener = `(Your phone just rang and you picked up: someone is calling you. You are ${current}. Answer exactly like a real person receiving a call, in one or two short natural lines, e.g. 'Hello? Haan ji, ${current} bol ${VOICES[current].gender === "male" ? "raha" : "rahi"} hoon.' ${userName ? `You recognise the caller: it is ${userName}, so greet them warmly by name and ask how they are.` : "You do not know who is calling, so warmly ask their name, e.g. 'Aap kaun bol rahe hain?' or 'May I know who I am speaking with?'."} Do not mention other agents, Vox, or anything you can do.)`;
            socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: opener }] }], turnComplete: true } }));
          }
          if (idleTimerRef.current !== null) window.clearInterval(idleTimerRef.current);
          idleTimerRef.current = window.setInterval(() => {
            // If the user goes quiet, Vox keeps the conversation alive (at most twice in a row).
            if (socketRef.current !== socket || !socketReadyRef.current || socket.readyState !== WebSocket.OPEN) return;
            if (mutedRef.current || stateRef.current !== "listening" || playbackSourcesRef.current.size > 0) return;
            if (idleNudgesRef.current >= IDLE_NUDGES.length) return;
            if (Date.now() - lastActivityRef.current < IDLE_NUDGE_DELAYS[idleNudgesRef.current]) return;
            idleNudgesRef.current += 1;
            finalizeTranscript("user");
            lastActivityRef.current = Date.now();
            const nudge = IDLE_NUDGES[idleNudgesRef.current - 1];
            socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: nudge }] }], turnComplete: true } }));
          }, 1_000);
        }
        if (event.toolCall?.functionCalls?.length) {
          setState("thinking");
          void (async () => {
            const functionResponses: Array<{ id: string; name: string; response: { result: string } }> = [];
            for (const call of event.toolCall?.functionCalls ?? []) {
              if (!call.id || !call.name) {
                setError("Gemini requested a browser action with an invalid format.");
                continue;
              }
              let result: unknown;
              try {
                result = call.name === "get_latest_news"
                  ? (liveNewsRef.current ? await fetchNews(call.args) : { error: "Live news is turned off by the user." })
                  : call.name === "get_weather" ? await fetchWeather(call.args)
                  : call.name === "ask_agent" ? await askAgentRef.current(call.args)
                  : assistantToolRef.current(call.name, call.args) ?? await runBrowserToolRef.current(call.name, call.args);
              } catch (caught) {
                result = { error: caught instanceof Error ? caught.message : "The browser action failed." };
              }
              functionResponses.push({ id: call.id, name: call.name, response: { result: JSON.stringify(result ?? null) } });
            }
            if (functionResponses.length && socketRef.current === socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ toolResponse: { functionResponses } }));
            }
          })();
        }
        const content = event.serverContent;
        if (!content) return;
        if (content.inputTranscription?.text) {
          if (/[\p{L}\p{N}]/u.test(content.inputTranscription.text)) {
            lastActivityRef.current = Date.now();
            idleNudgesRef.current = 0;
          }
          appendTranscript("user", content.inputTranscription.text);
          const currentUserText = transcriptBuffersRef.current.user?.text ?? content.inputTranscription.text;
          if (detectStopCommand(currentUserText) && (playbackSourcesRef.current.size > 0 || stateRef.current === "speaking")) {
            // "Stop" / "ruko" / "bas": cut the voice immediately and drop the rest of that reply.
            ignoreOutputRef.current = true;
            stopPlayback();
            finalizeTranscript("assistant");
          }
          const modeCommand = detectResponseModeCommand(currentUserText);
          if (modeCommand && modeCommand !== responseModeRef.current) applyResponseMode(modeCommand);
          if (responseModeRef.current === "voice") setState("thinking");
        }
        if (content.outputTranscription?.text && !ignoreOutputRef.current) {
          appendTranscript("assistant", content.outputTranscription.text);
          if (!ignoreOutputRef.current) setState("speaking");
        }
        for (const part of (content.interrupted ? [] : content.modelTurn?.parts ?? [])) {
          if (part.inlineData?.data) {
            if (answerPendingRef.current) {
              answerPendingRef.current = false; // picked up
              const t = Date.now(); setStartedAt(t); setDiagnostics({ connection: "Connected", startedAt: t });
            }
            if (!ignoreOutputRef.current) setState("speaking");
            playAudio(part.inlineData.data);
          }
        }
        if (content.interrupted) {
          stopPlayback();
          ignoreOutputRef.current = false;
          finalizeTranscript("assistant");
          setState("listening");
        }
        if (content.turnComplete) {
          finalizeTranscript("user");
          finalizeTranscript("assistant");
          ignoreOutputRef.current = false;
          if (playbackSourcesRef.current.size === 0) setState("listening");
        }
      };
      socket.onerror = () => {
        if (socketRef.current === socket && mountedRef.current) setError("Gemini Live connection error. Reconnecting…");
      };
      socket.onclose = (closeEvent) => {
        if (socketRef.current !== socket || !mountedRef.current) return;
        if (!socketReadyRef.current && /affective|realtime_?input|activity|unknown name|invalid json payload|cannot find field/i.test(closeEvent.reason ?? "") && retryWithoutAffective()) return;
        socketRef.current = null;
        socketReadyRef.current = false;
        startingRef.current = false;
        setLevel(0);
        if (retryCountRef.current < 1) {
          retryCountRef.current += 1;
          restoreContextRef.current = true;
          cleanup();
          setState("connecting");
          setDiagnostics({ connection: "Reconnecting", startedAt: null });
          setError("Connection interrupted. Reconnecting…");
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            cleanup();
            void startRef.current?.();
          }, 1800);
        } else {
          cleanup();
          startingRef.current = false;
          setState("error");
          setError("Connection interrupted. Please reconnect.");
          setDiagnostics(emptyDiagnostics);
        }
      };
      connectionTimerRef.current = window.setTimeout(() => {
        connectionTimerRef.current = null;
        if (socketRef.current !== socket || socketReadyRef.current || !mountedRef.current) return;
        if (retryCountRef.current < 1) {
          setError("Gemini Live setup timed out. Retrying once…");
          socket.close(4000, "Setup timed out");
        } else {
          cleanup();
          startingRef.current = false;
          setState("error");
          setDiagnostics(emptyDiagnostics);
          setError("Gemini Live did not complete setup. Check the API key, model access, and network, then try again.");
        }
      }, 20_000);
    } catch (caught) {
      if (attemptId !== sessionIdRef.current) return;
      startingRef.current = false;
      cleanup();
      if (!mountedRef.current) return;
      setState("error");
      const err = caught instanceof Error ? caught : new Error("Unable to start the voice session.");
      if (err.name === "NotAllowedError") setError("Microphone permission was denied. Allow microphone access in your browser settings.");
      else if (err.name === "NotFoundError") setError("No microphone was found. Connect a microphone and try again.");
      else setError(err.message);
    }
  }, [appendTranscript, applyResponseMode, cleanup, finalizeTranscript, stopPlayback]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    micRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }, [muted]);

  const toggleResponseMode = useCallback(() => {
    applyResponseMode(responseModeRef.current === "voice" ? "text" : "voice");
  }, [applyResponseMode]);

  // Tools are fixed when a Gemini Live session starts, so switching news mid-call reconnects quietly with context.
  // Tools and voice are fixed when a Gemini Live session starts, so changing them mid-call reconnects quietly with context.
  const reconnectWith = useCallback((notice: string) => {
    if (!socketRef.current || !socketReadyRef.current) return;
    pendingNoticeRef.current = notice;
    restoreContextRef.current = true;
    sessionIdRef.current += 1;
    cleanup();
    startingRef.current = false;
    void startRef.current?.();
  }, [cleanup]);

  const setLiveNews = useCallback((on: boolean) => {
    liveNewsRef.current = on;
    setLiveNewsState(on);
    store(NEWS_KEY, on ? "on" : "off");
    reconnectWith(`(The user just turned live news ${on ? "on" : "off"}. Acknowledge it in a few words${on ? " and offer to catch them up on something" : ""}.)`);
  }, [reconnectWith]);

  const setVoice = useCallback((next: VoiceName, notice?: string) => {
    if (next === voiceRef.current) return;
    voiceRef.current = next;
    setVoiceState(next);
    store(VOICE_KEY, next);
    reconnectWith(notice ?? `(The user just switched your voice to a ${VOICES[next].gender} voice. Say a short, natural line in your new voice, like "How's this?")`);
  }, [reconnectWith]);

  const closeAgentPicker = useCallback(() => setAgentPickerOpen(false), []);

  // Picking an agent (by tap or by voice) closes the picker. A new voice reconnects and introduces itself.
  // "Add call": the user tapped an agent to bring into this call; the current agent invites them.
  const inviteAgent = useCallback((name: VoiceName) => {
    const socket = socketRef.current;
    if (!socket || !socketReadyRef.current || socket.readyState !== WebSocket.OPEN || name === voiceRef.current || guestsRef.current.includes(name)) return;
    socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: `(The user tapped to add ${name} to this call. Say a very short line like "Sure, adding ${name}", then call ask_agent for ${name} with the request "Join the call and say a quick hi".)` }] }], turnComplete: true } }));
  }, []);

  const chooseAgent = useCallback((next: VoiceName) => {
    setAgentPickerOpen(false);
    const askName = userNameRef.current ? "" : " Then ask what you should call them.";
    const notice = `(The user chose you, the ${next} voice, as their agent. Your name is now ${next}. Introduce yourself by name in one short, characterful line.${askName})`;
    if (next === voiceRef.current) {
      const socket = socketRef.current;
      if (socket && socketReadyRef.current && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: notice.replace("chose you, the", "kept the current").replace(" Introduce yourself in your new voice in one short, characterful line.", " Acknowledge in a few words.") }] }], turnComplete: true } }));
      }
      return;
    }
    setVoice(next, notice);
  }, [setVoice]);
  chooseAgentRef.current = chooseAgent;

  const clearLink = useCallback(() => {
    if (linkTimerRef.current !== null) window.clearTimeout(linkTimerRef.current);
    linkTimerRef.current = null;
    setPendingLink(null);
  }, []);

  const forgetName = useCallback(() => {
    userNameRef.current = ""; setUserName(""); store(NAME_KEY, null);
  }, []);

  const toggleAmbience = useCallback(() => {
    const next = !ambienceOnRef.current;
    ambienceOnRef.current = next;
    setAmbienceOn(next);
    ambienceRef.current?.setEnabled(next && responseModeRef.current === "voice");
  }, []);

  const interrupt = useCallback(() => {
    ignoreOutputRef.current = true;
    stopPlayback();
    ambienceRef.current?.setSpeaking(false);
    setState("listening");
  }, [stopPlayback]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionIdRef.current += 1;
      cleanup();
    };
  }, [cleanup]);
  useEffect(() => { startRef.current = start; }, [start]);
  useEffect(() => { endRef.current = end; toggleMuteRef.current = toggleMute; }, [end, toggleMute]);
  // Back from the background or an unlocked screen: re-take the wake lock and wake the audio engine.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !activeRef.current) return;
      void holdWakeLock();
      const ctx = audioContextRef.current;
      if (ctx && ctx.state !== "running") void ctx.resume().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [holdWakeLock]);

  return { state, error, transcript, muted, responseMode, level, diagnostics, startedAt, start, end, toggleMute, toggleResponseMode, interrupt, ambienceOn, toggleAmbience, liveNews, setLiveNews, userName, forgetName, replyLanguage, pendingLink, clearLink, voice, setVoice, agentPickerOpen, chooseAgent, closeAgentPicker, guests, speakingAgent, dismissGuest, prefetchToken, inviteAgent };
}
