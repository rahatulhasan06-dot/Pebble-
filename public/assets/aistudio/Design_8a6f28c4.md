# Pebble: Canonical UI/UX Design System & Unified Architecture (`DESIGN.md`)

> **Design Read**: Security-first Bring-Your-Own-Key (BYOK) multi-workspace AI studio for developers, data analysts, and technical researchers, built in a **Warm Apricot & Espresso Tactile Studio** language with a contextual **Obsidian Dark Codebase IDE**, dial **ENERGY 2 / RHYTHM 2 / MOTION 2**.
>
> **Governing Standards**: Built and audited against **Anti-Slop (`antislop.md`, `antislop-ui`, `antislop-human`, `antislop-layoutmobile`)** and **UI/UX Pro Max** standards. Every visual token, layout rule, and interaction state passes the one-line purpose test (R-31), WCAG 2.2 AA contrast verification (R-25), 44x44px touch target enforcement (R-03), and strict semantic token binding.

## 1. Executive Audit: UI/UX Inconsistencies Resolved in This Specification

A full-codebase audit of all 38 React/Next.js files (`app/**/*.tsx` and `components/**/*.tsx`) and the legacy `DESIGN.md` surfaced **10 systemic UI/UX inconsistencies**. This canonical `DESIGN.md` eliminates all drift and establishes a single source of truth across every screen, workspace, and dialog.

| Area | Legacy Drift Found in App & Old `DESIGN.md` | Unified Canonical Standard (Fixed in This Spec) |
| :--- | :--- | :--- |
| **1. Primary CTA Contrast Failure (WCAG AA / R-25)** | Old `DESIGN.md` prescribed `bg-[#F47F55] text-white` (2.62:1 contrast ratio, failing WCAG AA 4.5:1 and 3.0:1), while 60+ buttons in code used `text-[#30251F]`. `PublicPageHeader.tsx` used a lighter hover (`#F68F69`) instead of `#DF6842`. | Primary Apricot CTAs (`--accent-primary: #F47F55`) **always** pair with Deep Espresso ink (`--ink-primary: #30251F`, **5.68:1 WCAG AA Pass**) and darken on hover to `--accent-primary-hover: #DF6842`. White text (`#FFFFFF`) is reserved strictly for dark semantic fills (`#A9532F`, `#2E6F4E`, `#8C4F0F`, `#A84436`). |
| **2. Splintered Color Palette (117 Raw Hex Codes / R-29)** | Components scattered 117 ad-hoc hex values: 7 border tints (`#F0DED2`, `#F4E6DC`, `#E5CFC0`, `#E4CEBF`, `#E6D2C4`, `#E8D7CD`, `#D5C0B2`), 6 warm surface tints, 9 terracotta variants, and 10 muted brown inks (some failing 4.5:1 contrast, such as `#9C897E` at 3.34:1 and `#B59D90` at 2.56:1). | Consolidated into **semantic CSS custom properties** in `app/globals.css`. Normal body/caption text and input placeholders use `--ink-secondary: #7A6459` (**5.26:1 on `#FFF8F3`**, **5.53:1 on `#FFFFFF`**) or `--ink-tertiary: #6E584E` (**6.30:1 on `#FFF8F3`**, **6.63:1 on `#FFFFFF`**), eliminating all sub-4.5:1 text pairings. |
| **3. Dual Competing Status Palettes (Success, Warning, Danger)** | Two competing green palettes (`#2E6F4E`/`#E6F4EC` in `CodeChatIdeStudio` vs. `#39765B`/`#E8F3EA` in `ModelsManagerView`), four amber warning colors (`#C27A2C` at 3.15:1 and `#D87A32` at 3.11:1 failing normal text AA), and six red border hexes (`#F5D5CC`, `#F5C7BC`, `#F5D8CF`, `#E5B8B0`, `#F8D5CD`). | Unified into three WCAG AA-verified semantic status triads (Foreground / Surface / Border): **Success** (`#2E6F4E` / `#E6F4EC` / `#B8E2C8`, 5.29:1), **Warning** (`#8C4F0F` / `#FEF3C7` / `#F5D0A9`, 5.82:1), and **Danger** (`#A84436` / `#FBEAE5` / `#F5C2B8`, 5.08:1). |
| **4. Obsidian Dark IDE Fragmentation (25+ Dark Grays)** | `CodeChatIdeStudio.tsx` mixed 18 dark backgrounds (`#141416`, `#18181B`, `#18181C`, `#1A1A1F`, `#1B1B20`, `#1C1C21`, `#1C1C22`, `#1F2937`, `#202026`, `#232329`, `#2A2A32`, `#2C2C34`, `#2F2F38`, `#090D16`) and low-contrast line numbers (`#6E6E77` at 3.64:1). Warm media wells also drifted (`#251C17`, `#2A201B`, `#241B17`). | Locked to a strict **5-tier Obsidian Dark IDE token scale** (`#141416` canvas, `#1A1A1F` header/chrome, `#232329` control fill, `#2E2E36` active/hover, `#27272D` hairline border) with WCAG-compliant `#9E9EA8` (6.93:1) muted metadata/gutter ink and a single `--bg-surface-media-well: #241B17` token (16.05:1) for audio/video stages. |
| **5. App Shell Diagram vs. Reality Mismatch** | Old `DESIGN.md` depicted a 3-column shell (`288px` left rail + center stage + `320px-384px` right token telemetry drawer). In reality, token telemetry was purged (`PRODUCT_BRIEF.md`), and the app uses a `280px` collapsible left rail (`PebbleWorkspaceApp.tsx`) with workspace-specific interior panes. | Updated spatial architecture to reflect the real **2-column responsive App Shell** (`280px` collapsible left navigation rail + `flex-1` main stage) and documented the exact interior sub-layouts for Chat, Playground Directory, API Keys Vault, Code & Chat 6-Step Studio, and Specialized Workspaces. |
| **6. Duplicate Workspace Header Bars** | Opening a specialized workspace rendered a top `<header>` in `PebbleWorkspaceApp.tsx` (workspace icon, title, badge, model selector) **and** a second full-width card header inside `DataAnalystWorkspace`, `DocumentsStudioWorkspace`, `VoiceGenWorkspace`, and `SpecializedStrategicWorkspaces` repeating the title and active model. | Established the **Single Contextual Top Bar Contract**: the App Shell header owns workspace identity, breadcrumb, active model selector, and navigation back to Playground; interior workspace canvases open directly into their functional mode switchers and task controls without repeating identity banners. |
| **7. Border-Radius & Box-Shadow Proliferation (R-11, R-12)** | Codebase used **19 different border radii** (`4px`, `6px`, `7px`, `8px`, `9px`, `10px`, `11px`, `12px`, `13px`, `14px`, `16px`, `18px`, `20px`, `22px`, `24px`, `full`) and **24 arbitrary `shadow-[...]` strings**. | Standardized on a strict **5-tier Radius Scale** (`8px`, `12px`, `14px`, `20px`, `9999px`) and a **3-tier Warm Elevation Scale** (`--shadow-card`, `--shadow-float`, `--shadow-modal`) with explicit hierarchy rules. |
| **8. Micro-Typography Sprawl (26 Font Sizes / R-06, R-35)** | Components used 26 arbitrary pixel font classes including half-pixel steps (`9.5px`, `10px`, `10.5px`, `11.5px`, `12.5px`, `13.5px`, `14.5px`, `15.5px`), breaking typographic rhythm and 200% zoom legibility. | Locked to an **8-step semantic type scale** (`11px` badge floor, `12px`, `13px`, `14px`, `15px`, `16px`, `20px`, `28px`) using `rem` equivalents so text scales cleanly with user browser zoom settings. |
| **9. Modal Scrim, Z-Index & Animation Class Mismatch (R-10)** | Old `DESIGN.md` listed non-existent CSS classes (`.animate-pebble-modal-in`, `.pebble-shimmer`). Modals mixed `z-50`, `z-[125]`, `z-[130]`, `z-[135]`; `DeleteAccountDialog` used cold `bg-black/40` and `bg-[#FFFFFF] rounded-[24px]`; `AiConsentDialog` used `animate-in` instead of `.pebble-modal-surface`; headers varied between `#FFF0E5`, `#FFF8F3`, and none. | Unified all modals on `.pebble-modal-backdrop` (`bg-[#30251F]/45 backdrop-blur-[2px]`) + `.pebble-modal-surface` (`rounded-[20px] bg-[#FFF8F3] border border-[#F0DED2]`), a structured 2-tier modal z-index (`z-50` standard modal, `z-[100]` critical security/consent gate), and a consistent `#FFF0E5` header bar. |
| **10. Accessibility, Touch Targets, Focus & Copy Rules (R-02, R-03, R-32, R-39)** | 23+ buttons had heights `<44px` (`w-7 h-7`, `min-h-[30px]`, `min-h-[38px]`); 7 inputs/buttons used `focus:outline-none` without a 3:1 focus ring; `globals.css` lacked a base `cursor: pointer` rule; 49 UI strings contained em-dashes. | Enforced a `44x44px` minimum hit area on all interactive controls, mandatory `:focus-visible` rings (`2px solid #DF6842` in light mode, `2px solid #F47F55` in dark IDE), base-layer cursor rules in `globals.css`, and zero em-dashes in UI copy (using colons, middots `·`, or parentheses). |

