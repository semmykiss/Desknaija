import { describe, expect, it } from "vitest";
import {
  PROFILE_AVAILABILITY,
  PROFILE_LOCALES,
  contrastTextOn,
  displayNameOf,
  emptyToNull,
  isSafeAvatarUrl,
  isValidPhone,
  isValidProfileColor,
  isValidTimezone,
  normalizeProfileColor,
  profileAccent,
  profileInitials,
} from "@/lib/profile";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("profile avatar URL validation", () => {
  it("accepts https image links and small raster data URLs", () => {
    expect(isSafeAvatarUrl("https://cdn.acme.ng/ada.png")).toBe(true);
    expect(isSafeAvatarUrl("http://localhost:3000/avatar.jpg")).toBe(true);
    expect(isSafeAvatarUrl(TINY_PNG)).toBe(true);
    expect(isSafeAvatarUrl("data:image/jpeg;base64,/9j/4AAQSkZJRg==")).toBe(
      true,
    );
    expect(isSafeAvatarUrl("data:image/webp;base64,UklGRg==")).toBe(true);
  });

  it("rejects script, svg data URLs, credentials and malformed links", () => {
    expect(isSafeAvatarUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeAvatarUrl("data:text/html;base64,PHNjcmlwdD4=")).toBe(false);
    expect(
      isSafeAvatarUrl("data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"),
    ).toBe(false);
    expect(isSafeAvatarUrl("data:image/png;base64,<script>")).toBe(false);
    expect(isSafeAvatarUrl("https://user:pass@cdn.acme.ng/a.png")).toBe(false);
    expect(isSafeAvatarUrl("ftp://cdn.acme.ng/a.png")).toBe(false);
    expect(isSafeAvatarUrl("not a url")).toBe(false);
    expect(isSafeAvatarUrl("")).toBe(false);
  });

  it("rejects oversized payloads and links", () => {
    const hugeData = `data:image/png;base64,${"A".repeat(400_001)}`;
    expect(isSafeAvatarUrl(hugeData)).toBe(false);
    const longLink = `https://cdn.acme.ng/${"a".repeat(2100)}.png`;
    expect(isSafeAvatarUrl(longLink)).toBe(false);
  });
});

describe("profile colours", () => {
  it("normalises valid 6-digit hex colours", () => {
    expect(normalizeProfileColor("#22376F")).toBe("#22376f");
    expect(normalizeProfileColor("  #ABCDEF ")).toBe("#abcdef");
    expect(isValidProfileColor("#0a1730")).toBe(true);
  });

  it("rejects shorthand, named and malformed colours", () => {
    for (const bad of ["#fff", "navy", "rgb(0,0,0)", "#12345", "#gggggg", ""]) {
      expect(isValidProfileColor(bad)).toBe(false);
      expect(normalizeProfileColor(bad)).toBeNull();
    }
  });

  it("falls back to the navy brand accent", () => {
    expect(profileAccent(null)).toBe("#22376f");
    expect(profileAccent("garbage")).toBe("#22376f");
    expect(profileAccent("#0f766e")).toBe("#0f766e");
  });

  it("picks readable text on light and dark accents", () => {
    expect(contrastTextOn("#22376f")).toBe("#ffffff");
    expect(contrastTextOn("#0a1730")).toBe("#ffffff");
    expect(contrastTextOn("#f5f5f5")).toBe("#0a1730");
    expect(contrastTextOn(null)).toBe("#ffffff");
  });
});

describe("profile field validation", () => {
  it("accepts IANA time zones and rejects unknown ones", () => {
    expect(isValidTimezone("Africa/Lagos")).toBe(true);
    expect(isValidTimezone("UTC")).toBe(true);
    expect(isValidTimezone("Europe/London")).toBe(true);
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
    expect(isValidTimezone("")).toBe(false);
    expect(isValidTimezone("x".repeat(90))).toBe(false);
  });

  it("accepts common phone formats and rejects junk", () => {
    expect(isValidPhone("+234 801 234 5678")).toBe(true);
    expect(isValidPhone("(080) 123-4567")).toBe(true);
    expect(isValidPhone("")).toBe(true);
    expect(isValidPhone("call me maybe")).toBe(false);
    expect(isValidPhone("123")).toBe(false);
  });

  it("lists the availability options and locales", () => {
    expect(PROFILE_AVAILABILITY).toContain("online");
    expect(PROFILE_AVAILABILITY).toContain("in_meeting");
    expect(PROFILE_LOCALES.some((l) => l.value === "en")).toBe(true);
  });
});

describe("profile display helpers", () => {
  it("prefers the display name and falls back to the full name", () => {
    expect(displayNameOf("Adaeze Okafor", "Ada")).toBe("Ada");
    expect(displayNameOf("Adaeze Okafor", "  ")).toBe("Adaeze Okafor");
    expect(displayNameOf("  ", null)).toBe("User");
  });

  it("builds initials from one or two names", () => {
    expect(profileInitials("Adaeze Okafor")).toBe("AO");
    expect(profileInitials("Adaeze")).toBe("AD");
    expect(profileInitials("Adaeze Ngozi Okafor")).toBe("AO");
    expect(profileInitials("")).toBe("U");
  });

  it("turns blank optional fields into null", () => {
    expect(emptyToNull("  ")).toBeNull();
    expect(emptyToNull(null)).toBeNull();
    expect(emptyToNull(" Lagos ")).toBe("Lagos");
  });
});
