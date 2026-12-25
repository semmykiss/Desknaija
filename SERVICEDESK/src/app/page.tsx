import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Headphones,
  Inbox,
  MessageCircle,
  PhoneCall,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  Workflow,
} from "lucide-react";

const products = [
  {
    icon: Ticket,
    title: "Ticketing",
    description:
      "One queue for every request, with shared views, custom fields, attachments, merges and an append-only history.",
    points: [
      "SLA targets based on Nigerian business hours",
      "Departments, groups and scoped permissions",
      "Automations, canned replies, macros and workflows",
    ],
  },
  {
    icon: MessageCircle,
    title: "Live chat",
    description:
      "An embeddable chat widget that shows visitors' page, referrer and device so agents have context before they reply.",
    points: [
      "Pre-chat form, proactive invites and offline messages",
      "Typing indicators and realtime delivery",
      "Chat CSAT and conversion to a ticket",
    ],
  },
  {
    icon: PhoneCall,
    title: "Call centre",
    description:
      "Cloud telephony connected to the same customer record, with IVR menus and consented call recording.",
    points: [
      "Twilio Voice numbers and IVR routing",
      "Incoming call alerts inside the workspace",
      "Call history linked to tickets and conversations",
    ],
  },
];

const platform = [
  {
    icon: BookOpen,
    title: "Customer portal and knowledge base",
    description:
      "A branded help centre for ticket submission, tracking, replies and published articles.",
  },
  {
    icon: Inbox,
    title: "Email and messaging channels",
    description:
      "Microsoft Graph or forwarding email, WhatsApp Cloud API and Microsoft Teams land in the same ticket queue.",
  },
  {
    icon: Workflow,
    title: "Workflows and approvals",
    description:
      "Multi-step rules with dry-run testing plus approval requests for sensitive actions.",
  },
  {
    icon: Building2,
    title: "Roles and audit",
    description:
      "Departments, groups, scoped roles, restricted teams and a database-level audit trail.",
  },
  {
    icon: BarChart3,
    title: "Reporting",
    description:
      "Ticket volume, first response, resolution, SLA compliance and CSAT by agent or team.",
  },
  {
    icon: ShieldCheck,
    title: "Security and access",
    description:
      "TOTP two-factor authentication, Microsoft Entra ID sign-in, SCIM provisioning and signed webhooks.",
  },
];

const heroTrust = [
  "No card required",
  "Set up in minutes",
  "Naira billing",
];

const stats = [
  {
    value: "3-in-1",
    label: "Tickets, live chat and calls on one customer record",
  },
  {
    value: "Naira-first",
    label: "Plans and invoicing priced for Nigerian teams",
  },
  {
    value: "Hours-aware",
    label: "SLAs calculated on Nigerian business hours",
  },
  {
    value: "Audit-ready",
    label: "Granular roles, approvals and an append-only trail",
  },
];

const steps = [
  {
    title: "Create your workspace",
    description:
      "Pick a department structure, invite your agents and set roles that match how your team works.",
  },
  {
    title: "Connect your channels",
    description:
      "Bring email, live chat and phone numbers into the same queue so nothing slips through.",
  },
  {
    title: "Start answering customers",
    description:
      "Track every request against Nigerian business hours and watch response times drop.",
  },
];

const mockQueues = [
  { label: "All tickets", count: "24", active: true, dot: "bg-brass" },
  { label: "Unassigned", count: "4", active: false, dot: "bg-sidebar-muted/60" },
  { label: "Overdue", count: "2", active: false, dot: "bg-destructive" },
  { label: "Mine", count: "7", active: false, dot: "bg-success" },
];

const mockTeams = ["Support", "Billing", "Sales"];