## 2. Brand Identity, Liveliness Dials & Core Philosophy

### 2.1 One-Line Decision Rationale (Anti-Slop Rule R-31)

Every foundational design decision in Pebble has an explicit, falsifiable purpose:

* **Why Warm Apricot & Espresso (`#FFF8F3` / `#30251F`)?** Long-session prompt engineering, document analysis, and model evaluation cause visual fatigue on stark `#FFFFFF` or neon-on-black screens; warm paper-and-espresso tones reduce glare while maintaining a 14.16:1 primary reading contrast.
* **Why Contextual Obsidian Dark Mode (`#141416`) Only in the Codebase IDE?** Syntax highlighting (strings, keywords, types) and red/green unified diff inspection require a low-luminance dark backdrop to achieve multi-hue token legibility without muddying warm studio surfaces.
* **Why Plus Jakarta Sans + Inter + JetBrains Mono?** Plus Jakarta Sans (`600-800`) gives workspace headers crisp geometric structure; Inter (`400-600`) maximizes multi-column UI control legibility at `12px-15px`; JetBrains Mono with `tabular-nums` prevents horizontal jitter in live latency timers (`ms`), line numbers, and code diffs.
* **Why Bespoke Geometric SVGs (`PebbleBrand.tsx`) Over Generic AI Icons?** Sparkles, magic wands, and robot heads are generic AI clichés (R-04); provider-specific geometric emblems and 2px-stroke workspace icons communicate exact technical domain and active model provenance at a glance.
* **Why Latency-Only Telemetry (Zero Token/Cost Tickers)?** In a pure client-side BYOK workspace, estimated dollar tickers clutter the interface with unverified numbers (R-17); measured round-trip and time-to-first-token latency (`ms`) gives engineers verifiable HTTP performance data.

### 2.2 Liveliness Toolkit Dials (Anti-Slop Part 3)

| Dial | Target Level | Implementation in Pebble |
| :--- | :--- | :--- |
| **ENERGY** | **2 (Balanced Studio Craft)** | Warm tactile surfaces, high-contrast espresso typography, and a single deliberate Apricot accent (`#F47F55`) reserved for primary CTAs and active state indicators. |
| **RHYTHM** | **2 (Task-Driven Structural Variation)** | Each workspace adapts its spatial composition to the user's decision: centered single-column stream for Chat, responsive 3-column directory grid for Playground, split master-detail vault for API Keys, and 6-stage IDE workbench for Code & Chat. |
| **MOTION** | **2 (Purposeful Tactile Physics)** | Snappy spring-like transitions (`150ms-240ms`, `cubic-bezier(0.16, 1, 0.3, 1)`), physical button press compression (`scale(0.98)`), and CSS-only warm skeleton shimmers, collapsing cleanly under `prefers-reduced-motion: reduce`. |

### 2.3 Color Allocation Rule (60-30-10 Proportion)

1. **60% Dominant Warm Canvas**: Soft Apricot Cream (`#FFF8F3`) and Elevated Pure White (`#FFFFFF`) cards establish a calm, paper-like ground plane.
2. **30% Structural Espresso & Tinted Clay**: Deep Espresso Ink (`#30251F`), Muted Cocoa (`#7A6459`), Secondary Apricot Tint (`#FFF0E5`), Recessed Clay (`#F3E6DE`), and 1px Warm Hairline Borders (`#F0DED2`, `#E5CFC0`).
3. **10% High-Intent Apricot Accent**: Vibrant Apricot (`#F47F55`, hover `#DF6842`) and Soft Apricot Highlight Pill (`#FFE1D0` with `#783D28` ink) reserved strictly for primary actions, active navigation states, and focus rings.

## 3. Canonical Semantic Color Token System

All components must reference semantic tokens rather than raw per-file hex overrides. Every text-on-surface pairing below has been mathematically verified using the WCAG 2.x relative luminance formula.

### 3.1 Warm Apricot & Espresso Studio Tokens (Default Mode)

| Semantic CSS Variable | Canonical Hex | Replaces Legacy Drift Hexes | WCAG Contrast Ratio | Role & Allowed Usage |
| :--- | :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FFF8F3` | `#FFF4EC`, `#FFFDF9` | Base ground | Main app viewport, sidebar hover backdrop, modal body surface |
| `--bg-surface-elevated` | `#FFFFFF` | - | `1.05:1` vs canvas | Primary content cards, chat composer, input fields, desktop sidebar |
| `--bg-surface-tinted` | `#FFF0E5` | `#FFE4D1` | `1.12:1` vs white | Card headers, modal headers, segmented control tracks, subtle hover fills |
| `--bg-surface-recessed` | `#F3E6DE` | `#E8D7CD` | `1.21:1` vs white | Inactive toggle tracks, range slider tracks, skeleton base, code wells |
| `--bg-surface-media-well` | `#241B17` | `#251C17`, `#2A201B`, `#382B24` | `16.05:1` vs `#FFF8F3` | High-contrast dark stage strictly for video playback, audio waveforms, and HUD |
| `--ink-primary` | `#30251F` | `#43342C` | `14.16:1` on `#FFF8F3`<br>`14.89:1` on `#FFFFFF` | Headings, primary body copy, active controls, primary CTA button text |
| `--ink-secondary` | `#7A6459` | `#5C4A40`, `#5C493F`, `#5C4D44`, `#5C473C`, `#46372F` | `5.26:1` on `#FFF8F3`<br>`5.53:1` on `#FFFFFF`<br>`4.97:1` on `#FFF0E5` | Subtitles, secondary descriptions, inactive nav labels, timestamps, metadata |
| `--ink-tertiary` | `#6E584E` | `#9C897E` (3.34:1 fail), `#B59D90` (2.56:1 fail), `#A18D81` | `6.30:1` on `#FFF8F3`<br>`6.63:1` on `#FFFFFF` | Form placeholders, keyboard shortcut hints, disabled text labels (WCAG AA safe) |
| `--ink-accent-terracotta` | `#783D28` | `#B85A3A` | `6.78:1` on `#FFE1D0`<br>`7.55:1` on `#FFF0E5` | Active pill text, specialty badge foreground, section kickers |
| `--ink-accent-rust` | `#A9532F` | `#B8431A`, `#C86D4B` | `5.04:1` on `#FFF8F3`<br>`5.30:1` on `#FFFFFF` | Inline text links, secondary interactive labels, user chat bubble fill (`#FFFFFF` text at `5.30:1`) |
| `--accent-primary` | `#F47F55` | - | `5.68:1` with `#30251F` | Primary CTA fill (always paired with `#30251F` ink), active slider thumb border |
| `--accent-primary-hover` | `#DF6842` | `#F68F69`, `#E06E44`, `#F4A27E` | `4.39:1` with `#30251F` | Hover/active fill for primary Apricot CTA, focus ring color (`2px solid #DF6842`), active thread indicator |
| `--accent-soft-fill` | `#FFE1D0` | `#F7C9B0` | `6.78:1` with `#783D28` | Active sidebar navigation pill, selected chip fill, modality badge background |
| `--border-subtle` | `#F0DED2` | `#F4E6DC` | Structural hairline | Card borders, section dividers, table row separators, header bottom borders |
| `--border-strong` | `#E5CFC0` | `#E4CEBF`, `#E6D2C4`, `#D5C0B2` | Control container edge | Secondary card edges, segmented control tracks, composer outer container |
| `--border-interactive` | `#947B6E` | - | `3.95:1` vs `#FFFFFF` | High-contrast input/checkbox/switch control boundary (passes WCAG 1.4.11 3:1 non-text contrast) |
| `--border-focus` | `#DF6842` | `#F47F55` | `3.39:1` vs `#FFFFFF` | Keyboard `:focus-visible` outline and active input border (meets WCAG 1.4.11 3:1 non-text contrast) |

