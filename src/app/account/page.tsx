import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { formatBdPhone, isPlaceholderEmail } from "@/lib/phone";
import { GoogleButton } from "@/components/google-button";
import { PhoneOtpForm } from "@/components/phone-otp-form";
import { AuthShell, ErrorText } from "@/components/ui";
import { NameForm, SignOutButton } from "./client";

// Reads the session cookie on every request, so this page is always rendered on the server.
export const instant = false;

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) redirect("/sign-in?callbackURL=/account");

  const { error } = await searchParams;
  const user = session.user;
  const accounts = await auth.api.listUserAccounts({ headers: requestHeaders });
  const hasGoogle = accounts.some((a) => a.providerId === "google");
  const email = isPlaceholderEmail(user.email) ? null : user.email;
  const needsName = !user.name?.trim();

  return (
    <AuthShell title={needsName ? "Welcome! What should we call you?" : `Hi, ${user.name.split(" ")[0]}`}>
      <div className="space-y-8">
        {error && <ErrorText>Could not connect your Google account. It may already belong to another account.</ErrorText>}

        <section className="flex items-center gap-4">
          {user.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.image} alt="" className="h-14 w-14 rounded-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-100 text-xl font-semibold text-brand-700">
              {(user.name?.trim()[0] ?? "?").toUpperCase()}
            </div>
          )}
          <dl className="min-w-0 text-sm">
            <dt className="sr-only">Email</dt>
            <dd className="truncate text-neutral-700">{email ?? "No email added"}</dd>
            <dt className="sr-only">Phone</dt>
            <dd className="text-neutral-700">
              {user.phoneNumber ? `${formatBdPhone(user.phoneNumber)} ✓` : "No phone number added"}
            </dd>
          </dl>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Your name</h2>
          <NameForm initialName={user.name ?? ""} />
        </section>

        {!user.phoneNumber && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Add your mobile number</h2>
            <p className="text-xs text-neutral-500">
              Used for order updates and to sign in with a code. Signed up with this number before? Verifying it here
              joins both accounts into this one.
            </p>
            <PhoneOtpForm mode="add" />
          </section>
        )}

        {!hasGoogle && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold">Sign in faster with Google</h2>
            <GoogleButton mode="link" />
          </section>
        )}

        <SignOutButton />
      </div>
    </AuthShell>
  );
}
