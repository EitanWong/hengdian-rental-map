export default function Loading() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[var(--background)]">
      <div className="map-fallback absolute inset-0" />
      <div className="absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-[#f6f2e6] to-transparent" />
      <div className="absolute inset-x-4 top-4 h-28 rounded-[30px] glass-panel animate-pulse" />
      <div className="absolute inset-x-0 bottom-0 h-[48vh] rounded-t-[32px] bg-white/70 animate-pulse" />
    </main>
  );
}
