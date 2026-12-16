import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { localConfiguration } from "./local-supabase.mjs";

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

// Seed synthetic @cliniq.demo accounts & baseline fixtures into isolated local Supabase
execFileSync(process.execPath, ["scripts/seed-rich-demo.mjs"], {
  stdio: "inherit",
  env,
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
  execFileSync("npx", ["playwright", "test"], {
    stdio: "inherit",
    env: { ...env, PLAYWRIGHT_BASE_URL: "http://127.0.0.1:3000" },
    shell: process.platform === "win32",
  });
} finally {
  server.kill("SIGTERM");
}
