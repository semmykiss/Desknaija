import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ArrowRight,
  AtSign,
  BadgeCheck,
  Bot,
  Code2,
  Facebook,
  Globe2,
  Grid2x2,
  Headphones,
  Inbox,
  Instagram,
  LineChart,
  Mail,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  PhoneCall,
  Quote,
  Repeat2,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Users,
  Workflow,
  Zap,
  Scissors,
  Landmark,
  Truck,
  ShoppingBag,
  Coins,
} from "lucide-react";

const trustLogos = [
  { icon: Scissors, name: "Lagos Threads Co." },
  { icon: Landmark, name: "PayBridge" },
  { icon: Truck, name: "Swift Logistics" },
  { icon: ShoppingBag, name: "NaijaMart" },
  { icon: Coins, name: "Kano Fintech" },
];

const channelStrip = [
  { icon: MessageCircle, label: "WhatsApp" },
  { icon: Smartphone, label: "SMS" },
  { icon: Grid2x2, label: "USSD" },
  { icon: PhoneCall, label: "Voice & IVR" },
  { icon: Mail, label: "Email" },
  { icon: MessagesSquare, label: "Web chat" },
  { icon: Facebook, label: "Facebook" },
  { icon: Instagram, label: "Instagram" },
  { icon: Send, label: "Telegram" },
  { icon: Globe2, label: "Web widget" },
  { icon: Code2, label: "REST API" },
  { icon: Workflow, label: "Inbound webhooks" },
];

const pillars = [
  {
    icon: MessageSquareText,
    number: "01",
    title: "Ticketing that thinks",
    description:
      "Smart routing, Nigerian-aware SLAs, automation and a customer portal that works on 2G. Every conversation, one timeline.",
    tile: "bg-primary/10 text-primary ring-primary/20",
    bullets: ["SLA clocks tuned to WAT business hours", "Auto-routing by service, department & skill", "Custom fields, canned replies & macros"],
  },
  {
    icon: MessagesSquare,
    number: "02",
    title: "Live chat that converts",
    description:
      "Embed a beautiful chat widget, see who's browsing, jump in proactively, and turn chats into tickets without losing context.",
    tile: "bg-info/10 text-info ring-info/25",
    bullets: ["Visitor awareness & proactive invites", "Away mode with lead capture", "One-click chat → ticket conversion"],
  },
  {
    icon: PhoneCall,
    number: "03",
    title: "Call center, unified",
    description:
      "Cloud telephony with local numbers, IVR, call recording with consent, click-to-call and callback for low-data customers.",
    tile: "bg-chart-5/10 text-chart-5 ring-chart-5/20",
    bullets: ["Nigerian numbers & IVR menus", "Consent-aware recording + transcripts", "Callback queues for missed calls"],
  },
];

const flowSteps = [
  { icon: MessageCircle, title: "Customer says hello", body: "A WhatsApp message, a missed call, a chat — it all arrives in one place." },
  { icon: Users, title: "The right human joins", body: "Routing rules find the team member with the context and the authority to help." },
  { icon: Inbox, title: "It becomes a tracked ticket", body: "SLA clock starts, updates go out, and the customer rates the finish." },
];

const features = [
  { icon: Bot, title: "AI Copilot", text: "Draft replies, summarise threads, auto-tag and detect sentiment — bring your own model key." },
  { icon: Globe2, title: "Built for Nigeria", text: "WhatsApp-first, Pidgin & local languages, USSD/SMS fallback, Paystack-ready workflows." },
  { icon: ShieldCheck, title: "Compliant by design", text: "NDPA-ready data controls and NCC-compliant call recording consent." },
  { icon: Zap, title: "Fast to deploy", text: "Multi-tenant SaaS with role-based access, SSO and 2FA out of the box." },
];

const nigerianReality = [
  "WhatsApp messages land as trackable tickets",
  "USSD & SMS fallback when data is scarce",
  "Paystack, Flutterwave & Monnify workflows",
  "Nigerian Pidgin, Hausa, Yoruba & Igbo AI replies",
];

