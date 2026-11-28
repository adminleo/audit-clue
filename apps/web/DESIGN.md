---
name: Audit Clue Landing
description: A warm-paper case file that proves the tool at work on real records, in serif headings, coal ink and one ink-blue pointer.
colors:
  accent: "#2547d0"
  accent-soft: "#eef1fd"
  accent-mist: "#d6defa"
  paper: "#f7f5f1"
  paper-2: "#efebe4"
  white: "#ffffff"
  coal: "#1f1d1b"
  coal-2: "#2c2a27"
  stone: "#6b665f"
  sand: "#e6e0d7"
  sand-2: "#d6cec2"
  checked: "#15803d"
  checked-soft: "#ecf7ef"
  open: "#a15c07"
  open-soft: "#fdf5e6"
  on-coal-focus: "#9fb2ff"
typography:
  display:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "3.75rem"
    fontWeight: 500
    lineHeight: 1.03
    letterSpacing: "-0.025em"
  display-xl:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "4.5rem"
    fontWeight: 500
    lineHeight: 1.02
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "3.25rem"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "1.5625rem"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  card-title:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "1.1875rem"
    fontWeight: 500
    lineHeight: 1.375
    letterSpacing: "-0.01em"
  stat:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "4rem"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "-0.03em"
  document:
    fontFamily: "Roboto Serif, Georgia, Times New Roman, serif"
    fontSize: "0.96875rem"
    fontWeight: 400
    lineHeight: 1.75
    letterSpacing: "0em"
  lede:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0em"
  button:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  chip:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: "0em"
  marker:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0em"
  mono-data:
    fontFamily: "JetBrains Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
rounded:
  xs: "4px"
  sm: "10px"
  md: "16px"
  lg: "18px"
  xl: "22px"
  full: "9999px"
spacing:
  xs: "8px"
  sm: "12px"
  md: "24px"
  lg: "48px"
  xl: "56px"
  section: "112px"
  section-lg: "128px"
  wrap: "1160px"
components:
  button-primary:
    backgroundColor: "{colors.coal}"
    textColor: "{colors.paper}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "14px 24px"
  button-primary-hover:
    backgroundColor: "{colors.coal-2}"
  button-secondary:
    backgroundColor: "{colors.white}"
    textColor: "{colors.coal}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "14px 24px"
  button-on-coal:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.coal}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "14px 24px"
  nav-pill:
    backgroundColor: "{colors.white}"
    textColor: "{colors.stone}"
    rounded: "{rounded.full}"
    padding: "6px 6px 6px 20px"
  nav-cta:
    backgroundColor: "{colors.coal}"
    textColor: "{colors.paper}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  chip-toggle:
    backgroundColor: "{colors.white}"
    textColor: "{colors.coal}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  chip-toggle-selected:
    backgroundColor: "{colors.coal}"
    textColor: "{colors.paper}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
  finding-chip:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent}"
    typography: "{typography.chip}"
    rounded: "{rounded.full}"
    padding: "4px 10px"
  status-pill-checked:
    backgroundColor: "{colors.checked-soft}"
    textColor: "{colors.checked}"
    typography: "{typography.chip}"
    rounded: "{rounded.full}"
    padding: "2px 10px"
  status-pill-open:
    backgroundColor: "{colors.open-soft}"
    textColor: "{colors.open}"
    typography: "{typography.chip}"
    rounded: "{rounded.full}"
    padding: "2px 10px"
  status-pill-unlikely:
    backgroundColor: "{colors.paper-2}"
    textColor: "{colors.stone}"
    typography: "{typography.chip}"
    rounded: "{rounded.full}"
    padding: "2px 10px"
  record-card:
    backgroundColor: "{colors.white}"
    textColor: "{colors.coal}"
    rounded: "{rounded.lg}"
    padding: "18px 24px"
  case-note:
    backgroundColor: "{colors.white}"
    textColor: "{colors.coal}"
    rounded: "{rounded.md}"
    padding: "16px 20px"
  verdict-card:
    backgroundColor: "{colors.coal}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "16px 20px"
  panel:
    backgroundColor: "{colors.white}"
    textColor: "{colors.coal}"
    rounded: "{rounded.xl}"
    padding: "32px 40px"
  marker-badge:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.white}"
    typography: "{typography.marker}"
    rounded: "{rounded.full}"
    width: "19px"
    height: "19px"
  waffle-cell-explained:
    backgroundColor: "{colors.sand}"
    rounded: "{rounded.xs}"
  waffle-cell-open:
    backgroundColor: "{colors.coal}"
    rounded: "{rounded.xs}"
  waffle-cell-requested:
    backgroundColor: "{colors.accent}"
    rounded: "{rounded.xs}"
