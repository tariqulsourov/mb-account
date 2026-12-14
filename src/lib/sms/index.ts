/**
 * SMS sending, behind one small interface so the gateway can be swapped by env var.
 *
 *   SMS_PROVIDER=console   -> prints the message to the server log (development only)
 *   SMS_PROVIDER=bulksmsbd -> BulkSMSBD (bulksmsbd.net)
 *
 * To add another Bangladeshi gateway (SSL Wireless, Alpha SMS, Elitbuzz, ...),
 * write a function with the same signature and add it to `providers`.
 */
export type SendSms = (to: string, message: string) => Promise<void>;

const consoleProvider: SendSms = async (to, message) => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("SMS_PROVIDER=console must not be used in production");
  }
  console.log(`\n[SMS -> ${to}] ${message}\n`);
};

/**
 * BulkSMSBD. Docs: https://bulksmsbd.net (API section in the dashboard).
 * Expects the number without "+", e.g. 8801712345678. response_code 202 = accepted.
 */
const bulkSmsBdProvider: SendSms = async (to, message) => {
  const apiKey = process.env.BULKSMSBD_API_KEY;
  const senderId = process.env.BULKSMSBD_SENDER_ID;
  if (!apiKey || !senderId) throw new Error("BULKSMSBD_API_KEY and BULKSMSBD_SENDER_ID are required");

  const body = new URLSearchParams({
    api_key: apiKey,
    type: "text",
    number: to.replace(/^\+/, ""),
    senderid: senderId,
    message,
  });

  const res = await fetch(process.env.BULKSMSBD_API_URL ?? "https://bulksmsbd.net/api/smsapi", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => null)) as { response_code?: number; error_message?: string } | null;
  if (!res.ok || data?.response_code !== 202) {
    throw new Error(`BulkSMSBD send failed: HTTP ${res.status} ${JSON.stringify(data)}`);
  }
};

const providers: Record<string, SendSms> = {
  console: consoleProvider,
  bulksmsbd: bulkSmsBdProvider,
};

export const sendSms: SendSms = async (to, message) => {
  const name = (process.env.SMS_PROVIDER ?? "console").toLowerCase();
  const provider = providers[name];
  if (!provider) throw new Error(`Unknown SMS_PROVIDER "${name}"`);
  await provider(to, message);
};

export function otpMessage(code: string, minutes: number): string {
  return `Your Modern Beauty BD verification code is ${code}. It expires in ${minutes} minutes. Never share this code with anyone.`;
}
