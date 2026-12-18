/**
 * Authoritative typed migration-probe manifest covering all 22 forward migrations
 * beyond docs/rollout/accepted-schema.json (orders 1..22 in docs/rollout/generated-rollout-plan.json).
 *
 * Each entry enumerates material schema, overload, constraint, index, trigger, policy,
 * privilege, extension, semantic, and aggregate seed invariants verified from the actual SQL files.
 */

/**
 * @typedef {Object} ColumnProbe
 * @property {string} schema
 * @property {string} table
 * @property {string} column
 * @property {string} [dataType]
 * @property {boolean} [notNull]
 */

/**
 * @typedef {Object} ConstraintProbe
 * @property {string} schema
 * @property {string} table
 * @property {string} name
 * @property {'c'|'f'|'u'|'p'} [type]
 * @property {boolean} [mustBeValid]
 * @property {string[]} [defIncludes]
 * @property {string[]} [defExcludes]
 * @property {'r'|'c'|'a'|'n'|'d'} [onDelete]
 * @property {string[]} [supersededByConstraints]
 */

/**
 * @typedef {Object} IndexProbe
 * @property {string} schema
 * @property {string} table
 * @property {string} name
 * @property {boolean} [unique]
 * @property {boolean} [mustBeValid]
 * @property {string[]} [defIncludes]
 * @property {string[]} [supersededByIndexes]
 */

/**
 * @typedef {Object} FunctionProbe
 * @property {string} schema
 * @property {string} name
 * @property {string} identityArgs
 * @property {string[][]} [acceptedIdentityArgs]
 * @property {boolean} [securityDefiner]
 * @property {boolean} [requireSearchPath]
 * @property {string[]} [allowedExecuteRoles]
 * @property {string[]} [forbiddenExecuteRoles]
 * @property {string[]} [semanticFlags]
 * @property {string} [note]
 */

/**
 * @typedef {Object} TriggerProbe
 * @property {string} schema
 * @property {string} table
 * @property {string} name
 * @property {string} functionSchema
 * @property {string} functionName
 * @property {'BEFORE'|'AFTER'} [timing]
 * @property {string[]} [events]
 */

/**
 * @typedef {Object} PolicyProbe
 * @property {string} schema
 * @property {string} table
 * @property {string} name
 * @property {'SELECT'|'INSERT'|'UPDATE'|'DELETE'|'ALL'} [cmd]
 * @property {string[]} [roles]
 * @property {string[]} [qualIncludes]
 * @property {string[]} [qualExcludes]
 * @property {boolean} [requireRls]
 */

/**
 * @typedef {Object} TableProbe
 * @property {string} schema
 * @property {string} table
 * @property {boolean} [requireRls]
 * @property {boolean} [requireForceRls]
 * @property {string[]} [exactRoles]
 * @property {string[]} [forbiddenRoles]
 * @property {Record<string, string[]>} [exactPrivilegesByRole]
 */

/**
 * @typedef {Object} MigrationProbe
 * @property {number} order
 * @property {string} file
 * @property {string} version
 * @property {string} summary
 * @property {TableProbe[]} [tables]
 * @property {ColumnProbe[]} [columns]
 * @property {ConstraintProbe[]} [constraints]
 * @property {IndexProbe[]} [indexes]
 * @property {{ schema: string; name: string }[]} [absentIndexes]
 * @property {TriggerProbe[]} [triggers]
 * @property {PolicyProbe[]} [policies]
 * @property {FunctionProbe[]} [functions]
 * @property {{ schema: string; name: string; identityArgs: string }[]} [absentFunctions]
 * @property {string[]} [extensions]
 * @property {boolean} [seedCheck]
 * @property {string[]} [manualOrDashboardChecks]
 */

