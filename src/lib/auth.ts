import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware, getIP, sessionMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { phoneNumber } from "better-auth/plugins";
import * as z from "zod";
import { addVerifiedPhoneToUser, syncGoogleProfileOnLink } from "./account-link";
import { pool } from "./db";
import { assertCanSendOtp, markOtpSendFailed } from "./otp-throttle";
import { isValidBdPhone, normalizeBdPhone, placeholderEmailFor } from "./phone";
import { otpMessage, sendSms } from "./sms";

const OTP_EXPIRES_SECONDS = 5 * 60;

/** Endpoints whose `phoneNumber` body field we normalize to +8801XXXXXXXXX. */
const PHONE_PATHS = new Set(["/phone-number/send-otp", "/phone-number/verify", "/account/add-phone"]);

/** Comma-separated list from an env var, e.g. TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8 */
function envList(name: string): string[] | undefined {
  const list = (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : undefined;
}

if (process.env.NODE_ENV === "production" && !process.env.TRUSTED_IP_HEADER) {
  console.warn(
    "[auth] TRUSTED_IP_HEADER is not set: falling back to x-forwarded-for. Set it (and TRUSTED_PROXIES) to match your reverse proxy, see .env.example.",
  );
}

/** Checks and spends a phone OTP. Explicit return type breaks the `auth` type cycle. */
async function consumePhoneOtp(phoneNumber: string, code: string): Promise<void> {
  await auth.api.consumePhoneNumberOTP({ body: { phoneNumber, code } });
}

/**
 * POST /api/auth/account/add-phone  { phoneNumber, code }
 * Adds a verified number to the signed-in account. If a phone-only account already
 * owns the number, merges it in (see addVerifiedPhoneToUser).
 */
const accountPhonePlugin = {
  id: "mb-account-phone",
  endpoints: {
    addPhoneToAccount: createAuthEndpoint(
      "/account/add-phone",
      {
        method: "POST",
        use: [sessionMiddleware],
        body: z.object({ phoneNumber: z.string(), code: z.string() }),
      },
      async (ctx) => {
        // The OTP proves the caller controls this number; only then touch accounts.
        await consumePhoneOtp(ctx.body.phoneNumber, ctx.body.code);
        const result = await addVerifiedPhoneToUser(ctx.context.session.user.id, ctx.body.phoneNumber);
        return ctx.json({ status: true, merged: result.merged });
      },
    ),
  },
} satisfies BetterAuthPlugin;

export const auth = betterAuth({
  appName: "Modern Beauty BD",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: pool,

  // Customers never get a password in this app: Google or phone OTP only.
  emailAndPassword: { enabled: false },

  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID as string,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
      // Always show the account chooser, so shared family phones pick the right account.
      prompt: "select_account",
    },
  },

  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: ["google"],
      // Phone-only users have a placeholder email, so linking Google from their
      // (already signed-in) profile page must be allowed with a different email.
      allowDifferentEmails: true,
      // Off: it would overwrite the name the customer typed. syncGoogleProfileOnLink
      // (below) fills only what's missing, including the placeholder email.
      updateUserInfoOnLink: false,
    },
  },

  databaseHooks: {
    account: {
      create: {
        // Runs after the transaction commits, for Google sign-up and for linking.
        after: async (account) => {
          if (account.providerId === "google") await syncGoogleProfileOnLink(account.userId, account.idToken);
        },
      },
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // refresh expiry once a day of activity
  },

  rateLimit: {
    enabled: true,
    storage: "database",
    // Lowercase table name: MySQL on Windows (lower_case_table_names=1) stores
    // "rateLimit" as "ratelimit", which then fails Better Auth's schema check.
    modelName: "ratelimit",
    window: 60,
    max: 100,
    customRules: {
      "/phone-number/send-otp": { window: 60, max: 3 },
      "/phone-number/verify": { window: 60, max: 10 },
      "/account/add-phone": { window: 60, max: 10 },
      "/sign-in/social": { window: 60, max: 10 },
    },
  },

  advanced: {
    ipAddress: {
      // Header your reverse proxy sets. A header holding several addresses (an
      // x-forwarded-for chain) is only used when TRUSTED_PROXIES lists the proxies,
      // so a client can't fake its IP by sending its own x-forwarded-for.
      ipAddressHeaders: [process.env.TRUSTED_IP_HEADER || "x-forwarded-for"],
      trustedProxies: envList("TRUSTED_PROXIES"),
    },
    // Share the login cookie with other subdomains later (for SSO with the shop) by
    // setting COOKIE_DOMAIN=.modernbeautybd.com. Leave empty for localhost.
    ...(process.env.COOKIE_DOMAIN
      ? { crossSubDomainCookies: { enabled: true, domain: process.env.COOKIE_DOMAIN } }
      : {}),
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (!PHONE_PATHS.has(ctx.path)) return;

      const normalized = normalizeBdPhone(ctx.body?.phoneNumber);
      if (!normalized) {
        throw new APIError("BAD_REQUEST", {
          code: "INVALID_PHONE_NUMBER",
          message: "Please enter a valid Bangladeshi mobile number, e.g. 01712345678.",
        });
      }

      if (ctx.path === "/phone-number/send-otp") {
        // Same IP resolution Better Auth's rate limiter uses (proxy-aware).
        const ip = ctx.request ? getIP(ctx.request, ctx.context.options) : null;
        await assertCanSendOtp(normalized, ip);
      }

      return { context: { body: { ...ctx.body, phoneNumber: normalized } } };
    }),
  },

  plugins: [
    phoneNumber({
      otpLength: 6,
      expiresIn: OTP_EXPIRES_SECONDS,
      allowedAttempts: 3,
      phoneNumberValidator: (value) => isValidBdPhone(value),
      sendOTP: async ({ phoneNumber, code }) => {
        try {
          await sendSms(phoneNumber, otpMessage(code, OTP_EXPIRES_SECONDS / 60));
        } catch (err) {
          console.error("[sms] failed to send OTP", err);
          await markOtpSendFailed(phoneNumber).catch((e) => console.error("[sms] could not mark send as failed", e));
          throw new APIError("BAD_GATEWAY", {
            code: "SMS_SEND_FAILED",
            message: "We couldn't send the SMS right now. Please try again in a minute.",
          });
        }
      },
      // First successful verification of a new number creates the account.
      signUpOnVerification: {
        getTempEmail: (phone) => placeholderEmailFor(phone),
        getTempName: () => "",
      },
    }),
    accountPhonePlugin,
    nextCookies(), // must stay last
  ],
});

export type Session = typeof auth.$Infer.Session;
