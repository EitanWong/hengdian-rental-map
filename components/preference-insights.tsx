import type { PreferenceInsight } from "@/lib/domain/listings";

export function PreferenceInsights({ insight }: { insight: PreferenceInsight }) {
  if (!insight.prefer.length && !insight.avoid.length) {
    return (
      <div className="rounded-[20px] bg-[#f3f4ee] px-4 py-3 text-sm text-[#536358]">
        点“想看”或“跳过”，系统会慢慢记住你的偏好。
      </div>
    );
  }

  return (
    <div className="rounded-[20px] bg-[#f3f4ee] px-4 py-4 text-sm text-[#24392e]">
      <p className="text-[11px] font-semibold tracking-[0.18em] text-[#5a6a5f] uppercase">
        你更偏向
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {insight.prefer.map((item) => (
          <span className="rounded-full bg-white px-3 py-1.5 text-sm font-medium" key={item}>
            ✓ {item}
          </span>
        ))}
      </div>

      {!!insight.avoid.length && (
        <>
          <p className="mt-4 text-[11px] font-semibold tracking-[0.18em] text-[#5a6a5f] uppercase">
            你通常会跳过
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {insight.avoid.map((item) => (
              <span
                className="rounded-full bg-[#f8e7dd] px-3 py-1.5 text-sm font-medium text-[#7b4029]"
                key={item}
              >
                ✕ {item}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