---

# Design System: Audit Clue Landing

## Overview

**Creative North Star: "The Annotated Case File"**

This file records the design system of the public landing page (`/`, `src/pages/Landing.tsx` and `src/landing/`), a Persuade surface for hackathon judges first and auditors second. It does not define the workbench. The app (`src/wb`, admin) keeps its own incumbent system in `style.css` `:root` (Inter, a `#f7f7f5` ground, ink `#0e0f11`, accent `#2547d0`), and its colour semantics still bind any app component the landing shows: green means checked, amber means an open question, red means fraud the auditor concluded, nothing else. The two systems share the ink-blue accent and the Inter and JetBrains Mono text faces; everything else on this page is the landing's own.

The page proves instead of claiming. Its world is a warm paper desk: an off-white ground, coal ink, sand rules, white record cards with hairline borders, and numbered ink-blue markers laid over real document text, the way an auditor marks up a file. Roboto Serif at weight 500 carries every heading with tight tracking, in the manner of fentlig.se (a pinned brand direction, so automated `overused-font` warnings on it are expected and not a defect). Inter carries the tool's voice and JetBrains Mono carries IDs and amounts. Density is generous in the sections that argue (112 to 128 px of vertical air) and tight inside the records (13 to 15 px text, 1px rules), so the evidence reads dense and the argument reads calm.

Each section is one visualization of a claim, rebuilt for the audit world: a finding stack, an annotated case file, a record graph on coal, a 10×10 waffle of flags explained away, a unit-saving calculator, a year-in-days heat map, three steps and three rules. Colour is scarce: coal does the acting, ink blue only points.

**Key Characteristics:**

- Warm paper ground (`#f7f5f1`) with white record surfaces; no cool grey in the page's own neutrals.
- Coal (`#1f1d1b`) is the action and the emphasis; ink blue (`#2547d0`) marks only what the tool is pointing at.
- Roboto Serif 500 headings, tracking -0.025em, balanced and left-aligned; Inter for everything operated or scanned; mono only for IDs and amounts.
- Flat at rest: hairline sand borders, shadows only as a soft lift on the one object being read.
- Pill controls (fully rounded), 16 to 22 px record cards, 4 px marks and cells.
- Motion is state change with an exponential ease-out; the only entrance is the hero underline drawing once.
- Every figure sits beside its source line and an accessible description.

## Colors

A paper-and-ink palette: one warm neutral family from white to coal, one blue, and two borrowed workbench status colours.

### Primary

