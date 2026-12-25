import Link from "next/link";
import { Headphones } from "lucide-react";

/**
 * Shared shell for sign in, sign up and password recovery.
 * A short product summary on the left, the form on the right.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen bg-muted/30">
      <aside className="hidden w-[44%] max-w-[560px] flex-col justify-between border-r border-border/70 bg-card p-10 lg:flex">
        <Link href="/" className="flex w-fit items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Headphones className="h-4.5 w-4.5" />
          </span>
          <span className="text-lg font-semibold tracking-tight">
            DeskNaija
          </span>
        </Link>

        <div className="max-w-sm">
          <h1 className="text-2xl font-semibold leading-snug tracking-tight">
            Tickets, live chat and calls in one workspace
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Keep every customer conversation in one place, with SLA tracking, a
            self-service portal and reporting for your team.
          </p>
          <ul className="mt-6 space-y-2.5 text-sm text-muted-foreground">
            <li>Shared queues with departments and groups</li>
            <li>Embeddable live chat widget</li>
            <li>Email, WhatsApp, Teams and social channels</li>
            <li>Role-based access and audit log</li>
          </ul>
        </div>

        <p className="text-xs text-muted-foreground">
          &copy; {new Date().getFullYear()} DeskNaija
        </p>
      </aside>

      <section className="flex flex-1 items-center justify-center bg-background px-4 py-12 lg:px-10">
        <div className="w-full max-w-sm">
          <Link href="/" className="mb-6 flex items-center gap-2.5 lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Headphones className="h-4.5 w-4.5" />
            </span>
            <span className="text-xl font-semibold tracking-tight">
              DeskNaija
            </span>
          </Link>
          <div className="rounded-xl border border-border/70 bg-card p-6 sm:p-8">
            {children}
          </div>
        </div>
      </section>
    </main>
  );
}
