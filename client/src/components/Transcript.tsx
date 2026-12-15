import { useEffect, useRef } from "react";
import { MessageSquareText } from "lucide-react";
import type { TranscriptEntry } from "../types";

export function Transcript({ entries, visible }: { entries: TranscriptEntry[]; visible: boolean }) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  }, [entries]);
  if (!visible) return null;
  return <section className="transcript" aria-label="Live transcript">
    <div className="transcript-head"><MessageSquareText size={14}/> Transcript<span className="live"/></div>
    <div className="transcript-list" ref={listRef} aria-live="polite">
      {entries.length === 0 ? <div className="transcript-empty">Your conversation will appear here.</div> : entries.map((entry) => <article className={`msg ${entry.role}`} key={entry.id}>
        <span className="who">{entry.role === "user" ? "You" : entry.speaker ?? "Vox"}</span>
        <p>{entry.text}{entry.partial ? <span className="cursor">▍</span> : null}</p>
      </article>)}
    </div>
  </section>;
}
