"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="glass-panel max-w-sm rounded-[32px] p-6 text-center">
        <p className="text-xs font-semibold tracking-[0.3em] text-[#5e6c61] uppercase">
          SYSTEM
        </p>
        <h1 className="text-display mt-3 text-2xl font-semibold text-[#122019]">
          页面暂时出错了
        </h1>
        <p className="mt-3 text-sm leading-6 text-[#55685d]">
          {error.message || "请稍后重试。"}
        </p>
        <button
          className="mt-5 rounded-full bg-[#183c2d] px-4 py-2 text-sm font-medium text-white"
          onClick={reset}
          type="button"
        >
          重新加载
        </button>
      </div>
    </div>
  );
}
