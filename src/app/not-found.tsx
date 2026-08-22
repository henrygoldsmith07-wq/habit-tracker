import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-bg px-6 py-16 text-ink">
      <main className="flex w-full max-w-md flex-col items-center gap-3 text-center">
        <h1 className="text-xl font-semibold">Page not found</h1>
        <p className="text-sm text-ink2">This path does not exist — your habits live at the root.</p>
        <Link
          href="/"
          className="mt-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-onaccent hover:opacity-90"
        >
          Back to Habit
        </Link>
      </main>
    </div>
  );
}
