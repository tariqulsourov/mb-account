import { APIError } from "better-auth/api";
import type { RowDataPacket } from "mysql2/promise";
import { pool } from "./db";

/**
 * Per-phone-number and per-IP limits on sending OTP SMS.
 *
 * Better Auth's own rate limiter works per IP and per endpoint over a short window.
 * This adds limits that protect the SMS budget from "SMS pumping" abuse:
 *  - one SMS per number every OTP_RESEND_SECONDS
 *  - at most OTP_MAX_PER_NUMBER_PER_DAY per number in 24 hours
 *  - at most OTP_MAX_PER_IP_PER_DAY per IP in 24 hours
 *
 * Uses the `sms_otp_log` table created by `npm run db:migrate`.
 */
const RESEND_SECONDS = Number(process.env.OTP_RESEND_SECONDS ?? 60);
const MAX_PER_NUMBER_PER_DAY = Number(process.env.OTP_MAX_PER_NUMBER_PER_DAY ?? 5);
const MAX_PER_IP_PER_DAY = Number(process.env.OTP_MAX_PER_IP_PER_DAY ?? 20);

export async function assertCanSendOtp(phone: string, ip: string | null): Promise<void> {
  const [rows] = await pool.query<(RowDataPacket & { recent: number; per_number: number; per_ip: number })[]>(
    `SELECT
       COALESCE(SUM(phone = ? AND created_at > UTC_TIMESTAMP(3) - INTERVAL ? SECOND), 0) AS recent,
       COALESCE(SUM(phone = ?), 0)                                                      AS per_number,
       COALESCE(SUM(? IS NOT NULL AND ip = ?), 0)                                       AS per_ip
     FROM sms_otp_log
     WHERE created_at > UTC_TIMESTAMP(3) - INTERVAL 24 HOUR AND (phone = ? OR ip = ?)`,
    [phone, RESEND_SECONDS, phone, ip, ip, phone, ip],
  );
  const r = rows[0];

  if (Number(r.recent) > 0) {
    throw new APIError("TOO_MANY_REQUESTS", {
      code: "OTP_RESEND_TOO_SOON",
      message: `Please wait ${RESEND_SECONDS} seconds before requesting another code.`,
    });
  }
  if (Number(r.per_number) >= MAX_PER_NUMBER_PER_DAY || Number(r.per_ip) >= MAX_PER_IP_PER_DAY) {
    throw new APIError("TOO_MANY_REQUESTS", {
      code: "OTP_DAILY_LIMIT",
      message: "Too many codes requested. Please try again tomorrow or contact support.",
    });
  }

  await pool.query(`INSERT INTO sms_otp_log (phone, ip, created_at) VALUES (?, ?, UTC_TIMESTAMP(3))`, [phone, ip]);
}

export const SMS_OTP_LOG_DDL = `
CREATE TABLE IF NOT EXISTS sms_otp_log (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  phone       VARCHAR(20) NOT NULL,
  ip          VARCHAR(64) NULL,
  created_at  DATETIME(3) NOT NULL,
  INDEX sms_otp_log_phone_idx (phone, created_at),
  INDEX sms_otp_log_ip_idx (ip, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;
