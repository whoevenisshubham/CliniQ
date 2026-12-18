// Read-only packaging & deterministic verification: no remote DB/API client, credentials, migration executor or reset.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { loadMigrationPlan } from './migration-plan.mjs';

const GENERATOR_VERSION = '2';
const TARGET_PROJECT_REF = 'vjlbulywfkixfdsibqgc';
const COMMITTED_PLAN_PATH = 'docs/rollout/generated-rollout-plan.json';
const RUNTIME_PLAN_PATH = 'tests/infra/.runtime/optional-rollout.json';

const expected = [
  'supabase/migrations/202610250001_reviewable_ocr.sql',
  'supabase/migrations/202610250002_disabled_live_speech.sql',
  'supabase/migrations/202610260001_bounded_speech_acceptance.sql',
  'supabase/migrations/202610260002_streamed_speech_receipt.sql',
  'supabase/migrations/202610260003_ai_raw_receipts.sql',
  'supabase/migrations/202610270001_live_segment_checkpoints.sql',
  'supabase/migrations/202610270002_clinical_meaning.sql',
  'supabase/migrations/202610280001_live_quota_window.sql',
  'supabase/migrations/202610290001_workspace_administration.sql',
  'supabase/migrations/202610290002_authorized_research.sql',
  'supabase/migrations/202610290003_source_bound_safety.sql',
  'supabase/migrations/202610290004_recovery_observations.sql',
  'supabase/migrations/202610290005_extended_streaming.sql',
  'supabase/migrations/202612140001_unblock_and_upgrades.sql',
  'supabase/migrations/202612140002_rich_portfolio_seed.sql',
  'supabase/migrations/202612150001_atomic_consultation_create.sql',
  'supabase/migrations/202612160001_isolated_demo_sessions.sql',
  'supabase/migrations/202612160002_m7_1_demo_isolation_hardening.sql',
  'supabase/migrations/202612160003_m7_2_session_binding.sql',
  'supabase/migrations/202612170001_m8_realtime_auth_and_cleanup.sql',
  'supabase/migrations/202612170002_m8_1_release_gate_hardening.sql',
  'supabase/migrations/202612170003_m8_2_immutable_cleanup_audit.sql',
  'supabase/migrations/202612180001_revoke_public_consultation_rpc_execute.sql',
];

function computeInputFingerprint({ accepted, executionOrder }) {
  const canonical = JSON.stringify({
    generatorVersion: GENERATOR_VERSION,
    targetProjectRef: TARGET_PROJECT_REF,
    acceptedBaseline: accepted.lastReconciledSource,
    acceptedMigrations: accepted.migrations,
    executionOrder: executionOrder.map((m) => ({
      order: m.order,
      file: m.file,
      committedSha256: m.committedSha256,
      executedLFNormalizedSha256: m.executedLFNormalizedSha256,
    })),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export function buildDeterministicRolloutReport(root = process.cwd()) {
  const accepted = JSON.parse(readFileSync(`${root}/docs/rollout/accepted-schema.json`, 'utf8'));
  const plan = loadMigrationPlan(root);

  for (const [file, hash] of Object.entries(accepted.migrations)) {
    if (plan.manifest[file]?.committedSha256 !== hash || !plan.manifest[file]?.matchesCommitted) {
      throw new Error(`ACCEPTED_SCHEMA_DRIFT: ${file}`);
    }
  }

  const files = Object.keys(plan.manifest).filter((f) => !Object.hasOwn(accepted.migrations, f));
  if (files.join('|') !== expected.join('|') || files.some((f) => !plan.manifest[f].matchesCommitted)) {
    throw new Error('UNREVIEWED_ADDITIVE_PLAN');
  }

  const executionOrder = files.map((file, idx) => {
    const meta = plan.manifest[file];
    return {
      order: idx + 1,
      file,
      committedSha256: meta.committedSha256,
      executedLFNormalizedSha256: meta.executedLFNormalizedSha256,
      matchesCommitted: meta.matchesCommitted,
    };
  });

  const inputFingerprint = computeInputFingerprint({ accepted, executionOrder });

  return {
    generatorVersion: GENERATOR_VERSION,
    inputFingerprint,
    targetProjectRef: TARGET_PROJECT_REF,
    remoteSchemaState: 'NOT_VERIFIED',
    forwardMigrationCount: files.length,
    scope: 'prepared only; no remote connection or enablement',
    accepted,
    executionOrder,
    readOnlyPreflight: 'scripts/optional-rollout-preflight.sql',
    readOnlyPostflight: 'scripts/optional-rollout-postflight.sql',
    rollback:
      'Disable optional flags and use compatible app; never destructive down migration/reset/provisioning rerun',
  };
}

function main() {
  const verifyOnly = process.argv.includes('--verify');
  const report = buildDeterministicRolloutReport(process.cwd());
  const serialized = `${JSON.stringify(report, null, 2)}\n`;

  mkdirSync('tests/infra/.runtime', { recursive: true });
  writeFileSync(RUNTIME_PLAN_PATH, serialized);

  if (verifyOnly) {
    if (!existsSync(COMMITTED_PLAN_PATH)) {
      throw new Error(`ROLLOUT_MANIFEST_MISSING: ${COMMITTED_PLAN_PATH}`);
    }
    const committedNormalized = `${JSON.stringify(
      JSON.parse(readFileSync(COMMITTED_PLAN_PATH, 'utf8')),
      null,
      2
    )}\n`;
    if (committedNormalized !== serialized) {
      throw new Error(
        `ROLLOUT_MANIFEST_OUT_OF_SYNC: run "node scripts/prepare-optional-rollout.mjs" and commit ${COMMITTED_PLAN_PATH}`
      );
    }
  } else {
    writeFileSync(COMMITTED_PLAN_PATH, serialized);
  }

  console.log(JSON.stringify(report));
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('prepare-optional-rollout.mjs')
) {
  main();
}
