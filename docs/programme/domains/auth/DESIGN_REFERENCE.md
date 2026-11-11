# BCAMS Desktop Design System & Reference Guide

This document defines the authoritative design system standards for BCAMS Desktop (Electron + React + Tailwind CSS), established at baseline commit `27f5c72`. All authentication screens, admin consoles, and dialogs must strictly comply with these rules.

---

## 1. Core Visual Principles

1. **Light / White Default Theme**: BCAMS Desktop is strictly a light-themed application (`bg-background` / `#FFFFFF` and `bg-[#FAFBFC]`). Dark-mode classes (`dark:`, `bg-slate-950`, `bg-slate-900`, `bg-black`, `bg-gray-900`) are strictly forbidden except for:
   - The established left-side branding showcase panel on `login.tsx` (`bg-[#0F172A]`).
   - Standard modal backdrop overlays (`bg-black/60` or `bg-black/50` with `backdrop-blur-sm`).
2. **Semantic Token Usage**: Never use hardcoded arbitrary hex values (e.g. `bg-[#123456]`) or raw Tailwind color shades that bypass design tokens. Always utilize semantic tokens (`bg-primary`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-card`).
3. **Typography & Readability**: Primary font family is `Poppins` / system sans-serif. Monospace typography (`font-mono`) is reserved for identifiers, codes, timestamps, and cryptographic hashes.

---

## 2. Design Tokens & Tailwind Configuration

### 2.1 Color Tokens
| Token | Class | Value | Usage |
|---|---|---|---|
| **Primary** | `bg-primary`, `text-primary` | `#069162` | Brand emerald green; primary action buttons, focused states |
| **Primary Foreground** | `text-primary-foreground` | `#FFFFFF` | Text on primary buttons |
| **Primary 50** | `bg-primary-50`, `text-primary-700` | `#E8FAF2` | Primary alert backgrounds, active highlight tags |
| **Background** | `bg-background` | `#FFFFFF` | Core window/page background for workstation & admin consoles |
| **Auth Background** | `bg-[#FAFBFC]` | `#FAFBFC` | Auth workflow full-viewport background (precedent at `27f5c72`) |
| **Foreground** | `text-foreground` | `#0A0A0A` | High-contrast body text and headings |
| **Card** | `bg-card`, `text-card-foreground` | `#FFFFFF` | Elevated surfaces, cards, dialog bodies |
| **Muted** | `bg-muted`, `text-muted-foreground` | `#F5F5F5`, `#737373` | Secondary text, placeholder text, table borders |
| **Border / Input** | `border-border`, `border-input` | `#E5E5E5` | Structural dividers, form input borders |
| **Destructive** | `bg-destructive`, `text-destructive` | `#E81E24` | Error banners, critical destructive actions |
| **Success** | `bg-success`, `text-success` | `#02CE13` | Verified status, success badges, checkmarks |
| **Warning** | `bg-warning`, `text-warning` | `#F59E0B` | Batch limits, rate warnings, pending states |
| **Focus Ring** | `ring-ring` | `#334155` | Neutral dark-grey focus ring outline |

### 2.2 Typography Scale
- `text-page-title`: `1.5rem` (24px), font-weight 600, line-height 2rem.
- `text-section-heading`: `1.125rem` (18px), font-weight 600, line-height 1.75rem.
- `text-card-heading`: `0.9375rem` (15px), font-weight 600, line-height 1.5rem.
- `text-body`: `0.875rem` (14px), font-weight 400, line-height 1.375rem.
- `text-label`: `0.8125rem` (13px), font-weight 500, line-height 1.25rem.
- `text-helper`: `0.75rem` (12px), font-weight 400, line-height 1rem.

### 2.3 Radii & Elevation
- Radii: `rounded-md` (`0.375rem`), `rounded-lg` (`0.5rem`), `rounded-xl` (`0.75rem`), `rounded-2xl` (`1rem`).
- Shadows:
  - `shadow-card`: `0 1px 3px 0 rgb(0 0 0 / 0.04)`
  - `shadow-modal`: `0 20px 25px -5px rgb(0 0 0 / 0.1)`

---

## 3. Component Primitives (`src/components/ui/`)

### 3.1 Card (`card.tsx`)
```tsx
<Card className="border border-border bg-card shadow-xs rounded-xl overflow-hidden">
  <CardHeader className="p-6">
    <CardTitle className="text-lg font-bold text-foreground">Card Title</CardTitle>
    <CardDescription className="text-xs text-muted-foreground">Subtitle and context</CardDescription>
  </CardHeader>
  <CardContent className="p-6 pt-0 space-y-4">
    {/* Body content */}
  </CardContent>
</Card>
```

### 3.2 Button (`button.tsx`)
- Primary Action: `<Button className="bg-primary text-white hover:bg-primary/90">Action</Button>`
- Secondary / Cancel: `<Button variant="outline">Cancel</Button>`
- Destructive: `<Button variant="destructive">Revoke / Delete</Button>`
- Subtle Link: `<Button variant="ghost" size="sm">View</Button>`

### 3.3 Form Inputs (`input.tsx`)
- Standard text input: `<Input className="h-10 text-sm" />` (auth forms) or `h-9 text-xs` (admin forms).
- Code input: `<Input className="h-10 text-sm font-mono tracking-wider text-center font-bold" />`.

### 3.4 Modal Dialogs (`dialog.tsx`)
- Background: `bg-background`, border: `border border-border`, text: `text-foreground`.
- Header: `DialogHeader`, `DialogTitle` (`text-lg font-bold text-foreground`), `DialogDescription` (`text-xs text-muted-foreground`).
- Footer: `DialogFooter` with right-aligned `variant="outline"` Cancel and `default` Confirm buttons.

---

## 4. Canonical Page Layout Patterns

### 4.1 Authentication Page Pattern (`src/pages/auth/`)
Used by `login.tsx`, `activate.tsx`, and `redeem.tsx`:
- Root viewport: `<div className="min-h-screen bg-[#FAFBFC] flex items-center justify-center p-4 sm:p-6 select-none">`
- Inner container: `<div className="w-full max-w-lg space-y-6">`
- Breadcrumb / Back Link:
  ```tsx
  <Link to="/login" className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 font-medium">
    <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
  </Link>
  ```
- Form Surface: Clean white `<Card className="border shadow-lg rounded-xl overflow-hidden bg-card">` with standard padding.
- Alerts: `<div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg border border-destructive/20">`

### 4.2 Admin Management Console Pattern (`src/pages/admin/`)
Used by `accounts.tsx`, `devices.tsx`, and `access-codes.tsx`:
- Root container: `<div className="flex flex-col min-h-full">`
- Header: `<Header title="..." subtitle="..." actions={...} />`
- Body container: `<div className="flex-1 p-6 space-y-6 max-w-7xl">`
- Toolbar: Search input (`Search` icon, `pl-9 h-9 text-xs`), select filters, action buttons (`variant="outline"`, `default`).
- Table Container:
  ```tsx
  <div className="bg-white border border-border rounded-xl shadow-xs overflow-hidden">
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 border-b border-border text-muted-foreground font-medium">
          <tr><th className="py-3 px-4">...</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          <tr className="hover:bg-muted/50 transition-colors"><td className="py-3 px-4">...</td></tr>
        </tbody>
      </table>
    </div>
  </div>
  ```

---

## 5. Printable Credential Standards

For single-slip and bulk-roster printable views:
- Must use `@media print` utilities: `print:block`, `print:hidden`, `print:bg-white`, `print:text-black`, `print:border-black`.
- Zero dark background or white text in print mode.
- Access codes rendered in clear, monospaced font with high contrast: `font-mono text-2xl font-bold p-2 border bg-gray-50 text-black`.
- Instructions and security notices printed crisply below the table or slip.

---

## 6. Prohibited Anti-Patterns

1. **NO Dark Surfacing**: Do not use `bg-slate-900`, `bg-slate-950`, `bg-gray-900`, `bg-black`, or `dark:` modifiers on page or card surfaces.
2. **NO Hardcoded Hex Values**: Do not write arbitrary hex classes (e.g. `bg-[#0f172a]` except in the approved login brand panel; no `border-[#...]` or `text-[#...]`).
3. **NO Inconsistent Spacing**: Adhere strictly to spacing tokens (`p-6`, `space-y-4`, `h-9` for admin inputs, `h-10` for auth inputs).
