import Link from "next/link";
import { db } from "@/lib/db";
import { tickets, tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { Card, CardContent } from "@/components/ui/card";
import { SurveyForm } from "@/components/survey-form";
import { ticketNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function SurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [row] = await db
    .select({ ticket: tickets, tenantName: tenants.name })
    .from(tickets)
    .leftJoin(tenants, eq(tickets.tenantId, tenants.id))
    .where(eq(tickets.csatToken, token))
    .limit(1);

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-lg">
        <Link href="/portal" className="mb-6 flex items-center justify-center gap-2">
          <div className="gradient-brand flex h-8 w-8 items-center justify-center rounded-lg font-bold text-white">D</div>
          <span className="font-bold">{row?.tenantName ?? "DeskNaija"} Customer Satisfaction</span>
        </Link>
        <Card>
          <CardContent className="p-7">
            {!row ? (
              <div className="py-8 text-center">
                <h1 className="text-xl font-semibold">Survey not found</h1>
                <p className="mt-2 text-sm text-muted-foreground">This feedback link is invalid or has expired.</p>
              </div>
            ) : (
              <>
                <div className="mb-5 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">{ticketNumber(row.ticket.number)}</p>
                  <h1 className="mt-1 text-xl font-bold tracking-tight">{row.ticket.subject}</h1>
                </div>
                {row.ticket.satisfactionScore != null ? (
                  <div className="py-6 text-center">
                    <div className="flex justify-center text-3xl">
                      {[1, 2, 3, 4, 5].map((n) => <span key={n} className={n <= (row.ticket.satisfactionScore ?? 0) ? "text-warning" : "text-muted-foreground/40"}>★</span>)}
                    </div>
                    <h2 className="mt-3 text-lg font-semibold">You already rated this support {row.ticket.satisfactionScore}/5</h2>
                    {row.ticket.csatComment && <p className="mt-1 text-sm italic text-muted-foreground">“{row.ticket.csatComment}”</p>}
                    <p className="mt-2 text-sm text-muted-foreground">Thanks again for your feedback!</p>
                  </div>
                ) : (
                  <SurveyForm token={token} />
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
