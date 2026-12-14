"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Button, ErrorText, GoogleIcon } from "./ui";

/**
 * mode="sign-in": sign in or register with Google (first sign-in creates the account).
 * mode="link":    attach Google to the account that is already signed in.
 */
export function GoogleButton({ mode = "sign-in", callbackURL = "/account" }: { mode?: "sign-in" | "link"; callbackURL?: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    setLoading(true);
    setError(null);
    const { error } =
      mode === "link"
        ? await authClient.linkSocial({ provider: "google", callbackURL, errorCallbackURL: "/account?error=google" })
        : await authClient.signIn.social({ provider: "google", callbackURL, errorCallbackURL: "/sign-in?error=google" });
    // On success the browser is redirected to Google, so we only get here on failure.
    if (error) {
      setError(error.message ?? "Could not connect to Google. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <Button type="button" variant="outline" onClick={onClick} disabled={loading}>
        <GoogleIcon />
        {loading ? "Redirecting to Google…" : mode === "link" ? "Connect Google account" : "Continue with Google"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
