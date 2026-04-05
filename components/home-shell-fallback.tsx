export function HomeShellFallback() {
  return (
    <main className="min-h-screen bg-[#f6f5ef] text-[#132018]">
      <div className="relative min-h-[100svh] overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(120,160,138,0.18),_transparent_55%),linear-gradient(180deg,#eff3e7_0%,#e6ede0_100%)]" />
        <div className="pointer-events-none absolute inset-x-3 top-3 z-20">
          <div className="glass-panel pointer-events-auto rounded-[28px] px-4 py-3">
            <p className="text-[11px] font-semibold tracking-[0.18em] text-[#6c7a71] uppercase">
              Hengdian Living Map
            </p>
            <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#122019]">
              盒饭找房
            </h1>
            <p className="mt-1.5 text-sm leading-5 text-[#58685f]">
              正在加载地图与底部卡片…
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
