import { NextResponse } from "next/server";
import { guardActor, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { tenants, users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { totpMfaEnabled } from "@/lib/auth/options";
import { writeAudit } from "@/lib/audit";
import { z } from "zod";
import {
  PROFILE_AVAILABILITY,
  PROFILE_LOCALE_VALUES,
  PROFILE_TEXT_MAX,
  emptyToNull,
  isSafeAvatarUrl,
  isValidPhone,
  isValidProfileColor,
  isValidTimezone,
} from "@/lib/profile";

const nullableText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

const schema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  displayName: nullableText(PROFILE_TEXT_MAX.displayName),
  title: nullableText(PROFILE_TEXT_MAX.title),
  pronouns: nullableText(PROFILE_TEXT_MAX.pronouns),
  bio: nullableText(PROFILE_TEXT_MAX.bio),
  phone: nullableText(PROFILE_TEXT_MAX.phone),
  location: nullableText(PROFILE_TEXT_MAX.location),
  timezone: nullableText(PROFILE_TEXT_MAX.timezone),
  locale: nullableText(20),
  avatarUrl: z.string().max(500_000).nullable().optional(),
  profileColor: z.string().trim().max(20).nullable().optional(),
  signature: nullableText(PROFILE_TEXT_MAX.signature),
  availability: z.enum(PROFILE_AVAILABILITY).optional(),
  currentPassword: z.string().max(500).optional(),
  newPassword: z.string().min(8).max(200).optional(),
});

type ProfileRow = {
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
  createdAt: Date;
  mfaEnabledAt: Date | null;
  passwordHash: string | null;
  workspaceName: string | null;
};

function serializeProfile(row: ProfileRow) {
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName,
    email: row.email,
    role: row.role,
    title: row.title,
    pronouns: row.pronouns,
    bio: row.bio,
    phone: row.phone,
    location: row.location,
    timezone: row.timezone,
    locale: row.locale,
    avatarUrl: row.avatarUrl,
    profileColor: row.profileColor,
    signature: row.signature,
    availability: row.availability,
    createdAt: row.createdAt.toISOString(),
    mfaEnabled: Boolean(row.mfaEnabledAt),
    hasPassword: Boolean(row.passwordHash),
    workspaceName: row.workspaceName,
  };
}

async function loadProfile(userId: string, tenantId: string) {
  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      displayName: users.displayName,
      email: users.email,
      role: users.role,
      title: users.title,
      pronouns: users.pronouns,
      bio: users.bio,
      phone: users.phone,
      location: users.location,
      timezone: users.timezone,
      locale: users.locale,
      avatarUrl: users.avatarUrl,
      profileColor: users.profileColor,
      signature: users.signature,
      availability: users.availability,
      createdAt: users.createdAt,
      mfaEnabledAt: users.mfaEnabledAt,
      passwordHash: users.passwordHash,
      workspaceName: tenants.name,
    })
    .from(users)
    .leftJoin(tenants, eq(tenants.id, users.tenantId))
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

/** The signed-in user's own profile - never another user's, never by body id. */
export async function GET() {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const row = await loadProfile(actor.userId, actor.tenantId);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({
    profile: serializeProfile(row),
    mfaAvailable: totpMfaEnabled(),
  });
}

/**
 * Update the signed-in user's own profile. Only fields present in the body
 * change. The user id always comes from the freshly resolved actor, never the
 * JWT or body.
 */
export async function PATCH(req: Request) {
  const guard = await guardActor();
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const raw = await readJson(req);
  if (!raw) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path?.[0];
    if (field === "name") {
      return NextResponse.json(
        { error: "Your full name must be at least 2 characters." },
        { status: 400 },
      );
    }
    if (field === "newPassword") {
      return NextResponse.json(
        { error: "New password must be between 8 and 200 characters." },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const data = parsed.data;

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, actor.userId), eq(users.tenantId, actor.tenantId)))
    .limit(1);
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const patch: Partial<typeof users.$inferInsert> = {};
  const changed: string[] = [];

  if (data.name !== undefined) {
    patch.name = data.name;
    changed.push("name");
  }
  const textFields = [
    "displayName",
    "title",
    "pronouns",
    "bio",
    "location",
    "signature",
  ] as const;
  for (const field of textFields) {
    if (data[field] !== undefined) {
      (patch as Record<string, unknown>)[field] = emptyToNull(data[field]);
      changed.push(field);
    }
  }

  if (data.phone !== undefined) {
    const phone = emptyToNull(data.phone);
    if (!isValidPhone(phone ?? "")) {
      return NextResponse.json(
        { error: "Enter a valid phone number (digits, spaces, +, -, brackets)." },
        { status: 400 },
      );
    }
    patch.phone = phone as unknown as typeof patch.phone;
    changed.push("phone");
  }

  if (data.timezone !== undefined) {
    const timezone = emptyToNull(data.timezone);
    if (timezone && !isValidTimezone(timezone)) {
      return NextResponse.json({ error: "Unknown time zone." }, { status: 400 });
    }
    patch.timezone = timezone as unknown as typeof patch.timezone;
    changed.push("timezone");
  }

  if (data.locale !== undefined) {
    const locale = emptyToNull(data.locale);
    if (locale && !PROFILE_LOCALE_VALUES.includes(locale as never)) {
      return NextResponse.json({ error: "Unsupported language." }, { status: 400 });
    }
    patch.locale = locale as unknown as typeof patch.locale;
    changed.push("locale");
  }

  if (data.avatarUrl !== undefined) {
    const avatar = emptyToNull(data.avatarUrl ?? null);
    if (avatar && !isSafeAvatarUrl(avatar)) {
      return NextResponse.json(
        {
          error:
            "That image isn't supported. Upload a PNG, JPG, WebP or GIF, or use an https image link.",
        },
        { status: 400 },
      );
    }
    patch.avatarUrl = avatar;
    changed.push("avatarUrl");
  }

  if (data.profileColor !== undefined) {
    const color = emptyToNull(data.profileColor ?? null);
    if (color && !isValidProfileColor(color)) {
      return NextResponse.json(
        { error: "Accent colour must be a 6-digit hex value like #22376f." },
        { status: 400 },
      );
    }
    patch.profileColor = color ? color.toLowerCase() : null;
    changed.push("profileColor");
  }

  if (data.availability !== undefined) {
    patch.availability = data.availability;
    changed.push("availability");
  }

  if (data.newPassword) {
    if (!user.passwordHash) {
      return NextResponse.json(
        {
          error:
            "Your account signs in with single sign-on, so there is no password to change here.",
        },
        { status: 400 },
      );
    }
    if (
      !data.currentPassword ||
      !(await verifyPassword(data.currentPassword, user.passwordHash))
    ) {
      return NextResponse.json(
        { error: "Your current password is incorrect." },
        { status: 400 },
      );
    }
    patch.passwordHash = await hashPassword(data.newPassword);
    changed.push("password");
  }

  if (changed.length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  patch.updatedAt = new Date();
  await db
    .update(users)
    .set(patch)
    .where(and(eq(users.id, user.id), eq(users.tenantId, actor.tenantId)));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "profile.updated",
    entityType: "user",
    entityId: user.id,
    details: { fields: changed },
  });

  const row = await loadProfile(actor.userId, actor.tenantId);
  return NextResponse.json({
    ok: true,
    profile: row ? serializeProfile(row) : null,
    mfaAvailable: totpMfaEnabled(),
  });
}
