import { NextResponse } from "next/server";
import { resolvePortalTenantForRequest } from "@/lib/portal";
import { getPortalContext } from "@/lib/portal";
import { getPublicWebForm, submitWebForm } from "@/lib/services/web-forms";
import { ServiceError } from "@/lib/services/errors";

type Params = { params: Promise<{ slug: string }> };

/** Public form definition: safe fields/settings plus workspace branding. */
export async function GET(req: Request, { params }: Params) {
  const { slug } = await params;
  const tenant = await resolvePortalTenantForRequest(req);
  if (!tenant)
    return NextResponse.json({ error: "Form not found" }, { status: 404 });
  const form = await getPublicWebForm(tenant.id, slug);
  if (!form)
    return NextResponse.json({ error: "Form not found" }, { status: 404 });
  const ctx = getPortalContext(tenant);
  return NextResponse.json({
    form: {
      slug: form.slug,
      name: form.name,
      description: form.description,
      fields: form.fields,
      settings: form.settings,
    },
    workspace: {
      name: ctx.branding.brandName,
      slug: tenant.slug,
      accentColor: ctx.branding.accentColor,
      logoUrl: ctx.branding.logoUrl,
      supportEmail: ctx.branding.supportEmail,
    },
  });
}

/** Public submission: creates/updates a contact and opens a ticket. */
export async function POST(req: Request, { params }: Params) {
  const { slug } = await params;
  const raw = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const bodyTenant = typeof raw.tenant === "string" ? raw.tenant : null;
  const tenant = await resolvePortalTenantForRequest(req, { bodyTenant });
  if (!tenant)
    return NextResponse.json({ error: "Form not found" }, { status: 404 });
  const form = await getPublicWebForm(tenant.id, slug);
  if (!form)
    return NextResponse.json({ error: "Form not found" }, { status: 404 });
  const submission =
    raw.submission &&
    typeof raw.submission === "object" &&
    !Array.isArray(raw.submission)
      ? (raw.submission as Record<string, unknown>)
      : raw;
  try {
    const result = await submitWebForm(tenant.id, form, submission);
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    if (e instanceof ServiceError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("Web form submission failed", e);
    return NextResponse.json({ error: "Submission failed" }, { status: 500 });
  }
}
