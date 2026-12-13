# LifeLedger UI/UX redesign report

Date: 2026-12-13. Scope: presentation layer only. No database schema, migration, RLS policy, Edge Function, authentication flow, environment variable or production setting was changed, and nothing was deployed.

## 1. Design system

| Layer | File | What it holds |
|---|---|---|
| Colour tokens | `lib/settings/theme.tsx` | Light and dark palettes in the dark-emerald/mint identity. Deep charcoal backgrounds in dark mode (`#0d1110`/`#151a18`), emerald sidebar (`#0a231c` dark, `#0f3a2f` light), mint primary actions (`#5fd3a8` dark, `#12715a` light). New tokens: `sidebarBorder`, `sidebarText`, `sidebarTextMuted`, `sidebarActive`, `sidebarActiveText`, `info`, `infoSoft`. |
| Spacing, radius, type, layout | `lib/ui/tokens.ts` | 4-point spacing scale; radii 8/10/14/18; a 7-step type scale (display to overline); breakpoints (tablet 700, sidebar 1050); content widths (1240 page, 760 form); `elevation()` soft shadows; `webTransition` for hover/press on web. |
| Status vocabulary | `lib/ui/status.ts` | One shared label, tone and icon for each document type, OCR state, extraction state and warranty status, plus `daysRemainingLabel` and `greetingFor`. |
| Navigation model | `lib/navigation/model.ts` | Grouped destinations (Workspace, Coverage, Account), their icons, the mobile tab set, and `activeNavKey(pathname)` for the active indicator. All existing routes; none added or renamed. |
| Components | `src/components/ui.tsx` | Reusable primitives (section 3). |

The theme tests enforce WCAG contrast for every text/background pair, including the new sidebar and info tokens. They also forbid hard-coded colours, bare `<Text>` and unthemed placeholders in `src/`.

## 2. Screens redesigned

Every screen under `src/app` now uses the shared components; no screen keeps its own legacy style sheet.

| Area | Screens | Main changes |
|---|---|---|
| Navigation | App shell | Desktop (≥1050 px): grouped icon sidebar with an active indicator and filled icon, Add document button, profile block (photo/initials, name, email), sign out, and collapse to icons (saved in the browser). Below 1050 px and on Android/iOS: bottom tab bar (Home, Documents, centre Add, Warranties, More) with safe-area inset. More opens a sheet with every destination, the unread badge and sign out. Notification-tap handling, push-token refresh and the unread count are unchanged. |
| Overview | `(app)/index` | Time-of-day greeting with date; notification bell with badge; Add document / Add product actions; search box that opens Unified Search with the query; stat cards (documents, products, active warranties, expiring soon, and storage only when `getAccountStats()` returns real totals); new-user onboarding with three steps; recent documents with category chips and OCR/extraction badges; warranty overview; processing activity; purchase analytics; recent invoices/purchases; quick actions. Skeleton loading, error with retry, and an inline refresh-failure notice. |
| Search | `(app)/search` | Shared search field, category chips with counts, collapsible filter card, sort chips, grouped result cards with type icons, skeleton loading, error/empty states with actions. Accepts an optional `?q=`. |
| Documents | `documents`, `new-document`, `document/[id]`, `document/[id]/extraction-review` | Document cards with type tile, file kind and status badges; type chips with counts (optional `?type=`). The editor has Gallery / Camera / PDF picker tiles, a preview of the chosen image or PDF with a Replace action, upload-stage progress ("Reading the file…", "Uploading to your private storage…"), grouped form cards and inline error notices. Detail has a title header with badges, Edit/Delete, a preview card with "Open original", detail rows, and OCR and extraction cards with progress bars, retry buttons and error notices. Deletion uses a themed confirmation dialog. Extraction review uses a two-column field grid with Found/Check/Not found badges, warning-tinted inputs for low-confidence values, and source evidence under each field. |
| Coverage | `coverage`, `products`, `product/[id]`, `product/[id]/edit`, `new-product`, `warranties`, `warranty/[id]`, `warranty/[id]/edit`, `new-warranty` | Stat cards for coverage; products and warranties lists with status badges and days left; collapsible product filters. Product detail shows the photo or a placeholder, detail rows, a tappable linked invoice, and a warranty list with status. Warranty detail has a tinted status banner (active / expiring soon / expired / unknown) and tappable product and document links. The editors use sectioned cards, radio chips for product, type, unit and linked documents, a highlighted calculated-expiry line, and hints when nothing is available to link. |
| Account | `notifications`, `notification-preferences`, `profile`, `account-settings`, `delete-account`, `settings` | Notifications list with read/unread state, time and channel badges. Preferences use switch rows and chip groups. Profile and settings sections have icons; settings uses a two-column layout on desktop. Delete-account shows a danger notice, consequence list, checkbox and typed confirmation, then the themed dialog. |
| Authentication | `(auth)/sign-in`, `auth/callback`, `update-password`, root loading | Shared `AuthScreen`: an emerald brand panel beside the form on wide screens, a single card on phones. Sign in / Create account switch, a dedicated "Reset your password" view, Continue with Google, error notices, and a branded loading screen. Auth calls are unchanged. |

