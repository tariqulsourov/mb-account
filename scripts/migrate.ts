/**
 * Creates / updates all database tables.  Run:  npm run db:migrate
 *  - Better Auth tables (user, session, account, verification, rateLimit) incl. phone fields
 *  - sms_otp_log (OTP send throttling)
 */
import { getMigrations } from "better-auth/db/migration";
import { auth } from "../src/lib/auth";
import { pool } from "../src/lib/db";
import { ensureSmsOtpLogSchema } from "../src/lib/otp-throttle";

async function main() {
  const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options);
  const pending = [...toBeCreated.map((t) => `create ${t.table}`), ...toBeAdded.map((t) => `alter ${t.table}`)];
  console.log(pending.length ? `Better Auth: ${pending.join(", ")}` : "Better Auth: schema up to date");
  await runMigrations();

  await ensureSmsOtpLogSchema();
  console.log("sms_otp_log: ok");
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exit(1);
  });
