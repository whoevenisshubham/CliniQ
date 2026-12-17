import { test, expect, type BrowserContext } from "@playwright/test";

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || "DemoCliniq!2026";
const BASE_ORIGIN = new URL(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000").origin;

async function signInViaLoginForm(context: BrowserContext, email: string, expectedPathPrefix: string) {
  const page = await context.newPage();
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(DEMO_PASSWORD);
  await Promise.all([
    page.waitForURL((url) => url.pathname.startsWith(expectedPathPrefix), { timeout: 20_000 }),
    page.locator('button[type="submit"]').click(),
  ]);
  const sessionRes = await page.request.get("/api/demo/session");
  expect(sessionRes.status()).toBe(200);
  const sessionJson = await sessionRes.json();
  expect(sessionJson.isolated).toBe(true);
  return {
    page,
    workspaceId: sessionJson.workspaceId as string,
    sessionId: sessionJson.sessionId as string,
  };
}

test.describe("M7.2 Demo Isolation, Auth Binding & Real-UI Acceptance", () => {
  test("A+B: same-account visible login isolation, cross-browser cookie theft rejection, and sandbox reset", async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();

    try {
      const s1 = await signInViaLoginForm(ctx1, "dr.arjun@cliniq.demo", "/doctor");
      const s2 = await signInViaLoginForm(ctx2, "dr.arjun@cliniq.demo", "/doctor");

      expect(s1.workspaceId).toBeTruthy();
      expect(s2.workspaceId).toBeTruthy();
      expect(s1.workspaceId).not.toBe(s2.workspaceId);

      await expect(s1.page.getByTestId("demo-sandbox-pill")).toBeVisible();
      await expect(s2.page.getByTestId("demo-sandbox-pill")).toBeVisible();
      await expect(s1.page.getByText(/Synced \(Polling\)|Live \(Realtime\)/)).toBeVisible({ timeout: 10_000 });

      // Context 1 creates a patient & queue entry in its own isolated sandbox
      const queueName = `Sandbox1-Patient-${Date.now()}`;
      const pCreate = await s1.page.request.post("/api/patients", {
        headers: { origin: BASE_ORIGIN },
        data: { name: queueName, phone: "+919876543210" },
      });
      expect(pCreate.status()).toBeLessThan(300);
      const pJson = await pCreate.json();
      const createdPatientId = pJson.patient?.id as string;
      expect(createdPatientId).toBeTruthy();

      const qCreate = await s1.page.request.post("/api/queue", {
        headers: { origin: BASE_ORIGIN },
        data: {
          patient_id: createdPatientId,
          patient_name: queueName,
          priority: "urgent",
          reason: "E2E isolation check",
          visit_type: "walk-in",
        },
      });
      expect(qCreate.status()).toBeLessThan(300);

      // Context 1 sees its entry in API + rendered Doctor queue DOM; Context 2 (same email!) must NOT see it
      const qList1 = await s1.page.request.get("/api/queue");
      const qList2 = await s2.page.request.get("/api/queue");
      expect(qList1.status()).toBe(200);
      expect(qList2.status()).toBe(200);
      expect(await qList1.text()).toContain(queueName);
      expect(await qList2.text()).not.toContain(queueName);
      await s1.page.reload({ waitUntil: "domcontentloaded" });
      await expect(s1.page.getByText(queueName).first()).toBeVisible({ timeout: 15_000 });
      const s2Overview = s2.page.waitForResponse(
        (r) => r.url().includes("/api/doctor/overview") && r.request().method() === "GET"
      );
      await s2.page.reload({ waitUntil: "domcontentloaded" });
      expect((await s2Overview).status()).toBe(200);
      await expect(s2.page.getByText(queueName)).toHaveCount(0);

      // Copied cliniq_demo_sid from Context 1 into Context 2 must fail closed (auth_session_id mismatch!)
      const ctx1Cookies = await ctx1.cookies();
      const s1DemoCookie = ctx1Cookies.find((c) => c.name === "cliniq_demo_sid");
      expect(s1DemoCookie).toBeTruthy();
      const ctx2Cookies = await ctx2.cookies();
      const ctx2NonDemo = ctx2Cookies.filter((c) => c.name !== "cliniq_demo_sid");
      await ctx2.clearCookies();
      await ctx2.addCookies([...ctx2NonDemo, s1DemoCookie!]);
      const stolenRes = await s2.page.request.get("/api/demo/session");
      expect(stolenRes.status()).toBe(401);

      // Verify Doctor can navigate to patients chart BEFORE reset and see created synthetic patient in DOM
      await s1.page.getByRole("link", { name: "Patients" }).first().click();
      await expect(s1.page).toHaveURL(/\/doctor\/patients/);
      await expect(s1.page.getByText("Total Patients")).toBeVisible({ timeout: 15_000 });
      await expect(s1.page.getByText(queueName).first()).toBeVisible({ timeout: 15_000 });
      await s1.page.getByRole("link", { name: "Doctor Dashboard" }).first().click();
      await expect(s1.page).toHaveURL(/\/doctor$/);

      // Reset Sandbox in Context 1 rotates to a fresh workspace
      await s1.page.getByTestId("demo-sandbox-pill").click();
      await s1.page.getByTestId("demo-reset-trigger").click();
      const resetPromise = s1.page.waitForResponse(
        (r) => r.url().includes("/api/demo/session") && r.request().method() === "POST"
      );
      await s1.page.getByTestId("demo-reset-confirm").click();
      const resetResp = await resetPromise;
      expect(resetResp.status()).toBe(200);
      await s1.page.waitForLoadState("networkidle");
      const afterResetRes = await s1.page.request.get("/api/demo/session");
      expect(afterResetRes.status()).toBe(200);
      const resetJson = await afterResetRes.json();
      expect(resetJson.workspaceId).toBeTruthy();
      expect(resetJson.workspaceId).not.toBe(s1.workspaceId);
      expect(resetJson.workspaceId).not.toBe(s2.workspaceId);

      // Verify Doctor chart reflects clean post-reset workspace (pre-reset patient absent, controls rendered)
      await expect(s1.page.getByText(/Physician Command Center|Today's Patients/i).first()).toBeVisible();
      await s1.page.getByRole("link", { name: "Patients" }).first().click();
      await expect(s1.page).toHaveURL(/\/doctor\/patients/);
      await expect(s1.page.getByText("Total Patients")).toBeVisible({ timeout: 15_000 });
      await expect(s1.page.getByText(queueName)).toHaveCount(0);
      await s1.page.getByRole("link", { name: "Active Consult" }).first().click();
      await expect(s1.page).toHaveURL(/\/consultations/);
      await expect(s1.page.getByText(/No Active Consultation|Live Encounter/i).first()).toBeVisible({ timeout: 15_000 });
      // Process-local SSE is retired (410)
      expect((await s1.page.request.get("/api/queue/stream")).status()).toBe(410);

      // Removing cliniq_demo_sid fails closed (401)
      const afterCookies = await ctx1.cookies();
      await ctx1.clearCookies();
      const nonDemoOnly = afterCookies.filter((c) => c.name !== "cliniq_demo_sid");
      if (nonDemoOnly.length > 0) await ctx1.addCookies(nonDemoOnly);
      expect((await s1.page.request.get("/api/demo/session")).status()).toBe(401);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test("C: reset is blocked with visible 409 conflict while a consultation is active", async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const s = await signInViaLoginForm(ctx, "dr.arjun@cliniq.demo", "/doctor");
      const patsRes = await s.page.request.get("/api/patients");
      expect(patsRes.status()).toBe(200);
      const patsJson = await patsRes.json();
      const firstPatientId = patsJson.patients?.[0]?.id as string;
      expect(firstPatientId).toBeTruthy();

      const cRes = await s.page.request.post("/api/consultations", {
        headers: { origin: BASE_ORIGIN },
        data: {
          patient_id: firstPatientId,
          chief_complaint: "Active consultation blocking reset",
          consultation_type: "general",
        },
      });
      expect(cRes.status()).toBeLessThan(300);

      await s.page.getByTestId("demo-sandbox-pill").click();
      await s.page.getByTestId("demo-reset-trigger").click();
      const conflictPromise = s.page.waitForResponse(
        (r) => r.url().includes("/api/demo/session") && r.request().method() === "POST"
      );
      await s.page.getByTestId("demo-reset-confirm").click();
      const conflictResp = await conflictPromise;
      expect(conflictResp.status()).toBe(409);
      await expect(s.page.getByTestId("demo-sandbox-popover")).toContainText(/active/i);

      // Workspace remains unchanged and usable, and Active Consultation UI renders real controls
      const checkAfter = await s.page.request.get("/api/demo/session");
      expect(checkAfter.status()).toBe(200);
      expect((await checkAfter.json()).workspaceId).toBe(s.workspaceId);

      await s.page.getByRole("link", { name: "Active Consult" }).first().click();
      await expect(s.page).toHaveURL(/\/consultations/);
      await expect(s.page.getByText("Live Encounter")).toBeVisible({ timeout: 15_000 });
      await expect(s.page.getByRole("button", { name: /Diffs \(/i })).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("D1: patient visible appointments, prescriptions, account & sign-out retirement", async ({ browser }) => {
    const patCtx = await browser.newContext();
    try {
      const s = await signInViaLoginForm(patCtx, "priya.sharma@cliniq.demo", "/patient");
      await s.page.getByRole("link", { name: /Appointments/i }).first().click();
      await expect(s.page).toHaveURL(/\/patient\/appointments/);
      await expect(s.page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();
      await expect(s.page.getByText("Live Waiting Room")).toBeVisible();
      await expect(s.page.getByText("Upcoming Appointments")).toBeVisible();
      await expect(s.page.getByRole("button", { name: /Book Appointment/i })).toBeVisible();

      await s.page.getByRole("link", { name: /Prescriptions/i }).first().click();
      await expect(s.page).toHaveURL(/\/patient\/prescriptions/);
      await expect(s.page.locator("main")).toBeVisible();

      await s.page.getByRole("link", { name: /My Account/i }).first().click();
      await expect(s.page).toHaveURL(/\/patient\/account/);
      await expect(s.page.getByTestId("demo-session-card")).toBeVisible();

      // Click actual visible Sign Out button in sidebar -> redirects to /login and retires session
      await Promise.all([
        s.page.waitForURL((url) => url.pathname.startsWith("/login"), { timeout: 15_000 }),
        s.page.getByRole("button", { name: "Sign Out" }).first().click(),
      ]);
      expect((await s.page.request.get("/api/demo/session")).status()).toBe(401);
    } finally {
      await patCtx.close();
    }
  });

  test("D2: receptionist visible UI patient intake, queue submission & doctor action denial", async ({ browser }) => {
    const recCtx = await browser.newContext();
    try {
      const rec = await signInViaLoginForm(recCtx, "reception@cliniq.demo", "/receptionist");
      await expect(rec.page.getByTestId("demo-sandbox-pill")).toBeVisible();
      await expect(rec.page.getByText("Front Desk Command Center")).toBeVisible();
      await expect(rec.page.getByText(/Synced \(Polling\)|Live \(Realtime\)/)).toBeVisible({ timeout: 10_000 });

      // Create synthetic patient and add to queue through the visible Receptionist UI
      const recPatientName = `E2E-Rec-${Date.now()}`;
      await rec.page.getByRole("button", { name: "Register Patient" }).click();
      await rec.page.getByPlaceholder("Patient's full name").fill(recPatientName);
      await rec.page.getByPlaceholder("+91 98765 43210").fill("+919876543219");
      const patientPost = rec.page.waitForResponse(
        (r) => r.url().includes("/api/patients") && r.request().method() === "POST"
      );
      await rec.page.getByRole("button", { name: /Register & Add to Queue/i }).click();
      expect((await patientPost).status()).toBeLessThan(300);

      await expect(rec.page.getByPlaceholder(/Fever for 3 days/i)).toBeVisible();
      await rec.page.getByPlaceholder(/Fever for 3 days/i).fill("M8.3 visible UI queue intake");
      const queuePost = rec.page.waitForResponse(
        (r) => r.url().includes("/api/queue") && r.request().method() === "POST"
      );
      await rec.page.getByRole("button", { name: "Add to Queue" }).last().click();
      expect((await queuePost).status()).toBeLessThan(300);
      await expect(rec.page.getByText(recPatientName).first()).toBeVisible({ timeout: 10_000 });

      // Receptionist cannot perform doctor-only consultation creation
      const docOnly = await rec.page.request.post("/api/consultations", {
        headers: { origin: BASE_ORIGIN },
        data: { patient_id: "20000000-0000-4000-8000-000000000001", chief_complaint: "Denied" },
      });
      expect(docOnly.status()).toBe(403);
    } finally {
      await recCtx.close();
    }
  });

  test("D3: admin analytics & audit visible UI and foreign-workspace isolation", async ({ browser }) => {
    const admCtx = await browser.newContext();
    try {
      const adm = await signInViaLoginForm(admCtx, "admin@cliniq.demo", "/admin");
      await expect(adm.page.getByTestId("demo-sandbox-pill")).toBeVisible();

      await adm.page.getByRole("link", { name: "Analytics" }).first().click();
      await expect(adm.page).toHaveURL(/\/admin\/analytics/);
      await expect(adm.page.getByText("Clinical & Revenue Analytics")).toBeVisible();
      await expect(adm.page.getByText("Total Revenue")).toBeVisible();

      await adm.page.getByRole("link", { name: "Audit Trail" }).first().click();
      await expect(adm.page).toHaveURL(/\/admin\/audit/);
      await expect(adm.page.getByRole("heading", { name: "Audit Trail" })).toBeVisible();
      await expect(adm.page.getByText(/tamper-evident log/i)).toBeVisible();

      // Admin cannot query a foreign workspace via query parameter and leak foreign data
      const baselineAnalytics = await adm.page.request.get("/api/admin/analytics");
      const foreignAnalytics = await adm.page.request.get(
        "/api/admin/analytics?workspace_id=00000000-0000-4000-8000-000000000999"
      );
      expect([200, 403]).toContain(foreignAnalytics.status());
      expect(await foreignAnalytics.text()).not.toContain("00000000-0000-4000-8000-000000000999");
      if (foreignAnalytics.status() === 200) {
        expect(await foreignAnalytics.json()).toEqual(await baselineAnalytics.json());
      }
    } finally {
      await admCtx.close();
    }
  });
});