## 3. Components created or changed

`src/components/ui.tsx` (new):

- **Typography:** `AppText`, `PageHeader`
- **Buttons:** `Button` (primary, secondary, ghost, danger, dangerGhost, with busy and disabled states), `IconButton`, `LinkButton`, `BackButton`
- **Surfaces:** `Card`, `Section`, `Grid`, `Divider`
- **Data display:** `StatCard`, `ListRow`, `DetailRow`, `Badge`, `StatusBadge`, `Chip`, `ChipRow`
- **Inputs:** `Field`, `SearchField`, `ToggleRow`
- **Feedback:** `Notice`, `StateView` (loading / empty / error), `SkeletonList`, `ProgressBar`
- **Dialogs:** `DialogProvider`, `useConfirm`, `ConfirmDialog`
- **Page containers:** `Screen` and `ScrollScreen` (both own the top safe area), `AuthScreen`
- **Brand:** `BrandMark`, `Icon` (Ionicons)

Changed components:

- `src/components/settings-ui.tsx` keeps its API; its parts now wrap the kit.
- `src/components/responsive-app-shell.tsx` was rewritten (see the Navigation row in section 2).
- `src/components/document-editor.tsx`, `product-editor.tsx` and `warranty-editor.tsx` were restyled; their validation and save logic is unchanged.

## 4. Behaviour preserved

The following are unchanged; only presentation moved to the shared components:

