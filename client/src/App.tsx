import { useEffect, useState } from "react";
import { Activity, AudioLines, AudioWaveform, ChevronDown, CircleHelp, Globe, Mic, MicOff, PhoneOff, Radio, RefreshCw, ShieldCheck, Sparkles, Volume2, VolumeX, Waves, X } from "lucide-react";
import { AudioOrb } from "./components/AudioOrb";
import { Transcript } from "./components/Transcript";
import { useBrowserAgent } from "./hooks/useBrowserAgent";
import { useRealtimeSession } from "./hooks/useRealtimeSession";
import type { AgentState } from "./types";
import "./browserAgent.css";
import { cleanUserName } from "./audioFx";

const NAME_KEY = "vox.userName";
const readSavedName = () => { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } };

const labels: Record<AgentState, string> = {
  disconnected: "Ready when you are", connecting: "Connecting securely…", listening: "I'm listening", thinking: "Thinking…", speaking: "Speaking", error: "Connection issue"
};

export default function App() {
  const browser = useBrowserAgent();
  const session = useRealtimeSession({ runBrowserTool: browser.runTool });
  const [showTranscript, setShowTranscript] = useState(true);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showEligibility, setShowEligibility] = useState(false);
  const [eligibilityConfirmed, setEligibilityConfirmed] = useState(false);
  const [nameDraft, setNameDraft] = useState(readSavedName);
  const [elapsed, setElapsed] = useState("00:00");
  useEffect(() => {
    if (!session.startedAt) { setElapsed("00:00"); return; }
    const update = () => { const sec = Math.floor((Date.now() - session.startedAt!) / 1000); setElapsed(`${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`); };
    update(); const timer = window.setInterval(update, 1000); return () => window.clearInterval(timer);
  }, [session.startedAt]);
  useEffect(() => {
    if (session.state === "disconnected" || session.state === "error") browser.cancelPending();
  }, [session.state, browser.cancelPending]);
  const active = session.state !== "disconnected" && session.state !== "error";
  // Every new conversation starts by asking for the user's name; a retry after an error reuses it.
  const requestStart = () => {
    if (session.state === "error" && eligibilityConfirmed) { void session.start(); return; }
    setShowEligibility(true);
  };
  const confirmEligibility = () => {
    const name = cleanUserName(nameDraft);
    try { if (name) localStorage.setItem(NAME_KEY, name); else localStorage.removeItem(NAME_KEY); } catch { /* storage unavailable */ }
    setEligibilityConfirmed(true);
    setShowEligibility(false);
    void session.start(name);
  };
  const stateIcon = session.state === "speaking" && session.responseMode === "text" ? <AudioLines size={14}/> : session.state === "speaking" ? <Volume2 size={14}/> : session.state === "thinking" ? <Sparkles size={14}/> : session.state === "listening" ? <AudioWaveform size={14}/> : <Radio size={14}/>;
  const stateLabel = session.state === "speaking" && session.responseMode === "text" ? "Writing response…" : labels[session.state];
  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="#top" aria-label="Vox home"><span className="brand-mark"><AudioLines size={19}/></span><span>vox<span className="brand-period">.</span></span></a>
      <div className="topbar-right"><span className="ai-disclosure"><span className="status-dot"/> AI VOICE ASSISTANT</span><button className="icon-button help-button" title="About Vox" onClick={() => setShowDiagnostics((v) => !v)}><CircleHelp size={17}/></button></div>
    </header>
    <div className="workspace" id="top">
      <section className="conversation-stage">
        <div className="stage-topline"><span className="eyebrow">A MORE NATURAL WAY TO TALK</span><span className="secure-label"><ShieldCheck size={13}/> GEMINI LIVE</span></div>
        <div className={`orb-stage state-${session.state}`}><div className="orb-halo"/><AudioOrb state={session.state} level={session.level}/><div className="orb-caption">{session.state === "disconnected" ? "" : session.state === "error" ? "" : stateIcon}</div></div>
        <div className="state-copy"><h1>{session.state === "disconnected" ? <>A conversation,<br/><span>without the friction.</span></> : stateLabel}</h1>
          <p className="state-subtitle">{session.state === "disconnected" ? "Ask anything. Think out loud. Pick up where you left off." : session.state === "connecting" ? "Setting up your encrypted audio connection" : session.state === "error" ? "Your session needs a little attention." : session.state === "speaking" && session.responseMode === "text" ? "Text-only replies are on. Ask me to speak again for voice." : session.state === "speaking" ? "You can interrupt me whenever you like." : session.state === "thinking" ? "Give me a moment to put that together." : "Go ahead — I'm right here."}</p>
        </div>
        {session.error && <div className="error-banner" role="alert"><X size={15}/><span>{session.error}</span></div>}
        <div className="controls-row">
          {!active ? <button className="start-button" onClick={requestStart} disabled={session.state === "connecting"}><span className="start-icon"><Mic size={18}/></span><span>{session.state === "connecting" ? "Connecting" : session.state === "error" ? "Try again" : "Start a conversation"}</span><span className="button-arrow">↗</span></button> : <>
            <button className={`control-button ${session.muted ? "is-muted" : ""}`} onClick={session.toggleMute} title={session.muted ? "Unmute microphone" : "Mute microphone"}>{session.muted ? <MicOff size={18}/> : <Mic size={18}/>}</button>
            <button className={`control-button ${session.responseMode === "text" ? "is-muted" : ""}`} onClick={session.toggleResponseMode} title={session.responseMode === "text" ? "Enable spoken replies" : "Switch to text-only replies; Gemini audio playback will be muted"} aria-label={session.responseMode === "text" ? "Enable spoken replies" : "Switch to text-only replies"}>{session.responseMode === "text" ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button>
            <button className={`control-button ${session.ambienceOn ? "" : "is-muted"}`} onClick={session.toggleAmbience} title={session.ambienceOn ? "Turn off room ambience" : "Turn on room ambience"} aria-label={session.ambienceOn ? "Turn off room ambience" : "Turn on room ambience"} aria-pressed={session.ambienceOn}><Waves size={18}/></button>
            {session.state === "speaking" && session.responseMode === "voice" && <button className="interrupt-button" onClick={session.interrupt}><VolumeX size={16}/> Stop audio</button>}
            <button className="end-button" onClick={session.end}><PhoneOff size={17}/> End conversation</button>
          </>}
        </div>
        <div className="session-meta"><span><span className={`mini-dot ${active ? "online" : ""}`}/>{active ? "Connected" : session.state === "error" ? "Offline" : "Not connected"}</span><span className="meta-divider"/><span>{elapsed}</span><span className="meta-divider"/><span>{session.responseMode === "text" ? "Text replies" : "Voice replies"}</span></div>
        <div className="feature-strip"><div><AudioWaveform size={16}/><span>{session.responseMode === "text" ? "Text replies" : "Natural speech"}</span></div><div><Activity size={16}/><span>Live response</span></div><div><Mic size={16}/><span>You control the mic</span></div></div>
      </section>
      <aside className="side-panel">
        <div className="panel-heading"><div><span className="eyebrow">YOUR SPACE</span><h2>Conversation</h2></div><button className={`transcript-toggle ${showTranscript ? "selected" : ""}`} onClick={() => setShowTranscript((v) => !v)} title="Toggle transcript"><AudioLines size={16}/></button></div>
        <Transcript entries={session.transcript} visible={showTranscript}/>
        {!showTranscript && <div className="transcript-hidden"><MessageSquareFallback/><p>Transcript hidden</p><button onClick={() => setShowTranscript(true)}>Show transcript</button></div>}
        <details className={`browser-agent-card ${browser.enabled ? "browser-agent-on" : ""}`} aria-label="Browser agent">
          <summary className="browser-agent-heading"><span><Globe size={14}/> Browser agent</span><span>{browser.enabled ? "Enabled" : "Off"} <ChevronDown size={12}/></span></summary>
          <p>{browser.status.connected ? `Authorized tab: ${browser.status.title || browser.status.origin}` : browser.status.message}</p>
          <div className="browser-agent-actions">
            <button onClick={browser.toggleEnabled} aria-pressed={browser.enabled}>{browser.enabled ? "Disable browser tools" : "Enable browser tools"}</button>
            <button className="browser-refresh" onClick={() => void browser.refresh()} title="Refresh extension status" aria-label="Refresh extension status"><RefreshCw size={13}/></button>
          </div>
          <small>Install the VOX Browser Bridge from the repository’s browser-extension folder. Select a page and grant its site permission in the extension popup.</small>
        </details>
        <div className="panel-footer"><div className="privacy-note"><CircleHelp size={15}/><span>Audio and transcripts go to Google Gemini. Page text is shared only after you ask and confirm. Free-tier content may be reviewed and used to improve Google's services.</span></div><button className="diagnostics-toggle" onClick={() => setShowDiagnostics((v) => !v)}>Session diagnostics <ChevronDown size={14} className={showDiagnostics ? "rotated" : ""}/></button>
          {showDiagnostics && <div className="diagnostics-grid"><div><span>Connection</span><strong>{session.diagnostics.connection}</strong></div><div><span>Session</span><strong>{session.startedAt ? "Active" : "Inactive"}</strong></div></div>}
        </div>
      </aside>
    </div>
    <footer className="footer"><span>VOX <span className="brand-period">●</span> REAL-TIME AI</span><span>Powered by Gemini Live</span><span>Not a human · Just here to help</span></footer>
    {showEligibility && <div className="eligibility-backdrop">
      <section className="eligibility-dialog" role="dialog" aria-modal="true" aria-labelledby="eligibility-title">
        <form onSubmit={(event) => { event.preventDefault(); confirmEligibility(); }}>
        <span className="eyebrow">BEFORE WE START</span>
        <h2 id="eligibility-title">What should Vox call you?</h2>
        <input className="name-input" autoFocus value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} placeholder="Your name" maxLength={40} autoComplete="given-name" aria-label="Your name"/>
        {!eligibilityConfirmed && <>
        <h3 className="notice-title">Gemini Live data notice</h3>
        <p>To use the free Gemini API, confirm that you are 18 or older and outside the EEA, Switzerland, and the UK.</p>
        <p>Google may use your audio, prompts, transcripts, and responses to improve its services, and human reviewers may process them. Browser page text is sent only after you ask VOX to inspect it and confirm the share. Do not share sensitive, confidential, or personal information.</p>
        <p>Free usage has quotas and availability limits. Continuing means you accept this processing for the conversation.</p>
        </>}
        <div className="eligibility-actions">
          <button type="button" className="eligibility-cancel" onClick={() => setShowEligibility(false)}>Cancel</button>
          <button type="submit" className="eligibility-confirm">{eligibilityConfirmed ? "Start talking" : "I confirm and start"}</button>
        </div>
        </form>
      </section>
    </div>}
    {browser.pendingConfirmation && <div className="browser-confirm-backdrop">
      <section className="browser-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="browser-confirm-title">
        <span className="eyebrow">{browser.pendingConfirmation.kind === "share-page" ? "PAGE DATA SHARING" : "BROWSER ACTION"}</span>
        <h2 id="browser-confirm-title">{browser.pendingConfirmation.title}</h2>
        <p>{browser.pendingConfirmation.details}</p>
        <div className="eligibility-actions">
          <button className="eligibility-cancel" onClick={browser.cancelPending}>Cancel</button>
          <button className="eligibility-confirm" onClick={() => void browser.confirmPending()}>{browser.pendingConfirmation.kind === "share-page" ? "Share once" : "Confirm submission"}</button>
        </div>
      </section>
    </div>}
  </main>;
}
function MessageSquareFallback() { return <div className="empty-icon"><AudioLines size={21}/></div>; }
