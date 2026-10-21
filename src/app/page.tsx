import type { Metadata } from "next";
import { Home } from "@/components/Home";

const DESCRIPTION =
  "A quiet habit tracker. It steps your weekly target down when life gets in the way, records resilience instead of streak guilt, and keeps working offline.";

/**
 * The app's only route, kept as a Server Component so the marketing metadata can
 * live here: `metadata` and `generateMetadata` are Server-Component-only, and
 * this is the URL a crawler, a shared link, or a first-time visitor lands on.
 * All interactivity stays in `Home`.
 */
export const metadata: Metadata = {
  title: "Habit — keep the habit alive through real life",
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: "Habit",
    title: "Habit — keep the habit alive through real life",
    description: DESCRIPTION,
  },
  twitter: {
    // `summary`, not `summary_large_image`: there is no Open Graph image yet,
    // and declaring one renders a broken card in every unfurl.
    card: "summary",
    title: "Habit — keep the habit alive through real life",
    description: DESCRIPTION,
  },
};

export default function Page() {
  return <Home />;
}
