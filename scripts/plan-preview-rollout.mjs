import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  createDefaultManualDashboardEvidence,
  evaluateRolloutDisposition,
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

export function parsePlannerCliArgs(argv) {
  for (const arg of argv) {
    const flag = arg.split("=")[0];
    if (FORBIDDEN_MUTATION_FLAGS.includes(flag)) {
      throw new Error(
        `FORBIDDEN_MUTATION_FLAG(${flag}): M8.5A rollout planner is strictly read-only and never executes migrations.`
      );
    }
    if (
      arg !== "--dry-run" &&
      arg !== "--write-report" &&
      arg !== "--summary" &&
      !arg.startsWith("--summary-path=") &&
      !arg.startsWith("--manual-path=") &&
      !arg.startsWith("--plan-path=") &&
      !arg.startsWith("--source-sha=")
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
    sourceSha: getArg("--source-sha=", null),
  };
}

function main() {
  const opts = parsePlannerCliArgs(process.argv.slice(2));
  const root = process.cwd();
  const expectedSourceSha =
    opts.sourceSha ||
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

  const rolloutPlan = JSON.parse(readFileSync(path.resolve(root, opts.planPath), "utf8"));
  const summaryAbs = path.resolve(root, opts.summaryPath);
  const manualAbs = path.resolve(root, opts.manualPath);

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
    expectedSourceSha,
  });

  if (opts.writeReport && !opts.dryRun) {
    const outDir = path.resolve(root, "tests/infra/.runtime");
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
