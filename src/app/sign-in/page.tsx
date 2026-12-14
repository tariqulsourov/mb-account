import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { GoogleButton } from "@/components/google-button";
import { PhoneOtpForm } from "@/components/phone-otp-form";
import { AuthShell, ErrorText, safeCallbackPath } from "@/components/ui";

// Reads the session cookie on every request, so this page is always rendered on the server.
export const instant = false;

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const params = await searchParams;
  const callbackURL = safeCallbackPath(typeof params.callbackURL === "string" ? params.callbackURL : null);

  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect(callbackURL);

  const googleError = params.error ? "Google sign-in was cancelled or failed. Please try again." : null;

  return (
    <AuthShell title="Sign in or create an account" subtitle="Use your Google account or your mobile number.">
      <div className="space-y-6">
        {googleError && <ErrorText>{googleError}</ErrorText>}
        <GoogleButton callbackURL={callbackURL} />

        <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-neutral-400">
          <span className="h-px flex-1 bg-neutral-200" />
          or
          <span className="h-px flex-1 bg-neutral-200" />
        </div>

        <PhoneOtpForm callbackURL={callbackURL} />

        <p className="text-xs leading-relaxed text-neutral-500">
          Already have an account with your mobile number? Sign in with the number, then connect Google from your
          account page, so you keep one account.
        </p>

        <p className="text-xs leading-relaxed text-neutral-500">
          By continuing you agree to Modern Beauty BD&apos;s Terms and Privacy Policy.
        </p>
      </div>
    </AuthShell>
  );
}
