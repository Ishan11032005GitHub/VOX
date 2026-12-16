import { useEffect, useRef, useState } from "react";
import { ExternalLink, Globe, Mic, MicOff, Newspaper, Phone, PhoneOff, RefreshCw, Settings2, UserPlus, X } from "lucide-react";
import { useBrowserAgent } from "./hooks/useBrowserAgent";
import { useRealtimeSession, VOICES } from "./hooks/useRealtimeSession";
import type { VoiceName } from "./hooks/useRealtimeSession";
import "./browserAgent.css";

const CONSENT_KEY = "vox.consent";
const readConsent = () => { try { return localStorage.getItem(CONSENT_KEY) === "yes"; } catch { return false; } };
const NAMES = Object.keys(VOICES) as VoiceName[];

/** Indian-style ringback (400+450 Hz, ring-ring, pause) while the call connects. */
function useRingback(on: boolean) {
  const ref = useRef<number | null>(null);
  useEffect(() => {
    if (!on) return;
    let ctx: AudioContext;
    try { ctx = new AudioContext(); } catch { return; }
    const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(ctx.destination);
    [400, 450].forEach((f) => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(gain); o.start(); });
    const ring = () => { const t = ctx.currentTime; [[0, 0.4], [0.6, 1.0]].forEach(([a, b]) => { gain.gain.setTargetAtTime(0.06, t + a, 0.01); gain.gain.setTargetAtTime(0, t + b, 0.01); }); };
    ring(); ref.current = window.setInterval(ring, 3000);
    return () => { if (ref.current) window.clearInterval(ref.current); gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02); window.setTimeout(() => void ctx.close().catch(() => undefined), 100); };
  }, [on]);
}