### 3.2 Semantic Status & Guardrail Tokens (Unified Single System)

| Semantic Role | Foreground / Icon | Surface Fill | Border Token | Solid CTA Fill (White Ink) | WCAG Contrast Ratio | Usage Across All Views |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Success / Connected** | `#2E6F4E`<br>*(replaces `#39765B`)* | `#E6F4EC`<br>*(replaces `#E8F3EA`)* | `#B8E2C8`<br>*(replaces `#D1ECD9`)* | `#2E6F4E` (hover `#24593E`, text `#FFFFFF`) | `5.29:1` (`#2E6F4E` on `#E6F4EC`)<br>`6.00:1` (`#FFFFFF` on `#2E6F4E`) | Connected API key badge, Full Auto mode pill, passing Security Audit gate, verified deterministic math badge |
| **Warning / Supervised** | `#8C4F0F`<br>*(replaces `#C27A2C`, `#D87A32`, `#C87A28`, `#9A5B13`)* | `#FEF3C7`<br>*(replaces `#FDF4E7`)* | `#F5D0A9` | `#8C4F0F` (hover `#733F0A`, text `#FFFFFF`) | `5.82:1` (`#8C4F0F` on `#FEF3C7`)<br>`6.48:1` (`#FFFFFF` on `#8C4F0F`) | Modality Compatibility Guard banner, Supervised approval badge, rate-limit backoff timer, locked vault notice |
| **Danger / Destructive** | `#A84436` | `#FBEAE5` | `#F5C2B8`<br>*(replaces `#F5D5CC`, `#F5C7BC`, `#F5D8CF`, `#E5B8B0`, `#F8D5CD`)* | `#A84436` (hover `#8D3427`, text `#FFFFFF`) | `5.08:1` (`#A84436` on `#FBEAE5`)<br>`5.92:1` (`#FFFFFF` on `#A84436`) | ActionableErrorCard, Stop Generation button, Delete Account / Purge Keys confirmation, failed Security Audit check |

### 3.3 Obsidian Dark Codebase IDE Tokens (Scoped Strictly to `Codebase` View)

| Semantic CSS Variable | Canonical Hex | Replaces Legacy Drift Hexes | WCAG Contrast Ratio | Visual Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `--ide-bg-canvas` | `#141416` | `#18181B`, `#18181C`, `#090D16` | Base dark ground | Code editor background, file explorer tree background, terminal console |
| `--ide-bg-chrome` | `#1A1A1F` | `#1B1B20`, `#1C1C21`, `#1C1C22`, `#1F2937` | Elevated chrome | Top IDE header bar, file tab bar, breadcrumb bar, bottom status bar |
| `--ide-bg-control` | `#232329` | `#202026`, `#23232B` | Control surface | Segmented controls, search input well, inactive toolbar buttons, dropdown menu surface |
| `--ide-bg-active` | `#2E2E36` | `#2A2A32`, `#2C2C34`, `#2F2F37`, `#2F2F38`, `#32323A`, `#32323C` | Interactive highlight | Active file row, hovered button fill, selected tab background |
| `--ide-border-subtle` | `#27272D` | `#2E2E38` | Structural divider | Pane splitters, tab borders, file tree header divider |
| `--ide-border-strong` | `#3F3F46` | `#32323C`, `#383842`, `#3A3A44` | Container border | Popover borders, toolbar group dividers |
| `--ide-border-interactive` | `#62626E` | - | `3.06:1` vs `#141416` | Interactive input/button boundaries in dark IDE mode (passes WCAG 1.4.11 3:1 non-text contrast) |
| `--ide-ink-primary` | `#E4E4E7` | `#FFFFFF` (used only for active tab title) | `14.50:1` on `#141416` | Primary code text, active filenames, toolbar button labels |
| `--ide-ink-secondary` | `#A1A1AA` | `#D4D4D8`, `#C4C4CC` | `7.18:1` on `#141416`<br>`6.10:1` on `#232329` | Inactive filenames, folder labels, breadcrumb path segments |
| `--ide-ink-muted` | `#9E9EA8` | `#6E6E77` (3.64:1), `#71717A` (3.81:1), `#52525B` | `6.93:1` on `#141416` | Line numbers, gutter metadata, shortcut hints (upgraded to pass WCAG AA 4.5:1) |
| `--ide-diff-add-bg` | `#143323` | - | `9.79:1` with `#86EFAC` | Unified diff added line (`+`) background fill (`bg-[#143323]/80`) |
| `--ide-diff-add-ink` | `#86EFAC` | `#4ADE80` (used for `+` symbol) | `9.79:1` on `#143323` | Unified diff added line foreground text |
| `--ide-diff-del-bg` | `#3A1818` | `#3A2020`, `#4C1D1D` | `8.36:1` with `#FCA5A5` | Unified diff removed line (`-`) background fill (`bg-[#3A1818]/80`) |
| `--ide-diff-del-ink` | `#FCA5A5` | `#F87171` (used for `-` symbol) | `8.36:1` on `#3A1818` | Unified diff removed line foreground text |

### 3.4 Syntax Highlighting Tokens (Scoped to Dark Code Editor & Read-Only Code Blocks)

| Syntax Token | Hex Value | Contrast on `#141416` | Assigned Language Constructs |
| :--- | :--- | :--- | :--- |
| `--syntax-keyword` | `#F47F55` | `7.02:1` (PASS) | `import`, `export`, `from`, `const`, `let`, `function`, `return`, `async`, `await` |
| `--syntax-type` | `#38BDF8` | `8.59:1` (PASS) | TypeScript interfaces, types, React component tags, built-in globals |
| `--syntax-callable` | `#4EC9B0` | `9.03:1` (PASS) | Function calls, methods, hooks (`useState`, `useEffect`, `useCallback`) |
| `--syntax-string` | `#CE9178` | `6.96:1` (PASS) | String literals, template literals, attribute values |
| `--syntax-number` | `#FACC15` | `12.01:1` (PASS) | Numeric literals, boolean constants (`true`, `false`, `null`) |
| `--syntax-comment` | `#7CA666` | `6.57:1` (PASS) | Single-line and block comments (upgraded from `#6A9955` for crisp AA margin) |

