/**
 * The app shell: one floating pill nav at the top right (components/NavPill.tsx: the logo, Analyst, Evaluation and
 * Users for admins, the dataset badge, the profile menu), the same on the admin pages. ⌘K opens Jump from any screen.
 */
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Outlet, useLocation } from "react-router";
import { WbProgress } from "@audit-clue/contracts";
import { RequireSession } from "../session.tsx";
import { NavPill } from "../components/NavPill.tsx";
import { Toaster, useLoading, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer } from "./drawer.tsx";
import { Jump } from "./Jump.tsx";
import { PAGE_MAX } from "../page.ts";
import { isChallengeDataset, openDataset, teamDatasetKey, useConfiguredDataset, useOpenDataset } from "../dataset.ts";
import { useSharedDatasets } from "../datasets/team.ts";
import { NoDataset } from "./NoDataset.tsx";

function Header({ progress }: { progress: WbProgress | undefined }) {
  const location = useLocation();
  // A case page is one card 12px in from the window; the pill sits 12px inside its top edge.
  const inCard = /^\/app\/cases\/[^/]+$/.test(location.pathname);
  return (
    // No strip of its own: the pill floats over the page at the top right, and the page scrolls underneath it.
    <header className={`pointer-events-none absolute inset-x-0 top-0 z-30 ${inCard ? "pt-6" : "pt-3"}`}>
      {/* Over the page's 1440 px (the case card's 1464 with its margins), so the pill stays above the content. */}
      <div className={`mx-auto flex w-full justify-end px-3 md:px-5 ${inCard ? "max-w-[1464px]" : PAGE_MAX}`}>
        <NavPill flat={inCard} engagement={progress?.engagement} />
      </div>
    </header>
  );
}

/** The key that resets a screen's state on navigation: one per screen; moving between cases stays inside the case page. */
const pageKey = (path: string) => path.replace(/^(\/app\/cases\/)[^/]+$/, "$1*");

/** Pages that are not about a dataset; everything else needs a shared dataset open. */
const ACCOUNT_PAGES = /^\/app\/(account|datasets|settings|users)\/?$/;

function Frame() {
  const { pathname, search } = useLocation();
  const open = useOpenDataset();
  // A synthetic company from Evaluation brings its own data (`/api/benchmarks/…`), no dataset needed.
  const synthetic =
    (/^\/app\/cases\/?$/.test(pathname) && new URLSearchParams(search).has("example")) ||
    pathname.startsWith("/app/cases/x-");
  const needsDataset = !open && !synthetic && !ACCOUNT_PAGES.test(pathname);
  // The open dataset is no longer shared with you (deleted, or you left the team), or no longer matches the
  // server's configured challenge dataset: close it.
  const shared = useSharedDatasets();
  const configured = useConfiguredDataset();
  const teamGone =
    !!open &&
    !isChallengeDataset(open) &&
    !!shared.list &&
    !shared.list.some((d) => teamDatasetKey(d.dataset_id) === open);
  const challengeGone =
    !!open &&
    isChallengeDataset(open) &&
    !!configured.data &&
    (!configured.data.challenge || configured.data.dataset !== open);
  useEffect(() => {
    if (teamGone || challengeGone) openDataset(null);
  }, [teamGone, challengeGone]);
  const progress = useWb(open ? "/api/wb/progress" : null, WbProgress);
  const loading = useLoading();
  const [jump, setJump] = useState(false);
  return (
    <div className="relative flex h-dvh flex-col">
      <Header progress={progress.data} />
      {loading && <div aria-hidden className="wb-loading absolute inset-x-0 top-0 z-40 h-[2px]" />}
      <motion.main
        layoutScroll
        // The pill's band: 12px above it (header pt-3), the 50px pill, 12px below it.
        className="flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-auto pt-[74px]"
        aria-busy={loading}
      >
        <div key={pageKey(pathname)} className="flex min-h-0 flex-1 flex-col">
          {needsDataset ? <NoDataset /> : <Outlet />}
        </div>
      </motion.main>
      <FloatingDrawer />
      {open && <Jump open={jump} setOpen={setJump} />}
      <Toaster />
    </div>
  );
}

export function WorkbenchShell() {
  // Another dataset is another investigation: every screen, cache and drawer starts over.
  const dataset = useOpenDataset();
  return (
    <RequireSession>
      <WbDataProvider key={dataset ?? ""}>
        <DrawerProvider>
          <Frame />
        </DrawerProvider>
      </WbDataProvider>
    </RequireSession>
  );
}
