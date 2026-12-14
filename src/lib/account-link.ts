import { APIError } from "better-auth/api";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { pool } from "./db";
import { isPlaceholderEmail } from "./phone";

/*
 * Keeping one customer = one account across Google and phone sign-in.
 *
 * Better Auth owns the `user`, `account` and `session` tables (default names and
 * camelCase columns). The two operations here touch them directly with SQL because
 * they must change several rows atomically, which Better Auth's adapter can't do in
 * one transaction from outside its own endpoints.
 *
 * When a new table references `user.id` (orders, addresses, posts, ...), add it to
 * USER_OWNED_TABLES so merging moves its rows too.
 */
const USER_OWNED_TABLES: { table: string; column: string }[] = [
  // { table: "address", column: "userId" },
];

// ---------------------------------------------------------------------------
// 1. Linking Google onto an existing (phone) account
// ---------------------------------------------------------------------------

export interface GoogleClaims {
  email?: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

/**
 * Reads the profile claims from Google's ID token. The token was just received by
 * our server straight from Google's token endpoint over TLS, so its signature
 * doesn't need re-checking here; we only read it.
 */
export function readGoogleIdTokenClaims(idToken: string | null | undefined): GoogleClaims | null {
  if (!idToken) return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    return {
      email: str(json.email)?.toLowerCase(),
      emailVerified: json.email_verified === true || json.email_verified === "true",
      name: str(json.name),
      picture: str(json.picture),
    };
  } catch {
    return null;
  }
}

export interface ProfileUpdate {
  email?: string;
  name?: string;
  image?: string;
}

/**
 * What to copy from Google onto the local user. Only fills gaps: the placeholder
 * email of a phone-only account, an empty name, a missing photo. Never overwrites
 * something the customer already set.
 */
export function planGoogleProfileSync(
  user: { email: string; name: string | null; image: string | null },
  claims: GoogleClaims,
): ProfileUpdate {
  const update: ProfileUpdate = {};
  if (isPlaceholderEmail(user.email) && claims.email && claims.emailVerified) update.email = claims.email;
  if (!user.name?.trim() && claims.name) update.name = claims.name;
  if (!user.image && claims.picture) update.image = claims.picture;
  return update;
}

/** Runs after a Google account row is created (sign-up or link). */
export async function syncGoogleProfileOnLink(userId: string, idToken: string | null | undefined): Promise<void> {
  const claims = readGoogleIdTokenClaims(idToken);
  if (!claims) return;

  const [rows] = await pool.query<(RowDataPacket & { email: string; name: string | null; image: string | null })[]>(
    "SELECT email, name, image FROM `user` WHERE id = ?",
    [userId],
  );
  if (!rows[0]) return;

  const update = planGoogleProfileSync(rows[0], claims);
  if (update.email) {
    // Another account may already use this Gmail address. Keep the placeholder then.
    const [taken] = await pool.query<RowDataPacket[]>("SELECT 1 FROM `user` WHERE email = ? AND id <> ? LIMIT 1", [
      update.email,
      userId,
    ]);
    if (taken.length) delete update.email;
  }
  if (!Object.keys(update).length) return;

  const sets: string[] = [];
  const values: unknown[] = [];
  if (update.email) {
    sets.push("email = ?", "emailVerified = 1");
    values.push(update.email);
  }
  if (update.name) {
    sets.push("name = ?");
    values.push(update.name);
  }
  if (update.image) {
    sets.push("image = ?");
    values.push(update.image);
  }
  sets.push("updatedAt = ?");
  values.push(new Date(), userId);

  try {
    await pool.query(`UPDATE \`user\` SET ${sets.join(", ")} WHERE id = ?`, values);
  } catch (err) {
    // A race on the unique email index must not break sign-in; log and move on.
    console.error("[account-link] could not copy Google profile", err);
  }
}

// ---------------------------------------------------------------------------
// 2. Adding a verified phone to the signed-in account, merging a duplicate
// ---------------------------------------------------------------------------

type UserRow = RowDataPacket & { id: string; name: string | null; image: string | null; phoneNumber: string | null };

export type AddPhoneResult = { merged: boolean };

/**
 * Puts `phone` (already proven by OTP) on the signed-in user.
 *
 * If a phone-only account already owns that number, it is the same customer who
 * earlier signed up with their phone and later with Google: that account is merged
 * into the signed-in one and deleted. If the number belongs to an account that
 * has its own Google login, nothing is merged: it may be a different person.
 */
export async function addVerifiedPhoneToUser(currentUserId: string, phone: string): Promise<AddPhoneResult> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const current = await selectUserForUpdate(conn, "id = ?", currentUserId);
    if (!current) throw new APIError("UNAUTHORIZED", { code: "USER_NOT_FOUND", message: "Please sign in again." });
    if (current.phoneNumber === phone) {
      await conn.commit();
      return { merged: false };
    }
    if (current.phoneNumber) {
      throw new APIError("BAD_REQUEST", {
        code: "PHONE_ALREADY_SET",
        message: "Your account already has a mobile number.",
      });
    }

    let name = current.name;
    let image = current.image;
    const other = await selectUserForUpdate(conn, "phoneNumber = ?", phone);

    if (other) {
      const [google] = await conn.query<RowDataPacket[]>(
        "SELECT 1 FROM account WHERE userId = ? AND providerId = 'google' LIMIT 1",
        [other.id],
      );
      if (google.length) {
        throw new APIError("BAD_REQUEST", {
          code: "PHONE_NUMBER_EXIST",
          message: "This number is already used by another account. Sign in with this number to use that account.",
        });
      }

      // Same customer: move everything from the phone-only account, then remove it.
      await conn.query("UPDATE account SET userId = ? WHERE userId = ?", [current.id, other.id]);
      for (const { table, column } of USER_OWNED_TABLES) {
        await conn.query(`UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, [current.id, other.id]);
      }
      await conn.query("DELETE FROM session WHERE userId = ?", [other.id]);
      await conn.query("DELETE FROM `user` WHERE id = ?", [other.id]);

      if (!name?.trim() && other.name?.trim()) name = other.name;
      if (!image && other.image) image = other.image;
    }

    await conn.query(
      "UPDATE `user` SET phoneNumber = ?, phoneNumberVerified = 1, name = ?, image = ?, updatedAt = ? WHERE id = ?",
      [phone, name ?? "", image, new Date(), current.id],
    );
    await conn.commit();
    return { merged: !!other };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function selectUserForUpdate(conn: PoolConnection, where: string, value: string): Promise<UserRow | null> {
  const [rows] = await conn.query<UserRow[]>(
    `SELECT id, name, image, phoneNumber FROM \`user\` WHERE ${where} LIMIT 1 FOR UPDATE`,
    [value],
  );
  return rows[0] ?? null;
}
