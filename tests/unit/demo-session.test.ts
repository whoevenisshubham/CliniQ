import { describe, expect, it } from "vitest";
import {
  hashDemoToken,
  isDemoAccountEmail,
  parseAndVerifyDemoCookie,
  signDemoCookie,
} from "@/lib/server/demo/session";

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
});
