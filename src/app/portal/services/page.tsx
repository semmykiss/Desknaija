import Link from "next/link";
import { db } from "@/lib/db";
import { tenants, services } from "@/lib/db/schema";
import { and, eq, asc } from "drizzle-orm";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LifeBuoy, ArrowRight } from "lucide-react";

export const dynamic = "force-dynamic";

/** Phase 1g: public service catalogue for the customer portal. */
export default async function PortalServicesPage() {
  const [tenant] = await db.select().from(tenants).limit(1);
  const rows = tenant
    ? await db
        .select()
        .from(services)
        .where(and(eq(services.tenantId, tenant.id), eq(services.isActive, true)))
        .orderBy(asc(services.position), asc(services.name))
    : [];

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
          <Link href="/portal" className="flex items-center gap-2">
            <div className="gradient-brand flex h-8 w-8 items-center justify-center rounded-lg font-bold text-white">D</div>
            <span className="font-bold">{tenant?.name ? `${tenant.name} Help Centre` : "Support Portal"}</span>
          </Link>
          <Button variant="ghost" asChild><Link href="/portal">Back to help centre</Link></Button>
        </div>
      </header>

      <section className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-8 text-center">
          <Badge variant="info" className="mb-3 gap-1"><LifeBuoy className="h-3 w-3" /> Service catalogue</Badge>
          <h1 className="text-3xl font-bold tracking-tight">What can we help with?</h1>
          <p className="mx-auto mt-2 max-w-xl text-muted-foreground">
            Pick a service to start a request — it lands with the right team.
          </p>
        </div>

        {rows.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center text-sm text-muted-foreground">
              No services published yet. <Link href="/portal" className="text-primary hover:underline">Submit a general request</Link> instead.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {rows.map((s) => (
              <Card key={s.id} className="flex flex-col">
                <CardContent className="flex flex-1 flex-col p-6">
                  <h2 className="font-semibold">{s.name}</h2>
                  <p className="mt-1 flex-1 text-sm text-muted-foreground">{s.description || "No description provided."}</p>
                  <Button asChild variant="outline" className="mt-4 self-start">
                    <Link href={`/portal?service=${s.slug}`}>
                      Request this service <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
