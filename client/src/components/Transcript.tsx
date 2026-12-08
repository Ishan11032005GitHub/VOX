import { useEffect, useRef } from "react";
import { MessageSquareText } from "lucide-react";
import type { TranscriptEntry } from "../types";

export function Transcript({ entries, visible }: { entries: TranscriptEntry[]; visible: boolean }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [entries]);
  if (!visible) return null;
  return <section className="transcript-panel" aria-label="Live transcript">
    <div className="transcript-heading"><span><MessageSquareText size={15}/> Live transcript</span><span className="live-dot"/> </div>
    <div className="transcript-list">
      {entries.length === 0 ? <div className="transcript-empty">Your conversation will appear here as you speak.</div> : entries.map((entry) => <article className={`transcript-entry ${entry.role}`} key={entry.id}>
        <span className="speaker-label">{entry.role === "user" ? "YOU" : "VOX · AI"}</span>
        <p>{entry.text}{entry.partial ? <span className="typing-cursor">▍</span> : null}</p>
      </article>)}
      <div ref={endRef}/>
    </div>
  </section>;
}
