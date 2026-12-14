import { APIError } from "better-auth/api";
import type { RowDataPacket } from "mysql2/promise";
import { pool } from "./db";

/**
 * Per-phone-number and per-IP limits on sending OTP SMS.
 *
 * Better Auth's own rate limiter works per IP and per endpoint over a short window.
 * This adds limits that protect the SMS budget from "SMS pumping" abuse:
 *  - one SMS per number every OTP_RESEND_SECONDS (failed sends count too, so a
 *    broken gateway isn't hammered)
 *  - at most OTP_MAX_PER_NUMBER_PER_DAY delivered SMS per number in 24 hours
 *  - at most OTP_MAX_PER_IP_PER_DAY delivered SMS per IP in 24 hours
 *
 * Check-and-record runs under one MySQL named lock, so parallel requests can't
 * all pass the check before any of them is recorded.
 *
 * Uses the `sms_otp_log` table created by `npm run db:migrate`.
 */
export interface OtpLimits {
  resendSeconds: number;
  maxPerNumberPerDay: number;
  maxPerIpPerDay: number;
}

export const OTP_LIMITS: OtpLimits = {
  resendSeconds: Number(process.env.OTP_RESEND_SECONDS ?? 60),
  maxPerNumberPerDay: Number(process.env.OTP_MAX_PER_NUMBER_PER_DAY ?? 5),
  maxPerIpPerDay: Number(process.env.OTP_MAX_PER_IP_PER_DAY ?? 20),
};

const LOCK_NAME = "mb_sms_otp_send";
const LOCK_TIMEOUT_SECONDS = 5;

export interface OtpUsage {
  /** Sends (delivered or failed) for this number inside the resend window. */
  recent: number;
  /** Delivered sends for this number in the last 24 h. */
  perNumber: number;
  /** Delivered sends from this IP in the last 24 h (0 when the IP is unknown). */
  perIp: number;
}

export type OtpDecision = { ok: true } | { ok: false; code: "OTP_RESEND_TOO_SOON" | "OTP_DAILY_LIMIT"; message: string };

/** Pure decision, kept separate from the database so it can be unit tested. */
export function decideOtpSend(usage: OtpUsage, limits: OtpLimits = OTP_LIMITS): OtpDecision {
  if (usage.recent > 0) {
    return {
      ok: false,
      code: "OTP_RESEND_TOO_SOON",
      message: `Please wait ${limits.resendSeconds} seconds before requesting another code.`,
    };
  }
  if (usage.perNumber >= limits.maxPerNumberPerDay || usage.perIp >= limits.maxPerIpPerDay) {
    return {
      ok: false,
      code: "OTP_DAILY_LIMIT",
      message: "Too many codes requested. Please try again tomorrow or contact support.",
    };
  }
  return { ok: true };
}

export async function assertCanSendOtp(phone: string, ip: string | null): Promise<void> {
  const conn = await pool.getConnection();
  try {
    const [lockRows] = await conn.query<(RowDataPacket & { ok: number | null })[]>("SELECT GET_LOCK(?, ?) AS ok", [
      LOCK_NAME,
      LOCK_TIMEOUT_SECONDS,
    ]);
    if (Number(lockRows[0]?.ok) !== 1) {
      throw new APIError("SERVICE_UNAVAILABLE", {
        code: "OTP_BUSY",
        message: "We're busy right now. Please try again in a few seconds.",
      });
    }

    try {
      const [rows] = await conn.query<(RowDataPacket & { recent: number; per_number: number; per_ip: number })[]>(
        `SELECT
           COALESCE(SUM(phone = ? AND created_at > UTC_TIMESTAMP(3) - INTERVAL ? SECOND), 0) AS recent,
           COALESCE(SUM(phone = ? AND failed = 0), 0)                                       AS per_number,
           COALESCE(SUM(? IS NOT NULL AND ip = ? AND failed = 0), 0)                        AS per_ip
         FROM sms_otp_log
         WHERE created_at > UTC_TIMESTAMP(3) - INTERVAL 24 HOUR AND (phone = ? OR ip = ?)`,
        [phone, OTP_LIMITS.resendSeconds, phone, ip, ip, phone, ip],
      );
      const r = rows[0];
      const decision = decideOtpSend({
        recent: Number(r.recent),
        perNumber: Number(r.per_number),
        perIp: Number(r.per_ip),
      });
      if (!decision.ok) {
        throw new APIError("TOO_MANY_REQUESTS", { code: decision.code, message: decision.message });
      }

      await conn.query(`INSERT INTO sms_otp_log (phone, ip, failed, created_at) VALUES (?, ?, 0, UTC_TIMESTAMP(3))`, [
        phone,
        ip,
      ]);
    } finally {
      await conn.query("SELECT RELEASE_LOCK(?)", [LOCK_NAME]);
    }
  } finally {
    conn.release();
  }
}

/**
 * The gateway didn't take the SMS: stop counting it against the daily limits.
 * It still blocks an immediate resend for OTP_RESEND_SECONDS.
 */
export async function markOtpSendFailed(phone: string): Promise<void> {
  await pool.query(
    `UPDATE sms_otp_log SET failed = 1
     WHERE phone = ? AND failed = 0 AND created_at > UTC_TIMESTAMP(3) - INTERVAL 5 MINUTE
     ORDER BY id DESC LIMIT 1`,
    [phone],
  );
}

const SMS_OTP_LOG_DDL = `
CREATE TABLE IF NOT EXISTS sms_otp_log (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  phone       VARCHAR(20) NOT NULL,
  ip          VARCHAR(64) NULL,
  failed      TINYINT(1) NOT NULL DEFAULT 0,
  created_at  DATETIME(3) NOT NULL,
  INDEX sms_otp_log_phone_idx (phone, created_at),
  INDEX sms_otp_log_ip_idx (ip, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

/** Creates `sms_otp_log`, or adds the `failed` column to a table from an older version. */
export async function ensureSmsOtpLogSchema(): Promise<void> {
  await pool.query(SMS_OTP_LOG_DDL);
  const [cols] = await pool.query<RowDataPacket[]>(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sms_otp_log' AND COLUMN_NAME = 'failed'`,
  );
  if (cols.length === 0) {
    await pool.query(`ALTER TABLE sms_otp_log ADD COLUMN failed TINYINT(1) NOT NULL DEFAULT 0 AFTER ip`);
  }
}
