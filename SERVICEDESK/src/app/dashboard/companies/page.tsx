import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { listCompanies } from "@/lib/services/companies";
import { PageHeader } from "@/components/page-header";
import {
  CompaniesManager,
  type CompanyRow,
} from "@/components/companies-manager";
import {
  Buildings,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

export default async function CompaniesPage() {
  const actor = await requirePermission("company.view");
  const canManage =
    hasPermission(actor, "company.manage") &&
    hasTenantScope(actor, "company.manage");
  const companies = await listCompanies(actor.tenantId, {
    includeInactive: true,
  });

  const rows: CompanyRow[] = companies.map((c) => ({
    id: c.id,
    name: c.name,
    domain: c.domain,
    industry: c.industry,
    website: c.website,
    email: c.email,
    phone: c.phone,
    address: c.address,
    city: c.city,
    country: c.country,
    notes: c.notes,
    isActive: c.isActive,
    contactCount: c.contactCount,
    ticketCount: c.ticketCount,
    openTicketCount: c.openTicketCount,
    createdAt: c.createdAt.toISOString(),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Companies"
        subtitle={`${rows.filter((r) => r.isActive).length} active account${rows.filter((r) => r.isActive).length === 1 ? "" : "s"} • Group customer contacts and track work per organisation`}
        icon={<Buildings className="h-5 w-5" />}
      />
      <CompaniesManager rows={rows} canManage={canManage} />
    </div>
  );
}
