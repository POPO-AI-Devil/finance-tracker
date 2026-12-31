"use client";

export function CategoryBadge({
  name,
  color,
  className = "",
}: {
  name: string;
  color: string;
  className?: string;
}) {
  return (
    <span
      title={name}
      className={`inline-flex items-center gap-1.5 h-6 max-w-full px-2.5 rounded-full text-xs font-medium bg-[var(--lp-surface)] border border-[var(--lp-hairline)] text-[var(--lp-ink-primary)] whitespace-nowrap shrink-0 ${className}`.trim()}
    >
      <span
        className="w-[7px] h-[7px] rounded-full shrink-0"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
      <span className="truncate">{name}</span>
    </span>
  );
}
