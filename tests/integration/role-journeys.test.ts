import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { localConfiguration, root } from "../../scripts/local-supabase.mjs";
import { GET as doctorOverview } from "@/app/api/doctor/overview/route";
import { GET as queueGet, POST as queuePost } from "@/app/api/queue/route";
import { GET as patientsGet } from "@/app/api/patients/route";
import { POST as consultationsPost } from "@/app/api/consultations/route";
import { GET as emrGet } from "@/app/api/consultations/[id]/emr/route";
import { GET as adminAnalytics } from "@/app/api/admin/analytics/route";
import { GET as adminAudit } from "@/app/api/audit/route";

type Jar = {
  getAll: () => { name: string; value: string }[];
  set: (name: string, value: string) => void;
  delete: (name: string) => void;
};

const state = vi.hoisted(() => ({ jar: null as Jar | null }));
vi.mock("next/headers", () => ({ cookies: async () => state.jar }));

const cfg = localConfiguration();
const fixture = JSON.parse(readFileSync(root + "/tests/infra/.runtime/fixture.json", "utf8"));
const { actors, ids } = fixture;
const origin = "http://localhost:3000";

const clients: Record<string, SupabaseClient> = {};
const jars: Record<string, Jar> = {};

function make() {
  const values = new Map<string, string>();
  const jar: Jar = {
    getAll: () => [...values].map(([name, value]) => ({ name, value })),
    set: (n, v) => {
      values.set(n, v);
    },
    delete: (n) => {
      values.delete(n);
    },
  };
  return {
    jar,
    client: createServerClient(cfg.API_URL, cfg.ANON_KEY, {
      cookies: { getAll: jar.getAll, setAll: (vs) => vs.forEach((v) => jar.set(v.name, v.value)) },
    }),
  };
}

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", cfg.API_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", cfg.ANON_KEY);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", cfg.SERVICE_ROLE_KEY);
  vi.stubEnv("APP_ORIGIN", origin);

  for (const name of ["doctorA", "reception", "patientA", "admin", "doctorB"]) {
    const { jar, client } = make();
    const a = actors[name];
    expect((await client.auth.signInWithPassword({ email: a.email, password: a.password })).error).toBeNull();
    clients[name] = client;
    jars[name] = jar;
  }
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("M7 end-to-end role journey smoke tests (isolated DB + real Auth)", () => {
  it("Receptionist journey: registers queue entry for doctorA and is denied clinical EMR draft reads", async () => {
    state.jar = jars.reception;
    const pRes = await patientsGet(new Request(`${origin}/api/patients`));
    expect(pRes.status).toBe(200);

    const qRes = await queuePost(
      new Request(`${origin}/api/queue`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          patient_id: ids.patientA,
          patient_name: "Synthetic Patient",
          doctor_id: actors.doctorA.appId,
          priority: "normal",
          reason: "E2E smoke check-in",
          visit_type: "appointment",
        }),
      })
    );
    expect(qRes.status).toBe(201);

    const listRes = await queueGet(new Request(`${origin}/api/queue`));
    expect(listRes.status).toBe(200);

    // Receptionist cannot read clinical EMR draft
    const emrRes = await emrGet(new Request(`${origin}/api/consultations/${ids.visitA}/emr`), {
      params: Promise.resolve({ id: ids.visitA }),
    });
    expect(emrRes.status).toBe(404);
  });

  it("Doctor journey: loads overview, creates atomic consultation, reads EMR, and blocks cross-workspace", async () => {
    state.jar = jars.doctorA;
    const ovRes = await doctorOverview(new Request(`${origin}/api/doctor/overview`));
    expect(ovRes.status).toBe(200);

    const cRes = await consultationsPost(
      new Request(`${origin}/api/consultations`, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "idempotency-key": `e2e-${randomUUID()}`,
        },
        body: JSON.stringify({
          patient_id: ids.patientA,
          chief_complaint: "E2E cough and fever",
          consultation_type: "general",
        }),
      })
    );
    expect(cRes.status).toBe(201);
    const created = (await cRes.json()).consultation;
    expect(created.id).toBeTruthy();

    const emrRes = await emrGet(new Request(`${origin}/api/consultations/${created.id}/emr`), {
      params: Promise.resolve({ id: created.id }),
    });
    expect(emrRes.status).toBe(200);

    // doctorB (workspaceB) cannot read doctorA's consultation EMR
    state.jar = jars.doctorB;
    const denied = await emrGet(new Request(`${origin}/api/consultations/${created.id}/emr`), {
      params: Promise.resolve({ id: created.id }),
    });
    expect(denied.status).toBe(404);
  });

  it("Patient journey: cannot access unapproved clinician EMR drafts or admin analytics", async () => {
    state.jar = jars.patientA;
    const emrRes = await emrGet(new Request(`${origin}/api/consultations/${ids.visitA}/emr`), {
      params: Promise.resolve({ id: ids.visitA }),
    });
    expect(emrRes.status).toBe(404);

    const admRes = await adminAnalytics(new Request(`${origin}/api/admin/analytics`));
    expect(admRes.status).toBe(403);
  });

  it("Admin journey: inspects workspace analytics and audit log while denied clinical draft reads", async () => {
    state.jar = jars.admin;
    const [anRes, auRes] = await Promise.all([
      adminAnalytics(new Request(`${origin}/api/admin/analytics`)),
      adminAudit(new Request(`${origin}/api/audit`)),
    ]);
    expect(anRes.status).toBe(200);
    expect(auRes.status).toBe(200);

    const emrRes = await emrGet(new Request(`${origin}/api/consultations/${ids.visitA}/emr`), {
      params: Promise.resolve({ id: ids.visitA }),
    });
    expect(emrRes.status).toBe(404);
  });
});
