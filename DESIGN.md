---
name: PhoneTab
description: Android apps in a browser tab
colors:
  background: "oklch(0.985 0.003 265)"
  foreground: "oklch(0.22 0.035 268)"
  stage: "oklch(0.948 0.007 265)"
  popover: "oklch(1 0 0)"
  primary: "oklch(0.5 0.255 267)"
  primary-foreground: "oklch(0.99 0.005 265)"
  primary-hover: "oklch(0.44 0.24 267)"
  secondary: "oklch(0.948 0.007 265)"
  muted: "oklch(0.948 0.007 265)"
  muted-foreground: "oklch(0.46 0.03 266)"
  accent: "oklch(0.93 0.025 267)"
  accent-foreground: "oklch(0.3 0.12 267)"
  destructive: "oklch(0.53 0.21 27)"
  border: "oklch(0.885 0.011 265)"
  input: "oklch(0.63 0.025 265)"
  ring: "oklch(0.5 0.255 267)"
  rail: "oklch(0.19 0.04 268)"
  rail-foreground: "oklch(0.78 0.035 266)"
  rail-active: "oklch(0.31 0.1 267)"
  running: "oklch(0.5 0.15 153)"
  waiting: "oklch(0.55 0.13 68)"
  waiting-foreground: "oklch(0.4 0.1 68)"
  series-memory: "oklch(0.5 0.255 267)"
  series-frames: "oklch(0.56 0.16 153)"
  series-busy: "oklch(0.62 0.15 68)"
  background-dark: "oklch(0.205 0.034 268)"
  foreground-dark: "oklch(0.94 0.012 265)"
  stage-dark: "oklch(0.165 0.032 268)"
  popover-dark: "oklch(0.24 0.036 268)"
  primary-dark: "oklch(0.57 0.235 267)"
  primary-hover-dark: "oklch(0.51 0.235 267)"
  secondary-dark: "oklch(0.27 0.036 268)"
  muted-dark: "oklch(0.25 0.035 268)"
  muted-foreground-dark: "oklch(0.73 0.03 266)"
  accent-dark: "oklch(0.3 0.075 267)"
  accent-foreground-dark: "oklch(0.92 0.04 266)"
  destructive-dark: "oklch(0.7 0.18 24)"
  border-dark: "oklch(0.31 0.035 268)"
  input-dark: "oklch(0.52 0.04 268)"
  ring-dark: "oklch(0.66 0.19 267)"
  rail-dark: "oklch(0.14 0.03 268)"
  rail-foreground-dark: "oklch(0.74 0.035 266)"
  rail-active-dark: "oklch(0.3 0.1 267)"
  running-dark: "oklch(0.8 0.19 153)"
  waiting-dark: "oklch(0.8 0.14 78)"
  waiting-foreground-dark: "oklch(0.86 0.12 80)"
  series-memory-dark: "oklch(0.7 0.17 267)"
  series-frames-dark: "oklch(0.8 0.19 153)"
  series-busy-dark: "oklch(0.8 0.14 78)"
  device-navy: "#0b1020"
  device-green: "#3ddc84"
typography:
  title:
    fontFamily: "'Archivo Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.45
  body:
    fontFamily: "'Archivo Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tabular-nums"
  label:
    fontFamily: "'Archivo Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tabular-nums"
  heading:
    fontFamily: "'Archivo Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "0.05em"
  log:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "3.6px"
  md: "4.8px"
  lg: "6px"
  xl: "8.4px"
  glass: "17px"
  device: "26px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  rail:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.rail-foreground}"
    width: "56px"
  rail-item:
    textColor: "{colors.rail-foreground}"
    rounded: "{rounded.lg}"
    size: "40px"
  rail-item-active:
    backgroundColor: "{colors.rail-active}"
    textColor: "#ffffff"
  panel:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    width: "360px"
  panel-log:
    backgroundColor: "{colors.background}"
    typography: "{typography.log}"
    width: "480px"
  toolbar:
    backgroundColor: "{colors.background}"
    typography: "{typography.title}"
    height: "48px"
    padding: "0 8px 0 16px"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    height: "36px"
    padding: "0 10px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-ghost:
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    size: "32px"
  button-ghost-hover:
    backgroundColor: "{colors.muted}"
  app-row:
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "8px"
  app-row-hover:
    backgroundColor: "{colors.muted}"
  app-row-front:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-foreground}"
  section-heading:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.heading}"
  plate-cell:
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    padding: "0 12px"
    height: "50px"
  device:
    backgroundColor: "{colors.device-navy}"
    rounded: "{rounded.device}"
    padding: "10px 10px 6px"
  curtain:
    backgroundColor: "{colors.device-navy}"
    textColor: "#ffffff"
    rounded: "{rounded.glass}"
    padding: "28px"
  hard-key:
    textColor: "#e4e8f0"
    rounded: "{rounded.md}"
    height: "38px"
