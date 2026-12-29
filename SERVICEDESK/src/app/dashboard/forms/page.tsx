import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { db } from "@/lib/db";
import { departments, ticketTypes, tenants } from "@/lib/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { listWebForms } from "@/lib/services/web-forms";
import { PageHeader } from "@/components/page-header";
import {
  WebFormsManager,
  type WebFormRecord,
} from "@/components/web-forms-manager";
import {
  FileText,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

export default async function WebFormsPage() {
  const actor = await requirePermission("form.view");
  const canManage =
    hasPermission(actor, "form.manage") && hasTenantScope(actor, "form.manage");

  const [forms, deptRows, typeRows, tenantRow] = await Promise.all([
    listWebForms(actor.tenantId),
    db
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(
        and(
          eq(departments.tenantId, actor.tenantId),
          eq(departments.isActive, true),
        ),
      )
      .orderBy(asc(departments.name)),
    db
      .select({ slug: ticketTypes.slug, name: ticketTypes.name })
      .from(ticketTypes)
      .where(
        and(
          eq(ticketTypes.tenantId, actor.tenantId),
          eq(ticketTypes.isActive, true),
        ),
      )
      .orderBy(asc(ticketTypes.position), asc(ticketTypes.name)),
    db
      .select({ slug: tenants.slug })
      .from(tenants)
      .where(eq(tenants.id, actor.tenantId))
      .limit(1),
  ]);

  const records: WebFormRecord[] = forms.map((f) => ({
    id: f.id,
    name: f.name,
    slug: f.slug,
    description: f.description,
    isActive: f.isActive,
    submissionCount: f.submissionCount,
    fields: f.fields ?? [],
    settings: (f.settings ?? {}) as WebFormRecord["settings"],
    updatedAt: f.updatedAt.toISOString(),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Web Forms"
        subtitle="Build public intake forms that create contacts and tickets automatically"
        icon={<FileText className="h-5 w-5" />}
      />
      <WebFormsManager
        forms={records}
        departments={deptRows}
        ticketTypes={typeRows}
        tenantSlug={tenantRow[0]?.slug ?? "desknaija-demo"}
        canManage={canManage}
      />
    </div>
  );
}