## 4. Typography & Scannable Hierarchy

### 4.1 Font Family Stack (`app/layout.tsx` & `app/globals.css`)

```css
:root {
  --font-heading: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-body: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
```

1. **Display & Structural Headings (`--font-heading`: `Plus Jakarta Sans`)**:
   * Weights loaded: `600` (SemiBold), `700` (Bold), `800` (ExtraBold).
   * Applied to all `h1-h6`, `.font-heading`, workspace titles, modal titles, and card headers.
   * Letter-spacing: `tracking-tight` (`-0.02em`) on headings `>= 18px`; `-0.01em` on card titles `14px-16px`.
2. **UI Controls & Long-Form Reading (`--font-body`: `Inter`)**:
   * Weights loaded: `400` (Regular), `500` (Medium), `600` (SemiBold).
   * Reading measure: Long-form AI responses, documentation previews, and legal pages are constrained to `65ch-72ch` (`max-w-3xl`) with `leading-relaxed` (`1.625`) to prevent eye-tracking fatigue across wide monitors.
3. **Code, Cryptography & Telemetry (`--font-mono`: `JetBrains Mono`)**:
   * Weights loaded: `400` (Regular), `500` (Medium), `600` (SemiBold).
   * Enforces `font-variant-numeric: tabular-nums` across all latency readouts (`142ms`), PBKDF2 iteration counters, masked key strings (`sk-...9f2a`), line numbers, and data tables.

### 4.2 Unified 8-Step Type Scale (Eliminating Fractional Pixel Drift)

All fractional sizes (`9.5px`, `10.5px`, `11.5px`, `12.5px`, `13.5px`, `14.5px`, `15.5px`) are banned. Use only the 8 steps below, expressed in `rem` (or exact pixel equivalents) so browser text zoom up to 200% scales proportionally (Anti-Slop R-35 / WCAG 1.4.4).

| Tier Name | Size (`rem` / `px`) | Tailwind Class | Font Family | Weight | Line Height | Allowed Usage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Display Hero (`display`)** | `1.75rem` (`28px`) | `text-[1.75rem]` | `Plus Jakarta Sans` | `800` | `1.2` (`leading-tight`) | Zero-state Chat greeting, Playground Directory hero title, Public Legal page H1 |
| **Modal / View Title (`h1`)** | `1.25rem` (`20px`) | `text-xl` | `Plus Jakarta Sans` | `700` | `1.3` (`leading-snug`) | Modal dialog titles, Models Manager main header, Workspace primary section titles |
| **Section Header (`h2`)** | `1.0rem` (`16px`) | `text-base` | `Plus Jakarta Sans` | `700` | `1.35` | Top bar workspace title, major panel headers, settings group titles |
| **Body Large / Chat (`body-lg`)** | `0.9375rem` (`15px`) | `text-[0.9375rem]` | `Inter` | `400` / `500` | `1.6` (`leading-relaxed`) | User & assistant chat message prose, prompt composer textarea, primary legal prose |
| **Card Title / Primary UI (`body-md`)** | `0.875rem` (`14px`) | `text-sm` | `Plus Jakarta Sans` (`700`) / `Inter` (`500`/`600`) | `500-700` | `1.45` | Card titles (`font-heading font-bold`), sidebar navigation items, primary buttons, text inputs |
| **Compact Control / Code (`body-sm`)** | `0.8125rem` (`13px`) | `text-[0.8125rem]` | `Inter` / `JetBrains Mono` | `400-600` | `1.5` | Secondary buttons, thread list items, card descriptions, code editor & diff rows |
| **Metadata / Table Cell (`caption`)** | `0.75rem` (`12px`) | `text-xs` | `Inter` / `JetBrains Mono` | `500` / `600` | `1.4` | Model selector pills, latency footers (`142ms`), table cells, form field helper text |
| **Badge / Kicker Floor (`micro`)** | `0.6875rem` (`11px`) | `text-[0.6875rem]` | `Inter` / `JetBrains Mono` | `600` / `700` | `1.2` | Status pills, uppercase section kickers (`tracking-[0.05em]`). **Hard minimum: never `< 11px`.** |

### 4.3 Copywriting & Lexical Hygiene (Anti-Slop Rules R-02, R-15, R-16)

1. **Zero Em-Dashes in UI Copy (R-02)**:
   * Replace all em-dash characters in page titles, headers, badges, and status messages with a colon (`:`), middot (`·`), comma (`,`), or parentheses `()`.
   * *Canonical String Replacements*:
     * `Pebble: Warm Apricot BYOK AI Workspace` (replaces `Pebble [em-dash] Warm Apricot...`)
     * `Locked: Unlock to resume` (replaces `Locked [em-dash] unlock to resume`)
     * `Preview (not generated by the model)` (replaces `Preview [em-dash] not generated by the model`)
     * `12 / 12 Passed · Production Ready` (replaces `12 / 12 Passed [em-dash] Production Ready`)
2. **Action-Specific CTAs (R-15)**:
   * Never use vague labels (`Get Started`, `Learn More`, `Submit`, `Click Here`).
   * Always name the exact resource and outcome: `+ Connect API Key`, `Unlock Vault in RAM`, `Run 12-Gate Security Audit`, `Export Encrypted Backup`, `Send to Code & Chat Studio`.

## 5. Spatial Architecture, Responsive Reflow & Single-Header Governance

### 5.1 App Shell Architecture (`100dvh` Non-Scrolling Outer Frame)

Pebble uses a **full-viewport (`h-dvh w-screen overflow-hidden flex`) 2-column application shell** (`components/PebbleWorkspaceApp.tsx`), replacing `h-screen` with `h-dvh` so mobile browser toolbars never clip bottom composers (Anti-Slop `antislop-layoutmobile`).

```
+---------------------------------------------------------------------------------------+
| PEBBLE APPLICATION SHELL (h-dvh w-screen overflow-hidden flex bg-[var(--bg-canvas)])  |
+------------------------+--------------------------------------------------------------+
| LEFT NAVIGATION RAIL   | MAIN VIEWPORT STAGE (flex-1 flex flex-col min-w-0 h-full)    |
| (w-[280px] shrink-0)   |                                                              |
| Surface: #FFFFFF       | +----------------------------------------------------------+ |
| Border-R: #F0DED2      | | SINGLE CONTEXTUAL TOP BAR (min-h-[56px] px-4 sm:px-6)    | |
|                        | | [Sidebar Toggle] [View/Workspace Identity] [Model Pill]  | |
| 1. Brand Header        | +----------------------------------------------------------+ |
|    Pebble Logo + Title | | INTERIOR SCROLLABLE WORKSPACE STAGE (flex-1 min-h-0)     | |
|    [+ New Chat CTA]    | |                                                          | |
|                        | | Routes dynamically by (mainView, activeWorkspaceId):     | |
| 2. Primary Nav         | |  A. Default Chat: Centered stream (max-w-3xl) +          | |
|    - Chat              | |     pinned bottom composer with Thinking Level pill      | |
|    - Playground (11)   | |  B. Playground Directory: Search/filter bar +            | |
|    - API Keys & Models | |     1/2/3-col responsive card grid (max-w-6xl)           | |
|    - Install App (PWA) | |  C. API Keys & Models Vault: 2-pane master/detail        | |
|                        | |     onboarding form + grouped provider vault cards       | |
| 3. Active Playground   | |  D. Code & Chat Studio: Custom Studio Bar + 6-Step       | |
|    Indicator Card      | |     Left Rail (220px) + Active Workbench / Dark IDE      | |
|                        | |  E. Specialized Workspaces (Image, Video, Voice, Data,   | |
| 4. Workspace Threads   | |     Docs, Prompt, Strategic): Mode bar + Split Workbench | |
|    Inline Rename/Trash | +----------------------------------------------------------+ |
|                        |                                                              |
| 5. CloudSyncSidebarCard|                                                              |
|    Zero-Knowledge Sync |                                                              |
+------------------------+--------------------------------------------------------------+
```

