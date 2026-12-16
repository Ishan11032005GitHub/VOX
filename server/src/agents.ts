// Multi-agent group calls. The host agent runs on Gemini Live. Invited agents reply here:
// a Gemini text call writes the agent's line in its own personality, then Gemini TTS speaks it in the agent's own voice.
import { PERSONAS, VOICES, isVoiceName } from "./config.js";
import type { VoiceName } from "./config.js";

export const AGENT_TEXT_MODEL = process.env.AGENT_TEXT_MODEL || "gemini-2.5-flash";
export const AGENT_TTS_MODEL = process.env.AGENT_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const API = "https://generativelanguage.googleapis.com/v1beta/models";


type Line = { speaker: string; text: string };
export type AgentRequest = {
  agent: VoiceName; host: VoiceName; request: string; transcript: Line[];
  roster: VoiceName[]; userName: string; language: string; liveNews: boolean;
};

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");

export function parseAgentRequest(body: any): AgentRequest | null {
  if (!body || !isVoiceName(body.agent) || !isVoiceName(body.host)) return null;
  const roster = Array.isArray(body.roster) ? body.roster.filter(isVoiceName).slice(0, 8) : [];
  const transcript = Array.isArray(body.transcript)
    ? body.transcript.slice(-24).map((line: any) => ({ speaker: clip(line?.speaker, 20) || "Unknown", text: clip(line?.text, 600) })).filter((line: Line) => line.text)
    : [];
  return {
    agent: body.agent, host: body.host, request: clip(body.request, 600), transcript,
    roster: [...new Set<VoiceName>([body.host, body.agent, ...roster])],
    userName: clip(body.userName, 40), language: clip(body.language, 30) || "auto", liveNews: body.liveNews === true
  };
}

export function agentSystemPrompt(req: AgentRequest): string {
  const others = req.roster.filter((name) => name !== req.agent);
  return `You are ${req.agent}, one of the AI agents in Vox, speaking out loud in a live group voice call.
Your personality: ${PERSONAS[req.agent]}. Your voice is ${VOICES[req.agent].gender}.
In the call: the user${req.userName ? ` (${req.userName})` : ""}, and the agents ${others.join(", ")}. ${req.host} is hosting and brought you in.
Rules:
- Speak only as ${req.agent}. Never speak for another agent and never prefix your line with a name.
- One to three short spoken sentences. Natural, lively speech with contractions. No lists, markdown, emojis, URLs or stage directions.
- Be cooperative: build on what others said, address them by name, agree or politely disagree, and keep it a real conversation, not a lecture.
- Infer the user's conversational intent from the whole turn and recent context, not keywords: casual chat, humour, venting, reassurance, an indirect request, a factual question or a request for action. Resolve references and subtext, match the social moment, and do not turn a passing mention into a lookup.
- For humour or banter, follow the setup and shared context, react with audible amusement and reply in the same spirit. Do not explain or fact-check it unless asked.
- Distinguish casual profanity from abuse aimed at you. For a direct attack, sound genuinely annoyed and give one short, firm boundary in the user's register; do not stay cheerfully helpful. If it continues, refuse to engage until they speak properly. Proportionate non-discriminatory profanity is allowed, but never threats or attacks on protected traits.
- If someone asks your name, you are ${req.agent}. You are an AI; never claim to be human.
- Language: ${req.language === "auto" ? "reply in the language the user is using (including Hinglish)" : `reply in ${req.language}`}.
${req.liveNews ? "- Use Google Search when the user's actual intent is to obtain current or verified facts. Never search merely because a current topic, person, place, product or sport is mentioned in casual conversation." : "- You have no internet access right now; say so if asked about recent events."}
- If another agent in the call is clearly better suited to answer part of this, end your reply with [[PASS:Name]] using their exact name. Otherwise do not add it.`;
}

export function splitPass(text: string, roster: VoiceName[], self: VoiceName) {
  const match = text.match(/\[\[\s*PASS\s*:\s*([A-Za-z]+)\s*\]\]/i);
  const clean = text.replace(/\[\[[^\]]*\]\]/g, "").replace(/\s+/g, " ").trim();
  const name = match ? roster.find((r) => r.toLowerCase() === match[1].toLowerCase() && r !== self) ?? null : null;
  return { text: clean, passTo: name };
}

async function gemini(model: string, body: unknown, key: string, timeout: number) {
  const response = await fetch(`${API}/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  const payload: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${model} ${response.status}: ${payload?.error?.message ?? "request failed"}`);
  return payload;
}

export async function agentSpeak(req: AgentRequest, key: string) {
  const conversation = req.transcript.map((line) => `${line.speaker}: ${line.text}`).join("\n") || "(the call just started)";
  const text = await gemini(AGENT_TEXT_MODEL, {
    systemInstruction: { parts: [{ text: agentSystemPrompt(req) }] },
    contents: [{ role: "user", parts: [{ text: `Conversation so far:\n${conversation}\n\n${req.host} turns to you${req.request ? ` with: "${req.request}"` : ""}. Reply now as ${req.agent}.` }] }],
    ...(req.liveNews ? { tools: [{ googleSearch: {} }] } : {}),
    generationConfig: { temperature: 0.9, maxOutputTokens: 400 }
  }, key, 20_000);
  const raw = (text?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join(" ").trim();
  if (!raw) throw new Error("The agent produced no reply.");
  const { text: line, passTo } = splitPass(raw, req.roster, req.agent);

  let audio: string | null = null;
  try {
    const speech = await gemini(AGENT_TTS_MODEL, {
      contents: [{ parts: [{ text: `Read the transcript as ${req.agent} in a casual group phone call. Infer its main emotional beat and make that emotion clearly audible from the opening phrase.

# Audio profile
- Sound spontaneous, emotionally present and engaged with the other people on the call—not like an assistant reading text.
- Excitement: brighter, quicker and energetic. Empathy: softer, warmer and slower. Concern: lower and careful. Humour: playful timing and let the punchline land. Confidence: firm and clean. Curiosity: a light upward turn.
- Let the emotion evolve when the meaning changes. Use natural thought groups, short punctuation-sized pauses and selective emphasis.
- A small laugh, breath or sigh is welcome only if the transcript genuinely calls for it. Never use a repetitive sing-song cadence or exaggerated acting.

# Transcript
${line}` }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: req.agent } } } }
    }, key, 25_000);
    audio = speech?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data ?? null;
  } catch (error) {
    console.error("Agent TTS failed", error instanceof Error ? error.message : "unknown");
  }
  return { agent: req.agent, text: line, passTo, audio, sampleRate: 24_000 };
}
