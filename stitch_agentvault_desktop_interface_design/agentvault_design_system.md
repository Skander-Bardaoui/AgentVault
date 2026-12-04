---
name: "AgentVault — Dark Developer Workstation"
description: "A local-first, dark-charcoal desktop UI design system for AgentVault, inspired by Linear, Raycast, and Cursor with crisp hairline borders, tabular telemetry, and restraint."
---

## Overview

AgentVault is a local-first Windows desktop application for monitoring AI coding agents across an entire workstation. The interface embodies a calm, precision-engineered developer-tool aesthetic: deep charcoal surfaces, subtle 1px hairline borders, high-legibility neo-grotesque and monospace typography, and restrained indigo-slate accents.

- **Target Audience:** Software engineers, systems developers, and AI-assisted builders who live in code editors and terminals.
- **Design Style:** Minimalist dark-mode desktop workstation (inspired by Linear, Raycast, and Cursor). Zero decorative gradients, zero marketing fluff, and strict information hierarchy.

## Colors

AgentVault uses a dark-only charcoal surface hierarchy paired with a restrained indigo-violet primary (`#5E6AD2` container / `#BDC2FF` foreground accent) and purposeful semantic status colors for session states, file operations, and code diffs.

- **Surfaces:** Deep charcoal (`#121319` base, `#0D0E14` recessed sidebar/code-well, `#1B1B22` elevated panels, `#1F1F26` cards/tables, `#292930` hover/active rows). Never pure `#000000`.
- **Borders:** Subtle 1px hairline outlines (`outline-variant: "#2E2F3A"`) define structure instead of heavy shadows.
- **Semantic Status:** Emerald green for active/created/added lines, amber for warnings/modified, muted rose for errors/deleted lines. Never used decoratively.

```yaml
colors:
  primary: "#BDC2FF"
  on-primary: "#121F8B"
  primary-container: "#5E6AD2"
  on-primary-container: "#FDFAFF"
  secondary: "#C0C3F2"
  on-secondary: "#292D53"
  secondary-container: "#2A2D45"
  on-secondary-container: "#D3D6FF"
  tertiary: "#FFB867"
  on-tertiary: "#482900"
  tertiary-container: "#3D280A"
  on-tertiary-container: "#FFDDBB"
  error: "#F87171"
  on-error: "#450A0A"
  error-container: "#3B181B"
  on-error-container: "#FECACA"
  success: "#4ADE80"
  on-success: "#052E16"
  success-container: "#132D21"
  on-success-container: "#BBF7D0"
  warning: "#FBBF24"
  on-warning: "#451A03"
  warning-container: "#332510"
  on-warning-container: "#FDE68A"
  background: "#121319"
  on-background: "#E4E1EB"
  surface: "#121319"
  surface-dim: "#0D0E14"
  surface-bright: "#34343B"
  surface-container-lowest: "#0D0E14"
  surface-container-low: "#171820"
  surface-container: "#1C1D26"
  surface-container-high: "#252631"
  surface-container-highest: "#2F303D"
  on-surface: "#E4E1EB"
  surface-variant: "#252631"
  on-surface-variant: "#9C9BA8"
  outline: "#6E6D7A"
  outline-variant: "#2A2B36"
  inverse-surface: "#E4E1EB"
  inverse-on-surface: "#1B1B22"
  inverse-primary: "#4450B7"
  shadow: "#000000"
  scrim: "#000000"
```

## Typography

AgentVault pairs **Mulish** for crisp geometric headings, **Instrument Sans** for highly legible UI labels and body copy, and **Spline Sans Mono** for file paths, timestamps, terminal prompts, and code diffs. All metrics, timestamps, and line numbers use `tabular-nums`.

Iconography uses `Material Symbols Outlined` rendered at a light `300` weight to match clean, geometric Lucide-style stroke icons.

```yaml
typography:
  display-lg:
    fontFamily: "Mulish"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Mulish"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Mulish"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Mulish"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-md:
    fontFamily: "Spline Sans Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 11px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop-first `1440x900` workstation layout anchored by a persistent `240px` left sidebar (`surface-container-lowest`) and a fluid main workspace (`surface`). A strict `4px` base grid (`4px`, `8px`, `12px`, `16px`, `20px`, `24px`, `32px`) governs all padding, gaps, and table row heights.

- **Compact Density:** Tables, session lists, and file activity logs use compact `36px–44px` row heights with `12px`–`16px` cell padding so high-density telemetry remains scannable.
- **Split Panels:** Session Explorer and Session Details use split-pane layouts separated by `1px` `outline-variant` dividers rather than heavy floating cards.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

AgentVault relies on **tonal surface stepping** and **1px low-contrast hairline borders** (`border-outline-variant`) rather than drop shadows.

- **Level 0 (Recessed):** `surface-container-lowest` (`#0D0E14`) for the persistent sidebar, code diff wells, and search inputs.
- **Level 1 (Canvas):** `surface` (`#121319`) for the main workspace background.
- **Level 2 (Panels & Cards):** `surface-container` (`#1C1D26`) with a `1px` `outline-variant` border for stat cards, tables, and timeline items.
- **Level 3 (Interactive / Popover):** `surface-container-high` (`#252631`) for hover states, active sidebar items, and dropdowns.

## Shapes

Sharp, technical corner radii keep the desktop app feeling crisp and engineered rather than bubbly.

```yaml
rounded:
  xs: 4px
  sm: 6px
  DEFAULT: 8px
  md: 8px
  lg: 10px
  xl: 12px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are immediate and mechanical, matching native Windows desktop responsiveness. Hover and selection transitions settle in `100ms`; expandable timeline prompts and diff drawers transition smoothly in `180ms`. Nothing loops or bounces.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Precise, technical, and neutral—like a developer's instrumentation panel. Avoid marketing buzzwords, exclamation marks, or conversational filler.
- **Capitalisation:** Sentence case for table headers, settings labels, and descriptions; Title Case for screen titles and primary navigation items.
- **Terminology:** Consistently use *Session*, *Prompt*, *Agent*, *Project*, *File Activity*, and *Diff* across all screens.
- **Formatting:** Timestamps use `HH:mm:ss` or `Dec 04, 14:22` in `mono-sm` with `tabular-nums`. File paths use Windows-style backslashes (`C:\Users\dev\repos\...`) or clean relative repo paths (`src/core/watcher.ts`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Searchbar** → `@components/searchbar.html` — `searchbar-standard`, `searchbar-with-suggestions`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