const mockTickets = [
  {
    subject: "Payment failed on renewal",
    meta: "Chinedu O. · Email",
    status: "Open",
    statusClass: "bg-primary/10 text-primary",
    time: "2m",
    initials: "CO",
  },
  {
    subject: "Cannot log in to the customer portal",
    meta: "Aisha B. · Live chat",
    status: "Pending",
    statusClass: "bg-warning/10 text-warning",
    time: "9m",
    initials: "AB",
  },
  {
    subject: "Order #4821 delivery status",
    meta: "Tunde A. · WhatsApp",
    status: "Resolved",
    statusClass: "bg-success/10 text-success",
    time: "14m",
    initials: "TA",
  },
  {
    subject: "Refund not reflecting on statement",
    meta: "Ngozi E. · Phone",
    status: "Open",
    statusClass: "bg-primary/10 text-primary",
    time: "21m",
    initials: "NE",
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2.5 rounded-md"
            aria-label="DeskNaija home"
          >
            <span className="relative flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Headphones className="h-4 w-4" />
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-brass ring-2 ring-background" />
            </span>
            <span className="text-lg font-semibold tracking-tight">
              DeskNaija
            </span>
          </Link>

          <nav
            className="hidden items-center gap-7 text-sm font-medium text-muted-foreground md:flex"
            aria-label="Primary"
          >
            <a href="#product" className="transition-colors hover:text-foreground">
              Product
            </a>
            <a href="#platform" className="transition-colors hover:text-foreground">
              Platform
            </a>
            <a
              href="#how-it-works"
              className="transition-colors hover:text-foreground"
            >
              How it works
            </a>
            <Link
              href="/portal"
              className="transition-colors hover:text-foreground"
            >
              Portal
            </Link>
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <Button variant="ghost" size="sm" asChild>
              <Link href="/login">Sign in</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/signup">
                Start free trial <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="landing-hero relative overflow-hidden text-sidebar-foreground">
          <div
            className="landing-grid pointer-events-none absolute inset-0"
            aria-hidden="true"
          />
          <div className="relative mx-auto max-w-7xl px-4 pb-24 pt-16 sm:px-6 sm:pb-28 lg:pb-32 lg:pt-24">
            <div className="grid items-center gap-16 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] lg:gap-12">
              <div className="animate-slide-up">
                <span className="inline-flex items-center gap-2 rounded-full border border-sidebar-border bg-sidebar-active/60 px-3 py-1.5 text-xs font-medium text-sidebar-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-brass" />
                  Support software built for Nigerian teams
                </span>

                <h1 className="mt-6 text-4xl font-bold leading-[1.05] tracking-tight text-sidebar-foreground sm:text-5xl lg:text-6xl">
                  Every customer conversation,{" "}
                  <span className="block text-gradient-hero">
                    under one roof.
                  </span>
                </h1>

                <p className="mt-6 max-w-xl text-base leading-relaxed text-sidebar-foreground/80 sm:text-lg">
                  DeskNaija brings tickets, live chat and phone calls into one
                  workspace. Set up your queues, invite your team and start
                  answering customers from a single place.
                </p>

                <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Button
                    size="lg"
                    asChild
                    className="h-12 bg-brass px-6 text-sm font-semibold text-brass-foreground shadow-lg shadow-black/20 hover:bg-brass/90"
                  >
                    <Link href="/signup">
                      Start a 14-day trial <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <Link
                    href="/portal"
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-sidebar-border bg-sidebar-active/40 px-6 text-sm font-semibold text-sidebar-foreground backdrop-blur transition-colors hover:border-brass/50 hover:bg-sidebar-active"
                  >
                    Open the help centre demo
                  </Link>
                </div>

                <ul className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-xs text-sidebar-foreground/75">
                  {heroTrust.map((item) => (
                    <li key={item} className="flex items-center gap-1.5">
                      <Check className="h-3.5 w-3.5 text-brass" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Product preview */}
              <div
                className="relative mx-auto w-full max-w-xl lg:max-w-none"
                aria-hidden="true"
              >
                <div className="absolute -inset-8 rounded-full bg-primary/40 blur-3xl" />
                <div className="relative rounded-xl border border-sidebar-foreground/15 bg-card/95 p-2 shadow-2xl backdrop-blur">
                  <div className="overflow-hidden rounded-lg bg-background">
                    <div className="flex items-center justify-between border-b border-border/70 bg-card px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-destructive/70" />
                        <span className="h-2.5 w-2.5 rounded-full bg-brass/80" />
                        <span className="h-2.5 w-2.5 rounded-full bg-success/70" />
                        <span className="ml-2 text-[11px] font-medium text-muted-foreground">
                          DeskNaija · Inbox
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success">
                        <span className="h-1.5 w-1.5 rounded-full bg-success" />
                        Live
                      </span>
                    </div>

                    <div className="grid sm:grid-cols-[9.5rem_minmax(0,1fr)]">
                      <div className="hidden space-y-1 border-r border-border/70 bg-muted/40 p-3 sm:block">
                        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Queues
                        </p>
                        {mockQueues.map((q) => (
                          <div
                            key={q.label}
                            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] ${
                              q.active
                                ? "bg-primary/10 font-semibold text-primary"
                                : "text-muted-foreground"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${q.dot}`}
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {q.label}
                            </span>
                            <span className="tabular-nums text-[10px] opacity-70">
                              {q.count}
                            </span>
                          </div>
                        ))}
                        <p className="px-2 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Teams
                        </p>
                        {mockTeams.map((team) => (
                          <div
                            key={team}
                            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] text-muted-foreground"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-sidebar-muted/50" />
                            {team}
                          </div>
                        ))}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
                          <div>
                            <p className="text-sm font-semibold text-foreground">
                              All tickets
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              24 active · 3 breached
                            </p>
                          </div>
                          <span className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground">
                            + New ticket
                          </span>
                        </div>

                        <div className="divide-y divide-border/60">
                          {mockTickets.map((t) => (
                            <div
                              key={t.subject}
                              className="flex items-start gap-3 px-4 py-3"
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                                {t.initials}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-medium text-foreground">
                                  {t.subject}
                                </p>
                                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {t.meta}
                                </p>
                              </div>
                              <div className="flex shrink-0 flex-col items-end gap-1">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${t.statusClass}`}
                                >
                                  {t.status}
                                </span>
                                <span className="text-[10px] tabular-nums text-muted-foreground">
                                  {t.time}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="animate-float absolute -bottom-8 -left-4 hidden w-52 rounded-xl border border-border/80 bg-card p-4 text-foreground shadow-xl sm:block lg:-left-6">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      SLA compliance
                    </p>
                    <span className="rounded-full bg-success/10 px-1.5 py-0.5 text-[10px] font-semibold text-success">
                      +4%
                    </span>
                  </div>
                  <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                    94%
                  </p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full w-[94%] rounded-full bg-gradient-to-r from-primary to-brass" />
                  </div>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    First response 2m 14s
                  </p>
                </div>

                <div className="animate-float-slow absolute -right-3 -top-6 hidden w-56 rounded-xl border border-border/80 bg-card p-3.5 text-foreground shadow-xl sm:block lg:-right-6">
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <MessageCircle className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-foreground">
                        Live chat · Adaeze
                      </p>
                      <p className="mt-1 rounded-lg rounded-tl-sm bg-muted px-2.5 py-1.5 text-[11px] leading-snug text-foreground">
                        Hi! My card was charged twice — can you help?
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Stats strip */}
        <section className="border-b border-border/70 bg-card">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="grid grid-cols-2 gap-px overflow-hidden bg-border/70 lg:grid-cols-4">
              {stats.map((stat) => (
                <div key={stat.value} className="bg-card px-5 py-6 sm:px-7">
                  <p className="text-lg font-semibold tracking-tight text-primary">
                    {stat.value}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                    {stat.label}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Product */}
        <section
          id="product"
          className="scroll-mt-24 bg-background py-20 sm:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="eyebrow">The product</p>
                <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
                  Three products, one customer record
                </h2>
                <p className="mt-4 text-base text-muted-foreground">
                  Each conversation stays attached to the customer, so context
                  carries across tickets, chat and calls.
                </p>
              </div>
              <Link
                href="/portal"
                className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-primary transition-colors hover:text-primary-strong"
              >
                Explore the help centre
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="mt-12 grid gap-5 lg:grid-cols-3">
              {products.map((product, index) => (
                <article
                  key={product.title}
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card p-6 shadow-xs transition-all duration-300 hover:-translate-y-1 hover:border-primary/30 hover:shadow-lg"
                >
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-primary/60 to-brass opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/15">
                      <product.icon className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      0{index + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 text-xl font-semibold tracking-tight">
                    {product.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {product.description}
                  </p>
                  <ul className="mt-6 space-y-2.5 border-t border-border/70 pt-5">
                    {product.points.map((point) => (
                      <li
                        key={point}
                        className="flex items-start gap-2 text-sm text-foreground/85"
                      >
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        {point}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Platform */}
        <section
          id="platform"
          className="relative scroll-mt-24 overflow-hidden border-y border-border/70 bg-muted/40 py-20 sm:py-24"
        >
          <div
            className="landing-dots pointer-events-none absolute inset-0 opacity-60"
            aria-hidden="true"
          />
          <div className="relative mx-auto max-w-7xl px-4 sm:px-6">
            <div className="mx-auto max-w-2xl text-center">
              <p className="eyebrow">The platform</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
                Everything around the inbox
              </h2>
              <p className="mt-4 text-base text-muted-foreground">
                The administration, reporting and integration tools a support
                team needs day to day.
              </p>
            </div>

            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {platform.map((item) => (
                <article
                  key={item.title}
                  className="group rounded-xl border border-border/80 bg-card p-6 shadow-xs transition-all duration-300 hover:border-primary/30 hover:shadow-md"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors duration-300 group-hover:bg-primary group-hover:text-primary-foreground">
                    <item.icon className="h-4 w-4" />
                  </span>
                  <h3 className="mt-4 text-base font-semibold tracking-tight">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          className="scroll-mt-24 bg-background py-20 sm:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <div className="grid gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
              <div>
                <p className="eyebrow">Getting started</p>
                <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
                  Live in an afternoon, not a quarter
                </h2>
                <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
                  DeskNaija is designed to be set up by the team that uses it.
                  No implementation project, no long onboarding queue.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Button size="lg" asChild>
                    <Link href="/signup">
                      Create a workspace <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <Button size="lg" variant="outline" asChild>
                    <Link href="/login">Sign in</Link>
                  </Button>
                </div>
                <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="h-3.5 w-3.5 text-primary" />
                  14 days free · No card required
                </p>
              </div>

              <ol className="relative space-y-4">
                {steps.map((step, index) => (
                  <li
                    key={step.title}
                    className="group relative flex gap-4 rounded-xl border border-border bg-card p-5 shadow-xs transition-all duration-300 hover:border-primary/30 hover:shadow-md sm:p-6"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary ring-1 ring-inset ring-primary/15">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold tracking-tight">
                        {step.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                        {step.description}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6 sm:pb-24">
          <div className="landing-hero relative overflow-hidden rounded-xl px-6 py-14 text-center text-sidebar-foreground shadow-xl sm:px-12 sm:py-16">
            <div
              className="landing-grid pointer-events-none absolute inset-0"
              aria-hidden="true"
            />
            <div className="relative mx-auto max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-sidebar-border bg-sidebar-active/60 px-3 py-1 text-xs font-medium">
                <Sparkles className="h-3.5 w-3.5 text-brass" />
                Built for Nigerian support teams
              </span>
              <h2 className="mt-5 text-3xl font-bold tracking-tight text-sidebar-foreground sm:text-4xl">
                Try DeskNaija with your team
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-sidebar-foreground/80 sm:text-base">
                Create a workspace, pick a department structure and invite
                agents. It takes a few minutes, and you can cancel any time
                during the trial.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button
                  size="lg"
                  asChild
                  className="h-12 bg-brass px-6 text-sm font-semibold text-brass-foreground shadow-lg shadow-black/20 hover:bg-brass/90"
                >
                  <Link href="/signup">
                    Start a 14-day trial <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Link
                  href="/portal"
                  className="inline-flex h-12 items-center justify-center rounded-lg border border-sidebar-border bg-sidebar-active/40 px-6 text-sm font-semibold text-sidebar-foreground backdrop-blur transition-colors hover:border-brass/50 hover:bg-sidebar-active"
                >
                  Open the help centre demo
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border/70 bg-card">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
            <div className="max-w-xs">
              <Link href="/" className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Headphones className="h-4 w-4" />
                </span>
                <span className="text-base font-semibold tracking-tight">
                  DeskNaija
                </span>
              </Link>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Tickets, live chat and phone calls in one workspace, built for
                Nigerian support teams.
              </p>
            </div>

            <div className="flex gap-12 sm:gap-16">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Explore
                </p>
                <ul className="mt-3 space-y-2 text-sm">
                  <li>
                    <a
                      href="#product"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Product
                    </a>
                  </li>
                  <li>
                    <a
                      href="#platform"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Platform
                    </a>
                  </li>
                  <li>
                    <Link
                      href="/portal"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Help centre
                    </Link>
                  </li>
                </ul>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Account
                </p>
                <ul className="mt-3 space-y-2 text-sm">
                  <li>
                    <Link
                      href="/login"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Sign in
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/signup"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Create account
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/owner/login"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Platform owners
                    </Link>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-border/70 pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p>&copy; {new Date().getFullYear()} DeskNaija. All rights reserved.</p>
            <p className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-primary" />
              Made for support teams across Nigeria
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
