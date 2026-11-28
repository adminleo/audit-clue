/**
 * The app shell: one floating pill nav at the top right (components/NavPill.tsx: the logo, Analyst, Evaluation and
 * Users for admins, the dataset badge, the profile menu), the same on the admin pages. ⌘K opens Jump from any screen.
 */
import { useState } from "react";
import { motion } from "motion/react";
import { Outlet, useLocation } from "react-router";
import { WbProgress } from "@audit-clue/contracts";
import { RequireSession } from "../session.tsx";
import { NavPill } from "../components/NavPill.tsx";
import { Toaster, useLoading, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer } from "./drawer.tsx";
import { Jump } from "./Jump.tsx";
import { PAGE_MAX } from "../page.ts";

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

function Frame() {
  const progress = useWb("/api/wb/progress", WbProgress);
  const loading = useLoading();
  const { pathname } = useLocation();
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
          <Outlet />
        </div>
      </motion.main>
      <FloatingDrawer />
      <Jump open={jump} setOpen={setJump} />
      <Toaster />
    </div>
  );
}

export function WorkbenchShell() {
  return (
    <RequireSession>
      <WbDataProvider>
        <DrawerProvider>
          <Frame />
        </DrawerProvider>
      </WbDataProvider>
    </RequireSession>
  );
}