const stats = [
  { value: "10+", label: "channels unified" },
  { value: "3-in-1", label: "tickets, chat & calls" },
  { value: "4.6/5", label: "early-access CSAT" },
  { value: "<2 min", label: "median first reply" },
];

const previewRows = [
  { initials: "FA", name: "Femi Adeyemi", subject: "App crashes when uploading product photos", id: "#00015", time: "1h ago", tone: "bg-info/10 text-info", status: "Open", statusTone: "bg-info/10 text-info ring-info/20", sla: "Breached", slaTone: "bg-destructive/10 text-destructive ring-destructive/20" },
  { initials: "CE", name: "Chiamaka Eze", subject: "How do I export my invoices?", id: "#00003", time: "23h ago", tone: "bg-primary/10 text-primary", status: "Resolved", statusTone: "bg-success/10 text-success ring-success/20", sla: "On track", slaTone: "bg-success/10 text-success ring-success/20" },
  { initials: "AO", name: "Aisha Bello", subject: "Refund not reflecting on my card", id: "#00012", time: "2h ago", tone: "bg-chart-5/10 text-chart-5", status: "Pending", statusTone: "bg-warning/10 text-warning ring-warning/20", sla: "At risk", slaTone: "bg-warning/10 text-warning ring-warning/20" },
];

const testimonials = [
  {
    quote: "We moved from three disconnected tools to DeskNaija. Our WhatsApp queue finally lives right next to our tickets — customers stop falling through the cracks.",
    name: "Adaeze Nwosu",
    role: "Support Lead, fashion retail · Lagos",
    initials: "AN",
    tone: "bg-primary/10 text-primary ring-primary/20",
  },
  {
    quote: "First response time went from hours to minutes. Our repeat-customer rate climbed the very month we switched. The SLA dashboard keeps us honest.",
    name: "Tunde Bakare",
    role: "Operations Manager, logistics · Ibadan",
    initials: "TB",
    tone: "bg-info/10 text-info ring-info/20",
  },
  {
    quote: "The callback option is a game changer for customers on limited data. They never lose their place in the queue, and our agents stop chasing numbers.",
    name: "Zainab Mohammed",
    role: "CX Lead, fintech · Kano",
    initials: "ZM",
    tone: "bg-chart-5/10 text-chart-5 ring-chart-5/20",
  },
];

const footerNav = [
  {
    heading: "Product",
    links: [
      { label: "Ticketing", href: "/#channels" },
      { label: "Live chat", href: "/#channels" },
      { label: "Call center", href: "/#channels" },
      { label: "Customer portal", href: "/portal" },
    ],
  },
  {
    heading: "Company",
    links: [
      { label: "Why DeskNaija", href: "/#why" },
      { label: "Customer feedback", href: "/#feedback" },
      { label: "Sign in", href: "/login" },
      { label: "Get started", href: "/signup" },
    ],
  },
];

function StarRow() {
  return (
    <span className="flex items-center gap-0.5" aria-label="5 out of 5 stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className="h-3.5 w-3.5 fill-warning text-warning" />
      ))}
    </span>
  );
}

