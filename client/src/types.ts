export type AgentState = "disconnected" | "connecting" | "listening" | "thinking" | "speaking" | "error";
export type TranscriptEntry = { id: string; role: "user" | "assistant"; speaker?: string; text: string; time: number; partial?: boolean };
export type Diagnostics = { connection: string; startedAt: number | null };
