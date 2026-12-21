import Link from "next/link";
import { Headphones, MessageSquare, Zap, ShieldCheck, MessageCircle, Star } from "lucide-react";

const HIGHLIGHTS = [
  { icon: MessageSquare, title: "Unified inbox", desc: "Tickets, live chat and calls in one workspace." },
  { icon: Zap, title: "Automations & SLAs", desc: "Route, escalate and resolve faster, automatically." },
  { icon: ShieldCheck, title: "Enterprise-ready", desc: "Role-based access, audit logs and multi-tenant isolation." },
];

/** Decorative floating card used to sell the omnichannel story on the brand panel. */
function BrandFloatCard({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute z-10 ${className} rounded-2xl border border-white/20 bg-white/10 p-3.5 shadow-[var(--shadow-xl)] backdrop-blur`}
    >
      {children}
    </div>
  );
}

/**
 * Split-screen authentication shell shared by sign in, sign up and password recovery.
 * Brand story on the left (desktop), focused form card on the right.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen bg-card">
      {/* Brand panel */}
      <aside className="gradient-brand relative hidden w-[46%] max-w-[620px] flex-col justify-between overflow-hidden p-12 text-white lg:flex">
        <div aria-hidden className="bg-grid-dark pointer-events-none absolute inset-0 opacity-50" />
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-black/15 blur-3xl" />

        <Link
          href="/"
          className="relative inline-flex w-fit items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 ring-1 ring-inset ring-white/20 backdrop-blur">
            <Headphones className="h-5 w-5" />
          </span>
          <span className="text-lg font-bold tracking-tight">DeskNaija</span>
        </Link>

        {/* Floating live-ish cards that sell the omnichannel story */}
        <BrandFloatCard className="animate-float -left-6 top-[18%] w-64">
          <span className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-inset ring-white/15">
              <MessageCircle className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <p className="text-xs font-bold">Chidi asked</p>
              <p className="truncate text-[11px] text-white/75">How much for 2 units?</p>
            </span>
          </span>
          <p className="mt-2 text-[11px] text-white/85">Message via WhatsApp · auto-routed to Sales</p>
        </BrandFloatCard>

        <BrandFloatCard className="animate-float-slow -bottom-[8%] left-2 w-64">
          <span className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-inset ring-white/15">
              <MessageSquare className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <p className="text-xs font-bold">Ticket created</p>
              <p className="truncate text-[11px] text-white/75">Refund request #015</p>
            </span>
          </span>
          <p className="mt-2 text-[11px] text-white/85">Open · routed to Billing</p>
        </BrandFloatCard>

        <BrandFloatCard className="animate-float-slower -top-[6%] right-0 w-56">
          <span className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-inset ring-white/15">
              <Star className="h-4 w-4 fill-warning text-warning" />
            </span>
            <span className="min-w-0">
              <p className="text-xs font-bold">Customer satisfaction</p>
              <p className="text-[11px] text-white/75">Average rating 4.6 / 5</p>
            </span>
          </span>
          <p className="mt-2 text-[11px] text-white/85">Live across every channel</p>
        </BrandFloatCard>

        <div className="relative max-w-md">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/65">Support Suite</p>
          <h1 className="mt-3 text-[34px] font-bold leading-[1.12] tracking-tight text-white">
            Support your customers deserve — all in one place.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/80">
            The omnichannel support suite built for Nigerian businesses. Resolve faster, automate more, and never miss a conversation.
          </p>

          <ul className="mt-9 space-y-4">
            {HIGHLIGHTS.map((h) => (
              <li key={h.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15 ring-1 ring-inset ring-white/15">
                  <h.icon className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{h.title}</span>
                  <span className="block text-xs text-white/70">{h.desc}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-white/60">© {new Date().getFullYear()} DeskNaija · Support Suite</p>
      </aside>

      {/* Form panel */}
      <section className="relative flex w-full flex-1 items-center justify-center overflow-hidden bg-[hsl(var(--bg))] px-4 py-12 lg:px-10">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-32 left-1/2 h-72 w-[560px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.12),transparent)] blur-2xl"
        />
        <div className="relative w-full max-w-sm rounded-2xl border border-border/70 bg-card/95 p-6 shadow-[var(--shadow-lg)] backdrop-blur sm:p-8">
          <Link href="/" className="mb-6 flex items-center gap-2.5 lg:hidden">
            <span className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl text-white">
              <Headphones className="h-5 w-5" />
            </span>
            <span className="text-xl font-bold tracking-tight">DeskNaija</span>
          </Link>
          {children}
        </div>
      </section>
    </main>
  );
}
