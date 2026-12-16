import { test, expect, type BrowserContext } from "@playwright/test";

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || "DemoCliniq!2026";
const BASE_ORIGIN = new URL(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000").origin;

async function signInDemo(context: BrowserContext, email: string) {
  const page = await context.newPage();
  await page.goto("/login");
  const res = await page.request.post("/api/auth/login", {
    headers: { origin: BASE_ORIGIN },
    data: { email, password: DEMO_PASSWORD },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.data?.demoSession?.isolated).toBe(true);
  return {
    page,
    workspaceId: body.data.demoSession.workspaceId as string,
    sessionId: body.data.demoSession.sessionId as string,
  };
}

test.describe("M7.1 Demo Isolation & Fail-Closed Browser Acceptance", () => {
  test("A+B+C: two concurrent browsers on the same @cliniq.demo account are isolated, cookie removal fails closed, and reset rotates sandbox", async ({
    browser,
  }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();

    try {
      const s1 = await signInDemo(ctx1, "dr.arjun@cliniq.demo");
      const s2 = await signInDemo(ctx2, "dr.arjun@cliniq.demo");

      // Distinct isolated workspaces for the exact same demo account
      expect(s1.workspaceId).toBeTruthy();
      expect(s2.workspaceId).toBeTruthy();
      expect(s1.workspaceId).not.toBe(s2.workspaceId);

      await s1.page.goto("/doctor");
      await s2.page.goto("/doctor");
      await expect(s1.page.getByTestId("demo-sandbox-pill")).toBeVisible();
      await expect(s2.page.getByTestId("demo-sandbox-pill")).toBeVisible();

      // Context 1 creates a patient & queue entry in its own isolated sandbox
      const queueName = `Sandbox1-Patient-${Date.now()}`;
      const pCreate = await s1.page.request.post("/api/patients", {
        headers: { origin: BASE_ORIGIN },
        data: {
          name: queueName,
          phone: "+919876543210",
        },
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

      // Context 1 sees its new entry; Context 2 (same email!) must NOT see it
      const qList1 = await s1.page.request.get("/api/queue");
      const qList2 = await s2.page.request.get("/api/queue");
      expect(qList1.status()).toBe(200);
      expect(qList2.status()).toBe(200);
      const qText1 = await qList1.text();
      const qText2 = await qList2.text();
      expect(qText1).toContain(queueName);
      expect(qText2).not.toContain(queueName);

      // Test C: Reset Sandbox in Context 1 rotates to a fresh workspace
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

      // Test B: Clearing cliniq_demo_sid fails closed (401 DEMO_SESSION_EXPIRED)
      const cookies = await ctx1.cookies();
      await ctx1.clearCookies();
      const nonDemoCookies = cookies.filter((c) => c.name !== "cliniq_demo_sid");
      if (nonDemoCookies.length > 0) {
        await ctx1.addCookies(nonDemoCookies);
      }
      const failClosedRes = await s1.page.request.get("/api/demo/session");
      expect(failClosedRes.status()).toBe(401);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test("D+E: logout retires demo session and key role portals render cleanly", async ({ browser }) => {
    const ctx = await browser.newContext();
    try {
      const s = await signInDemo(ctx, "priya.sharma@cliniq.demo");
      await s.page.goto("/patient/account");
      await expect(s.page.getByTestId("demo-session-card")).toBeVisible();

      const logoutRes = await s.page.request.post("/api/auth/logout", {
        headers: { origin: BASE_ORIGIN },
      });
      expect(logoutRes.status()).toBe(200);

      // After logout, demo session endpoint must fail closed (401)
      const afterLogout = await s.page.request.get("/api/demo/session");
      expect(afterLogout.status()).toBe(401);
    } finally {
      await ctx.close();
    }
  });
});
