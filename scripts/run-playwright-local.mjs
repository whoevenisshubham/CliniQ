import { readFileSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { localConfiguration, sql } from "./local-supabase.mjs";
import { transactionBody } from "./migration-plan.mjs";

const cfg = localConfiguration();
const env = {
  ...process.env,
  APP_ORIGIN: "http://127.0.0.1:3000",
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
  NEXT_PUBLIC_SUPABASE_URL: cfg.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: cfg.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: cfg.SERVICE_ROLE_KEY,
  DEMO_SESSION_SECRET: process.env.DEMO_SESSION_SECRET || randomBytes(32).toString("hex"),
  NEXT_TELEMETRY_DISABLED: "1",
};

// Apply baseline portfolio seed migration if not yet present in this isolated DB, then link demo Auth accounts
const hasBaseline = sql("select exists(select 1 from public.workspaces where id='10000000-0000-4000-8000-000000000001')");
if (hasBaseline !== "t") {
  const seedSql = transactionBody(readFileSync("supabase/migrations/202612140002_rich_portfolio_seed.sql", "utf8"));
  sql(`BEGIN;\n${seedSql}\nCOMMIT;`);
}

execFileSync(process.execPath, ["scripts/seed-rich-demo.mjs"], {
  stdio: "inherit",
  env,
});

execFileSync("npm", ["run", "build"], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});

const server = spawn("npm", ["run", "start", "--", "-p", "3000"], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await delay(500);
  }
  throw new Error(`Timed out waiting for Next.js server at ${url}`);
}

try {
  await waitForServer("http://127.0.0.1:3000/api/build");
  execFileSync("npx", ["playwright", "test", "--reporter=list,github"], {
    stdio: "inherit",
    env: { ...env, PLAYWRIGHT_BASE_URL: "http://127.0.0.1:3000" },
    shell: process.platform === "win32",
  });
} finally {
  server.kill("SIGTERM");
}
