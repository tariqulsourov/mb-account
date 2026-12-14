/**
 * Bangladeshi mobile number helpers.
 *
 * Every phone number is stored and compared in one canonical E.164 form:
 *   +8801XNNNNNNNN   (X = operator digit 3-9, then 8 digits)
 *
 * Accepted user input (spaces, dashes, dots and brackets are ignored):
 *   01712345678, 1712345678, 8801712345678, +8801712345678, 008801712345678
 */

/** Operator prefixes in use: 013 & 017 (Grameenphone), 014 & 019 (Banglalink),
 *  015 (Teletalk), 016 & 018 (Robi/Airtel). */
const BD_E164 = /^\+8801[3-9]\d{8}$/;

export function isValidBdPhone(value: string): boolean {
  return BD_E164.test(value);
}

/** Returns the canonical +8801XXXXXXXXX form, or null if it isn't a valid BD mobile number. */
export function normalizeBdPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let digits = String(input).trim().replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;

  if (digits.startsWith("00880")) digits = digits.slice(2); // 00880... -> 880...
  if (digits.startsWith("880")) digits = digits.slice(3); //   880 1XXXXXXXXX -> 1XXXXXXXXX
  else if (digits.startsWith("0")) digits = digits.slice(1); // 01XXXXXXXXX -> 1XXXXXXXXX

  const e164 = `+880${digits}`;
  return isValidBdPhone(e164) ? e164 : null;
}

/** "+8801712345678" -> "01712-345678" for display. */
export function formatBdPhone(e164: string): string {
  if (!isValidBdPhone(e164)) return e164;
  const local = "0" + e164.slice(4);
  return `${local.slice(0, 5)}-${local.slice(5)}`;
}

/**
 * Phone-only users still need a unique email in the user table.
 * We use a placeholder on the reserved ".invalid" TLD so it can never receive mail.
 */
export const PLACEHOLDER_EMAIL_DOMAIN = "phone.modernbeautybd.invalid";

export function placeholderEmailFor(e164: string): string {
  return `${e164.replace("+", "")}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`);
}
