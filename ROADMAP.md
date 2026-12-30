# Personal tracking roadmap

The private development branch is `feature/streaming-tracking`. Start at
[architecture](docs/tracking-architecture.md) and [provider feasibility](docs/streaming-provider-research.md).
Use [the fork](https://github.com/diogomrpr/seerrng) for future publication only after review.
The upstream remote is fetch-only. Keep small topic commits and review database and OpenAPI conflicts on every upstream update.

## Baseline verified on 30 December 2026

- Forked snapetech-org/seerrng at `45aaed9e2` (3.72.81). No new changes published.
- macOS ARM64, isolated Node 24.24.0 and pnpm 10.24.0. Frozen install and untouched production build passed, including Lumen, Next.js and the server.
- 206 original SQLite migrations. Setup and status responded on 127.0.0.1 port 15055, TMDB application authentication succeeded. No existing server configuration or media credentials imported.
- Docker daemon unavailable. Use the existing multi-platform Dockerfile and persistent config mount for future container validation.

## First milestone in progress

- Native, per-user state and history with episode progress, next up and Continue Watching.
- Read-only Plex import with manual and opt-in polling. Verify fixtures separately from a live account.
- TMDB watchlist agenda and regional availability. Test missing data and interrupted metadata reads.
- Free, responsive PWA controls, API docs, rollback and browser checks.

## Follow-on work in order

1. Reconcile full Plex history with confirmed, viewer-specific mappings. Verify free accounts, revocation and retries before optional outbound writes or authenticated webhook triggers. Keep Plex Watchlist imports separate from request automation.
2. Add calendar subscriptions, reminders and verified streaming premieres. Investigate provider-specific schedule changes.
3. Extend the sync interface using verified per-source capabilities. Build a reviewable Netflix file importer first. Test exports separately per language, profile and date format. Do not promise background account sync for commercial services.
4. Integrate viewer-visible library availability with subscription offers. Add explicit opt-in request and approval preferences, season evidence, periodic rechecks and notifications through the existing outbox. Require reliable departure data and never act on unknown availability.
5. Test installed iPhone PWA and Web Push over HTTPS, refine gestures and accessibility. Evaluate an API-based SwiftUI client after contracts stabilize.
6. Pilot opt-in Home Assistant events from one explicitly paired Apple TV user. Require revocable, narrowly scoped tokens. No changes to the household installation during development.