export default function App() {
  const browser = useBrowserAgent();
  const session = useRealtimeSession({ runBrowserTool: browser.runTool });
  const [showSettings, setShowSettings] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [consented, setConsented] = useState(readConsent);
  const [elapsed, setElapsed] = useState("00:00");

  useEffect(() => {
    if (!session.startedAt) { setElapsed("00:00"); return; }
    const tick = () => { const sec = Math.floor((Date.now() - session.startedAt!) / 1000); setElapsed(`${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`); };
    tick(); const timer = window.setInterval(tick, 1000); return () => window.clearInterval(timer);
  }, [session.startedAt]);
  useEffect(() => { if (session.state === "disconnected" || session.state === "error") { browser.cancelPending(); setShowAdd(false); } }, [session.state, browser.cancelPending]);

  // Fetch a session token early so tapping call connects faster.
  useEffect(() => { const t = window.setTimeout(session.prefetchToken, 600); return () => window.clearTimeout(t); }, [session.prefetchToken]);
  const connecting = session.state === "connecting";
  const inCall = session.state === "listening" || session.state === "thinking" || session.state === "speaking";
  const failed = session.state === "error";
  useRingback(connecting);

  const call = () => { if (consented) void session.start(); else setShowConsent(true); };
  const agree = () => { try { localStorage.setItem(CONSENT_KEY, "yes"); } catch { /* ignore */ } setConsented(true); setShowConsent(false); void session.start(); };

  // Who is on screen: a guest while they speak, otherwise the agent you called.
  const shown: VoiceName = session.speakingAgent ?? session.voice;
  const talking = inCall && session.state === "speaking";
  const status = connecting ? "Calling…" : inCall ? (session.speakingAgent ? `${elapsed} · ${session.speakingAgent} joined` : session.muted ? `${elapsed} · Muted` : elapsed) : failed ? "Call failed" : "Tap to call";

  return <main className={`dial ${inCall ? "in-call" : ""} ${connecting ? "ringing" : ""}`}>
    <header className="dial-top">
      <span className="brand"><span>vox<span className="brand-dot">.</span></span></span>
      <span className="dial-tools">
        <button className={`news-toggle ${session.liveNews ? "on" : ""}`} onClick={() => session.setLiveNews(!session.liveNews)} aria-pressed={session.liveNews} title="Live news"><Newspaper size={14}/><span className="switch"/></button>
        <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="Settings"><Settings2 size={17}/></button>
      </span>
    </header>

    <section className="dial-who" aria-live="polite">
      <div className={`dial-avatar ${VOICES[shown].gender} ${talking ? "talking" : ""}`} style={{ ["--lvl" as string]: String(talking ? session.level : 0) }}>
        <span className="dial-ring r1"/><span className="dial-ring r2"/>
        <span className="dial-initial">{shown[0]}</span>
      </div>
      <h1 className="dial-name">{shown}</h1>
      <p className="dial-status">{status}</p>
      {session.guests.length > 0 && <p className="dial-guests">On this call: {[session.voice, ...session.guests].filter((n) => n !== shown).join(", ")}</p>}
      {failed && session.error && <p className="dial-error" role="alert">{session.error}</p>}
      {session.pendingLink && <div className="link-card" role="status">
        <a className="link-open" href={session.pendingLink.url} target="_blank" rel="noopener noreferrer" onClick={() => window.setTimeout(session.clearLink, 300)}><ExternalLink size={16}/>{session.pendingLink.label}</a>
        <button className="icon-btn" onClick={session.clearLink} aria-label="Dismiss"><X size={16}/></button>
      </div>}
    </section>

    <section className="dial-pad" aria-label="Call controls">
      {inCall || connecting ? <>
        <div className="dial-row">
          <button className={`dial-btn ${session.muted ? "on" : ""}`} onClick={session.toggleMute} disabled={!inCall} aria-pressed={session.muted}>
            <span>{session.muted ? <MicOff size={26}/> : <Mic size={26}/>}</span><small>{session.muted ? "Unmute" : "Mute"}</small>
          </button>
          <button className="dial-btn" onClick={() => setShowAdd(true)} disabled={!inCall}>
            <span><UserPlus size={26}/></span><small>Add</small>
          </button>
        </div>
        <button className="dial-end" onClick={session.end} aria-label="End call"><PhoneOff size={30}/></button>
      </> : <>
        <div className="dial-contacts" role="radiogroup" aria-label="Who to call">
          {NAMES.map((name) => <button key={name} role="radio" aria-checked={session.voice === name} className={`dial-contact ${session.voice === name ? "on" : ""}`} onClick={() => { session.setVoice(name); session.prefetchToken(); }}>
            <span className={`agent-avatar ${VOICES[name].gender}`}>{name[0]}</span><small>{name}</small>
          </button>)}
        </div>
        <button className="dial-call" onPointerDown={session.prefetchToken} onClick={call} aria-label={`Call ${session.voice}`}><Phone size={30}/></button>
      </>}
    </section>

    {showAdd && <div className="sheet-backdrop center" onClick={() => setShowAdd(false)}>
      <section className="sheet add-sheet" role="dialog" aria-modal="true" aria-label="Add to call" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head"><h2>Add to call</h2><button className="icon-btn" onClick={() => setShowAdd(false)} aria-label="Close"><X size={18}/></button></div>
        <div className="dial-contacts">
          {NAMES.filter((n) => n !== session.voice && !session.guests.includes(n)).map((name) => <button key={name} className="dial-contact" onClick={() => { session.inviteAgent(name); setShowAdd(false); }}>
            <span className={`agent-avatar ${VOICES[name].gender}`}>{name[0]}</span><small>{name}</small>
          </button>)}
        </div>
        {session.guests.length > 0 && <div className="add-current">
          {session.guests.map((g) => <span key={g} className="roster-chip"><span className={`agent-avatar ${VOICES[g].gender}`}>{g[0]}</span>{g}<button onClick={() => session.dismissGuest(g)} aria-label={`Remove ${g}`}><X size={12}/></button></span>)}
        </div>}
      </section>
    </div>}

    {showSettings && <div className="sheet-backdrop" onClick={() => setShowSettings(false)}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label="Settings" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head"><h2>Settings</h2><button className="icon-btn" onClick={() => setShowSettings(false)} aria-label="Close"><X size={18}/></button></div>
        <section className={`browser-agent-card ${browser.enabled ? "browser-agent-on" : ""}`} aria-label="Browser agent">
          <div className="browser-agent-heading"><span><Globe size={14}/> Browser agent</span><span>{browser.enabled ? "Enabled" : "Off"}</span></div>
          <p>{browser.status.connected ? `Authorized tab: ${browser.status.title || browser.status.origin}` : browser.status.message}</p>
          <div className="browser-agent-actions">
            <button onClick={browser.toggleEnabled} aria-pressed={browser.enabled}>{browser.enabled ? "Disable browser tools" : "Enable browser tools"}</button>
            <button className="browser-refresh" onClick={() => void browser.refresh()} aria-label="Refresh extension status"><RefreshCw size={13}/></button>
          </div>
        </section>
        <div className="sheet-grid">
          <div><span>Call</span><strong>{session.diagnostics.connection}</strong></div>
          <div><span>Live news</span><strong>{session.liveNews ? "On" : "Off"}</strong></div>
          <div><span>Language</span><strong>{session.replyLanguage === "auto" ? "Auto-detect" : session.replyLanguage}</strong></div>
          <div><span>Room sound</span><strong><button className="link" onClick={session.toggleAmbience}>{session.ambienceOn ? "On" : "Off"}</button></strong></div>
          <div className="wide"><span>Calls you</span><strong>{session.userName || "Will ask you"}</strong>{session.userName && <button className="link" onClick={session.forgetName}>Forget</button>}</div>
        </div>
        <p className="fine">Vox uses AI voice assistants. Audio goes to Google Gemini; free-tier content may be reviewed and used to improve Google's services.</p>
      </section>
    </div>}

    {showConsent && <div className="sheet-backdrop center">
      <form className="sheet start-sheet" role="dialog" aria-modal="true" aria-labelledby="consent-title" onSubmit={(e) => { e.preventDefault(); agree(); }}>
        <h2 id="consent-title">Before we call</h2>
        <p className="fine">Calls are handled by AI voice assistants. By continuing, you confirm you're 18+ and outside the EEA, Switzerland and the UK. Google may use the audio to improve its services, and human reviewers may hear it. Don't share sensitive information.</p>
        <div className="row">
          <button type="button" className="ghost" onClick={() => setShowConsent(false)}>Cancel</button>
          <button type="submit" className="start" autoFocus>Agree and call</button>
        </div>
      </form>
    </div>}

    {browser.pendingConfirmation && <div className="browser-confirm-backdrop">
      <section className="browser-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="browser-confirm-title">
        <span className="eyebrow">{browser.pendingConfirmation.kind === "share-page" ? "PAGE DATA SHARING" : "BROWSER ACTION"}</span>
        <h2 id="browser-confirm-title">{browser.pendingConfirmation.title}</h2>
        <p>{browser.pendingConfirmation.details}</p>
        <div className="row">
          <button className="ghost" onClick={browser.cancelPending}>Cancel</button>
          <button className="start" onClick={() => void browser.confirmPending()}>{browser.pendingConfirmation.kind === "share-page" ? "Share once" : "Confirm submission"}</button>
        </div>
      </section>
    </div>}
  </main>;
}