---

# Design System: PhoneTab

## Overview

**Creative North Star: "The Catalogue Plate"**

The phone is shown as a measured object, the way a product catalogue shows one: alone on a quiet ground, with dimension lines along two of its edges and a ruled caption beneath that states what it is and what it is doing. Everything else on the page, the rail, the panel and the toolbar, is the apparatus around that plate and can be put away.

The workspace is dense and flat. Groups are parted by hairline rules, not boxes. One grotesque family carries all of it at two sizes, and rank comes from weight and case. The shell stays within navy, blue, green, amber and red, and each of those has one job. Full colour belongs to the screen of the device and to the icons of the apps, which are the apps' own identity and not decoration of the shell.

It is neither a dark developer console with a neon accent nor a white dashboard of cards.

**Key Characteristics:**
- The device sits centred on the stage at the largest size that fits, never larger than its own pixels.
- Every live figure sits in a cell of fixed width, set in tabular figures, so a changing number moves nothing.
- Hairline rules part groups. There are no cards.
- Colour states what something is doing: blue acts, green runs, amber waits, red has stopped.
- The navy rail is the same in the light and the dark theme.
- Motion marks a change of state and nothing else.

## Colors

Cool greys tinted toward the navy of the mark (hue 265 to 268), with four colours that each mean one thing. All values are OKLCH and live as custom properties in `web/src/index.css`; the frontmatter above lists the light value under each name and the dark value under the same name with `-dark`.

### Primary
- **Action Blue** (`primary`): the one filled button of a view (Open an APK), links in the About panel, the focus ring, the dashed outline of the drop target, the text selection tint and the memory series of the chart. In the dark theme it is lighter, and links take `accent-foreground` instead, because the blue alone is too dim for body text on navy.
- **Pressed Blue** (`primary-hover`): the hover state of the filled button, a darker step of the same hue.
- **Selection Tint** (`accent`, with `accent-foreground` for text on it): the app that is in front, the chosen theme in the toggle, the letter tile of an app without an icon.

### Secondary
- **Running Green** (`running`): the status dot while the device runs. `series-frames` is its chart counterpart.
- **Waiting Amber** (`waiting`, with `waiting-foreground` for text): the status dot while the device loads, starts or waits for another tab; the "Stand-in" tag; warning lines in the log, on a 10% amber ground. `series-busy` is its chart counterpart.
- **Stopped Red** (`destructive`): the status dot when the device has stopped or failed; error lines in the log, on a 10% red ground; the Stop recording and Delete buttons, as red text on a 10% red ground (20% in the dark theme), never as a solid red block.

### Neutral
- **Panel Ground** (`background`): panels, the toolbar, the bottom sheet.
- **Stage Ground** (`stage`): the quiet ground behind the device. A step darker than the panel in both themes, so the panel reads as the nearer surface.
- **Ink** (`foreground`): text and reading figures.
- **Quiet Ink** (`muted-foreground`): summaries, hints, units, axis labels, section headings, and the dimension lines and plate rules themselves.
- **Hover Ground** (`muted`): the ground under a hovered row or ghost button.
- **Hairline** (`border`): every rule between groups. **Control Edge** (`input`): the outline of inputs and selects, and the scrollbar thumb.
- **Rail Navy** (`rail`, `rail-foreground`, `rail-active`): the navigation rail. Dark navy in both themes; in the dark theme it is one step deeper than the stage.
- **Device Navy** (`device-navy`) and **Device Green** (`device-green`): the brand's fixed colours, used on the device itself. Navy is the body of the device in the light theme, the glass before a picture arrives, and the curtain; green is the progress bar on the curtain. These do not change with the theme. In the dark theme the body of the device lightens to a slate navy (`oklch(0.36 0.04 268)`) so that its outline stays visible against the stage.

### Named Rules
**The One Job Rule.** Blue acts, green runs, amber waits, red has stopped. A colour is never used outside its job; a new state that is none of these four is shown in grey.

**The Same Rail Rule.** The rail is navy in both themes. It does not invert.

**The Tinted Grey Rule.** No neutral is pure grey, and none is warm. Every grey carries a little chroma at hue 265 to 268.

## Typography

**Body Font:** Archivo Variable (with ui-sans-serif, system-ui, sans-serif)
**Mono Font:** the system monospace (ui-monospace, SF Mono, Menlo, Consolas)

