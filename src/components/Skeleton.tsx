/**
 * The one loading skeleton, shared by every screen that waits on data.
 *
 * Rules 7 and 10 of DESIGN_RULES.md: reserve the real content's space so
 * nothing jumps when the data lands, and keep a single skeleton style across
 * the app. The habit list is the only async surface, so the skeleton is the
 * habit row's own shape — the same rounded card, a 40px circle, two text lines
 * and a progress bar — and nothing else in the app invents a second one.
 */
export function HabitListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading your habits" className="space-y-3">
      <span className="sr-only">Loading your habits…</span>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex items-center gap-4 rounded-xl border border-line bg-surface p-4"
        >
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface2 motion-reduce:animate-none" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-1/3 animate-pulse rounded bg-surface2 motion-reduce:animate-none" />
            <div className="h-5 w-1/4 animate-pulse rounded bg-surface2 motion-reduce:animate-none" />
            <div className="h-1.5 w-full animate-pulse rounded-full bg-line motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  );
}
