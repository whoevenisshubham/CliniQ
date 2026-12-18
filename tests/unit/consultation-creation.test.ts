import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/http";

vi.mock("@/lib/server/scope", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/scope")>("@/lib/server/scope");
  return {
    ...actual,
    requireAuthContext: vi.fn(),
    resolveAuthorizedPatient: vi.fn(),
  };
});

import { POST } from "@/app/api/consultations/route";
import { requireAuthContext, resolveAuthorizedPatient } from "@/lib/server/scope";

const WORKSPACE_A = "10000000-0000-4000-8000-000000000001";
const WORKSPACE_B = "10000000-0000-4000-8000-000000000099";
const DOCTOR_ID = "10000000-0000-4000-8000-000000000010";
const PATIENT_ID = "10000000-0000-4000-8000-000000000201";

function makeRequest(body: Record<string, unknown>) {
  return new Request("http://localhost:3000/api/consultations", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/consultations atomic creation & workspace membership", () => {
  const rpcMock = vi.fn();

  beforeEach(() => {
    process.env.APP_ORIGIN = "http://localhost:3000";
    vi.clearAllMocks();
    vi.mocked(resolveAuthorizedPatient).mockResolvedValue({
      id: PATIENT_ID,
      name: "Priya Sharma",
    } as never);
    vi.mocked(requireAuthContext).mockResolvedValue({
      admin: { rpc: rpcMock } as never,
      client: {} as never,
      principal: {
        id: DOCTOR_ID,
        authUserId: "auth-doc",
        name: "Dr. Arjun",
        email: "dr.arjun@cliniq.demo",
        role: "doctor",
        memberships: [{ workspace_id: WORKSPACE_A, role: "doctor", status: "active" }],
        workspaces: [WORKSPACE_A],
      } as never,
    });
  });

  it("rejects unauthorized workspace_id outside active memberships with 403", async () => {
    const res = await POST(
      makeRequest({
        patient_id: PATIENT_ID,
        workspace_id: WORKSPACE_B,
        chief_complaint: "Fever",
      })
    );
    expect(res.status).toBe(403);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("initializes consultation, draft, and audit log atomically via create_consultation_atomic", async () => {
    rpcMock.mockResolvedValue({
      data: { id: "10000000-0000-4000-8000-000000000555", status: "active", workspace_id: WORKSPACE_A },
      error: null,
    });

    const res = await POST(
      makeRequest({
        patient_id: PATIENT_ID,
        workspace_id: WORKSPACE_A,
        chief_complaint: "Fever x 3 days",
      })
    );
    expect(res.status).toBe(201);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    const [fnName, args] = rpcMock.mock.calls[0];
    expect(fnName).toBe("create_consultation_atomic");
    expect(args.p_workspace_id).toBe(WORKSPACE_A);
    expect(Object.keys(args.p_snapshot).sort()).toEqual([
      "chief_complaint",
      "clinical_summary",
      "diagnosis",
      "lab_tests_ordered",
      "medications",
      "physical_examination",
      "symptoms",
      "vitals",
    ]);
  });

  it("fails cleanly without partial state when atomic initialization RPC errors", async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: new HttpError(500, "DRAFT_INIT_FAILED", "Simulated draft constraint failure"),
    });

    const res = await POST(
      makeRequest({
        patient_id: PATIENT_ID,
        chief_complaint: "Cough",
      })
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("DRAFT_INIT_FAILED");
  });

  it("requires explicit workspace_id when principal has multiple active workspaces", async () => {
    vi.mocked(requireAuthContext).mockResolvedValueOnce({
      admin: { rpc: rpcMock } as never,
      client: {} as never,
      principal: {
        id: DOCTOR_ID,
        authUserId: "auth-doc",
        name: "Dr. Arjun",
        email: "dr.arjun@cliniq.demo",
        role: "doctor",
        memberships: [
          { workspace_id: WORKSPACE_A, role: "doctor", status: "active" },
          { workspace_id: WORKSPACE_B, role: "doctor", status: "active" },
        ],
      } as never,
    });

    const res = await POST(
      makeRequest({
        patient_id: PATIENT_ID,
        chief_complaint: "Fever",
      })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("WORKSPACE_SELECTION_REQUIRED");
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("forwards Idempotency-Key header to create_consultation_atomic", async () => {
    rpcMock.mockResolvedValue({
      data: { id: "10000000-0000-4000-8000-000000000555", status: "active", workspace_id: WORKSPACE_A },
      error: null,
    });

    const req = new Request("http://localhost:3000/api/consultations", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "idempotency-key": "retry-key-123",
      },
      body: JSON.stringify({
        patient_id: PATIENT_ID,
        chief_complaint: "Fever",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    expect(rpcMock.mock.calls[0][1].p_idempotency_key).toBe("retry-key-123");
  });

  it("rejects unauthorized roles before calling admin.rpc(create_consultation_atomic) and never uses user-scoped client.rpc", async () => {
    const userClientRpc = vi.fn();
    vi.mocked(requireAuthContext).mockResolvedValueOnce({
      admin: { rpc: rpcMock } as never,
      client: { rpc: userClientRpc } as never,
      principal: {
        id: PATIENT_ID,
        authUserId: "auth-patient",
        name: "Priya Sharma",
        email: "priya.sharma@cliniq.demo",
        role: "patient",
        memberships: [{ workspace_id: WORKSPACE_A, role: "patient", status: "active" }],
        workspaces: [WORKSPACE_A],
      } as never,
    });

    const denied = await POST(
      makeRequest({
        patient_id: PATIENT_ID,
        workspace_id: WORKSPACE_A,
        chief_complaint: "Fever",
      })
    );
    expect(denied.status).toBe(403);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(userClientRpc).not.toHaveBeenCalled();
  });
});
