/**
 * One page width for every view (Analyst, Evaluation, Users, the step screens, Account): at most 1440 px, centred,
 * with the same side gutters. The nav pill's row and the case card use the same cap, so the pill stays over the page.
 */
export const PAGE_MAX = "max-w-[1440px]";
export const PAGE = "mx-auto w-full max-w-[1440px] px-4 py-6 md:px-8 md:py-8";
/** The case card: 12 px in from the window, and no wider than the page (1440 + the two 12 px margins = 1464). */
export const CARD_FRAME = "mx-3 min-[1464px]:mx-auto min-[1464px]:w-[1440px]";