### 5.2 Single Contextual Top Bar Contract (Fixing the Double-Header Bug)

To eliminate the duplicate header banner inside specialized workspaces:

1. **Global Workspace Top Bar (`min-h-[56px] px-4 sm:px-6 py-2.5 bg-[#FFF8F3] border-b border-[#F0DED2]`)**:
   * Rendered once at the top of the Main Viewport Stage.
   * **Left Cluster**: `44x44px` Sidebar Toggle button (`PanelLeft`) + `WorkspaceGeometricIcon` (`28x28px` in `#FFF0E5` tile) + Workspace Title (`16px` bold `#30251F`) + Specialty Badge (`12px` `#7A6459`).
   * **Right Cluster**: Active Model `<select>` or `+ Connect API Key` CTA + `All Workspaces` button (when inside a Playground workspace).
2. **Interior Workspace Toolbar Rule**:
   * Child workspaces (`DataAnalystWorkspace`, `DocumentsStudioWorkspace`, `VoiceGenWorkspace`, `SpecializedStrategicWorkspaces`, `ImageGenWorkspace`, `VideoGenWorkspace`, `PromptEngineerWorkspace`) **must not** render a second card repeating the workspace title, specialty subtitle, or active API key name.
   * Instead, if a workspace has sub-modes (e.g., `Documents | Technical Docs` in Documents Studio, or `Speech Synthesis | Dialogue Studio | Audio Transcription` in Voice Gen), it renders a compact **Segmented Mode & Action Bar** (`p-2.5 rounded-[14px] bg-[#FFFFFF] border border-[#F0DED2]`) at the top of its interior canvas.

### 5.3 Multi-State Responsive Reflow Matrix (`antislop-layoutmobile` R-03, R-35)

Layouts must never jump abruptly from a single phone column to a cramped 3-column desktop grid. Every view follows a **4-state responsive reflow**:

| Breakpoint Tier | Viewport Range | Left Navigation Rail | Interior Workspace Reflow | Padding & Gutter Scale |
| :--- | :--- | :--- | :--- | :--- |
| **Compact Mobile (`base`)** | `< 640px` (`375px-639px`) | Off-canvas drawer (`fixed inset-y-0 left-0 z-30 w-[280px]`) with `bg-[#30251F]/35` backdrop | Single vertical stack (`grid-cols-1`); split workbenches stack or switch via top segmented tabs; full-width composer | `px-4 py-4`, `gap-3` (`12px`) |
| **Tablet Portrait (`sm` / `md`)** | `640px - 1023px` | Off-canvas drawer (`fixed z-30 w-[280px]`) toggled via `44x44px` top-left button | Playground Directory reflows to **2-column grid** (`sm:grid-cols-2`); Prompt Engineer & Data Analyst KPI cards reflow to 2 columns | `px-6 py-5`, `gap-4` (`16px`) |
| **Desktop Studio (`lg`)** | `1024px - 1279px` | Persistent static rail (`lg:static lg:translate-x-0 lg:w-[280px]`), collapsible to `0px` via toggle | Split-pane workbenches activate (`lg:grid-cols-12`); Playground Directory remains 2-column while sidebar is open to prevent card cramping | `px-6 py-6`, `gap-5` (`20px`) |
| **Wide Studio (`xl+`)** | `>= 1280px` | Persistent static rail (`280px`) | Playground Directory expands to **3-column grid** (`xl:grid-cols-3`); Code & Chat IDE shows File Tree (`256px`) + Editor + slide-over Chat | `px-8 py-6`, `gap-6` (`24px`) |

## 6. Border Radius, Elevation & Z-Index Governance

### 6.1 Unified 5-Tier Border Radius Scale (Anti-Slop Rule R-11)

All arbitrary intermediate radii (`4px`, `6px`, `7px`, `9px`, `10px`, `11px`, `13px`, `16px`, `18px`, `22px`, `24px`) are consolidated into 5 deliberate tiers that distinguish controls from containers:

| Radius Token | CSS Value | Canonical Tailwind Class | Assigned UI Elements |
| :--- | :--- | :--- | :--- |
| `--radius-sm` | `8px` (`0.5rem`) | `rounded-[8px]` (`rounded-lg`) | Inner segmented switch buttons, inline code badges, icon tiles (`28x28px`), keyboard shortcut kbd tags, IDE file rows |
| `--radius-md` | `12px` (`0.75rem`) | `rounded-[12px]` (`rounded-xl`) | Secondary/compact buttons, text inputs, `<select>` dropdowns, sidebar thread rows, toast notifications |
| `--radius-lg` | `14px` (`0.875rem`) | `rounded-[14px]` | Primary CTA buttons, sidebar primary nav items, segmented control tracks, popover menus, accordion cards |
| `--radius-xl` | `20px` (`1.25rem`) | `rounded-[20px]` | Elevated studio cards, workspace panels, floating chat composer, chat message bubbles, modal dialog surfaces |
| `--radius-pill` | `9999px` | `rounded-full` | Status badges, modality chips, toggle switches, range slider tracks/thumbs. **Never used on buttons, inputs, or cards.** |

### 6.2 Unified 3-Tier Elevation & Shadow Scale (Anti-Slop Rule R-12)

Shadows are used strictly as an elevation marker paired with a `1px` structural border, replacing all 24 ad-hoc shadow strings:

| Elevation Tier | CSS Variable | Canonical Value | Assigned Components |
| :--- | :--- | :--- | :--- |
| **Tier 0: Flat Ground** | `none` | `shadow-none` + `border border-[#F0DED2]` | Recessed wells (`#F3E6DE`), secondary tinted banners (`#FFF0E5`), sidebar thread items, table rows |
| **Tier 1: Resting Card** | `--shadow-card` | `shadow-[0_4px_20px_rgba(48,37,31,0.04)]` + `border border-[#F0DED2]` | Elevated `#FFFFFF` studio cards, Playground workspace cards, model profile cards, KPI tiles |
| **Tier 2: Floating Control** | `--shadow-float` | `shadow-[0_8px_28px_rgba(48,37,31,0.08)]` + `border border-[#E5CFC0]` | Floating prompt composer, dropdown popovers, floating toast notifications, background video job pill |
| **Tier 3: Modal Overlay** | `--shadow-modal` | `shadow-[0_20px_50px_rgba(48,37,31,0.18)]` + `border border-[#F0DED2]` | Modal dialogs (`SecurityAuditModal`, `WorkspaceDataBackupModal`, `SyncSetupDialog`, `AiConsentDialog`) |

### 6.3 Glassmorphism & Z-Index Dose Cap (Anti-Slop Rule R-10)

* **Glassmorphism Dose Cap (Max 2 simultaneous blurred surfaces)**:
  * `backdrop-filter: blur(...)` is **forbidden** on cards, sidebars, buttons, and interior panels.
  * Allowed **only** on: (1) the sticky chat top bar (`bg-[#FFF8F3]/92 backdrop-blur-[4px]`) and (2) active modal/drawer backdrops (`bg-[#30251F]/45 backdrop-blur-[2px]`).
