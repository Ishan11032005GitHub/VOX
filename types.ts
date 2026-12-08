export type AgentState = "disconnected" | "connecting" | "listening" | "thinking" | "speaking" | "error";
export type TranscriptEntry = { id: string; role: "user" | "assistant"; text: string; time: number; partial?: boolean };
export type Diagnostics = { rttMs: number | null; packetsLost: number | null; bitrateKbps: number | null; connection: string; startedAt: number | null };
