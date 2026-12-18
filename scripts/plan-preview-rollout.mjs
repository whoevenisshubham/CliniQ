import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildDeterministicRolloutReport } from "./prepare-optional-rollout.mjs";
import {
  createDefaultManualDashboardEvidence,
  evaluateRolloutDisposition,
  HEX_40_RE,
} from "./rollout-disposition.mjs";

const FORBIDDEN_MUTATION_FLAGS = [
  "--apply",
  "--execute",
  "--migrate",
  "--seed",
  "--push",
  "--deploy",
  "--apply-hosted-preview",
];

const SCOPED_PROVENANCE_PATHS = [
  "supabase/migrations",
  "supabase/baseline",
  "scripts/migration-probes-manifest.mjs",
  "scripts/prepare-optional-rollout.mjs",
  "docs/rollout/generated-rollout-plan.json",
  "docs/rollout/accepted-schema.json",
];

export function resolveSafeRepoPath(root, relOrAbs) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, relOrAbs);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`PATH_OUTSIDE_REPOSITORY(${relOrAbs})`);
  }
  return resolvedTarget;
}

export function verifyRolloutProvenance(root = process.cwd(), planRelPath = "docs/rollout/generated-rollout-plan.json") {
  const dirtyScoped = execFileSync(
    "git",
    ["status", "--porcelain", "--", ...SCOPED_PROVENANCE_PATHS],
    { cwd: root, encoding: "utf8" }
  ).trim();
  if (dirtyScoped) {
    throw new Error(`UNCOMMITTED_MIGRATION_OR_MANIFEST_CHANGES:\n${dirtyScoped}`);
  }

  const planAbs = resolveSafeRepoPath(root, planRelPath);
  if (!existsSync(planAbs)) {
    throw new Error(`ROLLOUT_PLAN_MISSING(${planRelPath})`);
  }

  const authoritative = buildDeterministicRolloutReport(root);
  const supplied = JSON.parse(readFileSync(planAbs, "utf8"));
  if (JSON.stringify(supplied) !== JSON.stringify(authoritative)) {
    throw new Error(`ROLLOUT_PLAN_DRIFT(${planRelPath})`);
  }

  const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  if (!HEX_40_RE.test(headSha)) {
    throw new Error(`INVALID_HEAD_SHA(${headSha})`);
  }

  return { headSha, rolloutPlan: authoritative };
}

export function parsePlannerCliArgs(argv) {
  for (const arg of argv) {
    const flag = arg.split("=")[0];
    if (FORBIDDEN_MUTATION_FLAGS.includes(flag)) {
      throw new Error(
        `FORBIDDEN_MUTATION_FLAG(${flag}): M8.5A rollout planner is strictly read-only and never executes migrations.`
      );
    }
    if (flag === "--source-sha") {
      throw new Error("FORBIDDEN_SOURCE_SHA_OVERRIDE: Planner always binds to exact current git HEAD.");
    }
    if (
      arg !== "--dry-run" &&
      arg !== "--write-report" &&
      arg !== "--summary" &&
      !arg.startsWith("--summary-path=") &&
      !arg.startsWith("--manual-path=") &&
      !arg.startsWith("--plan-path=")
    ) {
      throw new Error(`UNKNOWN_CLI_FLAG(${arg})`);
    }
  }
  const getArg = (prefix, fallback) => {
    const found = argv.find((a) => a.startsWith(prefix));
    return found ? found.slice(prefix.length) : fallback;
  };
  return {
    dryRun: argv.includes("--dry-run"),
    writeReport: argv.includes("--write-report"),
    printSummary: argv.includes("--summary"),
    summaryPath: getArg("--summary-path=", "tests/infra/.runtime/hosted-reconciliation-summary.json"),
    manualPath: getArg("--manual-path=", "tests/infra/.runtime/manual-dashboard-evidence.json"),
    planPath: getArg("--plan-path=", "docs/rollout/generated-rollout-plan.json"),
  };
}

function main() {
  const opts = parsePlannerCliArgs(process.argv.slice(2));
  const root = process.cwd();
  const { headSha, rolloutPlan } = verifyRolloutProvenance(root, opts.planPath);

  const summaryAbs = resolveSafeRepoPath(root, opts.summaryPath);
  const manualAbs = resolveSafeRepoPath(root, opts.manualPath);

  const summary = existsSync(summaryAbs)
    ? JSON.parse(readFileSync(summaryAbs, "utf8"))
    : null;
  const manualEvidence = existsSync(manualAbs)
    ? JSON.parse(readFileSync(manualAbs, "utf8"))
    : createDefaultManualDashboardEvidence();

  const { privateReport, sanitizedSummary } = evaluateRolloutDisposition({
    summary,
    manualEvidence,
    rolloutPlan,
    expectedSourceSha: headSha,
  });

  if (opts.writeReport && !opts.dryRun) {
    const outDir = resolveSafeRepoPath(root, "tests/infra/.runtime");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      path.join(outDir, "hosted-rollout-disposition.json"),
      `${JSON.stringify(privateReport, null, 2)}\n`
    );
    writeFileSync(
      path.join(outDir, "hosted-rollout-disposition-summary.json"),
      `${JSON.stringify(sanitizedSummary, null, 2)}\n`
    );
  }

  if (opts.printSummary || opts.dryRun) {
    console.log(JSON.stringify(sanitizedSummary, null, 2));
  }
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isEntrypoint) {
  main();
}
