"use client";

/**
 * The weekly ring — a habit's week drawn as a ring around its count.
 *
 * "2 of 3 this week" is a number with a shape, and on a phone a ring reads the
 * shape at a glance where a 4px bar does not. It is the same arithmetic the
 * weekly target has always used (adopted from the streak-ring pattern real
 * habit apps use); nothing is scored here and the ring never turns red.
 *
 * The arc is trimmed by half the stroke width at each end so the round caps
 * meet exactly at 100% instead of overlapping (taste rule 7) — a full ring is
 * a closed circle, not a circle with a bump.
 */
export function StreakRing({
  value,
  max,
  size = 44,
  stroke = 4,
  colour = "var(--success)",
  children,
}: {
  /** How many days are done this week. */
  value: number;
  /** The weekly target the ring closes at. */
  max: number;
  size?: number;
  stroke?: number;
  /** Any CSS colour — the habit's own colour, or the success token. */
  colour?: string;
  /** Whatever sits in the middle: the big numeral, or nothing. */
  children?: React.ReactNode;
}) {
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const arc = pct === 0 ? 0 : Math.max(0, pct * circumference - stroke);

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--line)"
          strokeWidth={stroke}
        />
        {arc > 0 ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={colour}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${arc} ${circumference}`}
          />
        ) : null}
      </svg>
      {children ? (
        <span className="absolute inset-0 flex items-center justify-center">{children}</span>
      ) : null}
    </span>
  );
}
