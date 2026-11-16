"use client";

import { useCallback, useMemo, useState } from "react";
import { AccountBar } from "@/components/AccountBar";
import { CategorySettings } from "@/components/CategorySettings";
import { WeekStartSettings } from "@/components/WeekStartSettings";
import { Onboarding } from "@/components/Onboarding";
import { EveningNudgeSettings } from "@/components/EveningNudgeSettings";
import { ExportImport } from "@/components/ExportImport";
import { HistoryTable } from "@/components/HistoryTable";
import { ManageList } from "@/components/ManageList";
import { ThemeToggle } from "@/components/ThemeToggle";
import { PulseSettings } from "@/components/PulseSettings";
import { TodayList } from "@/components/TodayList";
import { WeeklyFocusGate, WeeklyFocusSettings } from "@/components/WeeklyFocus";
import { Landing } from "@/components/Landing";
import { Logo } from "@/components/Logo";
import { WeekReview, useWeekReviewSeen } from "@/components/WeekReview";
import { EarlyWeeks } from "@/components/EarlyWeeks";
import { useAuth } from "@/lib/auth";
import { useHabitData } from "@/lib/data";
import { buildWeekReview } from "@/lib/weekReview";
import { RESILIENCE_MIN_WEEKS } from "@/lib/limits";

type Tab = "today" | "history" | "manage";

const TABS: { id: Extract<Tab, "today" | "history">; label: string }[] = [
  { id: "today", label: "Check-in" },
  { id: "history", label: "History" },
];

export function Home() {
  const data = useHabitData();
  const auth = useAuth();
  const [tab, setTab] = useState<Tab>("today");

  // Several tab switches are triggered by a button that then unmounts. Without
  // moving focus, a keyboard or screen-reader user lands back on <body> and has
  // to tab from the top. The main region is always there to receive it.
  const switchTab = useCallback((next: Tab) => {
    setTab(next);
    requestAnimationFrame(() => document.getElementById("main-content")?.focus());
  }, []);

  // The review of the just-closed week, and whether this account has already
  // seen it. Computed from the views unconditionally (it is a pure, cheap
  // derivation) so the seen-store hook can follow the Rules of Hooks above the
  // auth gate below.
  const review = useMemo(
    () => buildWeekReview(data.views, data.today, data.weekStart),
    [data.views, data.today, data.weekStart],
  );
  const reviewSeen = useWeekReviewSeen(review?.weekStart ?? null);

  // Auth gate: secure by default. Anyone without a session — including the
  // brief moment before we know — sees the landing page rather than a bare
  // form, which is also what a crawler or shared link gets server-rendered.
  if (auth.loading || !auth.user) {
    return (
      <Landing
        onAuthenticated={() => {
          void auth.refresh();
          void data.refresh();
        }}
      />
    );
  }

  const active = data.views.filter((view) => !view.archived);
  const archived = data.views.filter((view) => view.archived);
  // The primer shows only while the resilience ledger is still dormant — once
  // any habit has the weeks to make the ledger real, the primer yields to it.
  const resilienceAwake = active.some((view) => view.resilience.observedWeeks >= RESILIENCE_MIN_WEEKS);

  return (
    <div className="flex min-h-full flex-1 flex-col bg-bg text-ink">
      <header className="border-b border-line">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-6 py-4">
          <Logo size={28} />
          <h1 className="text-lg font-semibold tracking-tight">Habit</h1>
          <p className="hidden text-sm text-ink3 sm:block">keep the habit alive</p>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <nav aria-label="Sections">
              <ul className="flex gap-1">
                {TABS.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => switchTab(entry.id)}
                      aria-current={tab === entry.id ? "page" : undefined}
                      className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${tab === entry.id ? "bg-surface text-ink" : "text-ink3 hover:text-ink"}`}
                    >
                      {entry.label}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <div className="mb-4 flex flex-col gap-2">
          <AccountBar />
          {data.isOffline ? (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
              Offline — {data.queueSize > 0
                ? `changes queued (${data.queueSize} pending). Will sync on reconnect without duplicates.`
                : "changes you make now will be queued and synced on reconnect."}
            </p>
          ) : data.queueSize > 0 ? (
            <p role="status" className="rounded-lg border border-line bg-surface p-2 text-xs text-ink3">
              {data.queueSize} queued change{data.queueSize === 1 ? "" : "s"} — <button type="button" onClick={() => void data.flushQueue()} className="underline">retry now</button>
            </p>
          ) : null}
        </div>
        {data.loading ? <p className="text-ink3">Loading your habits…</p> : null}
        {data.error ? <p role="alert" className="rounded-lg border border-line bg-dangersoft p-3 text-sm text-danger">{data.error}</p> : null}
        {data.notice ? <p role="status" className="rounded-lg border border-line bg-surface p-3 text-sm text-ink2">{data.notice}</p> : null}
        {/* First run only, and only once there is data to explain. */}
        {!data.loading && data.habits.length === 0 ? (
          <Onboarding onDismiss={() => switchTab("manage")} />
        ) : null}
        {!data.loading ? (
          <>
            {tab === "today" ? (
              <>
                {/* Order is deliberate: the primer explains the list below it,
                    then the list itself — the primary action — comes before
                    everything retrospective or planning, so the check-off is
                    never pushed viewports down on a phone. */}
                {active.length > 0 && !resilienceAwake ? <EarlyWeeks /> : null}
                {/* Onboarding is the empty state on a brand-new account; show
                    the list only once there is something to explain it with. */}
                {data.habits.length > 0 ? (
                  <TodayList views={active} today={data.today} weekStart={data.weekStart} toggle={data.toggle} checkinRows={data.checkinRows} />
                ) : null}
                {review && !reviewSeen.seen ? (
                  <WeekReview review={review} onDismiss={reviewSeen.dismiss} onSeeHistory={() => switchTab("history")} />
                ) : null}
                <WeeklyFocusGate views={active} today={data.today} weekStart={data.weekStart} />
              </>
            ) : null}
            {tab === "history" ? (
              <HistoryTable views={data.views} today={data.today} onToggleDay={(habitId, day, completed) => void data.toggle(habitId, day, completed)} />
            ) : null}
            {tab === "manage" ? (
              <div className="space-y-6">
                <button
                  type="button"
                  onClick={() => switchTab("today")}
                  className="text-sm text-ink3 underline hover:text-ink"
                >
                  ← Back to check-in
                </button>
                <ManageList
                  active={active}
                  archived={archived}
                  addHabit={data.addHabit}
                  updateHabit={data.updateHabit}
                  setArchived={data.setArchived}
                  removeHabit={data.removeHabit}
                  reorderHabits={data.reorderHabits}
                  today={data.today}
                  weekStart={data.weekStart}
                />
                <ExportImport exportData={data.exportData} importData={data.importData} />
                <WeeklyFocusSettings />
                <EveningNudgeSettings />
                <PulseSettings enabled={data.pulseOptIn} onChange={data.setPulseOptIn} />
                <CategorySettings />
                <WeekStartSettings value={data.weekStart} onChange={data.changeWeekStart} />
              </div>
            ) : null}
            {tab !== "manage" ? (
              <div className="mt-8 border-t border-line pt-4 text-center">
                <button
                  type="button"
                  onClick={() => switchTab("manage")}
                  className="text-sm text-ink3 underline hover:text-ink"
                >
                  Manage habits &amp; settings
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  );
}