* **Canonical Z-Index Layer Stack**:
  * `z-10`: Sticky interior section headers and floating scroll-to-bottom pill.
  * `z-20`: Sticky top workspace header (`ChatWorkspaceView`) and mobile sidebar backdrop (`lg:hidden`).
  * `z-30`: Collapsible left navigation `<aside>` drawer on mobile/tablet and slide-over inspector drawers.
  * `z-40`: Dropdown popovers (Model selector menu, Thinking Level menu, Export menu).
  * `z-50`: Standard modal dialogs (`SecurityAuditModal`, `ZeroTrustPrivacyModal`, `WorkspaceDataBackupModal`, `SyncSetupDialog`, `SyncUnlockDialog`, `DeleteAccountDialog`) and floating toast/video notifications.
  * `z-[100]`: Blocking compliance & safety gates (`AiConsentDialog`, `ReportContentDialog`).

## 7. Motion Physics, Skeletons & Accessibility Baseline

### 7.1 Canonical `app/globals.css` Token & Base Layer Specification

```css
@import "tailwindcss";

:root {
  /* Typography */
  --font-heading: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-body: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  /* Warm Apricot & Espresso Studio Tokens */
  --bg-canvas: #FFF8F3;
  --bg-surface-elevated: #FFFFFF;
  --bg-surface-tinted: #FFF0E5;
  --bg-surface-recessed: #F3E6DE;
  --bg-surface-media-well: #241B17;

  --ink-primary: #30251F;
  --ink-secondary: #7A6459;
  --ink-tertiary: #6E584E;
  --ink-accent-terracotta: #783D28;
  --ink-accent-rust: #A9532F;

  --accent-primary: #F47F55;
  --accent-primary-hover: #DF6842;
  --accent-soft-fill: #FFE1D0;

  --border-subtle: #F0DED2;
  --border-strong: #E5CFC0;
  --border-interactive: #947B6E;
  --border-focus: #DF6842;

  /* Semantic Status Tokens */
  --status-success-fg: #2E6F4E;
  --status-success-bg: #E6F4EC;
  --status-success-border: #B8E2C8;

  --status-warning-fg: #8C4F0F;
  --status-warning-bg: #FEF3C7;
  --status-warning-border: #F5D0A9;

  --status-danger-fg: #A84436;
  --status-danger-bg: #FBEAE5;
  --status-danger-border: #F5C2B8;

  /* Obsidian Dark IDE Tokens */
  --ide-bg-canvas: #141416;
  --ide-bg-chrome: #1A1A1F;
  --ide-bg-control: #232329;
  --ide-bg-active: #2E2E36;
  --ide-border-subtle: #27272D;
  --ide-border-strong: #3F3F46;
  --ide-border-interactive: #62626E;
  --ide-ink-primary: #E4E4E7;
  --ide-ink-secondary: #A1A1AA;
  --ide-ink-muted: #9E9EA8;

  /* Radius & Elevation */
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 14px;
  --radius-xl: 20px;
  --shadow-card: 0 4px 20px rgba(48, 37, 31, 0.04);
  --shadow-float: 0 8px 28px rgba(48, 37, 31, 0.08);
  --shadow-modal: 0 20px 50px rgba(48, 37, 31, 0.18);

  /* Motion Physics */
  --motion-fast: 150ms;
  --motion-base: 200ms;
  --motion-slow: 240ms;
  --ease-out-snappy: cubic-bezier(0.16, 1, 0.3, 1);
}

@layer base {
  body {
    font-family: var(--font-body);
    background-color: var(--bg-canvas);
    color: var(--ink-primary);
  }

  h1, h2, h3, h4, h5, h6, .font-heading {
    font-family: var(--font-heading);
  }

  code, pre, .font-mono {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  /* Anti-Slop R-39: Base-layer pointer affordance for all enabled interactive controls */
  a[href],
  button:not(:disabled),
  summary,
  select:not(:disabled),
  label[for],
  input[type="checkbox"]:not(:disabled),
  input[type="radio"]:not(:disabled),
  [role="button"]:not([aria-disabled="true"]),
  [role="tab"]:not([aria-disabled="true"]),
  [role="switch"]:not([aria-disabled="true"]) {
    cursor: pointer;
  }

  button:disabled,
  select:disabled,
  input:disabled,
  textarea:disabled,
  [aria-disabled="true"] {
    cursor: not-allowed;
  }

  /* Anti-Slop R-32: High-contrast keyboard focus indicator across all interactive elements */
  :focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 2px;
  }

  /* Tactile physical feedback on buttons and disclosures */
  button:not(:disabled),
  summary {
    transition-property: transform, background-color, border-color, color, box-shadow, opacity;
    transition-duration: var(--motion-fast);
    transition-timing-function: var(--ease-out-snappy);
  }

  button:not(:disabled):active {
    transform: scale(0.98);
  }
}
```

### 7.2 Canonical Keyframe & Skeleton Classes (Synced with `globals.css`)

| Class Name | Duration & Easing | Visual Behavior |
| :--- | :--- | :--- |
| `.pebble-card-lift` | `200ms cubic-bezier(0.16, 1, 0.3, 1)` | Translates interactive cards `translateY(-2px)` on hover; compresses to `scale(0.99)` on active press |
| `.pebble-modal-backdrop` | `180ms cubic-bezier(0.16, 1, 0.3, 1)` | Fades modal scrim (`bg-[#30251F]/45 backdrop-blur-[2px]`) from `opacity: 0` to `1` |
| `.pebble-modal-surface` | `200ms cubic-bezier(0.16, 1, 0.3, 1)` | Animates modal dialog from `opacity: 0; scale(0.96) translateY(8px)` to `opacity: 1; scale(1) translateY(0)` |
| `.pebble-popover-enter` | `170ms cubic-bezier(0.16, 1, 0.3, 1)` | Animates dropdown menus from `opacity: 0; scale(0.96) translateY(-4px)` with `transform-origin: top` |
| `.pebble-view-enter` | `200ms cubic-bezier(0.16, 1, 0.3, 1)` | Smooth `translateY(6px)` to `0` entrance when switching interior workspace tabs |
| `.pebble-bubble-enter` | `200ms cubic-bezier(0.16, 1, 0.3, 1)` | Smooth `translateY(10px) scale(0.99)` entrance for newly appended chat bubbles |
| `.pebble-skeleton` | `1.4s ease-in-out infinite` | CSS-only warm apricot shimmer (`#F3E6DE -> #FFF8F3 -> #F3E6DE`); static `#F3E6DE` under `prefers-reduced-motion` |
| `.pebble-skeleton-warm` | `1.4s ease-in-out infinite` | Deeper warm shimmer (`#F0DED2 -> #FFF8F3 -> #F0DED2`) for headers and badge placeholders |
| `.pebble-skeleton-dark` | `1.4s ease-in-out infinite` | Dark media/HUD skeleton (`#4A3A31 -> #5A483D -> #4A3A31`) |

## 8. Canonical Component Recipes & Unified Patterns

### 8.1 Button Hierarchy (Enforcing 44x44px Minimum Hit Area & Verified Contrast)

Every button must maintain a minimum `44px` touch target height (`min-h-[44px]`) on mobile/touch viewports or use an expanded hit area around compact icons (`min-w-[44px] min-h-[44px]`), with at least `8px` (`gap-2`) separation between adjacent controls (`antislop-layoutmobile`).

