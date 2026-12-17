import { requireAgent } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { customers, tags } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { NewTicketForm } from "@/components/new-ticket-form";

export const dynamic = "force-dynamic";

export default async function NewTicketPage() {
  const user = await requireAgent();
  const [customerRows, tagRows] = await Promise.all([
    db.select({ id: customers.id, name: customers.name, email: customers.email }).from(customers).where(eq(customers.tenantId, user.tenantId)),
    db.select({ name: tags.name }).from(tags).where(eq(tags.tenantId, user.tenantId)),
  ]);

  return <NewTicketForm customers={customerRows} tagNames={tagRows.map((t) => t.name)} />;
}
