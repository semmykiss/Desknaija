import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ArrowRight,
  MessageSquareText,
  Headphones,
  PhoneCall,
  Sparkles,
  ShieldCheck,
  Zap,
  Globe2,
  CheckCircle2,
  Inbox,
  Clock,
  CheckCircle,
  Star,
} from "lucide-react";

const pillars = [
  {
    icon: MessageSquareText,
    title: "Ticketing that thinks",
    description:
      "Smart routing, Nigerian-aware SLAs, automation and a customer portal that works on 2G. Every conversation, one timeline.",
    tile: "bg-primary/10 text-primary ring-primary/15",
  },
  {
    icon: MessageSquareText,
    title: "Live chat that converts",
    description:
      "Embed a beautiful chat widget, see who's browsing, jump in proactively, and turn chats into tickets without losing context.",
    tile: "bg-info/10 text-info ring-info/20",
  },
  {
    icon: PhoneCall,
    title: "Call center, unified",
    description:
      "Cloud telephony with local numbers, IVR, call recording with consent, click-to-call and callback for low-data customers.",
    tile: "bg-chart-5/10 text-chart-5 ring-chart-5/15",
  },
];

const features = [
  { icon: Sparkles, title: "AI Copilot", text: "Draft replies, summarise threads, auto-tag and detect sentiment — bring your own model key." },
  { icon: Globe2, title: "Built for Nigeria", text: "WhatsApp-first, Pidgin & local languages, USSD/SMS fallback, Paystack-ready workflows." },
  { icon: ShieldCheck, title: "Compliant by design", text: "NDPA-ready data controls and NCC-compliant call recording consent." },
  { icon: Zap, title: "Fast to deploy", text: "Multi-tenant SaaS with role-based access, SSO and 2FA out of the box." },
];

const previewRows = [
  { initials: "FA", name: "Femi Adeyemi", subject: "App crashes when uploading product photos", id: "#00015", time: "1h ago", tone: "bg-info/10 text-info", status: "Open", statusTone: "bg-info/10 text-info ring-info/20", sla: "Breached", slaTone: "bg-destructive/10 text-destructive ring-destructive/20" },
  { initials: "CE", name: "Chiamaka Eze", subject: "How do I export my invoices?", id: "#00003", time: "23h ago", tone: "bg-primary/10 text-primary", status: "Resolved", statusTone: "bg-success/10 text-success ring-success/20", sla: "On track", slaTone: "bg-success/10 text-success ring-success/20" },
  { initials: "AO", name: "Aisha Bello", subject: "Refund not reflecting on my card", id: "#00012", time: "2h ago", tone: "bg-chart-5/10 text-chart-5", status: "Pending", statusTone: "bg-warning/10 text-warning ring-warning/20", sla: "At risk", slaTone: "bg-warning/10 text-warning ring-warning/20" },
];