**Character:** One grotesque for everything, set small and close. Figures are tabular everywhere (`font-variant-numeric: tabular-nums` on the body), because most numbers on this page change once a second.

### Hierarchy
- **Title** (600, 15px): the name of the open panel, the name of the app in the toolbar, the reading figures of the Performance panel (the current memory, frames and load).
- **Body** (400, 13px, line height 1.45): everything in a panel. Names of things (an app, a setting, a fact's value) are weight 500; figures on the plate are weight 600.
- **Label** (400, 11px): the size of an app in its row, axis labels of a chart, the px unit of a dimension line, the labels of the rail on a phone, the one-line caption under the device on a phone.
- **Heading** (600, 11px, letter spacing 0.05em, uppercase, quiet ink): the heading of a group inside a panel. The labels of the plate's cells are the same size and case at weight 400 and letter spacing 0.025em.
- **Log** (system mono, 400, 12px, line height 1.5): lines of the log, and inline code. The log is data, so it is the one place with a third size.

### Named Rules
**The Two Sizes Rule.** A panel uses 13px and 11px. Titles and reading figures are 15px semibold. Rank inside a panel comes from weight (400, 500, 600) and case, never from another size.

**The Fixed Figure Rule.** A number that changes is set in tabular figures inside a cell whose width does not depend on it.

## Layout

The page is one screen that fills the viewport (`100dvh`) and never scrolls as a whole; panels scroll inside themselves.

**Shell, from 768px wide.** Three columns in a row:
- **Rail**, 56px wide: the mark (36px) at the top, four destinations under it (40px squares, 4px apart) and About at the bottom.
- **Panel**, 360px wide, or 480px for the log (never more than 42% of the viewport). It has a 48px header with its title and a close button, and a hairline on its right edge. Choosing the open destination again closes the panel, and the stage takes the room.
- **Stage**: a 48px toolbar over the stage ground. The toolbar carries the icon and name of the app in front, the status dot with its word, and the device actions at the right.

**The stage.** The device is centred. It is sized to the largest width that leaves a 24px margin, a 30px gutter on the left, right and top for the dimension lines, and room for the plate beneath. The plate sits 24px under the device, is as wide as the device with its bezel but at least 500px, and is 50px tall.

**Below 768px.** The rail moves to the bottom edge, 56px tall, with its five destinations spread evenly and each icon labelled in 11px; the mark is left out. A panel opens as a sheet that rises from above the rail to at most 72% of the viewport height. The sheet is not modal: the rail stays in reach beneath it and the device stays visible above it. In the toolbar, the Record and game-key tools are left out below 640px, and below 420px the status word is left to the dot (it remains for screen readers).

**When the stage is narrower than 520px.** The dimension lines are left out, the margin drops to 8px so the device takes the width, and the plate becomes one line of 11px under the device: size, scale and memory.

**Spacing.** A 4px base. Panels are inset 16px at the sides; toolbars inside a panel 12px. A section has 20px above and 16px below its content, with 10px between its heading and its body. Rows have 8px of padding and 12px between icon and text. The density is deliberate: nothing in the rail, the panel or the stage is spaced wider than 24px.

## Elevation & Depth

Flat. Surfaces are told apart by a step of tone (stage, panel, rail) and by hairlines. There is no blur anywhere, including behind overlays.

### Shadow Vocabulary
- **Device** (`0 18px 40px -18px rgb(11 16 32 / 0.55), 0 2px 6px rgb(11 16 32 / 0.2)`; in the dark theme `0 22px 44px -16px rgb(0 0 0 / 0.85)`): the phone is the one object on the page and the only thing that casts a shadow on the stage.
- **Sheet** (`0 -12px 32px -16px rgb(11 16 32 / 0.45)`): the bottom sheet on a phone, cast upward, because it lies over the device without a scrim.
- **Scrim** (`oklch(0.19 0.04 268 / 0.45)`): rail navy at 45% behind the confirmation dialog. Flat, no blur.

Menus, selects and tooltips keep the small shadow of the component library.

### Named Rules
**The One Object Rule.** Only the device casts a shadow on the stage. Panels, sections and rows never do.

## Shapes

Small, even corners on the shell and one large curve on the device. The base radius is 6px: buttons and rail items take 6px, rows and hard keys 4.8px, tags 3.6px, the drop target and the top of the bottom sheet 8.4px. The device body is 26px with a 17px glass inside a 10px bezel (6px at the bottom, where the keys are). App icons are rounded squares at 22% of their side with a 1px hairline ring. Status dots are 8px circles.

Rules are 1px. Solid hairlines part groups; dashed hairlines part the facts inside a group and mark the top of a chart's scale. The plate is ruled above and below in quiet ink at 70%, and its cells are parted by vertical rules at 30%.

## Components

### The plate (signature)
The device is drawn as a catalogue plate.
- **Dimension lines.** One along the top edge of the glass and one along its left edge, each a 1px line in quiet ink with a 10px end tick at both ends and the live figure in the middle: the number in ink at weight 600, "px" in quiet ink, 11px. The left figure reads bottom to top. The lines span the glass exactly, and their length eases over 200ms when the screen setting changes. They are hidden from assistive technology (the plate states the same size) and can be switched off under Settings, Measures.
- **The plate.** A definition list of five cells in a `1.5fr 1fr 1fr 1fr 1fr` grid: the screen's name with its size, Density, Shown at, Memory, Frames. Each cell has an 11px uppercase label in quiet ink over a 13px semibold figure. A figure that is not known yet is an en dash; a device that draws nothing reads "idle". Cells truncate rather than grow.
- **On a narrow stage** the plate is one line: "720 × 1280 px, shown at 50% · 24 MB".

### Device
- **Body:** device navy (slate navy in the dark theme), 26px corners, the device shadow.
- **Glass:** 17px corners, navy until the runtime draws. When the canvas inside has keyboard focus the glass takes a 2px ring.
- **Hard keys:** Back, Home, Recent apps and Keyboard in a 44px row under the glass, drawn as outline icons in `#e4e8f0`. Hover is white at 10%, pressed white at 20%, focus a 2px white ring at 70%. Each has a tooltip with its name.

### Curtain
What lies over the glass until the app has drawn its first picture, and again when the device stops. Navy ground, white 18px semibold title, a line of detail in `#c3c9d6` no wider than 28 characters. While something is downloading, a 160px progress bar (6px tall, green on white at 15%) says how far it is; while an app starts, the detail counts the seconds. A failure adds a "Try again" button. It fades out over 200ms and announces its text politely. The curtain always says what is happening and, where it can, how long or how far.

### Status dot
An 8px circle in the toolbar followed by one word: green "Running", amber "Loading", "Starting" or "Waiting", red "Stopped". The amber dot pulses while the device waits; the others are still. The word is announced when it changes.

### Buttons
- **Shape:** 6px corners, 32px tall (36px for the main action, 28px for small ones), weight 500, 13px.
- **Primary:** action blue with near-white text; hover is pressed blue. One per view.
- **Ghost:** no ground at rest, hover ground on hover. Used for every icon tool.
- **Outline:** hairline edge on the panel ground. Used for secondary actions such as "Follow the newest lines".
- **Destructive:** red text on a 10% red ground (20% in the dark theme), 20% on hover.
- **Focus:** a 3px ring of the ring colour at 50% and a ring-coloured edge. Pressing moves the button down 1px.

### Tool
An icon button in the toolbar, 32px square, with a tooltip that names it. A tool that cannot be used now is not removed and not silenced: it stays in the tab order, is marked `aria-disabled`, is drawn in quiet ink at 60% without a hover ground, and its tooltip gives the reason after the name ("Record the screen as a video. The device is not running yet."). Toggles (sound) carry `aria-pressed` and swap their icon.

### App row
A full-width button: a 36px icon, the name at weight 500 over a summary in quiet ink (two lines at most), and an 11px note at the right (the size of the file).
- **Hover:** hover ground. **Focus:** 2px ring. Corners 4.8px; the row bleeds 8px past the text column on both sides so its ground lines up with the panel's inset.
- **In front:** selection tint, the note reads "In front" in weight 600, and the row carries `aria-current`.
- **While the device cannot open anything:** `aria-disabled`, no hover ground, and the note reads "after the start".
- **Without an icon:** a selection-tint tile with the first letter of the name, 15px semibold.

### Section
A titled group inside a panel: a heading (11px, 600, uppercase, quiet ink) with an optional aside on the same baseline, then the content, then a hairline. The last section has no hairline. Sections are never boxed and never have a ground of their own.

- **Fact:** a name in quiet ink at the left, its value at weight 500 at the right, a dashed hairline beneath.
- **Setting row:** a label at weight 500 at the left, its control at the right in a 28px line, and an optional hint in quiet ink beneath.

### Chart
The last two minutes of one figure, one point a second, 48px tall. A 1.5px line in the series colour with a soft fill beneath it (22% fading to nothing) and a 5px dot on the newest point. The scale starts at zero; a solid hairline marks zero and a dashed one marks the top. The top of the scale is written beside the chart with "0" under it, and "2 min ago" and "now" beneath it, all in 11px quiet ink, so the height of the line means something. The top is chosen from fixed steps, so the scale does not shift with every sample. Above the chart: the name at weight 500, and the current figure in 15px semibold with its unit in quiet ink.

### Log
Mono 12px lines: the time in quiet ink, one letter for the kind (V, D, I, W, E, F) at weight 600, then the text, wrapped. Warnings are amber text on a 10% amber ground, errors and worse red on a 10% red ground, across the full width of the line. Above it, a 12px-inset toolbar with a filter field, a select for the least important kind to show and three icon tools. When the reader scrolls up, the log stops following and a full-width outline button appears at the bottom to follow again.

### Navigation
- **Rail item:** a 20px outline icon in rail foreground on a 40px square with 6px corners. Hover: white at 10% and white icon. Open: rail-active ground and white icon, `aria-pressed`. Focus: a 2px white ring at 70%. A tooltip at the right names it.
- **Error mark:** an 8px red dot at the corner of Log, ringed in rail navy, lit when an error is written while the log is closed and kept lit until the log is opened. Its count is in the accessible name.
- **On a phone:** each item is 64 by 48px with its name in 11px under the icon, and tooltips are left out.

### Inputs
From the component library, on the system's tokens: 28 to 32px tall, control-edge outline, 6px corners, a 3px ring on focus. Selects, switches, the slider and the theme toggle follow; the chosen toggle takes the selection tint.

### Overlays
- **Drop target:** while a file is held over the page, the panel ground covers it at 85% and a dashed 2px blue outline in the centre says what will happen and that the file stays on this computer.
- **Confirmation dialog:** for deleting data only, over the navy scrim. The safe choice is named for what it keeps ("Keep the data").
- **Tooltip:** ink ground, panel-ground text, after 300ms.
- **Toast:** bottom right, for results of an action (copied, could not copy).

### Motion
Motion marks a change of state. Hover and pressed grounds change over 150ms; the curtain, the progress bar, and the size of the device and its dimension lines over 200ms with ease-out. The one loop is the pulse of the amber status dot. With `prefers-reduced-motion`, every transition and animation is cut to nothing.

## Do's and Don'ts

### Do:
- **Do** part groups with a 1px hairline and a heading. Use the Section pattern for anything new in a panel.
- **Do** put every changing number in a cell of fixed width, in tabular figures.
- **Do** keep a tool that cannot be used reachable, and give the reason in its tooltip.
- **Do** say what is happening and how far it is: a figure, a bar or a count of seconds, not a bare spinner.
- **Do** give every icon-only control an accessible name and a tooltip, and every control a visible focus ring (the ring colour on light and dark grounds, white at 70% on the rail and the device).
- **Do** pair every status colour with a word. The dot never stands alone.
- **Do** add the dark value whenever a colour token is added, and check text against its ground at 4.5:1.
- **Do** keep the rail, and what sits on the device, the same in both themes.

### Don't:
- **Don't** use cards: no boxed, shadowed or tinted containers around groups of content.
- **Don't** use blur, behind overlays or anywhere else.
- **Don't** use gradient text.
- **Don't** add a third type size to a panel. 13px and 11px, with 15px semibold for titles and reading figures and mono 12px for the log.
- **Don't** use a colour outside its job: no blue for decoration, no green for success of an action, no amber or red for emphasis.
- **Don't** let a shadow fall from anything but the device (and the sheet on a phone).
- **Don't** animate anything that is not a change of state, and nothing longer than 200ms. The pulse of the waiting dot is the one loop.
- **Don't** use warm or pure greys.
- **Don't** make the bottom sheet modal or cover the rail with it.
- **Don't** show the Android robot, the Android wordmark, or a logo of Google or Tinydroid.

## Accessibility

The workspace around the device aims at WCAG 2.2 AA.

- Everything in the rail, the panel and the toolbar is reachable by keyboard and shows a focus ring.
- Text is at least 4.5:1 against its ground in both themes; quiet ink was chosen to hold that on the panel, the stage, the hover ground and the selection tint.
- State is never told by colour alone: the dot has its word, log lines have their letter, the row in front says "In front".
- The status and the curtain are polite live regions. The log has the `log` role and can be focused and scrolled by keyboard.
- Charts are images with a label that states the current figure.
- The dimension lines are decoration for assistive technology; the plate is a definition list with the same figures.
- Reduced motion is honoured for every transition and animation.
- The screen of the device is one picture that the runtime draws. Screen readers cannot read what is on it, and the About panel says so.
