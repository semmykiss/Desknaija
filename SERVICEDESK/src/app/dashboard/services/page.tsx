import { requirePermission } from "@/lib/authz/actor";
import { listResources } from "@/lib/services/resources";
import { listDepartments } from "@/lib/services/rbac";
import { ServicesManager } from "@/components/services-manager";

export const dynamic = "force-dynamic";

export default async function ServicesPage() {
  const actor = await requirePermission("kb.view");
  const [serviceRows, deptRows] = await Promise.all([
    listResources("services", actor),
    listDepartments(actor.tenantId),
  ]);

  const departments = deptRows
    .filter((d) => d.department.isActive)
    .map((d) => ({ id: d.department.id, name: d.department.name }));

  return (
    <ServicesManager
      services={(serviceRows as any[]).map((s) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
        description: s.description ?? null,
        departmentId: s.departmentId ?? null,
        isActive: s.isActive,
        position: s.position,
      }))}
      departments={departments}
    />
  );
}
