"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  WarningCircle,
  At as AtSign,
  Briefcase,
  Buildings,
  Camera,
  CheckCircle,
  Clock,
  Eye,
  EyeSlash,
  GlobeHemisphereWest,
  Link as Link2,
  CircleNotch,
  Lock,
  Envelope,
  MapPin,
  Palette,
  Phone,
  ArrowUUpLeft,
  FloppyDisk,
  ShieldCheck,
  Trash,
  User,
} from "@phosphor-icons/react/ssr";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { MfaSecurityCard } from "@/components/mfa-security-card";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  AVATAR_DATA_URL_MAX,
  DEFAULT_PROFILE_ACCENT,
  PROFILE_AVAILABILITY,
  PROFILE_AVAILABILITY_LABELS,
  PROFILE_COLOR_PRESETS,
  PROFILE_LOCALES,
  PROFILE_TEXT_MAX,
  contrastTextOn,
  displayNameOf,
  emptyToNull,
  isSafeAvatarUrl,
  profileAccent,
  profileInitials,
  type ProfileAvailability,
} from "@/lib/profile";

type Profile = {
  id: string;
  name: string;
  displayName: string | null;
  email: string;
  role: string;
  title: string | null;
  pronouns: string | null;
  bio: string | null;
  phone: string | null;
  location: string | null;
  timezone: string | null;
  locale: string | null;
  avatarUrl: string | null;
  profileColor: string | null;
  signature: string | null;
  availability: string;
  createdAt: string;
  mfaEnabled: boolean;
  hasPassword: boolean;
  workspaceName: string | null;
};

type ProfileForm = {
  name: string;
  displayName: string;
  title: string;
  pronouns: string;
  bio: string;
  phone: string;
  location: string;
  timezone: string;
  locale: string;
  avatarUrl: string | null;
  profileColor: string;
  signature: string;
  availability: ProfileAvailability;
};

function formFromProfile(p: Profile): ProfileForm {
  const availability = (PROFILE_AVAILABILITY as readonly string[]).includes(
    p.availability,
  )
    ? (p.availability as ProfileAvailability)
    : "online";
  return {
    name: p.name,
    displayName: p.displayName ?? "",
    title: p.title ?? "",
    pronouns: p.pronouns ?? "",
    bio: p.bio ?? "",
    phone: p.phone ?? "",
    location: p.location ?? "",
    timezone: p.timezone ?? "",
    locale: p.locale ?? "",
    avatarUrl: p.avatarUrl,
    profileColor: p.profileColor ?? "",
    signature: p.signature ?? "",
    availability,
  };
}

const TIMEZONE_FALLBACK = [
  "UTC",
  "Africa/Lagos",
  "Africa/Accra",
  "Africa/Nairobi",
  "Africa/Johannesburg",
  "Africa/Cairo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function buildTimezoneList(): string[] {
  try {
    const intl = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    const list = intl.supportedValuesOf?.("timeZone");
    if (list && list.length > 0) return list;
  } catch {
    /* fall back to the curated list */
  }
  return TIMEZONE_FALLBACK;
}

const AVAILABILITY_DOT: Record<ProfileAvailability, string> = {
  online: "bg-success",
  away: "bg-warning",
  busy: "bg-destructive",
  in_meeting: "bg-primary",
  focus: "bg-muted-foreground",
};

function humanizeRole(role: string): string {
  if (role === "tenant_admin") return "Workspace admin";
  if (role === "agent") return "Support agent";
  const spaced = role.replace(/[_-]+/g, " ").trim();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : "Member";
}

/** Centre-crop and compress a picked image into a small square data URL. */
async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Choose an image file (PNG, JPG, WebP or GIF).");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("That image is larger than 8 MB. Try a smaller one.");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Couldn't read that image."));
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("That file isn't a valid image."));
    image.src = dataUrl;
  });
  const side = Math.min(img.naturalWidth || 1, img.naturalHeight || 1);
  const sx = ((img.naturalWidth || 1) - side) / 2;
  const sy = ((img.naturalHeight || 1) - side) / 2;
  for (const [dim, quality] of [
    [256, 0.86],
    [224, 0.8],
    [192, 0.74],
  ] as const) {
    const canvas = document.createElement("canvas");
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser couldn't process that image.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, dim, dim);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, dim, dim);
    const out = canvas.toDataURL("image/jpeg", quality);
    if (out.length <= AVATAR_DATA_URL_MAX) return out;
  }
  throw new Error("That image couldn't be compressed. Try a simpler photo.");
}

