# Roadmap

Unfinished features are not shown in the release; they are recorded here.

## Phase 1: core reporting (complete, development build)

See [DEVELOPMENT_PROGRESS.md](../DEVELOPMENT_PROGRESS.md).

## Phase 2: planning depth

- Gantt timeline view, with milestone dependencies and critical-path warnings
- Financial phasing by month, with planned against actual spend profiles
- Issues register, and a 5×5 risk matrix view with residual-risk movement
- Comparison of any two approved reports, side by side
- Configurable exception rules: custom rules and per-project thresholds
- Import conflict handling across several files at once, and scheduled re-import from a known folder
- Cross-currency reporting with user-entered, dated exchange rates

## Phase 3: distribution and hardening

- PowerPoint and Excel exports of the weekly report
- Company branding on reports (logo, colours)
- Signed Windows installer, update notifications and a documented manual update path
- Full accessibility audit (screen readers, high-contrast themes, 200% scaling)
- Performance testing at the import limits
- Independent security review

## Future capabilities (not scheduled)

- User accounts and roles, with an approval workflow involving more than one person
- Optional encrypted workspace files, with keys held in Windows Credential Manager
- Shared workspaces over a network drive or a hosted database (storage is already behind a small interface)
- Microsoft 365 integration: SharePoint/OneDrive trackers, Teams posting and Outlook distribution
- Integration with accounting or ERP systems for purchase orders and invoices
- macOS build

Any feature that would send data off the computer will require explicit customer opt-in, and will be documented in the customer data note before release.