- Data loading, validation and Supabase service calls
- Private storage and signed URLs
- On-device OCR and deterministic extraction (including the confirm guard for unnamed products)
- Warranty expiry calculation, notification registration and regional formatting (including INR and the user's date and time-zone preferences)
- Google OAuth and password recovery

Small additions:

- `?q=` on search and `?type=` on documents, used by the Overview links.
- Destructive confirmations use a themed in-app dialog; the platform dialog is the fallback outside the app shell.
- Linked documents and products on detail screens are now tappable.
- Document amounts are no longer shown on the documents list, because the list has no confirmed currency to label them with. The old list did not show them either.

## 5. Files changed

New:

- `src/components/ui.tsx`
- `lib/ui/tokens.ts`
- `lib/ui/status.ts`
- `lib/ui/__tests__/status.test.ts`
- `lib/navigation/model.ts`
- `lib/navigation/__tests__/model.test.ts`
- `docs/ui-redesign-report.md`

Modified:

- Theme: `lib/settings/theme.tsx`, `lib/settings/__tests__/theme.test.ts`
- Layout test: `lib/platform/__tests__/screen-layout.test.ts`, which now accepts `Screen`, `ScrollScreen` and `AuthScreen` and asserts that they own the top safe area.
- Components: `src/components/responsive-app-shell.tsx`, `settings-ui.tsx`, `document-editor.tsx`, `product-editor.tsx`, `warranty-editor.tsx`
- Root routes: `src/app/_layout.tsx`, `src/app/(auth)/sign-in.tsx`, `src/app/auth/callback.tsx`
- Every screen under `src/app/(app)/` except the two route wrappers: `index`, `search`, `documents`, `new-document`, `document/[id]`, `document/[id]/extraction-review`, `coverage`, `products`, `product/[id]`, `product/[id]/edit`, `warranties`, `warranty/[id]`, `warranty/[id]/edit`, `notifications`, `notification-preferences`, `profile`, `account-settings`, `delete-account`, `settings`, `update-password`
- Packages: `package.json`, `package-lock.json`

`new-product.tsx` and `new-warranty.tsx` were not edited; they render the restyled editors.

## 6. Dependencies

- **Added:** `@expo/vector-icons` ^15.0.2, installed with `npx expo install` for SDK 58 compatibility. It is the standard Expo icon set, works on Android, iOS and web, and needs no API key.
- **Removed:** none.

## 7. Commands and actual results (2026-12-13, Windows)

| Command | Result |
|---|---|
| `npm test` (Jest) | 31 suites, 375 tests, all passed. |
| `npm run typecheck` (`tsc --noEmit`) | 0 errors. |
| `npm run lint` | Clean. The first run found 2 `react-hooks/set-state-in-effect` errors and 2 unused-variable warnings from this work; all four were fixed and the re-run was clean. |
| `npm run export:web` | Succeeded and wrote `dist/` with every route. The Ionicons font is bundled. The regenerated `dist/` has no `process-document-ocr` references, which clears blocker B7 of the OCR readiness audit for `dist/`. |
| `npm run web` (dev server, port 8099, about 2 minutes) | Metro started; the page returned HTTP 200 and the 4 MB dev bundle built with 839 modules and no errors. One warning came from existing notification code: `[expo-notifications] Listening to push token changes is not yet fully supported on web`. The server was then stopped. |

These checks confirm compilation, bundling, lint and unit tests only. The pages were not opened in a browser and nothing was run on an Android or iOS device or emulator.

## 8. Known limitations

- **No visual QA:** layouts were built against breakpoints, not checked on screen. Spacing, wrapping and dark/light appearance still need a visual pass.
- **Upload progress is staged, not a percentage.** The existing upload service exposes no byte progress, so the bar is indeterminate with honest stage labels.
- **Sidebar collapse is saved on web only.** On native it resets each launch; the sidebar shows on any platform at ≥1050 px wide (for example tablets in landscape).
- **Static web export:** if the sidebar is saved as collapsed, the server-rendered HTML shows it expanded until hydration, which can cause a brief flicker.
- **Update-password screen:** it sits in the signed-in group (unchanged), so the shell's navigation shows around the auth card.
- **Dashboard storage card:** it appears only when `get_my_storage_usage` (or the equivalent behind `getAccountStats`) returns data. Until the pending migrations (approvals A1/A2) are applied, it may be hidden.
- **Pre-existing `npm audit` findings:** 22 moderate, not addressed here.

## 9. Remaining development tasks

1. Run the manual test checklist below on desktop web, mobile web, and Android and iOS development builds.
2. Optionally add React Native Testing Library render tests for the shell and kit components. They are not installed today; installing them would be a new dev dependency.
3. Optionally persist the native sidebar collapse with `expo-secure-store` or AsyncStorage.
4. Before deploying anything: complete migration approvals A1/A2 and the Edge Function deployment steps in `docs/production-runbook.md`.

## 10. Manual testing checklist

Navigation and layout:

- [ ] Desktop web ≥1050 px: sidebar groups, active highlight on every route (including detail and edit routes), collapse/expand, profile block opens Profile, Add document, sign out.
- [ ] Web 700–1049 px and phone widths around 360 px: bottom tab bar, centre Add, More sheet (every destination, unread badge, sign out, closes on navigation). Check for horizontal overflow on every screen.

Overview:

- [ ] Brand-new account: onboarding state, zero counts, no storage card unless real data exists.
- [ ] Populated account: stat cards link to filtered lists; the search box opens Unified Search with the query; category chips filter recent documents.

Documents:

- [ ] Gallery, camera and PDF pickers on Android, iOS and web.
- [ ] Preview and Replace; validation errors; upload stages; private preview and "Open original".
- [ ] OCR start, progress and retry (Tesseract/PDF.js on web; ML Kit on device).
- [ ] Extraction, review (Found/Check badges, evidence), confirm and cancel.
- [ ] Delete via the themed dialog.

Products and warranties:

- [ ] Create, edit and delete products and warranties.
- [ ] Duration-based vs manual expiry and the calculated-expiry display.
- [ ] Linked-document chips; status banner colours for active, expiring soon, expired and unknown; tappable links.

Notifications, profile and settings:

- [ ] Mark one or all as read; push enable/unregister; preferences save.
- [ ] Avatar change/remove; email and password change; sign out other devices.
- [ ] Theme switch (light, dark, system); currency, date-format and time-zone changes reflected on Overview and in lists (INR formatting).
- [ ] Delete-account flow, up to the final dialog (use a test account).

Authentication:

- [ ] Email sign-in and sign-up, Google OAuth (web and device), forgot password, reset link opening Set a new password, and a bad or expired callback link showing the error card.

Accessibility:

- [ ] Screen reader labels on tabs, sidebar items, icon buttons and switches.
- [ ] Contrast in both themes.
- [ ] Touch targets at least 44 px on phones.
