"use client";

/**
 * Route-level error boundary. A crash in the component tree must land on a
 * readable page with a way back in — never a blank screen. Error details are
 * deliberately not rendered: they can contain row data; the digest is enough
 * to correlate with server logs.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  void error;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-bg px-6 py-16 text-ink">
      <main id="main-content" tabIndex={-1} className="flex w-full max-w-md flex-col items-center gap-3 text-center">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="text-sm text-ink2">
          Your check-ins are safe in the database — this was a display problem.
        </p>
        {error.digest ? <p className="text-xs text-ink3">Ref: {error.digest}</p> : null}
        <button
          type="button"
          onClick={reset}
          className="mt-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent hover:opacity-90"
        >
          Try again
        </button>
      </main>
    </div>
  );
}