export default function LandingPage() {
  return (
    <main className="relative min-h-screen overflow-x-clip bg-background text-foreground">
      {/* Ambient background */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[860px] overflow-hidden">
        <div className="absolute left-1/2 top-[-280px] h-[680px] w-[min(1200px,130vw)] -translate-x-1/2">
          <div className="animate-aurora h-full w-full rounded-full bg-[radial-gradient(closest-side,hsl(var(--primary)/0.18),transparent)] blur-2xl" />
        </div>
        <div className="animate-aurora-slow absolute left-[12%] top-[380px] h-[320px] w-[320px] rounded-full bg-[radial-gradient(closest-side,hsl(var(--info)/0.10),transparent)] blur-2xl" />
        <div className="animate-aurora absolute right-[8%] top-[240px] h-[360px] w-[360px] rounded-full bg-[radial-gradient(closest-side,hsl(var(--chart-5)/0.10),transparent)] blur-2xl [animation-delay:-6s]" />
        <div className="bg-grid absolute inset-0 opacity-[0.35] [mask-image:radial-gradient(60%_55%_at_50%_18%,black,transparent)]" />
      </div>

      {/* Nav */}
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            <span className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-[0_6px_16px_-6px_hsl(var(--primary)/0.6),inset_0_1px_0_0_rgb(255_255_255/0.2)] ring-1 ring-inset ring-white/15">
              <Headphones className="h-[18px] w-[18px]" />
            </span>
            <span className="text-[19px] font-bold tracking-tight">DeskNaija</span>
          </Link>
          <nav className="hidden items-center gap-8 text-sm font-medium md:flex" aria-label="Primary">
            <a href="#product" className="text-muted-foreground transition-colors hover:text-foreground">Product</a>
            <a href="#why" className="text-muted-foreground transition-colors hover:text-foreground">Why DeskNaija</a>
            <a href="#channels" className="text-muted-foreground transition-colors hover:text-foreground">Channels</a>
            <a href="#feedback" className="text-muted-foreground transition-colors hover:text-foreground">Feedback</a>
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
      <section id="product" className="relative scroll-mt-24">
        <div className="mx-auto max-w-7xl px-5 pb-16 pt-16 text-center sm:px-6 sm:pt-24">
          <Badge
            variant="outline"
            className="animate-fade-in mb-6 gap-2 border-primary/20 bg-primary/[0.06] px-3.5 py-1.5 text-primary"
          >
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
            </span>
            Now in early access — ticketing, chat &amp; calls in one place
          </Badge>

          <h1 className="animate-slide-up mx-auto max-w-4xl text-[42px] font-extrabold leading-[1.05] tracking-[-0.035em] [animation-delay:60ms] sm:text-6xl lg:text-7xl">
            One inbox. <span className="text-gradient">Every conversation.</span>
          </h1>
          <p className="animate-slide-up mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground [animation-delay:140ms] sm:text-lg">
            DeskNaija is the premium service desk built for African businesses. Tickets, live chat and call center —
            woven into one customer timeline, with AI and local superpowers baked in.
          </p>

          <div className="animate-slide-up mt-9 flex flex-col items-center justify-center gap-3 [animation-delay:220ms] sm:flex-row">
            <Button size="lg" asChild variant="brand" className="w-full px-7 sm:w-auto">
              <Link href="/signup">Start free <ArrowRight className="h-4 w-4" /></Link>
            </Button>
            <Button size="lg" variant="outline" asChild className="w-full px-7 sm:w-auto">
              <Link href="/portal">Try the live demo portal</Link>
            </Button>
          </div>
          <p className="animate-fade-in mt-4 text-xs text-muted-foreground [animation-delay:320ms]">
            No credit card required · Set up in minutes · The demo portal needs no signup
          </p>

          {/* Trust row */}
          <div className="animate-fade-in mt-12 [animation-delay:380ms]">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">
              Powering early-access support teams
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
              {trustLogos.map((t) => (
                <span
                  key={t.name}
                  className="inline-flex items-center gap-1.5 text-sm font-bold tracking-tight text-muted-foreground/55 transition-colors hover:text-foreground"
                >
                  <t.icon className="h-4 w-4" aria-hidden="true" /> {t.name}
                </span>
              ))}
            </div>
          </div>

          {/* Stats */}
          <dl className="animate-slide-up mx-auto mt-12 grid max-w-3xl grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/50 shadow-[var(--shadow-sm)] [animation-delay:300ms] sm:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col bg-card px-4 py-4">
                <dt className="order-2 mt-1 block text-[11px] font-medium text-muted-foreground">{s.label}</dt>
                <dd className="order-1 block text-xl font-extrabold tracking-tight text-foreground sm:text-2xl">{s.value}</dd>
              </div>
            ))}
          </dl>

          {/* Product preview */}
          <div className="relative mx-auto mt-16 max-w-5xl text-left">
            <div aria-hidden="true" className="pointer-events-none absolute -inset-x-10 -top-10 bottom-0 -z-10 rounded-[36px] bg-[radial-gradient(50%_60%_at_50%_40%,hsl(var(--primary)/0.16),transparent)] blur-2xl" />

            {/* Floating channel chips (desktop only) */}
            <span aria-hidden="true" className="pointer-events-none animate-float absolute -left-24 top-16 z-10 hidden items-center gap-1.5 rounded-full border border-border/70 bg-card/95 px-3 py-1.5 text-xs font-semibold shadow-[var(--shadow-md)] backdrop-blur lg:inline-flex">
              <MessageCircle className="h-3.5 w-3.5 text-success" /> WhatsApp
            </span>
            <span aria-hidden="true" className="pointer-events-none animate-float-slow absolute -right-20 top-8 z-10 hidden items-center gap-1.5 rounded-full border border-border/70 bg-card/95 px-3 py-1.5 text-xs font-semibold shadow-[var(--shadow-md)] backdrop-blur lg:inline-flex">
              <PhoneCall className="h-3.5 w-3.5 text-chart-5" /> Voice &amp; IVR
            </span>
            <span aria-hidden="true" className="pointer-events-none animate-float-slower absolute -left-16 bottom-24 z-10 hidden items-center gap-1.5 rounded-full border border-border/70 bg-card/95 px-3 py-1.5 text-xs font-semibold shadow-[var(--shadow-md)] backdrop-blur lg:inline-flex">
              <Mail className="h-3.5 w-3.5 text-info" /> Email
            </span>
            <span aria-hidden="true" className="pointer-events-none animate-float absolute -right-24 bottom-40 z-10 hidden items-center gap-1.5 rounded-full border border-border/70 bg-card/95 px-3 py-1.5 text-xs font-semibold shadow-[var(--shadow-md)] backdrop-blur lg:inline-flex">
              <MessagesSquare className="h-3.5 w-3.5 text-primary" /> Web chat
            </span>

            {/* Floating notification cards */}
            <div aria-hidden="true" className="pointer-events-none animate-float-slow absolute -top-8 right-6 z-10 hidden w-64 items-start gap-2.5 rounded-2xl border border-border/70 bg-card/95 p-3.5 shadow-[var(--shadow-lg)] backdrop-blur md:flex">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success ring-1 ring-inset ring-success/20">
                <MessageCircle className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-bold">Chidi Okafor · WhatsApp</span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">"How much for 2 units? 🙏"</span>
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                  <Workflow className="h-2.5 w-2.5" /> Auto-routed to Sales
                </span>
              </span>
            </div>
            <div aria-hidden="true" className="pointer-events-none animate-float-slower absolute -bottom-7 left-8 z-10 hidden items-center gap-2.5 rounded-2xl border border-border/70 bg-card/95 p-3.5 shadow-[var(--shadow-lg)] backdrop-blur md:flex">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-warning/10 text-warning ring-1 ring-inset ring-warning/25">
                <Star className="h-4 w-4 fill-warning" />
              </span>
              <span>
                <span className="block text-[11px] font-bold">"Fixed in 10 minutes!"</span>
                <StarRow />
              </span>
            </div>

            <div className="rounded-[24px] bg-gradient-to-b from-primary/30 via-border/60 to-border/20 p-px shadow-[var(--shadow-xl)]">
              <div className="overflow-hidden rounded-[23px] border border-border/70 bg-card">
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
                  <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
                  </span>
                  All systems operational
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
                    { label: "Live chat", icon: MessagesSquare, active: false },
                    { label: "Customers", icon: Users, active: false },
                    { label: "Analytics", icon: LineChart, active: false },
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
                  <div className="mt-auto rounded-xl bg-white/[0.06] p-2.5 ring-1 ring-inset ring-white/10">
                    <p className="flex items-center gap-1.5 text-[10px] font-bold text-white">
                      <Bot className="h-3 w-3 text-[hsl(var(--sidebar-accent))]" /> AI Copilot
                    </p>
                    <p className="mt-1 text-[9px] leading-relaxed">3 replies drafted while you were away.</p>
                  </div>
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
        </div>
      </section>

      {/* Channel marquee */}
      <section aria-label="Supported channels" className="marquee-hover-pause relative overflow-hidden border-y border-border/70 bg-muted/30 py-5">
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-background to-transparent" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-background to-transparent" />
        <div className="flex w-max animate-marquee items-center gap-10 pr-10">
          {[...channelStrip, ...channelStrip].map((c, i) => (
            <span key={`${c.label}-${i}`} aria-hidden={i >= channelStrip.length} className="flex shrink-0 items-center gap-2 text-sm font-semibold text-muted-foreground">
              <c.icon className="h-4 w-4 text-primary/70" />
              {c.label}
              <span className="ml-8 h-1 w-1 rounded-full bg-border" aria-hidden="true" />
            </span>
          ))}
        </div>
      </section>

      {/* Pillars */}
      <section id="channels" className="scroll-mt-24 py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className="mb-14 text-center">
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
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card p-6 shadow-[var(--shadow-sm)] transition-all duration-200 hover:-translate-y-1 hover:border-primary/35 hover:shadow-[var(--shadow-lg)]"
              >
                <span aria-hidden="true" className="pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-primary/5 blur-2xl transition-opacity group-hover:bg-primary/10" />
                <div className="mb-5 flex items-center justify-between">
                  <span className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-inset ${p.tile}`}>
                    <p.icon className="h-5 w-5" />
                  </span>
                  <span className="font-mono text-xs font-semibold text-muted-foreground/50">{p.number}</span>
                </div>
                <h3 className="text-base font-semibold tracking-tight">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.description}</p>
                <ul className="mt-5 space-y-2 border-t border-border/60 pt-4">
                  {p.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-2 text-[13px] text-foreground/80">
                      <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      {b}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* One timeline flow */}
          <div className="relative mt-14 overflow-hidden rounded-3xl border border-border/70 bg-card p-6 shadow-[var(--shadow-sm)] sm:p-9">
            <div aria-hidden="true" className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-primary/10 blur-3xl" />
            <div className="relative">
              <div className="mb-8 text-center">
                <p className="eyebrow text-primary">One customer timeline</p>
                <h3 className="mt-2 text-xl font-bold tracking-tight sm:text-2xl">Follow every conversation, end to end</h3>
              </div>
              <div className="grid gap-6 sm:grid-cols-3">
                {flowSteps.map((step, i) => (
                  <div key={step.title} className="relative text-center">
                    {i < flowSteps.length - 1 && (
                      <span aria-hidden="true" className="absolute left-[calc(50%+2.5rem)] right-[calc(-50%+2.5rem)] top-7 hidden border-t-2 border-dashed border-border sm:block" />
                    )}
                    <span className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-inset ring-primary/20">
                      <step.icon className="h-6 w-6" />
                    </span>
                    <h4 className="mt-4 text-sm font-semibold tracking-tight">{step.title}</h4>
                    <p className="mx-auto mt-1.5 max-w-[16rem] text-[13px] leading-relaxed text-muted-foreground">{step.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Why */}
      <section id="why" className="scroll-mt-24 border-t border-border/70 bg-muted/30 py-20 sm:py-24">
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
                {nigerianReality.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-card px-3.5 py-3 text-sm shadow-xs transition-colors hover:border-primary/30">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success/10 text-success ring-1 ring-inset ring-success/20">
                      <BadgeCheck className="h-3 w-3" />
                    </span>
                    <span className="text-foreground/85">{item}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> NDPA-ready</span>
                <span className="inline-flex items-center gap-1.5"><Repeat2 className="h-3.5 w-3.5 text-primary" /> NCC consent recording</span>
                <span className="inline-flex items-center gap-1.5"><AtSign className="h-3.5 w-3.5 text-primary" /> Bring your own domains</span>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {features.map((f) => (
                <div
                  key={f.title}
                  className="group rounded-2xl border border-border/70 bg-card p-5 shadow-[var(--shadow-sm)] transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-[var(--shadow-md)]"
                >
                  <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-inset ring-primary/20 transition-transform duration-200 group-hover:scale-105">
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

      {/* Testimonials */}
      <section id="feedback" className="scroll-mt-24 py-20 sm:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className="mb-12 text-center">
            <p className="eyebrow text-primary">Early access feedback</p>
            <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Teams already running on DeskNaija</h2>
            <p className="mx-auto mt-3 max-w-2xl text-muted-foreground">
              What support leaders say after moving their queues, chats and calls into one platform.
            </p>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {testimonials.map((t) => (
              <figure
                key={t.name}
                className="flex flex-col rounded-2xl border border-border/70 bg-card p-6 shadow-[var(--shadow-sm)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)]"
              >
                <Quote className="h-5 w-5 text-primary/40" aria-hidden="true" />
                <blockquote className="mt-3 flex-1 text-sm leading-relaxed text-foreground/85">"{t.quote}"</blockquote>
                <figcaption className="mt-5 flex items-center gap-3 border-t border-border/60 pt-4">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ring-1 ring-inset ${t.tone}`}>
                    {t.initials}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold tracking-tight">{t.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{t.role}</span>
                  </span>
                  <span className="ml-auto shrink-0"><StarRow /></span>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-5 pb-20 sm:px-6">
        <div className="bg-glow gradient-brand relative mx-auto max-w-6xl overflow-hidden rounded-3xl px-6 py-16 text-center text-white shadow-[var(--shadow-xl)] sm:px-12">
          <div aria-hidden="true" className="bg-grid-dark pointer-events-none absolute inset-0 opacity-60" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-16 h-64 w-64 rounded-full bg-white/10 blur-3xl" />
          <div className="relative">
            <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">Ready to transform support?</h2>
            <p className="mx-auto mt-3 max-w-xl text-white/80">
              Join the early access list and be among the first to run the complete DeskNaija suite.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button size="lg" asChild className="w-full rounded-xl bg-white px-7 font-semibold text-[hsl(var(--primary-strong))] shadow-lg hover:bg-white/90 sm:w-auto">
                <Link href="/signup">Create your workspace <ArrowRight className="h-4 w-4" /></Link>
              </Button>
              <Button size="lg" asChild className="w-full rounded-xl border border-white/30 bg-white/10 px-7 font-semibold text-white backdrop-blur-sm hover:bg-white/20 sm:w-auto">
                <Link href="/portal">Explore the demo portal</Link>
              </Button>
            </div>
            <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-medium text-white/85">
              {["Free during early access", "Bring your own numbers & model keys", "Cancel anytime"].map((item) => (
                <li key={item} className="inline-flex items-center gap-1.5">
                  <BadgeCheck className="h-3.5 w-3.5" /> {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border/70 bg-muted/20 py-12">
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className="grid gap-10 sm:grid-cols-[1.6fr_1fr_1fr]">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="gradient-brand flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-[0_4px_12px_-4px_hsl(var(--primary)/0.6)] ring-1 ring-inset ring-white/15">
                  <Headphones className="h-4 w-4" />
                </span>
                <span className="text-base font-bold tracking-tight">DeskNaija</span>
              </div>
              <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">
                The premium service desk for African businesses: ticketing, live chat and call center in one inbox.
              </p>
              <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
                </span>
                All systems operational
              </span>
            </div>
            {footerNav.map((col) => (
              <nav key={col.heading} aria-label={col.heading}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{col.heading}</p>
                <ul className="mt-3 space-y-2.5 text-sm">
                  {col.links.map((l) => (
                    <li key={l.label}>
                      <Link href={l.href} className="text-muted-foreground transition-colors hover:text-primary">
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-border/60 pt-6 text-xs text-muted-foreground sm:flex-row">
            <p>© {new Date().getFullYear()} DeskNaija. Built for African businesses.</p>
            <p className="flex items-center gap-1.5">
              <Sparkles className="h-3 w-3 text-primary" /> One inbox. Every conversation.
            </p>
          </div>
        </div>
      </footer>
    </main>
  );
}