/**
 * Pure canvas draw for the DEV-only render profiler's frame-time sparkline — no
 * React, no store. Split out of `RenderProfilerOverlay` so the data hook that
 * drives the 10Hz tick can call it directly.
 */

/**
 * Paint the frame-time sparkline into the canvas: a bar per frame (red over the
 * budget, dim otherwise) + a budget reference line. Pure draw off the ms series.
 */
export function paintSparkline(canvas: HTMLCanvasElement | null, frameMs: number[], budgetMs: number): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (frameMs.length === 0) return;
  // Scale: cap the y-axis at max(2× budget, observed max) so a single huge spike
  // doesn't flatten the rest to invisibility while normal frames stay legible.
  const observedMax = Math.max(...frameMs);
  const yMax = Math.max(budgetMs * 2, observedMax);
  const barW = w / frameMs.length;
  for (let i = 0; i < frameMs.length; i++) {
    const ms = frameMs[i]!;
    const barH = Math.min(h, (ms / yMax) * h);
    ctx.fillStyle = ms > budgetMs ? '#e74c3c' : '#5fb3b3';
    ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 0.5), barH);
  }
  // Budget reference line.
  const budgetY = h - (budgetMs / yMax) * h;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, budgetY);
  ctx.lineTo(w, budgetY);
  ctx.stroke();
}