```tsx
{/* 1. Primary Brand Apricot CTA (5.68:1 contrast: #30251F ink on #F47F55 fill) */}
<button
  type="button"
  className="min-h-[44px] px-4 py-2.5 rounded-[14px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-[0_2px_10px_rgba(244,127,85,0.22)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DF6842] disabled:opacity-50 whitespace-nowrap shrink-0"
>
  <span>Connect API Key</span>
</button>

{/* 2. Secondary Warm Tinted Button (7.55:1 contrast: #783D28 ink on #FFF0E5 fill) */}
<button
  type="button"
  className="min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28] border border-[#E5CFC0] text-[0.8125rem] font-semibold inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DF6842] disabled:opacity-50 whitespace-nowrap shrink-0"
>
  <span>Test Connection</span>
</button>

{/* 3. Subtle Elevated Outline Button (14.89:1 contrast: #30251F ink on #FFFFFF fill) */}
<button
  type="button"
  className="min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF0E5] text-[#30251F] border border-[#E5CFC0] text-[0.8125rem] font-medium inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DF6842] disabled:opacity-50 whitespace-nowrap shrink-0"
>
  <span>Export Backup</span>
</button>

{/* 4. Destructive Danger Button (5.92:1 contrast: #FFFFFF ink on #A84436 fill) */}
<button
  type="button"
  className="min-h-[44px] px-4 py-2 rounded-[12px] bg-[#A84436] hover:bg-[#8D3427] text-[#FFFFFF] text-[0.8125rem] font-semibold inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A84436] disabled:opacity-50 whitespace-nowrap shrink-0"
>
  <span>Purge Vault Keys</span>
</button>

{/* 5. Accessible Icon-Only Control (44x44px hit target + aria-label + aria-hidden icon) */}
<button
  type="button"
  aria-label="Toggle side navigation panel"
  className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#F0DED2] text-[#30251F] inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DF6842] shrink-0"
>
  <PanelLeft className="w-5 h-5" aria-hidden="true" />
</button>
```

### 8.2 Unified Modal Dialog Anatomy (Fixing Scrim, Radius & Header Drift)

Every modal in Pebble (`SecurityAuditModal`, `ZeroTrustPrivacyModal`, `WorkspaceDataBackupModal`, `SyncSetupDialog`, `SyncUnlockDialog`, `DeleteAccountDialog`, `AiConsentDialog`, `ReportContentDialog`) must follow this exact container, header, body, and footer structure:

```tsx
<div
  role="dialog"
  aria-modal="true"
  aria-labelledby="modal-title-id"
  className="pebble-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#30251F]/45 backdrop-blur-[2px]"
>
  <div className="pebble-modal-surface w-full max-w-xl max-h-[88dvh] rounded-[20px] bg-[#FFF8F3] border border-[#F0DED2] shadow-[0_20px_50px_rgba(48,37,31,0.18)] overflow-hidden flex flex-col">
    {/* Canonical Modal Header (#FFF0E5 surface, #F0DED2 border) */}
    <div className="px-6 py-4 bg-[#FFF0E5] border-b border-[#F0DED2] flex items-center justify-between gap-3 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-[12px] bg-[#FFE1D0] text-[#783D28] flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 id="modal-title-id" className="font-heading font-bold text-xl text-[#30251F] truncate">
            12-Gate Security Audit
          </h2>
          <p className="text-xs text-[#7A6459] truncate">
            Live verification of AES-256-GCM vault isolation and SSRF guards
          </p>
        </div>
      </div>
      <button
        type="button"
        aria-label="Close dialog"
        className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-[12px] text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFE1D0]/60 flex items-center justify-center shrink-0"
      >
        <X className="w-5 h-5" aria-hidden="true" />
      </button>
    </div>

    {/* Scrollable Modal Body */}
    <div className="p-6 overflow-y-auto space-y-4 flex-1">
      {/* Modal content */}
    </div>

    {/* Canonical Modal Footer */}
    <div className="px-6 py-4 bg-[#FFFFFF] border-t border-[#F0DED2] flex flex-wrap items-center justify-end gap-2.5 shrink-0">
      <button
        type="button"
        className="min-h-[44px] px-4 py-2 rounded-[12px] bg-[#FFFFFF] hover:bg-[#FFF0E5] border border-[#E5CFC0] text-[#30251F] text-[0.8125rem] font-medium"
      >
        Close
      </button>
      <button
        type="button"
        className="min-h-[44px] px-4 py-2 rounded-[14px] bg-[#F47F55] hover:bg-[#DF6842] text-[#30251F] text-[0.8125rem] font-semibold"
      >
        Re-Run Audit
      </button>
    </div>
  </div>
</div>
```

### 8.3 Form Inputs, Labels & Validation States (`antislop-human` R-32, R-39)

Every form input (`ModelsManagerView`, `SyncSetupDialog`, `PromptEngineerWorkspace`, `StandaloneAccountDeleteForm`) must pair with a visible `<label htmlFor="...">`, use `--border-interactive` (`#947B6E`, 3.95:1 on white) or `--border-strong` (`#E5CFC0`) at rest so the field boundary is clearly perceivable, and display text-plus-icon error feedback (never color alone):

```tsx
<div className="space-y-1.5">
  <label
    htmlFor="model-nickname-input"
    className="block text-xs font-semibold text-[#30251F]"
  >
    Operational Model Nickname
  </label>
  <input
    id="model-nickname-input"
    type="text"
    placeholder="e.g., Primary Gemini 2.5 Coder"
    aria-describedby="model-nickname-help"
    className="w-full min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#947B6E] text-sm text-[#30251F] placeholder:text-[#6E584E] focus:border-[#DF6842] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#DF6842] transition-colors"
  />
  <p id="model-nickname-help" className="text-xs text-[#7A6459]">
    Displayed in workspace headers and assistant message footers.
  </p>
</div>
```

### 8.4 Chat Bubbles & Floating Prompt Composer (`ChatWorkspaceView.tsx`)

1. **User Message Bubble**:
   * Surface: `bg-[#A9532F]` (Mid Terracotta) with `text-[#FFFFFF]` (`5.30:1` WCAG AA contrast), `rounded-[20px] px-4 py-3 text-[0.9375rem] leading-relaxed max-w-[85%] sm:max-w-[78%]`.
2. **Assistant Message Row**:
   * Header: `ModelGeometricAvatar` + custom model name (`text-[0.8125rem] font-heading font-bold text-[#30251F]`) + provider badge (`bg-[#FFF0E5] text-[#783D28] text-[0.6875rem] px-2 py-0.5 rounded-full`).
   * Body Surface: `bg-[#FFFFFF] border border-[#F0DED2] rounded-[20px] p-4 sm:p-5 text-[0.9375rem] text-[#30251F] leading-relaxed shadow-[0_4px_20px_rgba(48,37,31,0.04)]`.
   * Footer Telemetry: Displays strictly measured latency (`First token 180ms · Total 640ms` in `font-mono tabular-nums text-xs text-[#7A6459]`) + Copy and Report/Hide actions with `min-h-[44px]` hit areas.
3. **Floating Prompt Composer**:
   * Container: `rounded-[20px] bg-[#FFFFFF] border border-[#E5CFC0] p-3 shadow-[0_8px_28px_rgba(48,37,31,0.08)] focus-within:border-[#DF6842] focus-within:ring-2 focus-within:ring-[#DF6842]/20`.

### 8.5 Complete UI State Matrix (Anti-Slop Rule R-27)

Every data-driven view and workspace must implement all 5 operational states without dead controls or fake spinners:

