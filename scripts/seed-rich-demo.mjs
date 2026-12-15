import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { seedExpandedCohort } from "./seed-expanded-cohort.mjs";

/**
 * Idempotent synthetic demo linker and verifier.
 * Restricted strictly to synthetic demo accounts (is_demo = true).
 * Never overwrites real non-demo workspaces or user records.
 */

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment/.env.local.");
  process.exit(1);
}

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || "DemoCliniq!2026";

const DEMO_USERS = [
  { id: "10000000-0000-4000-8000-000000000101", email: "dr.arjun@cliniq.demo", role: "doctor", name: "Dr. Arjun Sharma" },
  { id: "10000000-0000-4000-8000-000000000102", email: "dr.kavita@cliniq.demo", role: "doctor", name: "Dr. Kavita Rao" },
  { id: "10000000-0000-4000-8000-000000000103", email: "reception@cliniq.demo", role: "receptionist", name: "Priya Nair" },
  { id: "10000000-0000-4000-8000-000000000104", email: "admin@cliniq.demo", role: "admin", name: "Vikram Mehta" },
  { id: "10000000-0000-4000-8000-000000000105", email: "research@cliniq.demo", role: "research", name: "Dr. Meera Iyer" },
  { id: "10000000-0000-4000-8000-000000000201", email: "priya.sharma@cliniq.demo", role: "patient", name: "Priya Sharma" },
  { id: "10000000-0000-4000-8000-000000000202", email: "ramesh.patel@cliniq.demo", role: "patient", name: "Ramesh Patel" },
  { id: "10000000-0000-4000-8000-000000000203", email: "anita.verma@cliniq.demo", role: "patient", name: "Anita Verma" },
  { id: "10000000-0000-4000-8000-000000000204", email: "suresh.kumar@cliniq.demo", role: "patient", name: "Suresh Kumar" },
  { id: "10000000-0000-4000-8000-000000000205", email: "meera.singh@cliniq.demo", role: "patient", name: "Meera Singh" },
  { id: "10000000-0000-4000-8000-000000000206", email: "vikram.malhotra@cliniq.demo", role: "patient", name: "Vikram Malhotra" },
];

async function main() {
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Safety gate: verify no non-demo production workspaces are mutated
  const { data: workspaces, error: wsErr } = await admin.from("workspaces").select("id, is_demo");
  if (wsErr) {
    throw new Error(`Failed to query workspaces: ${wsErr.message}`);
  }
  const hasNonDemo = (workspaces ?? []).some((w) => w.is_demo === false);
  if (hasNonDemo && process.env.ALLOW_DEMO_SEED_ALONGSIDE_REAL !== "true") {
    throw new Error("Refusing to seed demo users into an environment containing non-demo workspaces.");
  }

  // Ensure demo workspace row exists (migrations 202612140001/0002 should already be applied)
  const { data: demoWs } = await admin
    .from("workspaces")
    .select("id")
    .eq("id", "10000000-0000-4000-8000-000000000001")
    .maybeSingle();

  if (!demoWs) {
    throw new Error(
      "Demo workspace 10000000-0000-4000-8000-000000000001 not found. Apply migrations 202612140001 and 202612140002 first."
    );
  }

  const { data: listed, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listErr) throw new Error(`Auth listUsers failed: ${listErr.message}`);

  const byEmail = new Map((listed.users ?? []).map((u) => [String(u.email ?? "").toLowerCase(), u]));
  let createdAuth = 0;
  let linkedUsers = 0;

  for (const actor of DEMO_USERS) {
    const existingRow = await admin
      .from("users")
      .select("id, auth_user_id, is_demo")
      .eq("id", actor.id)
      .maybeSingle();

    if (existingRow.error) throw new Error(`User lookup failed for ${actor.email}: ${existingRow.error.message}`);
    if (!existingRow.data) {
      throw new Error(`Seeded user ${actor.email} missing in public.users; run migration 202612140002 first.`);
    }
    if (!existingRow.data.is_demo) {
      throw new Error(`Refusing to touch non-demo user record ${actor.email}`);
    }

    let authUser = byEmail.get(actor.email.toLowerCase());
    if (!authUser) {
      const created = await admin.auth.admin.createUser({
        email: actor.email,
        password: DEMO_PASSWORD,
        email_confirm: true,
        user_metadata: { name: actor.name, synthetic_demo: true },
      });
      if (created.error || !created.data.user) {
        throw new Error(`Auth createUser failed for ${actor.email}: ${created.error?.message}`);
      }
      authUser = created.data.user;
      createdAuth += 1;
    }

    if (existingRow.data.auth_user_id !== authUser.id) {
      const upd = await admin
        .from("users")
        .update({ auth_user_id: authUser.id })
        .eq("id", actor.id)
        .eq("is_demo", true);
      if (upd.error) throw new Error(`Failed linking auth_user_id for ${actor.email}: ${upd.error.message}`);
      linkedUsers += 1;
    }
  }

  const cohortSummary = await seedExpandedCohort(admin, {
    demoPassword: DEMO_PASSWORD,
    existingAuthByEmail: byEmail,
  });

  console.log(
    JSON.stringify({
      ok: true,
      workspaceId: "10000000-0000-4000-8000-000000000001",
      demoUsersVerified: DEMO_USERS.length,
      authCreated: createdAuth,
      authLinked: linkedUsers,
      expandedCohort: cohortSummary,
    })
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