/** @type {MigrationProbe[]} */
export const FORWARD_MIGRATION_PROBES = [
  {
    order: 1,
    file: "supabase/migrations/202610250001_reviewable_ocr.sql",
    version: "202610250001",
    summary: "OCR job kind, reviewed_ocr columns, bounds, triggers, and RPCs",
    columns: [
      { schema: "public", table: "document_versions", column: "reviewed_ocr", dataType: "jsonb" },
      { schema: "public", table: "upload_operations", column: "reviewed_ocr", dataType: "jsonb" },
      { schema: "public", table: "provider_allowances", column: "ocr_max_input", dataType: "integer" },
      { schema: "public", table: "provider_allowances", column: "ocr_max_output", dataType: "integer" },
      { schema: "public", table: "provider_budgets", column: "ocr_max_input", dataType: "integer" },
      { schema: "public", table: "provider_budgets", column: "ocr_max_output", dataType: "integer" },
    ],
    constraints: [
      { schema: "public", table: "document_jobs", name: "document_jobs_kind_check", type: "c", mustBeValid: true, defIncludes: ["ocr_document"] },
      { schema: "public", table: "document_jobs", name: "jobs_resource_required", type: "c", mustBeValid: true, defIncludes: ["ocr_document"] },
      { schema: "public", table: "provider_budgets", name: "provider_budgets_kind_check", type: "c", mustBeValid: true, defIncludes: ["ocr_document"] },
    ],
    indexes: [
      { schema: "public", table: "document_jobs", name: "document_local_job_once", unique: true, mustBeValid: true, defIncludes: ["ingest_document", "purge_document"] },
      { schema: "public", table: "document_jobs", name: "ocr_source_once", unique: true, mustBeValid: true, defIncludes: ["ocr_document"] },
    ],
    triggers: [
      { schema: "public", table: "document_jobs", name: "ocr_thread_family", functionSchema: "private", functionName: "ocr_thread_family", timing: "BEFORE", events: ["INSERT"] },
      { schema: "public", table: "document_versions", name: "reviewed_ocr_provenance", functionSchema: "private", functionName: "ocr_version_provenance", timing: "BEFORE", events: ["INSERT"] },
      { schema: "public", table: "provider_attempts", name: "ocr_attempt_bound", functionSchema: "private", functionName: "ocr_attempt_bound", timing: "BEFORE", events: ["INSERT"] },
    ],
    functions: [
      { schema: "private", name: "invalidate_document", identityArgs: "p_document uuid", securityDefiner: true, requireSearchPath: true },
      { schema: "private", name: "owns_ai_thread", identityArgs: "t uuid", securityDefiner: true, requireSearchPath: true },
      { schema: "private", name: "ocr_thread_family", identityArgs: "", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "private", name: "ai_sources_current", identityArgs: "j document_jobs", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "ai_claim", identityArgs: "p_id uuid", securityDefiner: true, requireSearchPath: true },
      { schema: "public", name: "ocr_claim", identityArgs: "p_id uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "ocr_admit", identityArgs: "k uuid, tid uuid, did uuid, vid uuid, expected integer, pages integer[], accounting jsonb", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "ocr_review_admit", identityArgs: "k uuid, jid uuid, sha text, bytes integer, title text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "ocr_cancel", identityArgs: "jid uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "ocr_before_send_fail", identityArgs: "jid uuid, f integer, reason text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "ocr_reserve", identityArgs: "jid uuid, f integer, execution_mode text, model_name text, input_bound integer, output_bound integer, budget_ref text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "optional_capabilities", identityArgs: "", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated", "service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
    ],
  },
  {
    order: 2,
    file: "supabase/migrations/202610250002_disabled_live_speech.sql",
    version: "202610250002",
    summary: "Speech mode/model/language bindings and 5-arg speech_reserve replacement",
    columns: [
      { schema: "public", table: "speech_allowances", column: "model", dataType: "text", notNull: true },
      { schema: "public", table: "speech_allowances", column: "requested_language", dataType: "text", notNull: true },
      { schema: "public", table: "speech_allowances", column: "min_interval_seconds", dataType: "integer", notNull: true },
      { schema: "public", table: "speech_allowances", column: "next_send_at", dataType: "timestamp with time zone", notNull: true },
    ],
    constraints: [
      { schema: "public", table: "speech_operations", name: "speech_operations_mode_check", type: "c", mustBeValid: true, defIncludes: ["offline_fixture", "live"] },
      { schema: "public", table: "speech_allowances", name: "speech_allowances_mode_check", type: "c", mustBeValid: true, defIncludes: ["offline_fixture", "live"] },
      { schema: "public", table: "speech_allowances", name: "live_speech_pacing", type: "c", mustBeValid: true, supersededByConstraints: ["live_allowance_bounded_cadence"] },
    ],
    functions: [
      { schema: "public", name: "speech_reserve", identityArgs: "oid uuid, budget_ref text, sha text, duration integer, execution_mode text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "speech_result", identityArgs: "oid uuid, next_state text, transcript text, request_id text", securityDefiner: true, requireSearchPath: true },
    ],
    absentFunctions: [
      { schema: "public", name: "speech_reserve", identityArgs: "uuid, text, text, integer" },
    ],
  },
  {
    order: 3,
    file: "supabase/migrations/202610260001_bounded_speech_acceptance.sql",
    version: "202610260001",
    summary: "Bounded speech audio size extension & raw_provider_response capture",
    columns: [
      { schema: "public", table: "speech_operations", column: "raw_provider_response", dataType: "jsonb" },
    ],
    constraints: [
      { schema: "public", table: "speech_operations", name: "speech_operations_duration_ms_check", type: "c", mustBeValid: true },
      { schema: "public", table: "speech_operations", name: "speech_operations_byte_count_check", type: "c", mustBeValid: true },
    ],
    functions: [
      { schema: "public", name: "speech_result_with_raw", identityArgs: "oid uuid, next_state text, transcript text, request_id text, raw jsonb", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
  },
  {
    order: 4,
    file: "supabase/migrations/202610260002_streamed_speech_receipt.sql",
    version: "202610260002",
    summary: "Live speech stream marking & receipt settlement RPCs",
    functions: [
      { schema: "public", name: "speech_stream_capability", identityArgs: "", securityDefiner: false, requireSearchPath: true, allowedExecuteRoles: ["authenticated", "service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "speech_stream_mark", identityArgs: "oid uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "speech_stream_receipt", identityArgs: "oid uuid, sha text, pcm_bytes integer, transcript text, request_id text, raw jsonb", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
  },
  {
    order: 5,
    file: "supabase/migrations/202610260003_ai_raw_receipts.sql",
    version: "202610260003",
    summary: "Service-only raw AI provider receipt storage",
    columns: [
      { schema: "public", table: "provider_attempts", column: "raw_response", dataType: "text" },
    ],
    functions: [
      { schema: "public", name: "ai_raw_capability", identityArgs: "", securityDefiner: false, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "ai_retain_raw", identityArgs: "aid uuid, raw text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
  },
  {
    order: 6,
    file: "supabase/migrations/202610270001_live_segment_checkpoints.sql",
    version: "202610270001",
    summary: "Per-final speech staging, checkpointing, and speech_commit_clip rename",
    functions: [
      { schema: "public", name: "speech_stream_stage", identityArgs: "oid uuid, span_ms integer, transcript text, raw jsonb", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "speech_stream_checkpoint", identityArgs: "oid uuid, span_ms integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "speech_commit_clip", identityArgs: "oid uuid", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "speech_commit", identityArgs: "oid uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "speech_checkpoint_capability", identityArgs: "", securityDefiner: false, requireSearchPath: true, allowedExecuteRoles: ["authenticated", "service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
    ],
  },
  {
    order: 7,
    file: "supabase/migrations/202610270002_clinical_meaning.sql",
    version: "202610270002",
    summary: "Reviewed clinical_context, transcript source correction, and rebase wrappers",
    columns: [
      { schema: "public", table: "clinical_drafts", column: "clinical_context", dataType: "jsonb", notNull: true },
      { schema: "public", table: "clinical_proposals", column: "clinical_context", dataType: "jsonb", notNull: true },
      { schema: "public", table: "emr_versions", column: "clinical_context", dataType: "jsonb", notNull: true },
      { schema: "public", table: "clinical_segments", column: "reviewed_correction_of", dataType: "uuid", notNull: false },
    ],
    triggers: [
      { schema: "public", table: "emr_versions", name: "approved_context", functionSchema: "private", functionName: "approved_context", timing: "BEFORE", events: ["INSERT"] },
    ],
    functions: [
      { schema: "public", name: "clinical_correct_source", identityArgs: "k uuid, cid uuid, source_id uuid, corrected_text text, expected integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "private", name: "validate_clinical_context", identityArgs: "ctx jsonb, cid uuid", securityDefiner: false, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "private", name: "merge_clinical_context", identityArgs: "prior jsonb, incoming jsonb, cid uuid", securityDefiner: false, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "ai_admit_without_context", identityArgs: "k uuid, tid uuid, job_kind text, q text, documents uuid[], versions uuid[]", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "ai_admit", identityArgs: "k uuid, tid uuid, job_kind text, q text, documents uuid[], versions uuid[]", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "ai_publish_without_context", identityArgs: "jid uuid, f integer", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "public", name: "ai_publish", identityArgs: "jid uuid, f integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "clinical_apply_without_context", identityArgs: "k uuid, pid uuid, expected integer, decision text", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "clinical_apply_proposal", identityArgs: "k uuid, pid uuid, expected integer, decision text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "clinical_rebase_proposal", identityArgs: "k uuid, pid uuid, expected integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "clinical_context_capability", identityArgs: "", securityDefiner: false, requireSearchPath: true, allowedExecuteRoles: ["authenticated", "service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "clinical_print_metadata", identityArgs: "vid uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
    ],
  },
  {
    order: 8,
    file: "supabase/migrations/202610280001_live_quota_window.sql",
    version: "202610280001",
    summary: "Rolling GPT-OSS-20B token/minute quota window wrapper for ai_reserve",
    constraints: [
      { schema: "public", table: "provider_allowances", name: "live_allowance_bounded_cadence", type: "c", mustBeValid: true, defIncludes: ["min_interval_seconds >= 5"] },
    ],
    functions: [
      { schema: "public", name: "ai_reserve_before_quota_window", identityArgs: "jid uuid, f integer, execution_mode text, model_name text, input_bound integer, output_bound integer, budget_ref text", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "public", name: "ai_reserve", identityArgs: "jid uuid, f integer, execution_mode text, model_name text, input_bound integer, output_bound integer, budget_ref text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"], semanticFlags: ["callsAiReservePrior"] },
    ],
  },
  {
    order: 9,
    file: "supabase/migrations/202610290001_workspace_administration.sql",
    version: "202610290001",
    summary: "Workspace admin operations audit ledger & membership revision control",
    tables: [
      { schema: "private", table: "admin_operations", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
    ],
    columns: [
      { schema: "public", table: "workspace_memberships", column: "revision", dataType: "integer", notNull: true },
    ],
    indexes: [
      { schema: "private", table: "admin_operations", name: "admin_operations_workspace_time", mustBeValid: true },
    ],
    functions: [
      { schema: "public", name: "workspace_admin_view", identityArgs: "w uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "workspace_admin_mutate", identityArgs: "k uuid, command jsonb", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
    ],
  },
  {
    order: 10,
    file: "supabase/migrations/202610290002_authorized_research.sql",
    version: "202610290002",
    summary: "Authorized quarterly research releases & patient opt-in authorizations",
    tables: [
      { schema: "private", table: "research_permissions", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "private", table: "research_authorizations", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "private", table: "research_operations", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "private", table: "research_releases", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
    ],
    constraints: [
      { schema: "public", table: "workspace_memberships", name: "workspace_memberships_role_check", type: "c", mustBeValid: true, defIncludes: ["research"] },
    ],
    functions: [
      { schema: "public", name: "clinical_approved_index", identityArgs: "", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "research_owner_view", identityArgs: "", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "research_consent", identityArgs: "k uuid, w uuid, allow boolean, expected integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "research_workspaces", identityArgs: "", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "private", name: "research_release_valid", identityArgs: "r private.research_releases", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "public", name: "research_view", identityArgs: "w uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "research_manage", identityArgs: "k uuid, command jsonb", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
    ],
  },
  {
    order: 11,
    file: "supabase/migrations/202610290003_source_bound_safety.sql",
    version: "202610290003",
    summary: "Source-bound clinical safety rule presentations & clinician override reviews",
    tables: [
      { schema: "private", table: "safety_reviews", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
      { schema: "private", table: "safety_presentations", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
    ],
    indexes: [
      { schema: "private", table: "safety_reviews", name: "safety_reviews_encounter", mustBeValid: true },
    ],
    functions: [
      { schema: "public", name: "clinical_safety_present", identityArgs: "actor uuid, cid uuid, source text, rules text[]", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "clinical_safety_view", identityArgs: "cid uuid, vid uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "clinical_safety_review", identityArgs: "k uuid, cid uuid, vid uuid, source text, rule text, decision text, reason text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
    ],
  },
  {
    order: 12,
    file: "supabase/migrations/202610290004_recovery_observations.sql",
    version: "202610290004",
    summary: "Bounded worker runtime observations & admin operation status view",
    tables: [
      { schema: "private", table: "worker_observations", forbiddenRoles: ["PUBLIC", "anon", "authenticated", "service_role"] },
    ],
    indexes: [
      { schema: "private", table: "worker_observations", name: "worker_observations_recent", mustBeValid: true },
    ],
    functions: [
      { schema: "public", name: "worker_observe", identityArgs: "k uuid, source text, outcome text, duration integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "worker_status", identityArgs: "", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "workspace_worker_status", identityArgs: "w uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
      { schema: "public", name: "workspace_admin_operation", identityArgs: "w uuid, k uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon", "service_role"] },
    ],
  },
  {
    order: 13,
    file: "supabase/migrations/202610290005_extended_streaming.sql",
    version: "202610290005",
    summary: "Extended 180s / 5.76MB streaming capacity & updated speech_stream_* bodies (overlaps 202610260002)",
    constraints: [
      { schema: "public", table: "speech_operations", name: "speech_operations_duration_ms_check", type: "c", mustBeValid: true, defIncludes: ["180000"] },
      { schema: "public", table: "speech_operations", name: "speech_operations_byte_count_check", type: "c", mustBeValid: true, defIncludes: ["5760044"] },
    ],
    functions: [
      {
        schema: "public",
        name: "speech_stream_mark",
        identityArgs: "oid uuid",
        securityDefiner: true,
        requireSearchPath: true,
        allowedExecuteRoles: ["service_role"],
        forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"],
        semanticFlags: ["hasExtended180sMark", "hasMsLeaseInterval"],
        note: "Same signature as 202610260002; verified semantically via 180000ms + dynamic ms lease interval.",
      },
      {
        schema: "public",
        name: "speech_stream_receipt",
        identityArgs: "oid uuid, sha text, pcm_bytes integer, transcript text, request_id text, raw jsonb",
        securityDefiner: true,
        requireSearchPath: true,
        allowedExecuteRoles: ["service_role"],
        forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"],
        semanticFlags: ["hasExtended5760kReceipt"],
        note: "Same signature as 202610260002; verified semantically via 5760000-byte limit.",
      },
    ],
    predecessorVerification: {
      predecessorSummary: "202610260002 (order 4) 60s / 1.92MB speech limits",
      absentTables: [],
      absentColumns: [],
      absentTriggers: [],
      absentFunctions: [],
      predecessorConstraints: [
        { schema: "public", table: "speech_operations", name: "speech_operations_duration_ms_check", defIncludes: ["60000"], defExcludes: ["180000"] },
        { schema: "public", table: "speech_operations", name: "speech_operations_byte_count_check", defIncludes: ["1920044"], defExcludes: ["5760044"] },
      ],
      predecessorFunctions: [
        { schema: "public", name: "speech_stream_mark", identityArgs: "oid uuid", expectedFlags: { hasPredecessor60sMark: true, hasExtended180sMark: false, hasMsLeaseInterval: false } },
        { schema: "public", name: "speech_stream_receipt", identityArgs: "oid uuid, sha text, pcm_bytes integer, transcript text, request_id text, raw jsonb", expectedFlags: { hasPredecessor1920kReceipt: true, hasExtended5760kReceipt: false } },
      ],
    },
  },
  {
    order: 14,
    file: "supabase/migrations/202612140001_unblock_and_upgrades.sql",
    version: "202612140001",
    summary: "pgvector/pg_trgm Hybrid RAG, QR seal trigger on emr_versions, billing & clinical intelligence columns",
    extensions: ["vector", "pg_trgm"],
    columns: [
      { schema: "public", table: "document_chunks", column: "embedding", dataType: "USER-DEFINED" },
      { schema: "public", table: "document_chunks", column: "search_tsv", dataType: "tsvector" },
      { schema: "public", table: "clinical_drafts", column: "icd_codes", dataType: "jsonb", notNull: true },
      { schema: "public", table: "clinical_drafts", column: "field_provenance", dataType: "jsonb", notNull: true },
      { schema: "public", table: "clinical_drafts", column: "gap_prompts", dataType: "jsonb", notNull: true },
      { schema: "public", table: "clinical_drafts", column: "revision_diff_log", dataType: "jsonb", notNull: true },
      { schema: "public", table: "clinical_drafts", column: "vernacular_summary", dataType: "jsonb" },
      { schema: "public", table: "clinical_drafts", column: "follow_up_due_at", dataType: "timestamp with time zone" },
      { schema: "public", table: "emr_versions", column: "icd_codes", dataType: "jsonb", notNull: true },
      { schema: "public", table: "emr_versions", column: "verification_hash", dataType: "text" },
      { schema: "public", table: "emr_versions", column: "audit_chain_prev", dataType: "text" },
      { schema: "public", table: "emr_versions", column: "vernacular_summary", dataType: "jsonb" },
      { schema: "public", table: "emr_versions", column: "follow_up_due_at", dataType: "timestamp with time zone" },
      { schema: "public", table: "users", column: "is_demo", dataType: "boolean", notNull: true },
      { schema: "public", table: "patients", column: "is_demo", dataType: "boolean", notNull: true },
      { schema: "public", table: "consultations", column: "is_demo", dataType: "boolean", notNull: true },
      { schema: "public", table: "billing_drafts", column: "payment_status", dataType: "text", notNull: true },
      { schema: "public", table: "billing_drafts", column: "receipt_no", dataType: "text" },
    ],
    constraints: [
      { schema: "public", table: "billing_drafts", name: "billing_drafts_payment_status_check", type: "c", mustBeValid: true, defIncludes: ["paid", "pending", "partial", "insurance-pending"] },
    ],
    indexes: [
      { schema: "public", table: "document_chunks", name: "idx_document_chunks_tsv", mustBeValid: true, defIncludes: ["gin"] },
      { schema: "public", table: "document_chunks", name: "idx_document_chunks_trgm", mustBeValid: true, defIncludes: ["gin_trgm_ops"] },
      { schema: "public", table: "document_chunks", name: "idx_document_chunks_embedding", mustBeValid: true, defIncludes: ["hnsw"] },
      { schema: "public", table: "emr_versions", name: "idx_emr_versions_verification_hash", unique: true, mustBeValid: true, defIncludes: ["verification_hash IS NOT NULL"] },
    ],
    triggers: [
      { schema: "public", table: "emr_versions", name: "trg_emr_version_prepare_seal", functionSchema: "private", functionName: "prepare_emr_version_seal", timing: "BEFORE", events: ["INSERT"] },
    ],
    functions: [
      { schema: "private", name: "prepare_emr_version_seal", identityArgs: "", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      {
        schema: "public",
        name: "match_patient_knowledge",
        identityArgs: "p_patient_id uuid, p_query text, p_embedding vector, p_limit integer",
        acceptedIdentityArgs: [
          ["p_patient_id uuid", "p_query text", "p_embedding vector", "p_limit integer"],
          ["p_patient_id uuid", "p_query text", "p_embedding extensions.vector", "p_limit integer"],
        ],
        securityDefiner: true,
        requireSearchPath: true,
        allowedExecuteRoles: ["authenticated", "service_role"],
        forbiddenExecuteRoles: ["PUBLIC", "anon"],
      },
      {
        schema: "public",
        name: "optional_capabilities",
        identityArgs: "",
        securityDefiner: true,
        requireSearchPath: true,
        semanticFlags: ["hasSpeechModelBinding"],
      },
    ],
  },
  {
    order: 15,
    file: "supabase/migrations/202612140002_rich_portfolio_seed.sql",
    version: "202612140002",
    summary: "Deterministic synthetic portfolio dataset (aggregate existence + immutable demo UUID checks)",
    seedCheck: true,
  },
  {
    order: 16,
    file: "supabase/migrations/202612150001_atomic_consultation_create.sql",
    version: "202612150001",
    summary: "Transactional & idempotent create_consultation_atomic RPC",
    columns: [
      { schema: "public", table: "consultations", column: "idempotency_key", dataType: "text" },
    ],
    indexes: [
      { schema: "public", table: "consultations", name: "consultations_workspace_idempotency_uq", unique: true, mustBeValid: true, defIncludes: ["workspace_id", "idempotency_key", "idempotency_key IS NOT NULL"] },
    ],
    functions: [
      {
        schema: "public",
        name: "create_consultation_atomic",
        identityArgs: "p_patient_id uuid, p_doctor_id uuid, p_workspace_id uuid, p_consultation_type text, p_chief_complaint text, p_mode text, p_actor_id uuid, p_actor_role text, p_snapshot jsonb, p_audit_id uuid, p_audit_hash text, p_previous_hash text, p_started_at timestamp with time zone, p_idempotency_key text",
        securityDefiner: true,
        requireSearchPath: true,
        allowedExecuteRoles: ["service_role"],
        forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"],
        note: "Order 16 creates the atomic consultation RPC; order 23 (202612180001) closes the effective anon/authenticated EXECUTE grants left open by order 16's PUBLIC-only revoke.",
      },
    ],
  },
  {
    order: 17,
    file: "supabase/migrations/202612160001_isolated_demo_sessions.sql",
    version: "202612160001",
    summary: "Per-session isolated demo workspaces, demo_sessions table & lifecycle RPCs",
    tables: [
      { schema: "public", table: "demo_sessions", requireRls: true, forbiddenRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
    indexes: [
      { schema: "public", table: "demo_sessions", name: "idx_demo_sessions_owner_status", mustBeValid: true },
      { schema: "public", table: "demo_sessions", name: "idx_demo_sessions_expiry", mustBeValid: true },
    ],
    functions: [
      { schema: "public", name: "cleanup_expired_demo_sessions", identityArgs: "p_limit integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
  },
  {
    order: 18,
    file: "supabase/migrations/202612160002_m7_1_demo_isolation_hardening.sql",
    version: "202612160002",
    summary: "Storage outbox, patient demo clones, baseline immutability triggers, fail-closed RLS helpers",
    tables: [
      { schema: "public", table: "demo_storage_cleanup_queue", requireRls: true, forbiddenRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
    columns: [
      { schema: "public", table: "demo_sessions", column: "auth_session_id", dataType: "text" },
      { schema: "public", table: "demo_sessions", column: "retired_at", dataType: "timestamp with time zone" },
      { schema: "public", table: "demo_sessions", column: "patient_id", dataType: "uuid" },
      { schema: "public", table: "patients", column: "demo_workspace_id", dataType: "uuid" },
    ],
    indexes: [
      { schema: "public", table: "patients", name: "idx_patients_demo_workspace", mustBeValid: true, defIncludes: ["demo_workspace_id IS NOT NULL"] },
      { schema: "public", table: "demo_sessions", name: "idx_demo_sessions_auth_session", mustBeValid: true, supersededByIndex: "public.idx_demo_sessions_active_owner_auth_uniq" },
    ],
    triggers: [
      { schema: "public", table: "patients", name: "trg_protect_baseline_patients", functionSchema: "private", functionName: "protect_baseline_demo_records", timing: "BEFORE", events: ["UPDATE", "DELETE"] },
      { schema: "public", table: "workspaces", name: "trg_protect_baseline_workspace", functionSchema: "private", functionName: "protect_baseline_demo_records", timing: "BEFORE", events: ["UPDATE", "DELETE"] },
    ],
    policies: [
      { schema: "public", table: "workspace_memberships", name: "memberships_self", cmd: "SELECT", roles: ["authenticated"], qualIncludes: ["is_demo_user", "current_demo_session_workspace"], requireRls: true },
    ],
    functions: [
      { schema: "private", name: "protect_baseline_demo_records", identityArgs: "", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "private", name: "is_demo_user", identityArgs: "u_id uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "private", name: "current_demo_session_workspace", identityArgs: "", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "private", name: "current_app_user_id", identityArgs: "", securityDefiner: true, requireSearchPath: true },
      { schema: "private", name: "has_workspace_role", identityArgs: "w uuid, roles text[]", securityDefiner: true, requireSearchPath: true },
      { schema: "private", name: "owns_patient", identityArgs: "p uuid", securityDefiner: true, requireSearchPath: true },
    ],
    predecessorVerification: {
      predecessorSummary: "202610230001 baseline RLS helpers without M7.1 demo isolation objects",
      absentTables: ["public.demo_storage_cleanup_queue"],
      absentColumns: [
        "public.demo_sessions.auth_session_id",
        "public.demo_sessions.retired_at",
        "public.demo_sessions.patient_id",
        "public.patients.demo_workspace_id",
      ],
      absentIndexes: [
        "public.idx_patients_demo_workspace",
        "public.idx_demo_sessions_auth_session",
      ],
      absentTriggers: [
        "public.patients:trg_protect_baseline_patients",
        "public.workspaces:trg_protect_baseline_workspace",
      ],
      absentFunctions: [
        "private.protect_baseline_demo_records()",
        "private.is_demo_user(uuid)",
        "private.current_demo_session_workspace()",
      ],
      predecessorConstraints: [],
      predecessorFunctions: [
        { schema: "private", name: "current_app_user_id", identityArgs: "", expectedFlags: { hasDemoWorkspaceScope: false } },
        { schema: "private", name: "has_workspace_role", identityArgs: "w uuid, roles text[]", expectedFlags: { hasDemoWorkspaceScope: false } },
        { schema: "private", name: "owns_patient", identityArgs: "p uuid", expectedFlags: { hasDemoWorkspaceScope: false } },
      ],
    },
  },
  {
    order: 19,
    file: "supabase/migrations/202612160003_m7_2_session_binding.sql",
    version: "202612160003",
    summary: "Mandatory auth_session_id, unique active index, atomic rotation, lease outbox, strict overloads",
    columns: [
      { schema: "public", table: "demo_storage_cleanup_queue", column: "claim_token", dataType: "uuid" },
      { schema: "public", table: "demo_storage_cleanup_queue", column: "claimed_by", dataType: "text" },
      { schema: "public", table: "demo_storage_cleanup_queue", column: "lease_until", dataType: "timestamp with time zone" },
      { schema: "public", table: "demo_storage_cleanup_queue", column: "next_retry_at", dataType: "timestamp with time zone", notNull: true },
    ],
    constraints: [
      { schema: "public", table: "demo_sessions", name: "demo_sessions_status_check", type: "c", mustBeValid: true, defIncludes: ["retired", "cleanup_pending", "cleanup_failed"] },
      { schema: "public", table: "demo_sessions", name: "demo_sessions_active_auth_session_chk", type: "c", mustBeValid: true, defIncludes: ["auth_session_id"] },
    ],
    indexes: [
      { schema: "public", table: "demo_sessions", name: "idx_demo_sessions_active_owner_auth_uniq", unique: true, mustBeValid: true, defIncludes: ["owner_user_id", "auth_session_id"] },
      { schema: "public", table: "demo_storage_cleanup_queue", name: "idx_demo_storage_cleanup_claim", mustBeValid: true },
    ],
    absentIndexes: [
      { schema: "public", name: "idx_demo_sessions_auth_session" },
    ],
    functions: [
      { schema: "private", name: "current_demo_session_workspace", identityArgs: "", securityDefiner: true, requireSearchPath: true, semanticFlags: ["noNullAuthSessionWildcard"] },
      { schema: "private", name: "current_app_user_id", identityArgs: "", securityDefiner: true, requireSearchPath: true, semanticFlags: ["noNullAuthSessionWildcard"] },
      { schema: "private", name: "_create_demo_sandbox", identityArgs: "p_user users, p_role text, p_session_token_hash text, p_auth_session_id text, p_ttl_minutes integer, p_idle_minutes integer", securityDefiner: true, requireSearchPath: true, forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "provision_demo_session", identityArgs: "p_owner_user_id uuid, p_owner_auth_user_id uuid, p_role text, p_session_token_hash text, p_ttl_minutes integer, p_idle_minutes integer, p_auth_session_id text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "touch_demo_session", identityArgs: "p_session_id uuid, p_owner_user_id uuid, p_token_hash text, p_auth_session_id text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "rotate_demo_session", identityArgs: "p_current_session_id uuid, p_owner_user_id uuid, p_owner_auth_user_id uuid, p_token_hash text, p_auth_session_id text, p_new_token_hash text, p_ttl_minutes integer, p_idle_minutes integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "retire_demo_session", identityArgs: "p_session_id uuid, p_owner_user_id uuid, p_token_hash text, p_auth_session_id text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "cleanup_demo_session", identityArgs: "p_session_id uuid", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
      { schema: "public", name: "complete_demo_storage_cleanup", identityArgs: "p_id uuid, p_claim_token uuid, p_outcome text, p_error_code text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
    absentFunctions: [
      { schema: "public", name: "touch_demo_session", identityArgs: "uuid, uuid, text" },
      { schema: "public", name: "retire_demo_session", identityArgs: "uuid, uuid" },
      { schema: "public", name: "cleanup_demo_session", identityArgs: "uuid, boolean" },
    ],
    predecessorVerification: {
      predecessorSummary: "Pre-M7.2 schema without session-binding columns, constraints, or RPCs",
      absentTables: [],
      absentColumns: [
        "public.demo_storage_cleanup_queue.claim_token",
        "public.demo_storage_cleanup_queue.claimed_by",
        "public.demo_storage_cleanup_queue.lease_until",
        "public.demo_storage_cleanup_queue.next_retry_at",
      ],
      absentIndexes: [
        "public.idx_demo_sessions_active_owner_auth_uniq",
        "public.idx_demo_storage_cleanup_claim",
      ],
      absentTriggers: [],
      absentFunctions: [
        "private.current_demo_session_workspace()",
        "private._create_demo_sandbox(users,text,text,text,int4,int4)",
        "public.provision_demo_session(uuid,uuid,text,text,int4,int4,text)",
        "public.touch_demo_session(uuid,uuid,text,text)",
        "public.rotate_demo_session(uuid,uuid,uuid,text,text,text,int4,int4)",
        "public.retire_demo_session(uuid,uuid,text,text)",
        "public.cleanup_demo_session(uuid)",
        "public.complete_demo_storage_cleanup(uuid,uuid,text,text)",
      ],
      absentConstraints: [
        "public.demo_sessions:demo_sessions_status_check",
        "public.demo_sessions:demo_sessions_active_auth_session_chk",
      ],
      predecessorConstraints: [],
      predecessorFunctions: [
        { schema: "private", name: "current_app_user_id", identityArgs: "", expectedFlags: {} },
      ],
    },
  },
  {
    order: 20,
    file: "supabase/migrations/202612170001_m8_realtime_auth_and_cleanup.sql",
    version: "202612170001",
    summary: "Private Realtime broadcast RLS helper & strict UUID/UUID storage outbox pattern",
    policies: [
      { schema: "realtime", table: "messages", name: "clinic_queue_private_read", cmd: "SELECT", roles: ["authenticated"], qualIncludes: ["can_subscribe_clinic_queue"], requireRls: true },
    ],
    functions: [
      { schema: "private", name: "can_subscribe_clinic_queue", identityArgs: "p_topic text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["authenticated"], forbiddenExecuteRoles: ["PUBLIC", "anon"] },
      { schema: "public", name: "claim_demo_storage_cleanup", identityArgs: "p_worker_id text, p_limit integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"], semanticFlags: ["hasStrictUuidObjectKeyRegex"] },
    ],
    manualOrDashboardChecks: [
      "Supabase Dashboard -> Realtime Settings -> Allow public access MUST be OFF.",
    ],
  },
  {
    order: 21,
    file: "supabase/migrations/202612170002_m8_1_release_gate_hardening.sql",
    version: "202612170002",
    summary: "Broadcast-only realtime.messages RLS, demo_cleanup_operator_audit table & 3-arg requeue RPC",
    tables: [
      { schema: "public", table: "demo_cleanup_operator_audit", requireRls: true, forbiddenRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
    constraints: [
      { schema: "public", table: "demo_cleanup_operator_audit", name: "demo_cleanup_operator_audit_recovery_reason_check", type: "c", mustBeValid: true, defIncludes: ["OPERATOR_RETRY", "TRANSIENT_STORAGE_RECOVERY", "INCIDENT_REQUEUE"] },
    ],
    policies: [
      { schema: "realtime", table: "messages", name: "clinic_queue_private_read", cmd: "SELECT", roles: ["authenticated"], qualIncludes: ["broadcast", "can_subscribe_clinic_queue"], qualExcludes: ["presence"], requireRls: true },
    ],
    functions: [
      { schema: "public", name: "claim_demo_storage_cleanup", identityArgs: "p_worker_id text, p_limit integer", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"], semanticFlags: ["hasClaimLimit25"] },
      { schema: "public", name: "requeue_failed_demo_storage_cleanup", identityArgs: "p_item_ids uuid[], p_recovery_reason text, p_operator_source text", securityDefiner: true, requireSearchPath: true, allowedExecuteRoles: ["service_role"], forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"] },
    ],
    absentFunctions: [
      { schema: "public", name: "requeue_failed_demo_storage_cleanup", identityArgs: "uuid[], text" },
    ],
  },
  {
    order: 22,
    file: "supabase/migrations/202612170003_m8_2_immutable_cleanup_audit.sql",
    version: "202612170003",
    summary: "RESTRICT FKs, BEFORE UPDATE/DELETE/TRUNCATE immutability triggers, and INSERT+SELECT-only grants on operator audit",
    tables: [
      {
        schema: "public",
        table: "demo_cleanup_operator_audit",
        requireRls: true,
        forbiddenRoles: ["PUBLIC", "anon", "authenticated"],
        exactPrivilegesByRole: { service_role: ["INSERT", "SELECT"] },
      },
    ],
    constraints: [
      { schema: "public", table: "demo_cleanup_operator_audit", name: "demo_cleanup_operator_audit_item_id_fkey", type: "f", mustBeValid: true, onDelete: "r" },
      { schema: "public", table: "demo_cleanup_operator_audit", name: "demo_cleanup_operator_audit_session_id_fkey", type: "f", mustBeValid: true, onDelete: "r" },
      { schema: "public", table: "demo_cleanup_operator_audit", name: "demo_cleanup_operator_audit_workspace_id_fkey", type: "f", mustBeValid: true, onDelete: "r" },
    ],
    triggers: [
      { schema: "public", table: "demo_cleanup_operator_audit", name: "immutable_cleanup_audit", functionSchema: "private", functionName: "prevent_demo_cleanup_operator_audit_mutation", timing: "BEFORE", events: ["UPDATE", "DELETE"] },
      { schema: "public", table: "demo_cleanup_operator_audit", name: "immutable_cleanup_audit_truncate", functionSchema: "private", functionName: "prevent_demo_cleanup_operator_audit_mutation", timing: "BEFORE", events: ["TRUNCATE"] },
    ],
    functions: [
      { schema: "private", name: "prevent_demo_cleanup_operator_audit_mutation", identityArgs: "", securityDefiner: false, requireSearchPath: true },
    ],
  },
  {
    order: 23,
    file: "supabase/migrations/202612180001_revoke_public_consultation_rpc_execute.sql",
    version: "202612180001",
    summary: "Revoke PUBLIC, anon, and authenticated EXECUTE on create_consultation_atomic; retain service_role only",
    functions: [
      {
        schema: "public",
        name: "create_consultation_atomic",
        identityArgs: "p_patient_id uuid, p_doctor_id uuid, p_workspace_id uuid, p_consultation_type text, p_chief_complaint text, p_mode text, p_actor_id uuid, p_actor_role text, p_snapshot jsonb, p_audit_id uuid, p_audit_hash text, p_previous_hash text, p_started_at timestamp with time zone, p_idempotency_key text",
        securityDefiner: true,
        requireSearchPath: true,
        allowedExecuteRoles: ["service_role"],
        forbiddenExecuteRoles: ["PUBLIC", "anon", "authenticated"],
        note: "Remediates effective anon/authenticated EXECUTE grants left open by order 16 (202612150001).",
      },
    ],
  },
];

export const SEED_EXPECTED_IDENTIFIERS = {
  workspaceId: "10000000-0000-4000-8000-000000000001",
  userIds: [
    "10000000-0000-4000-8000-000000000101",
    "10000000-0000-4000-8000-000000000102",
    "10000000-0000-4000-8000-000000000103",
    "10000000-0000-4000-8000-000000000104",
    "10000000-0000-4000-8000-000000000105",
    "10000000-0000-4000-8000-000000000201",
    "10000000-0000-4000-8000-000000000202",
    "10000000-0000-4000-8000-000000000203",
    "10000000-0000-4000-8000-000000000204",
    "10000000-0000-4000-8000-000000000205",
    "10000000-0000-4000-8000-000000000206",
  ],
  patientIds: [
    "20000000-0000-4000-8000-000000000001",
    "20000000-0000-4000-8000-000000000002",
    "20000000-0000-4000-8000-000000000003",
    "20000000-0000-4000-8000-000000000004",
    "20000000-0000-4000-8000-000000000005",
    "20000000-0000-4000-8000-000000000006",
  ],
  consultationIds: [
    "30000000-0000-4000-8000-000000000001",
    "30000000-0000-4000-8000-000000000002",
    "30000000-0000-4000-8000-000000000003",
    "30000000-0000-4000-8000-000000000004",
    "30000000-0000-4000-8000-000000000011",
    "30000000-0000-4000-8000-000000000012",
  ],
  emrVersionIds: [
    "40000000-0000-4000-8000-000000000001",
    "40000000-0000-4000-8000-000000000002",
    "40000000-0000-4000-8000-000000000003",
    "40000000-0000-4000-8000-000000000004",
  ],
  prescriptionIds: [
    "51000000-0000-4000-8000-000000000001",
    "51000000-0000-4000-8000-000000000002",
    "51000000-0000-4000-8000-000000000003",
  ],
  documentIds: [
    "70000000-0000-4000-8000-000000000001",
    "70000000-0000-4000-8000-000000000002",
  ],
  familyMemberIds: [
    "80000000-0000-4000-8000-000000000001",
    "80000000-0000-4000-8000-000000000002",
    "80000000-0000-4000-8000-000000000003",
    "80000000-0000-4000-8000-000000000004",
    "80000000-0000-4000-8000-000000000005",
    "80000000-0000-4000-8000-000000000006",
  ],
  tariffVersion: "synthetic-2026-10-24-v1",
};
