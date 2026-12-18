/// <reference types="vite/client" />
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/http";
import { requirePrincipal } from "@/lib/server/auth/context";

vi.mock("@/lib/server/auth/context", () => ({
  requirePrincipal: vi.fn(),
  requireRole: vi.fn(),
  resolvePrincipal: vi.fn(),
}));
vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: vi.fn(async () => {
    await requirePrincipal();
    return {};
  }),
  getSupabaseAdminClient: vi.fn(() => {
    throw new Error("Privileged client invoked");
  }),
}));

type EndpointHandler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> }
) => Promise<Response> | Response;

const modules = import.meta.glob<Record<string, EndpointHandler>>("../../src/app/api/**/route.ts", {
  eager: true,
});

const PUBLIC_OR_INTERNAL_PREFIXES = [
  "../../src/app/api/build/route.ts",
  "../../src/app/api/auth/",
  "../../src/app/api/internal/",
  "../../src/app/api/verify/",
];

const REMOVED_ROUTES = ["../../src/app/api/seed/route.ts"];

const allExports = Object.entries(modules).flatMap(([path, handlers]) =>
  Object.entries(handlers)
    .filter(([method]) => ["GET", "POST", "PATCH", "PUT", "DELETE"].includes(method))
    .map(([method, handler]) => ({ path, method, handler }))
);

const removedExports = allExports.filter((e) => REMOVED_ROUTES.includes(e.path));

const authenticatedExports = allExports.filter(
  (e) =>
    !REMOVED_ROUTES.includes(e.path) &&
    !PUBLIC_OR_INTERNAL_PREFIXES.some((prefix) =>
      prefix.endsWith(".ts") ? e.path === prefix : e.path.startsWith(prefix)
    )
);

const mutatingExports = authenticatedExports.filter((e) =>
  ["POST", "PATCH", "PUT", "DELETE"].includes(e.method)
);

beforeEach(() => {
  vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Network access forbidden in offline tests");
    })
  );
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function buildRequest(method: string, origin = "http://localhost:3000", path = "") {
  const headers: Record<string, string> = {
    origin,
    cookie:
      "nexusmd_session=" +
      Buffer.from(JSON.stringify({ id: "doctor-demo", role: "admin" })).toString("base64"),
  };
  let body: BodyInit | undefined;
  if (method !== "GET") {
    const isMultipart = path.includes("prescription-scan") || path.includes("documents/[id]/versions");
    if (isMultipart) {
      const fd = new FormData();
      fd.append("file", new File(["%PDF-1.4\n"], "test.pdf", { type: "application/pdf" }));
      fd.append("title", "Test Document");
      body = fd;
    } else {
      headers["content-type"] = "application/json";
      body = "{}";
    }
  }
  if (path.includes("/speech/live")) {
    headers["upgrade"] = "websocket";
  }
  return new Request("http://localhost:3000/api/test", {
    method,
    headers,
    body,
  });
}

const dummyContext = {
  params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000001", hash: "deadbeef" }),
};

it("classifies every API route into removed, public/internal, or authenticated", () => {
  expect(removedExports.length).toBeGreaterThanOrEqual(1);
  expect(authenticatedExports.length).toBeGreaterThanOrEqual(40);
  expect(allExports.length).toBe(
    removedExports.length +
      authenticatedExports.length +
      allExports.filter((e) =>
        PUBLIC_OR_INTERNAL_PREFIXES.some((prefix) =>
          prefix.endsWith(".ts") ? e.path === prefix : e.path.startsWith(prefix)
        )
      ).length
  );
});

it.each(removedExports)(
  "$method $path stays permanently removed (410 ENDPOINT_REMOVED)",
  async ({ method, handler }) => {
    vi.mocked(requirePrincipal).mockResolvedValue({
      id: "test",
      authUserId: "test",
      name: "Synthetic",
      email: "synthetic@example.test",
      role: "admin",
      memberships: [],
    });
    const response = await handler(buildRequest(method), dummyContext);
    expect(response.status).toBe(410);
    const body = await response.json();
    expect(body.error.code).toBe("ENDPOINT_REMOVED");
  }
);

it.each(authenticatedExports)(
  "$method $path rejects unauthenticated/forged sessions with 401 and no-store headers",
  async ({ method, path, handler }) => {
    vi.mocked(requirePrincipal).mockRejectedValue(
      new HttpError(401, "AUTH_REQUIRED", "Sign in to continue.")
    );
    const response = await handler(buildRequest(method, "http://localhost:3000", path), dummyContext);
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).not.toContain("token");
  }
);

it.each(mutatingExports)(
  "$method $path rejects cross-origin mutations with 403",
  async ({ method, path, handler }) => {
    vi.mocked(requirePrincipal).mockResolvedValue({
      id: "test",
      authUserId: "test",
      name: "Synthetic",
      email: "synthetic@example.test",
      role: "doctor",
      memberships: [],
    });
    const response = await handler(buildRequest(method, "https://attacker.invalid", path), dummyContext);
    expect(response.status).toBe(403);
  }
);
