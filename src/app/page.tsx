import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

// Reads the session cookie on every request, so this page is always rendered on the server.
export const instant = false;

export default async function Home() {
  const session = await auth.api.getSession({ headers: await headers() });
  redirect(session ? "/account" : "/sign-in");
}
