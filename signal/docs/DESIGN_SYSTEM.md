# Design system

The approved reference is the "Signal by FirstLight AI" frosted-glass mockup: a light, mature interface for engineering directors, with no decorative charts and few cards.

## Colour

| Token | Value | Use |
|---|---|---|
| `brand` | `#2563EB` electric blue | Primary actions, active navigation, links, the budget chart's single series |
| `ink` | `#111827` charcoal | Primary text |
| `slate` | `#64748B` | Secondary text |
| `line` | `#E5E7EB` | Borders and rules |
| `ok` / `ok-bg` | Restrained green | On track, complete |
| `warn` / `warn-bg` | Restrained amber | At risk, warnings, slippage |
| `bad` / `bad-bg` | Restrained red | Delayed, critical findings, overspend |

Status colour is **always paired with a text label** (`Pill`: dot + word). Colour is never the only signal.

## Type

- **Font:** Inter, bundled locally (variable WOFF2 for the interface, static WOFF for PDF export). No web fonts are fetched.
- **Numbers:** money and figures use tabular numerals (`.tnum`) so columns align.
- **Sizes:** page title 26 px semibold; section headings 15 px semibold; body 14 px; secondary text 12–13 px.

## Layout

- **Sidebar:** the "Signal" wordmark with "by FirstLight AI" beneath it. Primary items: Overview, Projects, Actions, Reports. Secondary items: Import data, Settings, and the profile and workspace menu.
- **Header:** workspace name and Demo badge, then the page title, the current date and one primary action.
- **Overview:** three text metrics, the project table (Project, Status, Next milestone, Committed expenditure), "Needs your decision" (project, owner, deadline, Review) and "Since the last report".
- **Footer:** data source, last successful refresh (not app open) and outstanding data-quality warnings.

## Glass finish

| Mode | Behaviour |
|---|---|
| Frosted (default) | Windows 11 Mica backdrop drawn by Windows. Signal never captures the screen. The shell, sidebar and panels use translucent fills; **tables are more opaque than the shell** so figures stay legible. The strength slider (0–100) sets the alpha values. |
| Reduced | Nearly solid surfaces with a faint tint |
| Opaque | Solid surfaces, no blur |

- When Windows "Transparency effects" is off, or the browser reports `prefers-reduced-transparency`, Signal uses Reduced.
- Forced-colours (high contrast) mode disables all transparency.
- `prefers-reduced-motion` disables transitions.
- Windows 10, which has no Mica, gets a solid background.
- In the browser preview the backdrop is simulated with a built-in gradient, and a banner says so.

## Components (`src/ui/components/ui.tsx`)

`Button` (primary / secondary / ghost / danger), `Pill` / `StatusPill`, `Badge`, `Card` (glass panel), `Modal` (native `<dialog>`, labelled), `Confirm`, `Field` (label, hint, error), `Tabs` (ARIA tablist), `Table`, `Empty`.

## Charts

Charts are used only where a comparison helps. The Phase 1 chart is the project Budget tab's horizontal bar chart:

- one series in one hue (`brand`), comparing approved budget, committed, actual and forecast final cost;
- a dashed reference line at the approved budget;
- direct value labels and a tooltip;
- the same figures listed above it as text;
- no animation.

## Accessibility

- Every control is reachable by keyboard and shows a visible `:focus-visible` outline.
- Dialogs trap focus natively and close with Escape.
- Toasts are announced through `aria-live`.
- Tables have labels, and icon-only buttons have `aria-label`s.
