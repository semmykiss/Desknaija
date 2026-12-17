import { requirePermission } from "@/lib/authz/actor";
import { db } from "@/lib/db";
import { customers, tags } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { NewTicketForm } from "@/components/new-ticket-form";

export const dynamic = "force-dynamic";

export default async function NewTicketPage() {
  const actor = await requirePermission("ticket.create");
  const [customerRows, tagRows] = await Promise.all([
    db.select({ id: customers.id, name: customers.name, email: customers.email }).from(customers).where(eq(customers.tenantId, actor.tenantId)),
    db.select({ name: tags.name }).from(tags).where(eq(tags.tenantId, actor.tenantId)),
  ]);

  return <NewTicketForm customers={customerRows} tagNames={tagRows.map((t) => t.name)} />;
}
