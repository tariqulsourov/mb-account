import { describe, expect, it } from "vitest";
import { planGoogleProfileSync, readGoogleIdTokenClaims } from "../src/lib/account-link";
import { decideOtpSend } from "../src/lib/otp-throttle";

function fakeIdToken(claims: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "RS256" })}.${enc(claims)}.signature`;
}

describe("readGoogleIdTokenClaims", () => {
  it("reads email, verification, name and picture", () => {
    const token = fakeIdToken({ email: "Rina@Gmail.com", email_verified: true, name: " Rina Akter ", picture: "https://x/p.jpg" });
    expect(readGoogleIdTokenClaims(token)).toEqual({
      email: "rina@gmail.com",
      emailVerified: true,
      name: "Rina Akter",
      picture: "https://x/p.jpg",
    });
  });

  it("returns null for missing or broken tokens", () => {
    expect(readGoogleIdTokenClaims(null)).toBeNull();
    expect(readGoogleIdTokenClaims("not-a-jwt")).toBeNull();
    expect(readGoogleIdTokenClaims("a.%%%.c")).toBeNull();
  });
});

describe("planGoogleProfileSync", () => {
  const claims = { email: "rina@gmail.com", emailVerified: true, name: "Rina Akter", picture: "https://x/p.jpg" };

  it("replaces the placeholder email and fills empty name and photo", () => {
    const user = { email: "8801712345678@phone.modernbeautybd.invalid", name: "", image: null };
    expect(planGoogleProfileSync(user, claims)).toEqual({ email: "rina@gmail.com", name: "Rina Akter", image: "https://x/p.jpg" });
  });

  it("never overwrites what the customer already has", () => {
    const user = { email: "rina.work@gmail.com", name: "Rina", image: "https://x/me.jpg" };
    expect(planGoogleProfileSync(user, claims)).toEqual({});
  });

  it("keeps the placeholder when Google says the email is unverified", () => {
    const user = { email: "8801712345678@phone.modernbeautybd.invalid", name: "Rina", image: "https://x/me.jpg" };
    expect(planGoogleProfileSync(user, { ...claims, emailVerified: false })).toEqual({});
  });
});

describe("decideOtpSend", () => {
  const limits = { resendSeconds: 60, maxPerNumberPerDay: 5, maxPerIpPerDay: 20 };

  it("allows a first send", () => {
    expect(decideOtpSend({ recent: 0, perNumber: 0, perIp: 0 }, limits)).toEqual({ ok: true });
  });
  it("blocks a resend inside the window", () => {
    expect(decideOtpSend({ recent: 1, perNumber: 1, perIp: 1 }, limits)).toMatchObject({ ok: false, code: "OTP_RESEND_TOO_SOON" });
  });
  it("blocks at the per-number daily limit", () => {
    expect(decideOtpSend({ recent: 0, perNumber: 5, perIp: 5 }, limits)).toMatchObject({ ok: false, code: "OTP_DAILY_LIMIT" });
  });
  it("blocks at the per-IP daily limit", () => {
    expect(decideOtpSend({ recent: 0, perNumber: 0, perIp: 20 }, limits)).toMatchObject({ ok: false, code: "OTP_DAILY_LIMIT" });
  });
});
