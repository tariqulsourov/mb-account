"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { Button, ErrorText } from "@/components/ui";

export function NameForm({ initialName }: { initialName: string }) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim().replace(/\s+/g, " ");
    if (trimmed.length < 2 || trimmed.length > 80) {
      setError("Please enter your name (2–80 characters).");
      return;
    }
    setSaving(true);
    setError(null);
    const { error } = await authClient.updateUser({ name: trimmed });
    setSaving(false);
    if (error) return setError(error.message ?? "Could not save. Please try again.");
    setSaved(true);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <div className="flex gap-2">
        <input
          aria-label="Full name"
          autoComplete="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
          placeholder="Your full name"
          className="h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        <Button type="submit" disabled={saving || name.trim() === initialName} fullWidth={false} className="shrink-0">
          {saving ? "Saving…" : saved ? "Saved" : "Save"}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={loading}
      onClick={async () => {
        setLoading(true);
        await authClient.signOut();
        router.push("/sign-in");
        router.refresh();
      }}
    >
      {loading ? "Signing out…" : "Sign out"}
    </Button>
  );
}
