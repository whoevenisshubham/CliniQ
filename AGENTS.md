# CLINIQ+ V2 — Agent Operating Instructions

Read these project blueprints in `docs/project/` **before** making edits or planning implementation:
1. [docs/project/00_MASTER_PROJECT_PLAN.md](docs/project/00_MASTER_PROJECT_PLAN.md) — product vision, scope, exclusions, and architectural invariants.
2. [docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md](docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md) — current milestone status, blockers, and feature traceability.
3. [docs/project/05_EXECUTION_ROADMAP_AND_GOAL_PROMPTS.md](docs/project/05_EXECUTION_ROADMAP_AND_GOAL_PROMPTS.md) — exact scope, files, forbidden changes, and acceptance gates for M1–M5.
4. Consult the relevant LLD (`01_HLD_*`, `02_LLD_*`, `03_LLD_*`, `04_LLD_*`) strictly for the subsystem you are editing.

## Non-Negotiable Rules
- **Canonical destination:** `whoevenisshubham/CliniQ` (`codex/v2-containment`). Never modify `main`, push to production, or deploy without explicit owner authorization.
- **Preserve CliniQ+ UI breadth & depth:** Never replace rich original CliniQ+ role screens (`DoctorDashboardClient`, `ActiveConsultationClient`, `PatientsClient`, `EMRRecordsClient`, `BillingClient`, `SafetyAlertsClient`, `ReceptionistDashboardClient`, `Patient*Client`, `Admin*Client`, `ResearchDashboardClient`) with minimalist stubs like `RoleHome`.
- **MediFlow is reference-only:** Port proven STT/EMR/ICD/allergy domain logic (`extractDeltaPrompt`, `merge`, `normalizeMedications`, `allergyMedicationCheck`, `nihSearch`) onto Supabase PostgreSQL—never introduce MongoDB or extra infrastructure.
- **Database invariants:** Never modify historical migrations (`001`..`202610290005`). Preserve `private.validate_clinical_snapshot` (exact 8 keys on `clinical_drafts.snapshot`) and `approved_immutable` (`BEFORE UPDATE OR DELETE` on `emr_versions`—use `BEFORE INSERT` triggers/columns, never post-insert updates). Always map `auth.uid()` via `public.users.auth_user_id` (`resolvePrincipal()`).
- **Token & test discipline:** Do not repeat full-repository audits or run full Vitest unit/integration suites on unrelated changes. Verify each milestone with `npm run typecheck`, `npm run build`, and targeted checks on changed flows.
- **Preserve existing docs & untracked files:** Keep `docs/architecture/` and `docs/*.md` intact unless explicitly updating a milestone document.
