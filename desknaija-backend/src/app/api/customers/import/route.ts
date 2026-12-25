import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { customers } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { writeAudit } from "@/lib/audit";
import { parseCsv } from "@/lib/csv";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5000;

const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name", "fullname", "customername", "contactname"],
  email: ["email", "emailaddress", "mail"],
  phone: ["phone", "phonenumber", "mobile", "tel", "telephone"],
  company: [
    "company",
    "companyname",
    "organization",
    "organisation",
    "business",
  ],
  jobTitle: ["jobtitle", "title", "role", "position"],
  website: ["website", "url", "web"],
  address: ["address", "street", "streetaddress"],
  city: ["city", "town"],
  country: ["country"],
  notes: ["notes", "note", "description"],
};

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function buildHeaderMap(header: string[]): Record<string, number> {
  const normalized = header.map(normalizeHeader);
  const map: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = normalized.findIndex((h) => aliases.includes(h));
    if (index >= 0) map[field] = index;
  }
  return map;
}

function cell(row: string[], index: number | undefined): string {
  if (index === undefined) return "";
  return (row[index] ?? "").trim();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function POST(req: Request) {
  const guard = await guardPermission("customer.edit");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  let csvText = "";
  const contentType = req.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Choose a CSV file to import" },
          { status: 400 },
        );
      }
      if (file.size === 0) {
        return NextResponse.json(
          { error: "The CSV file is empty" },
          { status: 400 },
        );
      }
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "CSV file is too large (max 2 MB)" },
          { status: 400 },
        );
      }
      csvText = await file.text();
    } else if (
      contentType.includes("text/csv") ||
      contentType.includes("text/plain")
    ) {
      csvText = await req.text();
      if (csvText.length > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "CSV file is too large (max 2 MB)" },
          { status: 400 },
        );
      }
    } else {
      return NextResponse.json({ error: "Upload a CSV file" }, { status: 400 });
    }
  } catch {
    return NextResponse.json(
      { error: "Could not read the uploaded file" },
      { status: 400 },
    );
  }

  const parsed = parseCsv(csvText);
  if (parsed.length === 0) {
    return NextResponse.json(
      { error: "The CSV file is empty" },
      { status: 400 },
    );
  }

  const headerMap = buildHeaderMap(parsed[0]);
  if (headerMap.name === undefined) {
    return NextResponse.json(
      {
        error:
          "CSV must include a 'name' column. Download the template for the expected headers.",
      },
      { status: 400 },
    );
  }

  const dataRows = parsed.slice(1);
  if (dataRows.length === 0) {
    return NextResponse.json(
      { error: "The CSV has headers but no customer rows" },
      { status: 400 },
    );
  }
  if (dataRows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `Too many rows (max ${MAX_ROWS} per import)` },
      { status: 400 },
    );
  }

  const errors: { row: number; message: string }[] = [];
  const validRows: {
    row: number;
    name: string;
    email: string;
    phone: string;
    company: string;
    profile: Record<string, string>;
  }[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 2; // 1-based, header is row 1
    const name = cell(row, headerMap.name);
    const email = cell(row, headerMap.email).toLowerCase();
    const phone = cell(row, headerMap.phone);
    const company = cell(row, headerMap.company);
    const profile = {
      jobTitle: cell(row, headerMap.jobTitle),
      website: cell(row, headerMap.website),
      address: cell(row, headerMap.address),
      city: cell(row, headerMap.city),
      country: cell(row, headerMap.country),
      notes: cell(row, headerMap.notes),
    };

    if (name.length < 2 || name.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Name is required (2-200 characters)",
      });
      continue;
    }
    if (email && (email.length > 320 || !isValidEmail(email))) {
      errors.push({ row: rowNumber, message: "Invalid email address" });
      continue;
    }
    if (phone.length > 50) {
      errors.push({
        row: rowNumber,
        message: "Phone is too long (max 50 characters)",
      });
      continue;
    }
    if (company.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Company is too long (max 200 characters)",
      });
      continue;
    }
    const limits: Record<string, number> = {
      jobTitle: 120,
      website: 500,
      address: 500,
      city: 120,
      country: 120,
      notes: 4000,
    };
    const tooLong = Object.entries(profile).find(
      ([key, value]) => value.length > limits[key],
    );
    if (tooLong) {
      errors.push({ row: rowNumber, message: `${tooLong[0]} is too long` });
      continue;
    }
    validRows.push({ row: rowNumber, name, email, phone, company, profile });
  }

  const emails = Array.from(
    new Set(validRows.map((r) => r.email).filter(Boolean)),
  );
  const existingRows = emails.length
    ? await db
        .select({
          id: customers.id,
          email: customers.email,
          metadata: customers.metadata,
        })
        .from(customers)
        .where(
          and(
            eq(customers.tenantId, actor.tenantId),
            inArray(customers.email, emails),
          ),
        )
    : [];
  const existingByEmail = new Map(existingRows.map((r) => [r.email!, r]));

  let created = 0;
  let updated = 0;

  for (const row of validRows) {
    const cleanedProfile: Record<string, string> = {};
    for (const [key, value] of Object.entries(row.profile)) {
      if (value) cleanedProfile[key] = value;
    }

    const existing = row.email ? existingByEmail.get(row.email) : undefined;
    try {
      if (existing) {
        const existingMeta = (existing.metadata ?? {}) as Record<
          string,
          unknown
        >;
        const existingProfile = (existingMeta.profile ?? {}) as Record<
          string,
          unknown
        >;
        const patch: Partial<typeof customers.$inferInsert> = {
          name: row.name,
          updatedAt: new Date(),
        };
        if (row.phone) patch.phone = row.phone;
        if (row.company) patch.company = row.company;
        if (Object.keys(cleanedProfile).length > 0) {
          patch.metadata = {
            ...existingMeta,
            profile: { ...existingProfile, ...cleanedProfile },
          };
        }
        await db
          .update(customers)
          .set(patch)
          .where(
            and(
              eq(customers.id, existing.id),
              eq(customers.tenantId, actor.tenantId),
            ),
          );
        updated++;
      } else {
        const metadata: Record<string, unknown> = {};
        if (Object.keys(cleanedProfile).length > 0)
          metadata.profile = cleanedProfile;
        const [inserted] = await db
          .insert(customers)
          .values({
            tenantId: actor.tenantId,
            name: row.name,
            email: row.email || null,
            phone: row.phone || null,
            company: row.company || null,
            metadata,
          })
          .returning({
            id: customers.id,
            email: customers.email,
            metadata: customers.metadata,
          });
        if (row.email) {
          existingByEmail.set(row.email, {
            id: inserted.id,
            email: inserted.email,
            metadata: inserted.metadata,
          });
        }
        created++;
      }
    } catch (e) {
      errors.push({
        row: row.row,
        message:
          (e as { code?: string }).code === "23505"
            ? "Duplicate email in this workspace"
            : "Could not save this row",
      });
    }
  }

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "customer.imported",
    entityType: "customer",
    entityId: null,
    details: {
      total: dataRows.length,
      created,
      updated,
      skipped: errors.length,
    },
  });

  return NextResponse.json({
    total: dataRows.length,
    created,
    updated,
    skipped: errors.length,
    errors: errors.slice(0, 100),
  });
}