function avatarStyle(color: string | null): CSSProperties {
  const accent = profileAccent(color);
  return { backgroundColor: accent, color: contrastTextOn(accent) };
}

function bannerStyle(color: string | null): CSSProperties {
  const accent = profileAccent(color);
  return {
    backgroundImage: `linear-gradient(120deg, ${accent} 0%, #202b36 100%)`,
  };
}

export function ProfileEditor() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [mfaAvailable, setMfaAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarLink, setAvatarLink] = useState("");
  const [imgFailed, setImgFailed] = useState(false);

  // Password section
  const [pw, setPw] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [showPw, setShowPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwSuccess, setPwSuccess] = useState("");

  const timezones = useMemo(buildTimezoneList, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const res = await api<{ profile: Profile; mfaAvailable: boolean }>(
        "/api/profile",
      );
      setProfile(res.profile);
      setForm(formFromProfile(res.profile));
      setMfaAvailable(Boolean(res.mfaAvailable));
      setImgFailed(false);
    } catch (e: unknown) {
      setLoadError(
        e instanceof Error ? e.message : "Couldn't load your profile.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-dismiss the success banner.
  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(""), 4000);
    return () => window.clearTimeout(timer);
  }, [success]);

  useEffect(() => {
    setImgFailed(false);
  }, [form?.avatarUrl]);

  const dirty = useMemo(() => {
    if (!profile || !form) return false;
    const baseline = JSON.stringify(formFromProfile(profile));
    const current = JSON.stringify({
      ...form,
      avatarUrl: form.avatarUrl ?? null,
      timezone: form.timezone,
      locale: form.locale,
    });
    return baseline !== current;
  }, [profile, form]);

  function update<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function onAvatarFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !form) return;
    setAvatarBusy(true);
    setError("");
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      update("avatarUrl", dataUrl);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Couldn't use that image.",
      );
    } finally {
      setAvatarBusy(false);
    }
  }

  function applyAvatarLink() {
    if (!form) return;
    const link = avatarLink.trim();
    if (!link) return;
    if (link.startsWith("data:") || !isSafeAvatarUrl(link)) {
      setError("Enter a valid image link that starts with https://.");
      return;
    }
    setError("");
    update("avatarUrl", link);
    setAvatarLink("");
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!form || !profile) return;
    const trimmedName = form.name.trim();
    if (trimmedName.length < 2) {
      setError("Your full name must be at least 2 characters.");
      setSuccess("");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const res = await api<{ ok: boolean; profile: Profile | null }>(
        "/api/profile",
        {
          method: "PATCH",
          body: {
            name: trimmedName,
            displayName: emptyToNull(form.displayName),
            title: emptyToNull(form.title),
            pronouns: emptyToNull(form.pronouns),
            bio: emptyToNull(form.bio),
            phone: emptyToNull(form.phone),
            location: emptyToNull(form.location),
            timezone: emptyToNull(form.timezone),
            locale: emptyToNull(form.locale),
            avatarUrl: form.avatarUrl,
            profileColor: emptyToNull(form.profileColor),
            signature: emptyToNull(form.signature),
            availability: form.availability,
          },
        },
      );
      if (res.profile) {
        setProfile(res.profile);
        setForm(formFromProfile(res.profile));
      }
      setSuccess("Profile updated.");
      router.refresh();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Couldn't save your profile.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setPwError("");
    setPwSuccess("");
    if (pw.next.length < 8) {
      setPwError("New password must be at least 8 characters.");
      return;
    }
    if (pw.next !== pw.confirm) {
      setPwError("The new password and confirmation don't match.");
      return;
    }
    setPwBusy(true);
    try {
      await api("/api/profile", {
        method: "PATCH",
        body: {
          currentPassword: pw.current,
          newPassword: pw.next,
        },
      });
      setPw({ current: "", next: "", confirm: "" });
      setShowPw(false);
      setPwSuccess("Password updated.");
    } catch (err: unknown) {
      setPwError(err instanceof Error ? err.message : "Couldn't update password.");
    } finally {
      setPwBusy(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 p-8 text-sm text-muted-foreground">
          <CircleNotch className="h-4 w-4 animate-spin" /> Loading your profile…
        </CardContent>
      </Card>
    );
  }

  if (!form || !profile) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="flex items-center gap-2 text-sm text-destructive">
            <WarningCircle className="h-4 w-4" />
            {loadError || "Couldn't load your profile."}
          </p>
          <Button type="button" variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  const accent = profileAccent(form.profileColor);
  const showImg = Boolean(form.avatarUrl) && !imgFailed;
  const displayName = displayNameOf(form.name, form.displayName);
  const initials = profileInitials(form.name || profile.name);
  const availability = form.availability;
  const memberSince = new Date(profile.createdAt).toLocaleDateString(
    undefined,
    { month: "long", year: "numeric" },
  );
  const tzList = form.timezone && !timezones.includes(form.timezone)
    ? [form.timezone, ...timezones]
    : timezones;

  return (
    <div className="space-y-6">
      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[1.35rem] font-normal tracking-[-0.01em]">Your profile</h2>
          <p className="text-sm text-muted-foreground">
            Personalise how you appear to teammates and customers across
            DeskNaija.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {dirty && (
            <span className="hidden text-xs text-muted-foreground sm:inline">
              Unsaved changes
            </span>
          )}
          <Button
            type="submit"
            form="profile-form"
            variant="brand"
            disabled={saving}
          >
            {saving ? (
              <CircleNotch className="h-4 w-4 animate-spin" />
            ) : (
              <FloppyDisk className="h-4 w-4" />
            )}{" "}
            Save changes
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
        >
          <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-sm text-foreground"
        >
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          <span>{success}</span>
        </div>
      )}

      <form
        id="profile-form"
        onSubmit={saveProfile}
        className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]"
      >
        {/* Main column */}
        <div className="min-w-0 space-y-6">
          {/* Hero / identity */}
          <Card className="overflow-hidden">
            <div
              className="relative h-32 sm:h-36"
              style={bannerStyle(form.profileColor)}
            >
              <div
                className="absolute inset-0 opacity-40"
                style={{
                  backgroundImage:
                    "radial-gradient(circle at 18% 25%, rgba(255,255,255,.35), transparent 42%), radial-gradient(circle at 82% 0%, rgba(255,255,255,.18), transparent 38%)",
                }}
                aria-hidden="true"
              />
            </div>
            <CardContent className="relative px-5 pb-6 pt-0 sm:px-7">
              <div className="-mt-12 flex flex-col gap-4 sm:-mt-14 sm:flex-row sm:items-end sm:justify-between">
                <div className="flex items-end gap-4">
                  <div className="relative shrink-0">
                    <div
                      className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-2xl border-4 border-card text-2xl font-bold shadow-md sm:h-28 sm:w-28"
                      style={showImg ? undefined : avatarStyle(form.profileColor)}
                    >
                      {showImg ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={form.avatarUrl ?? ""}
                          alt={`${displayName} avatar`}
                          className="h-full w-full object-cover"
                          onError={() => setImgFailed(true)}
                        />
                      ) : (
                        initials
                      )}
                    </div>
                    <label
                      className="absolute -bottom-1.5 -right-1.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border-2 border-card bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary-strong focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2"
                      title="Upload a profile photo"
                    >
                      {avatarBusy ? (
                        <CircleNotch className="h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="h-4 w-4" />
                      )}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="sr-only"
                        onChange={onAvatarFile}
                        disabled={avatarBusy}
                        aria-label="Upload a profile photo"
                      />
                    </label>
                  </div>
                  <div className="min-w-0 pb-0.5">
                    <h3 className="truncate font-display text-[1.5rem] font-normal tracking-[-0.01em]">
                      {displayName}
                    </h3>
                    <p className="truncate text-sm text-muted-foreground">
                      {form.title.trim() || "Add your job title"}
                      {form.pronouns.trim() ? ` · ${form.pronouns.trim()}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="capitalize">
                    {humanizeRole(profile.role)}
                  </Badge>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium">
                    <span
                      className={cn(
                        "h-2 w-2 rounded-full",
                        AVAILABILITY_DOT[availability],
                      )}
                      aria-hidden="true"
                    />
                    {PROFILE_AVAILABILITY_LABELS[availability]}
                  </span>
                </div>
              </div>

              {/* Photo controls */}
              <div className="mt-5 rounded-xl border border-border/70 bg-muted/25 p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-3 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-accent focus-within:ring-2 focus-within:ring-ring/40">
                    <Camera className="h-3.5 w-3.5" />
                    Upload photo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="sr-only"
                      onChange={onAvatarFile}
                      disabled={avatarBusy}
                    />
                  </label>
                  {form.avatarUrl && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => update("avatarUrl", null)}
                    >
                      <Trash className="h-3.5 w-3.5" /> Remove photo
                    </Button>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    PNG, JPG, WebP or GIF · cropped to a square
                  </span>
                </div>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Link2 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={avatarLink}
                      onChange={(e) => setAvatarLink(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          applyAvatarLink();
                        }
                      }}
                      placeholder="…or paste a direct image link (https://…)"
                      className="h-9 pl-8 text-xs"
                      aria-label="Image link"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={applyAvatarLink}
                    disabled={!avatarLink.trim()}
                  >
                    Use link
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* About you */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <User className="h-4 w-4 text-primary" /> About you
              </CardTitle>
              <CardDescription>
                This information appears on your profile and alongside your
                replies.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="prof-name">Full name</Label>
                  <Input
                    id="prof-name"
                    value={form.name}
                    onChange={(e) => update("name", e.target.value)}
                    autoComplete="name"
                    required
                    maxLength={200}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-display">
                    Display name{" "}
                    <span className="font-normal text-muted-foreground">
                      (optional)
                    </span>
                  </Label>
                  <Input
                    id="prof-display"
                    value={form.displayName}
                    onChange={(e) => update("displayName", e.target.value)}
                    placeholder="How teammates see you"
                    maxLength={PROFILE_TEXT_MAX.displayName}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-title">Job title</Label>
                  <Input
                    id="prof-title"
                    value={form.title}
                    onChange={(e) => update("title", e.target.value)}
                    placeholder="e.g. Support Lead"
                    maxLength={PROFILE_TEXT_MAX.title}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-pronouns">Pronouns</Label>
                  <Input
                    id="prof-pronouns"
                    value={form.pronouns}
                    onChange={(e) => update("pronouns", e.target.value)}
                    placeholder="e.g. she/her"
                    maxLength={PROFILE_TEXT_MAX.pronouns}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-location">Location</Label>
                  <div className="relative">
                    <MapPin className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="prof-location"
                      value={form.location}
                      onChange={(e) => update("location", e.target.value)}
                      placeholder="e.g. Lagos, Nigeria"
                      className="pl-8"
                      maxLength={PROFILE_TEXT_MAX.location}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-phone">Phone</Label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="prof-phone"
                      type="tel"
                      value={form.phone}
                      onChange={(e) => update("phone", e.target.value)}
                      placeholder="+234 801 234 5678"
                      className="pl-8"
                      autoComplete="tel"
                      maxLength={PROFILE_TEXT_MAX.phone}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-timezone">Time zone</Label>
                  <Select
                    id="prof-timezone"
                    value={form.timezone}
                    onChange={(e) => update("timezone", e.target.value)}
                  >
                    <option value="">Not set</option>
                    {tzList.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz.replace(/_/g, " ")}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-locale">Language</Label>
                  <Select
                    id="prof-locale"
                    value={form.locale}
                    onChange={(e) => update("locale", e.target.value)}
                  >
                    <option value="">Not set</option>
                    {PROFILE_LOCALES.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="prof-bio">Bio</Label>
                  <span className="text-[11px] text-muted-foreground">
                    {form.bio.length}/{PROFILE_TEXT_MAX.bio}
                  </span>
                </div>
                <Textarea
                  id="prof-bio"
                  value={form.bio}
                  onChange={(e) => update("bio", e.target.value)}
                  placeholder="A short intro for teammates — what you work on and how you like to be contacted."
                  maxLength={PROFILE_TEXT_MAX.bio}
                  rows={4}
                />
              </div>
            </CardContent>
          </Card>

          {/* Signature */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <AtSign className="h-4 w-4 text-primary" /> Reply signature
              </CardTitle>
              <CardDescription>
                Appended to customer emails sent when you reply to tickets from
                your account.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-1.5">
              <Label htmlFor="prof-signature">Signature</Label>
              <Textarea
                id="prof-signature"
                value={form.signature}
                onChange={(e) => update("signature", e.target.value)}
                placeholder={"Kind regards,\nAda Obi\nCustomer Support, Acme Ltd"}
                maxLength={PROFILE_TEXT_MAX.signature}
                rows={4}
              />
              <p className="text-xs text-muted-foreground">
                Leave blank to send replies without a signature.
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Aside */}
        <aside className="min-w-0 space-y-6">
          {/* Live preview */}
          <Card className="overflow-hidden">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Preview</CardTitle>
              <CardDescription>
                How your profile card looks across the workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="px-5 pb-5">
              <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
                <div
                  className="h-16"
                  style={bannerStyle(form.profileColor)}
                  aria-hidden="true"
                />
                <div className="px-4 pb-4">
                  <div
                    className="-mt-8 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border-4 border-card text-lg font-bold shadow"
                    style={showImg ? undefined : avatarStyle(form.profileColor)}
                  >
                    {showImg ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={form.avatarUrl ?? ""}
                        alt=""
                        className="h-full w-full object-cover"
                        onError={() => setImgFailed(true)}
                      />
                    ) : (
                      initials
                    )}
                  </div>
                  <p className="mt-2.5 truncate text-sm font-semibold">
                    {displayName || "Your name"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {form.title.trim() || humanizeRole(profile.role)}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          AVAILABILITY_DOT[availability],
                        )}
                        aria-hidden="true"
                      />
                      {PROFILE_AVAILABILITY_LABELS[availability]}
                    </span>
                    {form.pronouns.trim() && (
                      <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                        {form.pronouns.trim()}
                      </span>
                    )}
                  </div>

                  {form.bio.trim() && (
                    <p className="mt-3 line-clamp-3 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                      {form.bio.trim()}
                    </p>
                  )}

                  <dl className="mt-3 space-y-1.5 border-t border-border/70 pt-3 text-[11px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Envelope className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="truncate text-muted-foreground">
                        {profile.email}
                      </span>
                    </div>
                    {form.location.trim() && (
                      <div className="flex min-w-0 items-center gap-2">
                        <MapPin className="h-3 w-3 shrink-0 text-muted-foreground" />
                        <span className="truncate text-muted-foreground">
                          {form.location.trim()}
                        </span>
                      </div>
                    )}
                    {form.timezone && (
                      <div className="flex min-w-0 items-center gap-2">
                        <Clock className="h-3 w-3 shrink-0 text-muted-foreground" />
                        <span className="truncate text-muted-foreground">
                          {form.timezone.replace(/_/g, " ")}
                        </span>
                      </div>
                    )}
                  </dl>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Appearance */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Palette className="h-4 w-4 text-primary" /> Appearance
              </CardTitle>
              <CardDescription>
                Pick an accent colour for your banner and avatar.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label className="mb-2 block text-xs text-muted-foreground">
                  Presets
                </Label>
                <div className="flex flex-wrap gap-2">
                  {PROFILE_COLOR_PRESETS.map((color) => {
                    const active = accent === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        onClick={() => update("profileColor", color)}
                        aria-label={`Use accent ${color}`}
                        aria-pressed={active}
                        title={color}
                        className={cn(
                          "h-8 w-8 rounded-full border-2 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                          active
                            ? "border-card ring-2 ring-primary ring-offset-2 ring-offset-card"
                            : "border-card shadow-sm",
                        )}
                        style={{ backgroundColor: color }}
                      />
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="prof-color"
                    className="block text-xs text-muted-foreground"
                  >
                    Custom
                  </Label>
                  <div className="flex items-center gap-2">
                    <input
                      id="prof-color"
                      type="color"
                      value={accent}
                      onChange={(e) => update("profileColor", e.target.value)}
                      className="h-9 w-12 cursor-pointer rounded-md border border-input bg-card p-1"
                    />
                    <Input
                      value={form.profileColor}
                      onChange={(e) =>
                        update("profileColor", e.target.value.trim())
                      }
                      placeholder={DEFAULT_PROFILE_ACCENT}
                      maxLength={7}
                      className="h-9 w-28 font-mono text-xs uppercase"
                      aria-label="Accent hex colour"
                    />
                  </div>
                </div>
                {form.profileColor && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-5"
                    onClick={() => update("profileColor", "")}
                  >
                    <ArrowUUpLeft className="h-3.5 w-3.5" /> Reset
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Account (read-only) */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-primary" /> Account
              </CardTitle>
              <CardDescription>
                Managed by your workspace administrator.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-start gap-2.5">
                <Envelope className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Email</p>
                  <p className="truncate">{profile.email}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Buildings className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Workspace</p>
                  <p className="truncate">
                    {profile.workspaceName || "Your workspace"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Briefcase className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Role</p>
                  <p className="truncate">{humanizeRole(profile.role)}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Member since</p>
                  <p>{memberSince}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Sign-in</p>
                  <p>
                    {profile.hasPassword
                      ? "Email & password"
                      : "Single sign-on"}
                  </p>
                </div>
              </div>
              <p className="border-t border-border/70 pt-3 text-xs text-muted-foreground">
                Need to change your email or role?{" "}
                <Link
                  href="/portal"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  Contact your admin
                </Link>
                .
              </p>
            </CardContent>
          </Card>
        </aside>
      </form>

      {/* Security */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="h-4 w-4 text-primary" /> Password
            </CardTitle>
            <CardDescription>
              {profile.hasPassword
                ? "Use a strong password you don't use anywhere else."
                : "Your account signs in with single sign-on."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {profile.hasPassword ? (
              <form onSubmit={savePassword} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="pw-current">Current password</Label>
                  <Input
                    id="pw-current"
                    type={showPw ? "text" : "password"}
                    value={pw.current}
                    onChange={(e) =>
                      setPw((prev) => ({ ...prev, current: e.target.value }))
                    }
                    autoComplete="current-password"
                    required
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pw-new">New password</Label>
                    <Input
                      id="pw-new"
                      type={showPw ? "text" : "password"}
                      value={pw.next}
                      onChange={(e) =>
                        setPw((prev) => ({ ...prev, next: e.target.value }))
                      }
                      placeholder="At least 8 characters"
                      autoComplete="new-password"
                      minLength={8}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pw-confirm">Confirm new password</Label>
                    <Input
                      id="pw-confirm"
                      type={showPw ? "text" : "password"}
                      value={pw.confirm}
                      onChange={(e) =>
                        setPw((prev) => ({ ...prev, confirm: e.target.value }))
                      }
                      autoComplete="new-password"
                      minLength={8}
                      required
                    />
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={showPw}
                    onChange={(e) => setShowPw(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                  />
                  {showPw ? (
                    <EyeSlash className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  Show passwords
                </label>
                {pwError && (
                  <p
                    role="alert"
                    className="flex items-start gap-1.5 text-sm text-destructive"
                  >
                    <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    {pwError}
                  </p>
                )}
                {pwSuccess && (
                  <p
                    role="status"
                    className="flex items-start gap-1.5 text-sm text-success"
                  >
                    <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    {pwSuccess}
                  </p>
                )}
                <div className="flex justify-end">
                  <Button type="submit" variant="brand" disabled={pwBusy}>
                    {pwBusy ? (
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    ) : (
                      <Lock className="h-4 w-4" />
                    )}{" "}
                    Update password
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">
                Your password is managed by your identity provider. Contact your
                workspace administrator if you need to change how you sign in.
              </p>
            )}
          </CardContent>
        </Card>

        {mfaAvailable ? (
          <MfaSecurityCard
            initialEnabled={Boolean(profile.mfaEnabled)}
            featureEnabled
          />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-primary" /> Two-factor
                authentication
              </CardTitle>
              <CardDescription>
                Extra protection for your sign-in.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <GlobeHemisphereWest className="mt-0.5 h-4 w-4 shrink-0" />
                Two-factor authentication isn&apos;t enabled on this deployment
                yet. Ask your workspace administrator for details.
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