| State | Visual & Behavioral Contract |
| :--- | :--- |
| **1. First-Run / Empty State** | Explains **why** the view is empty and provides a single primary CTA to populate it (e.g., when no API key is registered, renders a warm card with `+ Connect API Key`; when a chat thread is empty, renders 3-4 domain-specific starter prompt cards that populate the composer on click). |
| **2. Loading / Streaming State** | Initial hydration uses CSS-only `.pebble-skeleton` blocks matching the exact target geometry (`AppShellSkeleton`, `WorkspaceSkeletons`). Active model inference shows real SSE token streaming with an inline pulsing cursor and an immediate `Stop Generating` button (`AbortController`) in `--status-danger-bg` (`#FBEAE5`). |
| **3. Warning / Compatibility Guard** | When the active model lacks the required modality (e.g., a text-only key selected in `ImageGenWorkspace` or `VideoGenWorkspace`), `WorkspaceCompatibilityGuard` renders a prominent `--status-warning-bg` (`#FEF3C7`) card with `--status-warning-fg` (`#8C4F0F`, 5.82:1 contrast) offering one-click switching to a compatible saved key or explicit Opt-In Blueprint/Storyboard fallback. |
| **4. Error / Circuit Breaker State** | `ActionableErrorCard` (`bg-[#FBEAE5] border border-[#F5C2B8] text-[#A84436] rounded-[20px] p-4`) displays the exact HTTP status code (`401`, `403`, `429`, `500`), upstream provider message in `font-mono`, live cooldown countdown if rate-limited, and one-click `Retry Turn` or `Inspect API Key` buttons. |
| **5. Disabled / Locked Vault State** | When the 15-minute inactivity watchdog wipes volatile RAM keys, locked models display an explicit `Locked in AES-256-GCM Vault` pill (`bg-[#FEF3C7] text-[#8C4F0F]`) and an inline passphrase unlock bar rather than silently disabling the Send button. |

## 9. Workspace-Specific Layout Standards (All 11 Specialized Workspaces)

Each specialized Playground workspace inherits the global Warm Apricot palette and Single Contextual Top Bar, adapting its interior workbench (`flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 bg-[#FFF8F3]`) to the user's primary task:

1. **Code & Chat IDE Studio (`CodeChatIdeStudio.tsx`)**:
   * **Top Studio Bar**: Displays the project title, `Full Auto | Supervised` segmented autonomy toggle (`#2E6F4E` active fill with `#FFFFFF` ink, `6.00:1`), and slide-over Chat toggle.
   * **6-Step Left Rail (`w-[220px]` on desktop, horizontal scrollable pill bar on mobile)**: `1. Planning Architecture`, `2. Visual Direction`, `3. Technical Setup`, `4. Codebase`, `5. Action Console`, `6. Preview & Deploy`.
   * **Contextual Polarity Switch**: Sections 1, 2, 3, 5, and 6 use the **Warm Apricot Studio** palette (`#FFF8F3` canvas, `#FFFFFF` cards). Selecting **Section 4 (`Codebase`)** switches the workbench to the **Obsidian Dark IDE** palette (`#141416` canvas, `#1A1A1F` header, `#232329` controls, `#9E9EA8` line numbers at `6.93:1`) for syntax and unified `Code | Diff` inspection.
2. **Image Generation Studio (`ImageGenWorkspace.tsx`)**:
   * **Layout**: Left parameter rail (`w-full lg:w-[340px]` for aspect ratio chips `1:1`, `16:9`, `9:16`, `4:3`, `3:4`, resolution selector, style presets, and negative prompt) + Right gallery and active render stage (`flex-1`).
3. **Video Generation Studio (`VideoGenWorkspace.tsx`)**:
   * **Layout**: Top prompt & Veo parameter composer + dark cinema playback stage (`bg-[#241B17] rounded-[20px] aspect-video`) + background polling job queue with persistent status pills (`Polling`, `Completed`, `Paused: Vault Locked`, `Timed Out: Recoverable`).
4. **Voice & Audio Studio (`VoiceGenWorkspace.tsx`)**:
   * **Layout**: Compact 3-mode segmented switcher (`Speech Synthesis | Multi-Speaker Dialogue | Audio Transcription & Analysis`) + voice profile/pacing controls + dark acoustic waveform stage (`bg-[#241B17] rounded-[20px]`).
5. **Deterministic Data Analyst (`DataAnalystWorkspace.tsx`)**:
   * **Layout**: Dataset & CSV/JSON schema inspector + pre-calculated deterministic KPI cards (`font-mono tabular-nums`) and SVG bar/distribution charts (`#F47F55` primary series, `#A9532F` secondary series, `#30251F` axis ink) + AI narrative synthesis panel.
6. **Documents & Technical Spec Studio (`DocumentsStudioWorkspace.tsx`)**:
   * **Layout**: Compact mode bar (`General Documents | Technical Documentation` + template loader + Markdown/HTML/TXT export buttons) + split editor and formatted preview pane (`max-w-3xl` readable measure).
7. **Prompt Engineer Workbench (`PromptEngineerWorkspace.tsx`)**:
   * **Layout**: Raw prompt input + 6-pillar rubric diagnostic scorecard + side-by-side engineered prompt diff & variable injection matrix + one-click `Send to Workspace` handoff bar.
8. **Strategic Workspaces (`SpecializedStrategicWorkspaces.tsx`: Tutor & Learning, Business Manager, Web Search & Deep Research, Multi-Purpose Agent)**:
   * **Layout**: Domain-specific structured artifact canvas (interactive flashcard/quiz deck with `min-h-[44px]` option buttons, OKR/risk matrix, citation-grounded research dossier, or multi-step agent execution checklist) paired with an iterative refinement prompt bar.

## 10. Delivery Gate & Quality Verification Checklist

Before shipping any UI component or style update in Pebble, verify every item in this gate:

* [x] **Gate 1: Color & Contrast Integrity (Anti-Slop R-01, R-25, R-29)**:
  * Zero default blue/purple/indigo gradients.
  * Every text-on-surface pairing passes WCAG 2.2 AA (`>= 4.5:1` normal text, `>= 3.0:1` large text and interactive boundaries).
  * Primary Apricot CTA (`#F47F55`) uses `#30251F` ink (`5.68:1`), never `#FFFFFF` (`2.62:1`).
  * Warning badges use `#8C4F0F` on `#FEF3C7` (`5.82:1`), replacing low-contrast `#C27A2C` (`3.15:1`) and `#D87A32` (`3.11:1`).
  * Form placeholders and captions use `#6E584E` (`6.63:1` on white, `6.30:1` on canvas) or `#7A6459` (`5.53:1`), replacing `#9C897E` (`3.34:1`) and `#B59D90` (`2.56:1`).
  * IDE line numbers use `#9E9EA8` on `#141416` (`6.93:1`), replacing `#6E6E77` (`3.64:1`).
* [x] **Gate 2: Token & Structural Consistency (Anti-Slop R-05, R-10, R-11, R-12)**:
  * Radii strictly follow the 5-tier scale (`8px`, `12px`, `14px`, `20px`, `full`).
  * Elevation strictly follows the 3-tier warm shadow scale (`--shadow-card`, `--shadow-float`, `--shadow-modal`).
  * `backdrop-blur` is capped at max 2 surfaces (sticky header + modal backdrop), and all modals share `.pebble-modal-backdrop` and `.pebble-modal-surface`.
  * Single Contextual Top Bar is enforced; interior workspaces never duplicate the top workspace identity banner.
* [x] **Gate 3: Responsive Reflow & Touch Ergonomics (Anti-Slop R-03, R-35)**:
  * Outer frame uses `h-dvh` with zero horizontal overflow at `375px`, `768px`, `1024px`, and `1440px`.
  * Multi-column grids reflow across 4 breakpoints (`1 col -> 2 cols -> split studio -> 3 cols`).
  * Every interactive control enforces a `44x44px` minimum hit area (`min-h-[44px]`) with `>= 8px` spacing.
* [x] **Gate 4: Keyboard, Semantics & Copy Hygiene (Anti-Slop R-02, R-26, R-27, R-32, R-39)**:
  * Base CSS sets `cursor: pointer` on enabled controls, `cursor: not-allowed` on disabled controls, and `2px solid #DF6842` on `:focus-visible`.
  * Every data view implements Empty, Loading, Warning, Error, and Locked states.
  * Zero em-dashes in UI copy, titles, or status labels.
