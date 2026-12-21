export function segmentCouplersOf(segmentCouplers, project, fallback = null) {
  try { return (project && segmentCouplers?.(project)) || fallback; } catch { return fallback; }
}