export default function LandingPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-background text-foreground">
      {/* Ambient background */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[720px] overflow-hidden">
        <div className="absolute left-1/2 top-[-260px] h-[620px] w-[min(1100px,120vw)] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.16),transparent)] blur-2xl" />
        <div className="bg-grid absolute inset-0 opacity-[0.35] [mask-image:radial-gradient(60%_55%_at_50%_20%,black,transparent)]" />
      </div>

      {/* Nav */}
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            <span className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-[0_6px_16px_-6px_hsl(var(--primary)/0.6)]">
              <Headphones className="h-[18px] w-[18px]" />
            </span>
            <span className="text-[19px] font-bold tracking-tight">DeskNaija</span>
          </Link>
          <nav className="hidden items-center gap-8 text-sm font-medium md:flex" aria-label="Primary">
            <a href="#product" className="text-muted-foreground transition-colors hover:text-foreground">Product</a>
            <a href="#why" className="text-muted-foreground transition-colors hover:text-foreground">Why DeskNaija</a>
            <a href="#channels" className="text-muted-foreground transition-colors hover:text-foreground">Channels</a>
          </nav>
          <div className="flex items-center gap-2">
            <Button variant="ghost" asChild className="hidden sm:inline-flex">
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild variant="brand">
              <Link href="/signup">Get started <ArrowRight className="h-4 w-4" /></Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section id="product" className="relative">
        <div className="mx-auto max-w-7xl px-5 pb-16 pt-16 text-center sm:px-6 sm:pt-24">
          <Badge variant="outline" className="mb-6 gap-1.5 border-primary/20 bg-primary/[0.06] px-3 py-1 text-primary">
            <Sparkles className="h-3 w-3" /> Now in early access — ticketing, chat &amp; calls in one place
          </Badge>
          <h1 className="mx-auto max-w-4xl text-[42px] font-extrabold leading-[1.05] tracking-[-0.035em] sm:text-6xl lg:text-7xl">
            One inbox. <span className="text-gradient">Every conversation.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            DeskNaija is the premium service desk built for African businesses. Tickets, live chat and call center —
            woven into one customer timeline, with AI and local superpowers baked in.
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button size="lg" asChild variant="brand" className="w-full px-7 sm:w-auto">
              <Link href="/signup">Start free <ArrowRight className="h-4 w-4" /></Link>
            </Button>
            <Button size="lg" variant="outline" asChild className="w-full px-7 sm:w-auto">
              <Link href="/login">Sign in to your workspace</Link>
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">No credit card required · Set up in minutes</p>

          {/* Product preview */}
          <div className="relative mx-auto mt-14 max-w-5xl text-left">
            <div aria-hidden="true" className="absolute -inset-x-10 -top-10 bottom-0 -z-10 rounded-[36px] bg-[radial-gradient(50%_60%_at_50%_40%,hsl(var(--primary)/0.14),transparent)] blur-2xl" />
            <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[var(--shadow-xl)] ring-1 ring-black/[0.03]">
              <div className="flex items-center gap-2 border-b border-border/70 bg-muted/40 px-4 py-3">
                <span className="flex gap-1.5" aria-hidden="true">
                  <span className="h-2.5 w-2.5 rounded-full bg-destructive/50" />
                  <span className="h-2.5 w-2.5 rounded-full bg-warning/50" />
                  <span className="h-2.5 w-2.5 rounded-full bg-success/50" />
                </span>
                <span className="mx-auto hidden rounded-md border border-border/60 bg-card px-3 py-1 text-[11px] text-muted-foreground sm:block">
                  app.desknaija.ng/dashboard
                </span>
                <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success sm:ml-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-success" /> All systems operational
                </span>
              </div>
              <div className="flex">
                {/* Faux sidebar */}
                <aside className="hidden w-48 shrink-0 flex-col gap-0.5 bg-[hsl(var(--sidebar))] p-3 text-[hsl(var(--sidebar-muted))] sm:flex">
                  <div className="mb-3 flex items-center gap-2 px-2 py-1.5 text-xs font-bold text-white">
                    <span className="gradient-brand flex h-6 w-6 items-center justify-center rounded-lg"><Headphones className="h-3 w-3" /></span>
                    DeskNaija
                  </div>
                  {[
                    { label: "Overview", icon: Inbox, active: false },
                    { label: "Tickets", icon: MessageSquareText, active: true },
                    { label: "Live chat", icon: Sparkles, active: false },
                    { label: "Customers", icon: Globe2, active: false },
                    { label: "Analytics", icon: Clock, active: false },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                        item.active ? "bg-white/[0.08] text-white ring-1 ring-inset ring-white/10" : ""
                      }`}
                    >
                      <item.icon className={`h-3.5 w-3.5 ${item.active ? "text-[hsl(var(--sidebar-accent))]" : ""}`} />
                      {item.label}
                    </div>
                  ))}
                </aside>

                {/* Faux ticket list */}
                <div className="min-w-0 flex-1 bg-[hsl(var(--bg))] p-3 sm:p-4">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[13px] font-semibold tracking-tight">Tickets</p>
                      <p className="text-[10px] text-muted-foreground">25 tickets in this view</p>
                    </div>
                    <span className="gradient-brand rounded-lg px-2.5 py-1.5 text-[10px] font-semibold text-white shadow-sm">+ New ticket</span>
                  </div>
                  <div className="mb-3 grid grid-cols-3 gap-2">
                    {[
                      { label: "Open", value: "5", tone: "text-warning" },
                      { label: "Pending", value: "3", tone: "text-info" },
                      { label: "Resolved", value: "5", tone: "text-success" },
                    ].map((s) => (
                      <div key={s.label} className="rounded-lg border border-border/70 bg-card px-2.5 py-2 shadow-xs">
                        <p className="text-[9px] font-medium text-muted-foreground">{s.label}</p>
                        <p className={`text-base font-bold leading-tight tabular-nums ${s.tone}`}>{s.value}</p>
                      </div>
                    ))}
                  </div>
                  <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-card shadow-xs">
                    {previewRows.map((r) => (
                      <div key={r.id} className="flex items-center gap-2.5 px-3 py-2.5">
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${r.tone}`}>{r.initials}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11px] font-medium text-foreground">{r.subject}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[9px] text-muted-foreground">
                            <span>{r.name}</span><span>·</span><span className="font-mono">{r.id}</span><span>·</span><span>{r.time}</span>
                          </p>
                        </div>
                        <div className="hidden shrink-0 items-center gap-1 sm:flex">
                          <span className={`rounded-full px-1.5 py-0.5 text-[8px] font-semibold ring-1 ring-inset ${r.slaTone}`}>{r.sla}</span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[8px] font-semibold ring-1 ring-inset ${r.statusTone}`}>{r.status}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  {/* Floating CSAT chip */}
                  <div className="mt-3 flex items-center gap-2 rounded-xl border border-border/70 bg-card px-3 py-2 shadow-sm">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-warning/10 text-warning"><Star className="h-3 w-3" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-semibold">Customer satisfaction</p>
                      <p className="text-[9px] text-muted-foreground">Average rating this period</p>
                    </div>
                    <p className="text-sm font-bold tabular-nums">4.6<span className="text-[10px] font-normal text-muted-foreground">/5</span></p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pillars */}
      <section id="channels" className="border-t border-border/70 bg-muted/30 py-20">
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className="mb-12 text-center">
            <p className="eyebrow text-primary">Three products. One platform.</p>
            <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Everything your support team needs</h2>
            <p className="mx-auto mt-3 max-w-2xl text-muted-foreground">
              Stop juggling disconnected tools. Route a chat to a call, escalate a call to a ticket — context follows the customer.
            </p>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {pillars.map((p) => (
              <div
                key={p.title}
                className="group rounded-2xl border border-border/70 bg-card p-6 shadow-[var(--shadow-sm)] transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-[var(--shadow-md)]"
              >
                <div className={`mb-5 inline-flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-inset ${p.tile}`}>
                  <p.icon className="h-5 w-5" />
                </div>
                <h3 className="text-base font-semibold tracking-tight">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Why */}
      <section id="why" className="py-20">
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className="grid items-center gap-12 lg:grid-cols-2">
            <div>
              <p className="eyebrow text-primary">Built different</p>
              <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
                International quality. <br /> Nigerian reality.
              </h2>
              <p className="mt-4 leading-relaxed text-muted-foreground">
                Global tools weren&apos;t built for how Africa communicates. DeskNaija is: WhatsApp-first, low-bandwidth friendly,
                and ready for the payment and telephony ecosystems your customers actually use.
              </p>
              <ul className="mt-7 grid gap-3 sm:grid-cols-2">
                {[
                  "WhatsApp messages land as trackable tickets",
                  "USSD & SMS fallback when data is scarce",
                  "Paystack, Flutterwave & Monnify workflows",
                  "Nigerian Pidgin, Hausa, Yoruba & Igbo AI replies",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 text-sm shadow-xs">
                    <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    <span className="text-foreground/85">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {features.map((f) => (
                <div key={f.title} className="rounded-2xl border border-border/70 bg-card p-5 shadow-[var(--shadow-sm)]">
                  <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-inset ring-primary/15">
                    <f.icon className="h-[18px] w-[18px]" />
                  </span>
                  <h3 className="text-[15px] font-semibold tracking-tight">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-5 pb-20 sm:px-6">
        <div className="bg-glow gradient-brand relative mx-auto max-w-6xl overflow-hidden rounded-3xl px-6 py-16 text-center text-white shadow-[var(--shadow-xl)] sm:px-12">
          <div aria-hidden="true" className="bg-grid-dark pointer-events-none absolute inset-0 opacity-60" />
          <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
          <div className="relative">
            <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">Ready to transform support?</h2>
            <p className="mx-auto mt-3 max-w-xl text-white/80">
              Join the early access list and be among the first to run the complete DeskNaija suite.
            </p>
            <Button size="lg" asChild className="mt-8 bg-white px-7 text-primary shadow-lg hover:bg-white/90">
              <Link href="/signup">Create your workspace <ArrowRight className="h-4 w-4" /></Link>
            </Button>
          </div>
        </div>
      </section>

      <footer className="border-t border-border/70 py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-5 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <div className="gradient-brand flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold text-white">D</div>
            <span className="font-semibold text-foreground">DeskNaija</span>
          </div>
          <p>© {new Date().getFullYear()} DeskNaija. Built for African businesses.</p>
        </div>
      </footer>
    </main>
  );
}
