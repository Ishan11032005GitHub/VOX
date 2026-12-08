import { useEffect, useRef } from "react";
import type { AgentState } from "../types";

export function AudioOrb({ state, level }: { state: AgentState; level: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const levelRef = useRef(level);
  const stateRef = useRef(state);
  levelRef.current = level; stateRef.current = state;
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    let frame = 0; let raf = 0;
    const draw = () => {
      const rect = canvas.getBoundingClientRect(); const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) { canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, rect.width, rect.height);
      const cx = rect.width / 2; const cy = rect.height / 2; const base = Math.min(rect.width, rect.height) * .235;
      const currentState = stateRef.current; const active = currentState === "speaking" || currentState === "listening"; const energy = active ? levelRef.current : .025;
      const pulse = currentState === "thinking" ? .035 * Math.sin(frame * .045) : .012 * Math.sin(frame * .025);
      const radius = base * (1 + energy * .38 + pulse);
      const glow = ctx.createRadialGradient(cx, cy, radius * .12, cx, cy, radius * 2.3);
      glow.addColorStop(0, currentState === "speaking" ? "rgba(129,112,255,.25)" : "rgba(57,188,220,.2)");
      glow.addColorStop(1, "rgba(30,38,80,0)"); ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, radius * 2.3, 0, Math.PI * 2); ctx.fill();
      const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
      grad.addColorStop(0, "#8d83ff"); grad.addColorStop(.48, "#5269da"); grad.addColorStop(1, "#38c6d6");
      ctx.beginPath();
      for (let i = 0; i <= 160; i++) {
        const angle = i / 160 * Math.PI * 2;
        const wave = Math.sin(angle * 5 + frame * .018) * energy * base * .09 + Math.sin(angle * 9 - frame * .025) * energy * base * .045;
        const r = radius + wave; const x = cx + Math.cos(angle) * r; const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.fillStyle = grad; ctx.shadowColor = "rgba(91,112,245,.55)"; ctx.shadowBlur = 35 + energy * 30; ctx.fill(); ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.arc(cx - radius * .23, cy - radius * .27, radius * .48, Math.PI * 1.1, Math.PI * 1.75); ctx.strokeStyle = "rgba(255,255,255,.18)"; ctx.lineWidth = 2; ctx.stroke();
      frame += 1; raf = requestAnimationFrame(draw);
    };
    draw(); return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={canvasRef} className="orb-canvas" aria-label={`Audio visualizer: ${state}`} />;
}
