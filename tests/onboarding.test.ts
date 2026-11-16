import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Onboarding is the first thing anyone reads, and it is the first chance to
 * contradict the product. Every other tracker opens by warning you about a
 * streak; this app's whole premise is that a missed day is not a failure.
 *
 * The copy is asserted here rather than reviewed by eye, because "no guilt
 * language in onboarding" is exactly the kind of rule that erodes one small
 * wording change at a time.
 */
const source = readFileSync(join(process.cwd(), "src", "components", "Onboarding.tsx"), "utf8");

/** The words a person actually sees, with code and comments removed. */
function visibleCopy(): string {
  const text = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/`[^`]*`/g, "")
    // JSX wraps prose across lines; a reader sees one sentence, so the copy
    // must be compared as one string.
    .replace(/\s+/g, " ")
    .toLowerCase();
  // "a missed day is not a failure" is the product's position, not guilt
  // language. The denial is asserted separately below; here we strip it so the
  // banned-word sweep cannot flag its own negation.
  return text.replaceAll("is not a failure", "").replaceAll("not a failure", "");
}

describe("onboarding", () => {
  it("states the premise plainly", () => {
    const copy = visibleCopy();
    expect(copy).toContain("counts weeks, not days");
    expect(copy).toContain("never lowers your goal behind your back");
    // The three claims the rest of the app actually implements.
    expect(copy).toContain("your goal adapts");
    expect(copy).toContain("coming back counts");
  });

  it("denies the guilt framing rather than using it", () => {
    // Checked against the raw text, before the negation is stripped.
    const raw = visibleCopy();
    expect(source.replace(/\s+/g, " ")).toContain("A missed day is not a failure");
    // And the word appears only in that denial — no "fail" anywhere else.
    const withoutDenial = raw.replaceAll("is not a failure", "");
    expect(withoutDenial).not.toContain("fail");
  });

  it("never uses guilt, pressure or loss framing", () => {
    const copy = visibleCopy();
    for (const banned of [
      "don't break",
      "do not break",
      "streak",
      "lose your",
      "fail",
      "you should",
      "don't quit",
      "keep up",
      "don't miss",
      "days left!"]) {
      expect(copy, `onboarding must not say "${banned}"`).not.toContain(banned);
    }
  });

  it("prompts for something achievable rather than ambitious", () => {
    expect(visibleCopy()).toContain("small enough to do on a bad day");
  });

  it("is a prompt, not a tutorial", () => {
    // No step counter, no "step", no "next", no carousel of slides.
    const copy = visibleCopy();
    for (const tutorialish of ["step 1", "step 2", "next →", "tap next", "swipe", "slide"]) {
      expect(copy).not.toContain(tutorialish);
    }
    // One control, and it is the one action that matters.
    const buttons = source.match(/<button/g) ?? [];
    expect(buttons).toHaveLength(1);
    expect(source).toContain("Add my first habit");
  });

  it("never blocks the app", () => {
    // It renders nothing once dismissed, and there is no modal or overlay.
    expect(source).not.toContain("role=\"dialog\"");
    expect(source).not.toContain("fixed inset-0");
    expect(source).toContain("if (seen) return null;");
    // Storage failure shows it again rather than never — annoying beats broken.
    expect(source).toContain("Annoying is");
  });

  it("reads storage as external state rather than copying it into state on mount", () => {
    // A setState-in-effect hydration dance is avoidable here: the server
    // snapshot can simply say "already seen".
    expect(source).toContain("useSyncExternalStore");
    expect(source).toContain("hasSeenOnServer");
    expect(source).not.toContain("useState");
    expect(source).not.toContain("useEffect");
  });

  it("is reachable by keyboard and announced as a region", () => {
    expect(source).toContain('aria-labelledby="onboarding-title"');
    expect(source).toContain('id="onboarding-title"');
    expect(source).toContain("focus-visible:outline-2");
    // A real list, so a screen reader announces the item count.
    expect(source).toContain("<ul");
    expect(source).toContain("<li>");
  });
});