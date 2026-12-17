import { describe, expect, it, vi, afterEach } from "vitest";
import {
  demoCookieOptions,
  extractAuthSessionId,
  getVerifiedAuthSessionId,
  hashDemoToken,
  isDemoAccountEmail,
  parseAndVerifyDemoCookie,
  signDemoCookie,
} from "@/lib/server/demo/session";
import type { SupabaseClient } from "@supabase/supabase-js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("demo session cookie signing and verification", () => {
  it("verifies valid signed demo cookies and rejects tampered or malformed cookies", () => {
    const sid = "10000000-0000-4000-8000-000000000999";
    const token = "abcdefghijklmnop123456";
    const signed = signDemoCookie(sid, token);

    const parsed = parseAndVerifyDemoCookie(signed);
    expect(parsed).toEqual({
      sessionId: sid,
      tokenHash: hashDemoToken(token),
    });

    // Tampered signature
    expect(parseAndVerifyDemoCookie(`${signed}x`)).toBeNull();
    // Tampered sessionId
    const parts = signed.split(".");
    expect(parseAndVerifyDemoCookie(`20000000-0000-4000-8000-000000000999.${parts[1]}.${parts[2]}`)).toBeNull();
    // Malformed
    expect(parseAndVerifyDemoCookie("not-a-cookie")).toBeNull();
    expect(parseAndVerifyDemoCookie(undefined)).toBeNull();
  });

  it("identifies @cliniq.demo accounts strictly", () => {
    expect(isDemoAccountEmail("dr.arjun@cliniq.demo")).toBe(true);
    expect(isDemoAccountEmail("PRIYA.SHARMA@CLINIQ.DEMO")).toBe(true);
    expect(isDemoAccountEmail("real.doctor@hospital.org")).toBe(false);
    expect(isDemoAccountEmail(null)).toBe(false);
  });

  it("extracts session_id from JWT payload safely and binds cookie options", () => {
    const validSid = "10000000-0000-4000-8000-000000000123";
    const payload = Buffer.from(JSON.stringify({ sub: "u1", session_id: validSid })).toString("base64url");
    expect(extractAuthSessionId(`hdr.${payload}.sig`)).toBe(validSid);
    const badSidPayload = Buffer.from(JSON.stringify({ sub: "u1", session_id: "sid-abc-123" })).toString("base64url");
    expect(extractAuthSessionId(`hdr.${badSidPayload}.sig`)).toBeNull();
    expect(extractAuthSessionId("invalid")).toBeNull();
    expect(extractAuthSessionId(undefined)).toBeNull();

    vi.stubEnv("NODE_ENV", "production");
    const opts = demoCookieOptions(new Date(Date.now() + 600_000).toISOString());
    expect(opts.httpOnly).toBe(true);
    expect(opts.secure).toBe(true);
    expect(opts.maxAge).toBeGreaterThanOrEqual(590);
    expect(opts.maxAge).toBeLessThanOrEqual(600);
  });

  it("verifies Auth session_id exclusively via getClaims() and never falls back to unverified JWT decoding", async () => {
    const authUserId = "10000000-0000-4000-8000-000000000010";
    const validSid = "20000000-0000-4000-8000-000000000020";
    const fakePayload = Buffer.from(JSON.stringify({ sub: authUserId, session_id: validSid })).toString("base64url");
    const unverifiedJwt = `hdr.${fakePayload}.sig`;

    const okClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: authUserId, session_id: validSid } }, error: null }),
      },
    } as unknown as SupabaseClient;
    expect(await getVerifiedAuthSessionId(okClient, authUserId, unverifiedJwt)).toBe(validSid);

    const mismatchSubClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: "other-user", session_id: validSid } }, error: null }),
      },
    } as unknown as SupabaseClient;
    expect(await getVerifiedAuthSessionId(mismatchSubClient, authUserId, unverifiedJwt)).toBeNull();

    const nonUuidSidClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: authUserId, session_id: "not-a-uuid" } }, error: null }),
      },
    } as unknown as SupabaseClient;
    expect(await getVerifiedAuthSessionId(nonUuidSidClient, authUserId, unverifiedJwt)).toBeNull();

    const errorClient = {
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: null, error: new Error("invalid signature") }),
      },
    } as unknown as SupabaseClient;
    expect(await getVerifiedAuthSessionId(errorClient, authUserId, unverifiedJwt)).toBeNull();

    const throwClient = {
      auth: {
        getClaims: vi.fn().mockRejectedValue(new Error("network failure")),
      },
    } as unknown as SupabaseClient;
    expect(await getVerifiedAuthSessionId(throwClient, authUserId, unverifiedJwt)).toBeNull();

    const noClaimsMethodClient = { auth: {} } as unknown as SupabaseClient;
    expect(await getVerifiedAuthSessionId(noClaimsMethodClient, authUserId, unverifiedJwt)).toBeNull();
  });
});