- **Ink Blue Pointer** (`accent`, #2547d0): the app's existing accent. The underlined hero word "Prove", the figure inside a headline, filled marker badges, the reading band and read underlines in the case file, finding chips, the "requested" waffle cell, the plan bars and "With Audit Clue" label, text links, and focus rings. If it is blue, the tool is pointing at it.
- **Mist Blue** (`accent-soft`, #eef1fd): the tint under finding chips, the focused passage in the case file, the "quote" row in step three, and the whole ground of the ledger-year section, whose pointed-at cells are blue.
- **Mist Ramp End** (`accent-mist`, #d6defa): the light end of the heat ramp for postings after the year end; days mix from this to ink blue.
- **Focus Blue on Coal** (`on-coal-focus`, #9fb2ff): the lighter blue that stands in for ink blue on coal sections: focus ring and graph dots.

### Neutral

- **Warm Paper** (`paper`, #f7f5f1): the page ground and the text colour on coal.
- **Pressed Paper** (`paper-2`, #efebe4): the ground of the calculator and the steps; the "unlikely" status pill.
- **Record White** (`white`, #ffffff): the surface of anything that is a document or a control: record cards, case notes, panels, the secondary pill, unselected chips, the Rules section.
- **Coal Ink** (`coal`, #1f1d1b): text, the primary action, selected chips, the open waffle cells, and the two dark sections (the record graph and the closing footer).
- **Raised Coal** (`coal-2`, #2c2a27): hover for the coal pill and the card surface on coal.
- **Stone** (`stone`, #6b665f): secondary text, ledes, captions, source lines, the heat-map axis labels. 5.2:1 on paper, 4.8:1 on paper-2, 5.7:1 on white, 5.1:1 on mist blue.
- **Sand Rule** (`sand`, #e6e0d7): inner dividers, bar tracks, explained waffle cells, the low end of the posting heat ramp.
- **Sand Edge** (`sand-2`, #d6cec2): card and pill borders, the outer hairline of every record.

### Borrowed from the workbench

- **Checked Green** (`checked`, #15803d on `checked-soft`, #ecf7ef) and **Open Amber** (`open`, #a15c07 on `open-soft`, #fdf5e6): used only in the step status pills ("Explains it", "Open", "Proven"). They keep their workbench meaning. The red of concluded fraud (`--fraud`) does not appear on this page and must not be introduced for emphasis.

### Named Rules

**The Pointer Rule.** Solid ink blue appears only where the tool points at something: a marker, a result figure, a link, the requested cell, the plan. It is never a button fill and never decoration; its rarity is how the page says "look here".

**The Warm Neutral Rule.** Every neutral on the page carries the paper's warmth (paper, sand, stone, coal). Pure white is a surface, not a text or rule colour: it marks something that is a record or a control.

**The Meaning Stays Rule.** Green, amber and red mean what they mean in the workbench. A status colour that does not report a check, an open question or a concluded fraud has no place on the landing.

## Typography

**Display Font:** Roboto Serif (self-hosted variable, 100 to 900, latin and latin-ext in `public/fonts`; fallback Georgia, Times New Roman, serif)
**Body Font:** Inter (loaded app-wide from Google Fonts in `index.html`; features `cv11` and `ss01` on the page, reset to normal on serif)
**Label/Mono Font:** JetBrains Mono through the app's `.num` class, tabular figures

**Character:** A literate, slightly editorial serif for what the page argues and for the evidence itself, set against a plain neutral sans for what the reader operates. The serif says "this was written on a record"; the sans says "this is the tool". Roboto Serif is a pinned choice from the user's fentlig.se direction.

### Hierarchy

- **Display** (Roboto Serif 500, 46 px mobile, 60 px from `sm`, 58 px at `lg`, 60 px at `xl`; line-height 1.03; tracking -0.025em): the hero headline only, broken at phrase boundaries ("Find who cooked / the books. / Prove it in / two clicks.") with spans that go block at `lg`.
- **Display XL** (Roboto Serif 500, 52 px to 72 px, line-height 1.02): the closing headline; its second line drops to paper at 55 %.
- **Headline** (Roboto Serif 500, 38 px mobile to 46 to 52 px from `sm`, line-height 1.08 to 1.1, tracking -0.025em, max 40 to 44 rem where capped): every section heading. The waffle heading steps up to 44 / 58 px at line-height 1.04 because its figure is the claim.
- **Title** (Roboto Serif 500, 23 to 25 px, line-height 1.25 to 1.375, tracking -0.015em): step and rule titles; case-file document titles run larger at 28 / 32 px with -0.02em.
- **Card title** (Roboto Serif 500, 18 to 19 px, tracking -0.01em): finding cards and case notes.
- **Stat** (Roboto Serif 400, 28 to 64 px, tracking -0.02 to -0.03em, line-height 1): computed figures. The calculator result is 64 px; rule figures 60; unit savings 40; ledger totals 32; summary figures 28. Stats are weight 400, headings 500.
- **Lede** (Inter 400, 17 to 18 px, line-height 1.6 to 1.625, stone, max 32 to 38 rem): the paragraph under a headline. Serif ledes (22 to 28 px, line-height 1.45, coal or paper at 85 %) appear once per dark section and once under "Who is it for?".
- **Document** (Roboto Serif 400, 15.5 px, line-height 1.75, coal at 80 %): the text of the case file; the evidence is set in the record's own serif.
- **Body** (Inter 400, 14 to 15 px, line-height 1.625): note text, step text, checklists.
- **Label** (Inter 400 or 500, 12 to 14 px, sentence case, stone): captions, source lines, field labels, legends. Chips run 12 px at weight 500. No uppercase, no tracking.
- **Button** (Inter 500, 16 px; 15 px in the nav).
- **Mono data** (JetBrains Mono through `.num`): ledger IDs, invoice numbers, amounts and counts in tables; tabular figures, tracking -0.01em.

### Named Rules

**The Record's Voice Rule.** Serif is for headlines, figures, quoted evidence and document text; Inter is for controls, labels, captions and anything the reader operates; mono is for IDs and amounts only. A control in serif or a heading in sans is out of the system.

**The Source Line Rule.** A module that shows figures ends with a 12 to 14 px stone source line naming the dataset (for example "Practice ledger (Anron Manufacturing, FY2025, fictional)") or the document the numbers come from.

## Layout

A single centered column of 1160 px (`max-w-[1160px]`) with 24 px side padding, 32 px from `lg`. Sections are full-bleed bands whose ground changes with the argument; their content sits in that column. The page alternates grounds so each visualization has its own surface: paper (hero, case file, waffle), coal (record graph), pressed paper (calculator), mist blue (ledger year), pressed paper (steps), white (rules), coal (closing).

The hero is an asymmetric two-column grid (`1.02fr / 1fr`) with a headline left and a finding stack right, below a 88 px header and a floating pill nav fixed at the top centre (shown from `md`). Other two-column modules use the same grammar: case file `1.6fr / 1fr`, record graph `1fr / 1.05fr`, waffle `1fr / 1.05fr` with the copy sticky at `lg` (top 112 px), ledger `1fr / 1.1fr`, closing `1.2fr / 1fr`. The calculator and the steps are one bordered, rounded panel split into equal columns by hairlines, never separate cards.

Rhythm: section padding 80 px, 112 px from `sm`, 128 px from `lg` (144 px on the waffle and record graph); 56 px between a heading and its module; 48 to 56 px column gaps; 24 px card padding (20 to 40 px by panel size). Section anchors carry `scroll-mt-24`. Measure: ledes cap at 32 to 38 rem, headlines at 40 to 44 rem where capped; headlines are balanced and left-aligned.

Responsive behaviour is composition, not shrinkage. Below `lg` the finding stack becomes one top card. Below `sm` the record graph's ring of pills becomes a flat pill list, and the ledger year turns from months-as-rows (31 day columns) to months-as-columns (days as rows, max 290 px). Panels stack, bordered by a bottom hairline instead of a right one.

## Elevation & Depth

The page is flat at rest and layered by tone: paper ground, white record on top, a 1px sand edge between. Depth is a response to attention: only the object being read lifts, with a soft, tinted, negative-spread shadow, and the active card also swaps its sand border for coal. Hierarchy of grounds (paper, paper-2, white, coal) carries the rest.

### Shadow Vocabulary

- **Floating nav** (`box-shadow: 0 10px 30px -12px rgb(31 29 27 / 0.25)`, with `bg-white/90` and `backdrop-blur-md`): the section pill, which floats over scrolling content; the only blur on the page.
- **Document sheet** (`box-shadow: 0 24px 50px -30px rgb(31 29 27 / 0.35)`): the case-file document.
- **Active note** (`box-shadow: 0 12px 24px -16px rgb(31 29 27 / 0.4)`, border coal): the case note matching the marker being read.
- **Top finding card** (`filter: drop-shadow(0 18px 30px rgb(31 29 27 / 0.12))`, border 2px coal): the front card of the hero stack; a faint ambient radial (`rgb(31 29 27 / 0.055)`) sits behind the whole stack and the stack fades with a bottom mask (black to transparent from 76 %).
- **Slider thumb** (`0 1px 3px rgb(31 29 27 / 0.35)`): the budget slider.

### Named Rules

**The Soft Lift Rule.** Shadows are tinted with coal (`rgb(31 29 27 / α)`), offset downward, and pulled in with negative spread. One object per module lifts; nothing else gets a shadow.

**The Bundle Rule.** Where several documents belong together, show them as a stack: the case file sits on two offset white sheets (6 px / 5 px and 12 px / 10 px) with the same hairline border. The stack is made of real layers, not a shadow.

## Shapes

Pills for everything you press or read as a state; soft rectangles for everything that is a record; the smallest radius for marks. Controls, chips, status pills, the nav and its CTA are fully rounded (9999 px). Records step by size: the quote strip inside a step 10 px, case notes 16 px, finding cards, rules cards and the document 18 px, calculator and steps panels 22 px. Inline marks, waffle cells and the ring around the requested cell are 4 px; swatches and heat-map cells are 3 px. The numbered marker is a 19 px circle.

Borders are 1px sand edge (`sand-2`) on white records and 1px sand rule (`sand`) inside them; the active record raises its border to coal. The waffle is a strict 10×10 grid (5 px gap, square cells), one cell per percent. Silhouettes are simple and countable; there is no organic shape or illustration.

## Components

### Buttons

- **Shape:** full pill (9999 px), 14 px by 24 px padding, Inter 500 at 16 px, an arrow (16 px, 1.5 px stroke) after the label where the action leaves the page.
- **Primary:** Coal pill with paper text; hover moves to raised coal (`#2c2a27`). The same pill inverts on coal sections to a paper pill with coal text (hover white). It is the one primary action everywhere ("Open the workbench").
- **Secondary:** White pill, 1px sand edge, coal text; hover darkens the border to coal ("Request access", "Log in"). On coal, a transparent pill with a paper 30 % border brightening to paper.
- **Link:** Ink-blue text. In running copy it carries a 1px underline at accent 40 % (offset `0.22em`) that firms to full accent on hover; a standalone link ("Open the workbench" after the steps) underlines on hover.
- **Focus:** a 2 px ink-blue outline at 3 px offset, `#9fb2ff` on coal sections.

### Floating section nav

Fixed pill centred at 20 px from the top, white at 90 % with blur and the floating-nav shadow, sand-edge border; links in stone at 15 px that darken to coal; a coal CTA pill at the end. Hidden below `md`; the header's logo and "Log in" pill remain.

### Chips (toggle)

- **Style:** unselected chips are white with a sand edge and coal text; hover darkens the border. They are the page's only tabs: the same row of chips switches the waffle and the calculator.
- **State:** selected chips are coal with paper text (`aria-pressed`). The row wraps; there is no scroller.
- **Finding chip:** a 12 px accent-soft pill with ink-blue text, for "494 explained" and the reason quote.

### Cards / Containers

- **Record card:** white, 18 px radius, 1px sand edge (the top card of a stack 2px coal), 18 to 24 px padding; a serif title with its results below as chips and a count line.
- **Panel:** white, 22 px radius, 1px sand edge, `overflow-hidden`, internal hairline dividers into 2 or 3 columns; padding 28 to 40 px.
- **Case note:** a white 16 px record in a numbered list; the numbered badge hangs on its top-left corner. The verdict is the same shape on coal with a 2px border (coal until the reader reaches it, ink blue once reached), paper text and a green "Proven" pill on dark green. It carries no halo or shadow.
- **No nesting:** records never sit inside other cards.

### Status pills

Small full-pill labels at 12 px weight 500: checked green, open amber, unlikely stone on pressed paper. They state a check result and never decorate.

### Case file (signature)

A white document, 18 px radius, on the Bundle Rule stack, set in serif at 15.5 px. Seven passages carry numbered ink-blue markers: an outlined 19 px badge before it is read, filled ink blue after; the marked text takes an inset 1px underline (sand edge unread, ink blue read) that thickens to 1.5 px with accent-soft behind the focused passage. A reading band (accent gradient at 0 to 10 %, 1px accent border at 50 %) travels to the focused marker. A numbered case-note list sits right; hovering or focusing a note takes the reading over from the auto-advance (1.9 s per marker, 6 s hold on the verdict, only while on screen).

### Finding stack (signature)

Four cards fan down and right (30 px by 226 px per slot) with the top card 2px coal and lifted; the cards cycle every 4.2 s while on screen and not hovered, each moving between slots on a 760 ms exponential ease-out, a leaving card fading first (240 ms) and then jumping out of sight. Below `lg` only the top card shows.

### Record graph (signature)

On the coal section: four dashed concentric rings (paper at 16 % opacity, `2 5` dash), small blue dots on the rings, the brand mark at the centre, and count pills (`coal-2`, paper 15 % border, serif number plus 13 px label) placed on the rings at fixed angles. Below `sm` it falls back to a pill list. On dark grounds, the graph and the footer included, the brand mark is the `Mark` component's `inverse` form (paper tile, coal strokes); on paper it keeps the app's ink tile with white strokes.

### Waffle (signature)

A 10×10 grid of square 4 px cells, 5 px gap, max 460 px wide: coal for not explained, sand for explained, ink blue with a 2 px ring and paper offset for the one boundary cell that stands for the requested entries. Cell colour transitions over 420 ms, staggered 4 ms per cell, only when the test chips change. A legend of 12 px swatches and the line "Each square is one percent of the flagged lines" explain it.

### Budget slider and plan bars

A 4 px track (sand, filled coal to the value), an 18 px coal thumb with a 3 px paper ring, drawn in both WebKit and Gecko. Plan bars are 5 px full pills on a sand track: stone for "request everything", ink blue for "with Audit Clue"; width transitions 600 ms exponential ease-out.

### Heat map (signature)

A year of posting days as 14 px square cells (3 px radius, 3 px gap): sand-to-coal by volume (square-root scaled) for 2025, mist-to-ink-blue for days after the year end, translucent white for no postings. Month labels left, day marks on top; each cell has a title with the exact count.

### Browser surfaces

Selection is mist blue (`#dfe5fb`) with coal text, and `#3a4fa8` with white text on coal. Focus is the 2 px outline above. Link underlines are 1 px at a `0.22em` offset. The range slider is custom. Numerals in data use tabular mono.

### Motion

Exponential ease-out (`cubic-bezier(0.16, 1, 0.3, 1)`) moves things; plain `ease` fades colour. The page has no per-section entrance. The only entrance is the hero underline drawing in once (900 ms, 350 ms delay). Everything else animates a change the reader caused or a loop that is on screen: the stack, the reading band and marker states, the waffle, the calculator bars. All animation and transition durations go to zero under `prefers-reduced-motion`, auto-advance stops, and the case file lands on its verdict.

**The State-Change Rule.** Motion shows a record changing state or being read. It does not announce sections.

## Do's and Don'ts

### Do:

- **Do** show the tool at work on a record (a marked document, a flagged line cleared by the record that allows it) instead of stating a capability.
- **Do** keep the primary action a coal pill (`#1f1d1b` on `#f7f5f1`), inverted to a paper pill on coal.
- **Do** set every headline in Roboto Serif 500, left-aligned, `text-balance`, tracking -0.025em; break the hero at phrase boundaries.
- **Do** put ink blue only on what the tool points at (the Pointer Rule) and give it a lighter twin (`#9fb2ff`) on coal.
- **Do** give every chart or graphic `role="img"` with an `aria-label` that says what it shows, and a plain-text legend.
- **Do** end a figure module with a source line naming the dataset or document.
- **Do** use hairline sand borders and tone, and lift only the object being read.
- **Do** animate a state change with exponential ease-out and honour `prefers-reduced-motion`.
- **Do** keep text on warm neutrals above 4.5:1 (stone on paper is 5.2:1).

### Don't:

- **Don't** use ink blue as a button fill, a section wash for decoration, or a second accent beside it.
- **Don't** use red, amber or green for emphasis on the landing; they report fraud, an open question and a check, and nothing else.
- **Don't** introduce cool or blue-grey neutrals beside the warm paper, sand and stone family.
- **Don't** state a claim in an icon tile; the page shows records, numbers and quotes.
- **Don't** set a control, a label or a caption in Roboto Serif, or a headline in Inter.
- **Don't** add an entrance animation to a section; motion belongs to state changes and the hero underline.
- **Don't** invent figures: every number comes from `figures.ts` or the public field guide.
