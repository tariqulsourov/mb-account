import { describe, expect, it } from "vitest";
import { formatBdPhone, isPlaceholderEmail, normalizeBdPhone, placeholderEmailFor } from "../src/lib/phone";

describe("normalizeBdPhone", () => {
  it.each([
    ["01712345678", "+8801712345678"],
    ["1712345678", "+8801712345678"],
    ["8801712345678", "+8801712345678"],
    ["+8801712345678", "+8801712345678"],
    ["008801712345678", "+8801712345678"],
    ["+880 1712-345678", "+8801712345678"],
    ["(017) 1234 5678", "+8801712345678"],
    ["01312345678", "+8801312345678"],
    ["01912345678", "+8801912345678"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeBdPhone(input)).toBe(expected);
  });

  it.each([
    "", "abc", "0171234567", "017123456789", "01212345678", "01112345678",
    "+911712345678", "+8802712345678", "017-1234-567x", "++8801712345678",
  ])("rejects %s", (input) => {
    expect(normalizeBdPhone(input)).toBeNull();
  });
});

describe("helpers", () => {
  it("formats for display", () => expect(formatBdPhone("+8801712345678")).toBe("01712-345678"));
  it("builds and detects placeholder emails", () => {
    const email = placeholderEmailFor("+8801712345678");
    expect(email).toBe("8801712345678@phone.modernbeautybd.invalid");
    expect(isPlaceholderEmail(email)).toBe(true);
    expect(isPlaceholderEmail("someone@gmail.com")).toBe(false);
  });
});
