import { useEffect, useState } from "react";
import { Activity, AudioLines, AudioWaveform, ChevronDown, CircleHelp, Mic, MicOff, PhoneOff, Radio, ShieldCheck, Sparkles, Volume2, VolumeX, X } from "lucide-react";
import { AudioOrb } from "./components/AudioOrb";
import { Transcript } from "./components/Transcript";
import { useRealtimeSession } from "./hooks/useRealtimeSession";
import type { AgentState } from "./types";

const labels: Record<AgentState, string> = {
  disconnected: "Ready when you are", connecting: "Connecting securely…", listening: "I'm listening", thinking: "Thinking…", speaking: "Speaking", error: "Connection issue"
};

export default function App() {
  const session = useRealtimeSession();
  const [showTranscript, setShowTranscript] = useState(true);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showEligibility, setShowEligibility] = useState(false);
  const [eligibilityConfirmed, setEligibilityConfirmed] = useState(false);
  const [elapsed, setElapsed] = useState("00:00");
  useEffect(() => {
    if (!session.startedAt) { setElapsed("00:00"); return; }
    const update = () => { const sec = Math.floor((Date.now() - session.startedAt!) / 1000); setElapsed(`${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`); };
    update(); const timer = window.setInterval(update, 1000); return () => window.clearInterval(timer);
  }, [session.startedAt]);
  const active = session.state !== "disconnected" && session.state !== "error";
  const requestStart = () => {
    if (!eligibilityConfirmed) { setShowEligibility(true); return; }
    void session.start();
  };
  const confirmEligibility = () => {
    setEligibilityConfirmed(true);
    setShowEligibility(false);
    void session.start();
  };
  const stateIcon = session.state === "speaking" ? <Volume2 size={14}/> : session.state === "thinking" ? <Sparkles size={14}/> : session.state === "listening" ? <AudioWaveform size={14}/> : <Radio size={14}/>;
  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="#top" aria-label="Vox home"><span className="brand-mark"><AudioLines size={19}/></span><span>vox<span className="brand-period">.</span></span></a>
      <div className="topbar-right"><span className="ai-disclosure"><span className="status-dot"/> AI VOICE ASSISTANT</span><button className="icon-button help-button" title="About Vox" onClick={() => setShowDiagnostics((v) => !v)}><CircleHelp size={17}/></button></div>
    </header>
    <div className="workspace" id="top">
      <section className="conversation-stage">
        <div className="stage-topline"><span className="eyebrow">A MORE NATURAL WAY TO TALK</span><span className="secure-label"><ShieldCheck size={13}/> GEMINI LIVE</span></div>
        <div className={`orb-stage state-${session.state}`}><div className="orb-halo"/><AudioOrb state={session.state} level={session.level}/><div className="orb-caption">{session.state === "disconnected" ? "" : session.state === "error" ? "" : stateIcon}</div></div>
        <div className="state-copy"><h1>{session.state === "disconnected" ? <>A conversation,<br/><span>without the friction.</span></> : labels[session.state]}</h1>
          <p className="state-subtitle">{session.state === "disconnected" ? "Ask anything. Think out loud. Pick up where you left off." : session.state === "connecting" ? "Setting up your encrypted audio connection" : session.state === "error" ? "Your session needs a little attention." : session.state === "speaking" ? "You can interrupt me whenever you like." : session.state === "thinking" ? "Give me a moment to put that together." : "Go ahead — I'm right here."}</p>
        </div>
        {session.error && <div className="error-banner" role="alert"><X size={15}/><span>{session.error}</span></div>}
        <div className="controls-row">
          {!active ? <button className="start-button" onClick={requestStart} disabled={session.state === "connecting"}><span className="start-icon"><Mic size={18}/></span><span>{session.state === "connecting" ? "Connecting" : session.state === "error" ? "Try again" : "Start a conversation"}</span><span className="button-arrow">↗</span></button> : <>
            <button className={`control-button ${session.muted ? "is-muted" : ""}`} onClick={session.toggleMute} title={session.muted ? "Unmute microphone" : "Mute microphone"}>{session.muted ? <MicOff size={18}/> : <Mic size={18}/>}</button>
            {session.state === "speaking" && <button className="interrupt-button" onClick={session.interrupt}><VolumeX size={16}/> Stop audio</button>}
            <button className="end-button" onClick={session.end}><PhoneOff size={17}/> End conversation</button>
          </>}
        </div>
        <div className="session-meta"><span><span className={`mini-dot ${active ? "online" : ""}`}/>{active ? "Connected" : session.state === "error" ? "Offline" : "Not connected"}</span><span className="meta-divider"/><span>{elapsed}</span><span className="meta-divider"/><span>English · हिन्दी · Hinglish</span></div>
        <div className="feature-strip"><div><AudioWaveform size={16}/><span>Natural speech</span></div><div><Activity size={16}/><span>Live response</span></div><div><Mic size={16}/><span>You control the mic</span></div></div>
      </section>
      <aside className="side-panel">
        <div className="panel-heading"><div><span className="eyebrow">YOUR SPACE</span><h2>Conversation</h2></div><button className={`transcript-toggle ${showTranscript ? "selected" : ""}`} onClick={() => setShowTranscript((v) => !v)} title="Toggle transcript"><AudioLines size={16}/></button></div>
        <Transcript entries={session.transcript} visible={showTranscript}/>
        {!showTranscript && <div className="transcript-hidden"><MessageSquareFallback/><p>Transcript hidden</p><button onClick={() => setShowTranscript(true)}>Show transcript</button></div>}
        <div className="panel-footer"><div className="privacy-note"><CircleHelp size={15}/><span>Audio and transcripts go to Google Gemini. Free-tier content may be reviewed and used to improve Google's services.</span></div><button className="diagnostics-toggle" onClick={() => setShowDiagnostics((v) => !v)}>Session diagnostics <ChevronDown size={14} className={showDiagnostics ? "rotated" : ""}/></button>
          {showDiagnostics && <div className="diagnostics-grid"><div><span>Connection</span><strong>{session.diagnostics.connection}</strong></div><div><span>Session</span><strong>{session.startedAt ? "Active" : "Inactive"}</strong></div></div>}
        </div>
      </aside>
    </div>
    <footer className="footer"><span>VOX <span className="brand-period">●</span> REAL-TIME AI</span><span>Powered by Gemini Live</span><span>Not a human · Just here to help</span></footer>
    {showEligibility && <div className="eligibility-backdrop">
      <section className="eligibility-dialog" role="dialog" aria-modal="true" aria-labelledby="eligibility-title">
        <span className="eyebrow">BEFORE YOU CONTINUE</span>
        <h2 id="eligibility-title">Gemini Live data notice</h2>
        <p>To use the free Gemini API, confirm that you are 18 or older and outside the EEA, Switzerland, and the UK.</p>
        <p>Google may use your audio, prompts, transcripts, and responses to improve its services, and human reviewers may process them. Do not share sensitive, confidential, or personal information.</p>
        <p>Free usage has quotas and availability limits. Continuing means you accept this processing for the conversation.</p>
        <div className="eligibility-actions">
          <button className="eligibility-cancel" onClick={() => setShowEligibility(false)}>Cancel</button>
          <button className="eligibility-confirm" onClick={confirmEligibility}>I confirm and continue</button>
        </div>
      </section>
    </div>}
  </main>;
}
function MessageSquareFallback() { return <div className="empty-icon"><AudioLines size={21}/></div>; }
