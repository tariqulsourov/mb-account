"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { formatBdPhone, normalizeBdPhone } from "@/lib/phone";
import { Button, ErrorText } from "./ui";

const RESEND_SECONDS = 60;

/**
 * Two-step Bangladeshi phone verification.
 *   mode="sign-in": log in, or register if the number is new.
 *   mode="add":     add a verified phone number to the signed-in account.
 */
export function PhoneOtpForm({ mode = "sign-in", callbackURL = "/account" }: { mode?: "sign-in" | "add"; callbackURL?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [input, setInput] = useState("");
  const [phone, setPhone] = useState(""); // normalized +8801XXXXXXXXX
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function sendCode(target: string) {
    setLoading(true);
    setError(null);
    const { error } = await authClient.phoneNumber.sendOtp({ phoneNumber: target });
    setLoading(false);
    if (error) {
      setError(error.message ?? "Could not send the code. Please try again.");
      return false;
    }
    setCooldown(RESEND_SECONDS);
    return true;
  }

  async function onSubmitPhone(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizeBdPhone(input);
    if (!normalized) {
      setError("Please enter a valid Bangladeshi mobile number, e.g. 01712345678.");
      return;
    }
    setPhone(normalized);
    if (await sendCode(normalized)) {
      setCode("");
      setStep("code");
    }
  }

  async function onSubmitCode(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from the SMS.");
      return;
    }
    setLoading(true);
    setError(null);
    // "add" uses our own endpoint, which also merges an earlier phone-only account
    // for the same number into this one (see src/lib/account-link.ts).
    const { error } =
      mode === "add"
        ? await authClient.$fetch<{ status: boolean; merged: boolean }>("/account/add-phone", {
            method: "POST",
            body: { phoneNumber: phone, code },
          })
        : await authClient.phoneNumber.verify({ phoneNumber: phone, code });
    if (error) {
      setLoading(false);
      // Better Auth puts the error body (incl. `code`) on the error object.
      setError(friendlyError((error as { code?: string }).code, error.message));
      return;
    }
    if (mode === "add") {
      setLoading(false);
      router.refresh();
    } else {
      router.push(callbackURL);
      router.refresh();
    }
  }

  if (step === "phone") {
    return (
      <form onSubmit={onSubmitPhone} className="space-y-3" noValidate>
        <label htmlFor="phone" className="block text-sm font-medium">
          Mobile number
        </label>
        <div className="flex h-11 overflow-hidden rounded-lg border border-neutral-300 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
          <span className="flex items-center whitespace-nowrap border-r border-neutral-200 bg-neutral-50 px-3 text-sm text-neutral-600">BD +880</span>
          <input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="01712345678"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="flex-1 px-3 text-base outline-none"
            required
          />
        </div>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={loading || !input.trim()}>
          {loading ? "Sending code…" : "Send verification code"}
        </Button>
        {mode === "sign-in" && (
          <p className="text-xs text-neutral-500">New here? Verifying your number creates your account.</p>
        )}
      </form>
    );
  }

  return (
    <form onSubmit={onSubmitCode} className="space-y-3" noValidate>
      <p className="text-sm text-neutral-700">
        We sent a 6-digit code to <span className="font-medium">{formatBdPhone(phone)}</span>.{" "}
        <button
          type="button"
          className="text-brand-700 hover:underline"
          onClick={() => {
            setStep("phone");
            setError(null);
          }}
        >
          Change
        </button>
      </p>
      <label htmlFor="otp" className="block text-sm font-medium">
        Verification code
      </label>
      <input
        id="otp"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder="••••••"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="h-11 w-full rounded-lg border border-neutral-300 px-3 text-center text-lg tracking-[0.5em] outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        autoFocus
      />
      <ErrorText>{error}</ErrorText>
      <Button type="submit" disabled={loading || code.length !== 6}>
        {loading ? "Verifying…" : mode === "add" ? "Verify and add number" : "Verify and continue"}
      </Button>
      <Button type="button" variant="ghost" disabled={loading || cooldown > 0} onClick={() => sendCode(phone)}>
        {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
      </Button>
    </form>
  );
}

function friendlyError(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "INVALID_OTP":
      return "That code is not correct. Please check the SMS and try again.";
    case "OTP_EXPIRED":
    case "OTP_NOT_FOUND":
      return "This code has expired. Tap “Resend code” to get a new one.";
    case "TOO_MANY_ATTEMPTS":
      return "Too many wrong attempts. Please request a new code.";
    case "PHONE_NUMBER_EXIST":
      return "This number is already used by another account. Sign in with this number to use that account.";
    case "PHONE_ALREADY_SET":
      return "Your account already has a mobile number.";
    default:
      return message ?? "Verification failed. Please try again.";
  }
}
