import Link from "next/link";
import { Headphones, MessageSquare, Zap, ShieldCheck, MessageCircle, Star } from "lucide-react";

const HIGHLIGHTS = [
  { icon: MessageSquare, title: "Unified inbox", desc: "Tickets, live chat and calls in one workspace." },
  { icon: Zap, title: "Automations & SLAs", desc: "Route, escalate and resolve faster, automatically." },
  { icon: ShieldCheck, title: "Enterprise-ready", desc: "Role-based access, audit logs and multi-tenant isolation." },
];

const LIVE_ACTIVITY = [
  {
    icon: MessageCircle,
    title: "Chidi asked",
    detail: "How much for 2 units?",
    note: "Message via WhatsApp · auto-routed to Sales",
  },
  {
    icon: MessageSquare,
    title: "Ticket created",
    detail: "Refund request #015",
    note: "Open · routed to Billing",
  },
  {
    icon: Star,
    title: "Customer satisfaction",
    detail: "Average rating 4.6 / 5",
    note: "Live across every channel",
  },
];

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

          {/* Live activity strip: a tidy, in-flow preview of the omnichannel story */}
          <div className="relative mt-9 rounded-2xl border border-white/20 bg-white/10 p-4 backdrop-blur">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/65">Live right now</p>
            <ul className="mt-3 space-y-2.5 text-xs">
              {LIVE_ACTIVITY.map((item) => (
                <li key={item.title} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/15 ring-1 ring-inset ring-white/15">
                    <item.icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-semibold">{item.title}</span>
                    <span className="block truncate text-white/75">{item.detail}</span>
                    <span className="block text-white/60">{item.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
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
