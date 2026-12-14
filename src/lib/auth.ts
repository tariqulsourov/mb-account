import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { phoneNumber } from "better-auth/plugins";
import { pool } from "./db";
import { assertCanSendOtp } from "./otp-throttle";
import { isValidBdPhone, normalizeBdPhone, placeholderEmailFor } from "./phone";
import { otpMessage, sendSms } from "./sms";

const OTP_EXPIRES_SECONDS = 5 * 60;

/** Phone endpoints whose `phoneNumber` body field we normalize to +8801XXXXXXXXX. */
const PHONE_PATHS = new Set(["/phone-number/send-otp", "/phone-number/verify"]);

function clientIp(request: Request | undefined): string | null {
  // Only trust this header when the app sits behind your own reverse proxy
  // (Nginx / Cloudflare) that overwrites it. See TRUSTED_IP_HEADER in .env.example.
  const header = process.env.TRUSTED_IP_HEADER ?? "x-forwarded-for";
  const raw = request?.headers.get(header);
  return raw ? raw.split(",")[0].trim() : null;
}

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
      updateUserInfoOnLink: true,
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // refresh expiry once a day of activity
  },

  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    customRules: {
      "/phone-number/send-otp": { window: 60, max: 3 },
      "/phone-number/verify": { window: 60, max: 10 },
      "/sign-in/social": { window: 60, max: 10 },
    },
  },

  advanced: {
    ipAddress: {
      ipAddressHeaders: [process.env.TRUSTED_IP_HEADER ?? "x-forwarded-for"],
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
        await assertCanSendOtp(normalized, clientIp(ctx.request));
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
    nextCookies(), // must stay last
  ],
});

export type Session = typeof auth.$Infer.Session;
