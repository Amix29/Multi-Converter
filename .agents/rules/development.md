# Standalone Development

Multi-Converter owns its desktop application, marketing site and runtime assets.

- Use desktop Svelte 5/TypeScript/Vite/Tauri 2/Rust with Tailwind 4 and
  shadcn-svelte/Bits UI.
  Preserve the existing static Next.js
  site and the exact Node/npm versions declared in the repository. Record
  public architectural or dependency decisions in `docs/DECISIONS.md`.
  Keep internal deliberations local. Moving the repository does not authorize
  a framework or package-manager migration.
- Keep desktop, `site/` and branding work separate. Follow the
  [public and local-only file rules](../../AGENTS.md#public-repository-and-local-only-files)
  before creating files. Always ask the maintainer when public inclusion is uncertain.
- For new visual work, use the maintainer-approved identity in
  `src/styles/theme/tokens.css`: warm graph paper, dense sans-serif
  titles, rounded cards and offset shadows; light anchor `#c86a34`, dark anchor
  `#4d8445`. The desktop imports this token source through
  `src/styles/design-system.css`; keep its compatibility aliases theme-aware.
  Treat the old vendor palette as historical, not the active design reference.
  Preserve keyboard access, visible focus, accessible
  labels, reduced motion and narrow-window behavior when changing the UI.
  Target WCAG 2.2 AA, coherent SVG icons and layouts checked at 375, 768, 1024
  and 1440 pixels. Use measurements before adding caches or performance layers.
- Use a dedicated worktree and a `codex/` branch for substantial changes.
  Preserve dirty trees and untracked files. Integrate verified unreleased work
  locally on `codex/test`; keep `main` stable. Push and publication require
  explicit authorization.
- Give each module one responsibility. Aim for 300 logical lines; extract the
  touched responsibility before exceeding the enforced 500-line source budget.
  Keep generated/vendor code isolated and reuse the existing domain boundaries.
- Apply `docs/SECURITY.md` and the product constraints: local/private processing,
  bounded untrusted input, validated IPC/filesystem boundaries and no secrets
  in source or generated evidence.
- Run checks appropriate to the changed behavior and distinguish static,
  browser, native-host, installed-package and published-release evidence.
- Update public documentation alongside material changes. Keep new recovery
  notes and workspace paths in a local-only ledger. Finish with
  `git diff --check` and report only checks actually executed.
