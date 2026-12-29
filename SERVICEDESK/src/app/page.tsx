import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  ArrowRight,
  ArrowUpRight,
  ChartBar,
  BookOpen,
  Buildings,
  Check,
  Clock,
  Headphones,
  Tray,
  ChatCircle,
  PhoneCall,
  ShieldCheck,
  Ticket,
  FlowArrow,
} from "@phosphor-icons/react/ssr";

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
    icon: ChatCircle,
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
    icon: Tray,
    title: "Email and messaging channels",
    description:
      "Microsoft Graph or forwarding email, WhatsApp Cloud API and Microsoft Teams land in the same ticket queue.",
  },
  {
    icon: FlowArrow,
    title: "Workflows and approvals",
    description:
      "Multi-step rules with dry-run testing plus approval requests for sensitive actions.",
  },
  {
    icon: Buildings,
    title: "Roles and audit",
    description:
      "Departments, groups, scoped roles, restricted teams and a database-level audit trail.",
  },
  {
    icon: ChartBar,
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
  { label: "All tickets", count: "24", active: true, dot: "bg-[#A9C3D6]" },
  { label: "Unassigned", count: "4", active: false, dot: "bg-muted-foreground/40" },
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

const INK = "#202B36";
const IVORY = "#E9EDF1";
const BRASS = "#315D79";
const BRASS_LIGHT = "#A9C3D6";

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-50 border-b border-border/60 bg-background/85 backdrop-blur-xl">
        <div className="mx-auto flex min-h-[68px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label="DeskNaija home"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/35 text-primary">
              <Headphones className="h-[17px] w-[17px]" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-[16px] font-semibold tracking-tight">
                DeskNaija
              </span>
              <span className="mt-1 text-[9px] font-medium uppercase tracking-[0.24em] text-muted-foreground">
                Customer support
              </span>
            </span>
          </Link>

          <nav
            className="hidden items-center gap-8 text-[12.5px] font-medium tracking-wide text-muted-foreground md:flex"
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

          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            <Link
              href="/login"
              className="hidden rounded-md px-3 py-2 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground sm:inline-flex"
            >
              Sign in
            </Link>
            <Button size="sm" asChild className="h-9 rounded-full px-4 text-[13px]">
              <Link href="/signup">
                Start free trial <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section
          className="relative overflow-hidden text-[#E9EDF1]"
          style={{ backgroundColor: INK }}
        >
          <div
            className="pointer-events-none absolute -left-40 -top-48 h-[620px] w-[620px] rounded-full bg-[#1E40AF]/45 blur-[140px]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute -bottom-56 right-10 h-[520px] w-[520px] rounded-full blur-[130px]"
            style={{ backgroundColor: `${BRASS}14` }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-y-0 left-[8%] w-px bg-gradient-to-b from-transparent via-white/[0.06] to-transparent"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-[8%] w-px bg-gradient-to-b from-transparent via-white/[0.06] to-transparent"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-br from-transparent via-transparent to-black/30"
            aria-hidden="true"
          />

          <div className="relative mx-auto max-w-7xl px-5 pb-24 pt-16 sm:px-8 sm:pb-28 sm:pt-20 lg:pb-32 lg:pt-24">
            <div className="grid items-center gap-16 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] lg:gap-14">
              <div className="animate-slide-up">
                <p
                  className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.3em]"
                  style={{ color: BRASS_LIGHT }}
                >
                  <span
                    className="h-px w-7"
                    style={{ backgroundColor: `${BRASS}99` }}
                    aria-hidden="true"
                  />
                  Support software for Nigerian teams
                </p>

                <h1
                  className="font-display mt-7 text-[2.7rem] font-normal leading-[1.06] tracking-[-0.012em] sm:text-[3.4rem] lg:text-[4rem]"
                  style={{ color: IVORY }}
                >
                  Every customer
                  <br />
                  conversation,{" "}
                  <em className="italic" style={{ color: BRASS_LIGHT }}>
                    considered.
                  </em>
                </h1>

                <p className="mt-7 max-w-xl text-[15px] leading-[1.8] text-[#A9C3D6] sm:text-base">
                  DeskNaija brings tickets, live chat and phone calls into one
                  calm workspace. Set up your queues, invite your team and start
                  answering customers from a single place.
                </p>

                <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Button
                    size="lg"
                    asChild
                    className="h-12 rounded-full px-7 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
                    style={{ backgroundColor: BRASS, color: "#FFFFFF" }}
                  >
                    <Link href="/signup">
                      Start a 14-day trial <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <Link
                    href="/portal"
                    className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-white/15 px-7 text-sm font-medium text-[#E9EDF1] transition-colors hover:border-white/30 hover:bg-white/[0.05]"
                  >
                    Open the help centre demo
                  </Link>
                </div>

                <ul className="mt-8 flex flex-wrap gap-x-7 gap-y-2.5 text-xs text-[#A9C3D6]">
                  {heroTrust.map((item) => (
                    <li key={item} className="flex items-center gap-2">
                      <Check
                        className="h-3.5 w-3.5"
                        style={{ color: BRASS_LIGHT }}
                      />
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
                <div className="absolute -inset-10 rounded-full bg-[#1E40AF]/30 blur-3xl" />
                <div className="relative rounded-2xl border border-white/10 bg-white/[0.04] p-2 shadow-2xl shadow-black/40 backdrop-blur-sm">
                  <div className="overflow-hidden rounded-xl bg-background text-foreground">
                    <div className="flex items-center justify-between border-b border-border/70 bg-card px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-destructive/60" />
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: `${BRASS}b3` }}
                        />
                        <span className="h-2 w-2 rounded-full bg-success/60" />
                        <span className="ml-2.5 text-[10.5px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                          DeskNaija · Tray
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success">
                        <span className="h-1.5 w-1.5 rounded-full bg-success" />
                        Live
                      </span>
                    </div>

                    <div className="grid sm:grid-cols-[9.5rem_minmax(0,1fr)]">
                      <div className="hidden space-y-1 border-r border-border/70 bg-muted/30 p-3 sm:block">
                        <p className="px-2 pb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                          Queues
                        </p>
                        {mockQueues.map((q) => (
                          <div
                            key={q.label}
                            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] ${
                              q.active
                                ? "bg-primary/[0.07] font-semibold text-primary"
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
                        <p className="px-2 pb-1.5 pt-4 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                          Teams
                        </p>
                        {mockTeams.map((team) => (
                          <div
                            key={team}
                            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] text-muted-foreground"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" />
                            {team}
                          </div>
                        ))}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
                          <div>
                            <p className="font-display text-lg leading-tight">
                              All tickets
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              24 active · 3 breached
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-primary px-3 py-1 text-[10.5px] font-medium text-primary-foreground">
                            + New ticket
                          </span>
                        </div>

                        <div className="divide-y divide-border/60">
                          {mockTickets.map((t) => (
                            <div
                              key={t.subject}
                              className="flex items-start gap-3 px-4 py-3"
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-muted/40 text-[10px] font-semibold text-foreground/80">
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

                <div className="mt-3 flex items-center justify-between px-2 text-[10px] font-medium uppercase tracking-[0.2em] text-white/35">
                  <span>Shared queue · realtime</span>
                  <span>94% SLA compliance</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Stats strip */}
        <section className="border-b border-border/70 bg-card">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="grid grid-cols-2 gap-px bg-border/60 lg:grid-cols-4">
              {stats.map((stat) => (
                <div key={stat.value} className="bg-card px-5 py-8 sm:px-7">
                  <p className="font-display text-2xl tracking-tight text-foreground">
                    {stat.value}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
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
          className="scroll-mt-24 bg-background py-20 sm:py-28"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
              <div className="max-w-2xl">
                <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
                  <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
                  The product
                </p>
                <h2 className="font-display mt-5 text-3xl leading-[1.12] tracking-[-0.01em] sm:text-[2.6rem]">
                  Three products,
                  <br className="hidden sm:block" /> one customer record.
                </h2>
                <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
                  Each conversation stays attached to the customer, so context
                  carries across tickets, chat and calls.
                </p>
              </div>
              <Link
                href="/portal"
                className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 transition-colors hover:text-primary-strong hover:underline"
              >
                Explore the help centre
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="mt-14 grid gap-6 lg:grid-cols-3">
              {products.map((product, index) => (
                <article
                  key={product.title}
                  className="group relative flex flex-col rounded-xl border border-border/80 bg-card p-7 transition-all duration-300 hover:-translate-y-1 hover:border-primary/30 hover:shadow-lg"
                >
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 h-px opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                    style={{
                      background: `linear-gradient(to right, transparent, ${BRASS}, transparent)`,
                    }}
                  />
                  <div className="flex items-center justify-between">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                      <product.icon className="h-[18px] w-[18px]" />
                    </span>
                    <span className="font-display text-sm italic text-muted-foreground/70">
                      0{index + 1}
                    </span>
                  </div>
                  <h3 className="font-display mt-6 text-[1.55rem] leading-tight tracking-tight">
                    {product.title}
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                    {product.description}
                  </p>
                  <ul className="mt-7 space-y-3 border-t border-border/70 pt-6">
                    {product.points.map((point) => (
                      <li
                        key={point}
                        className="flex items-start gap-3 text-[13.5px] leading-relaxed text-foreground/85"
                      >
                        <span
                          className="mt-[7px] h-[5px] w-[5px] shrink-0 rotate-45 border"
                          style={{ borderColor: BRASS }}
                          aria-hidden="true"
                        />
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
          className="relative scroll-mt-24 border-y border-border/70 bg-muted/30 py-20 sm:py-28"
        >
          <div className="relative mx-auto max-w-7xl px-5 sm:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="flex items-center justify-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
                <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
                The platform
                <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
              </p>
              <h2 className="font-display mt-5 text-3xl leading-[1.12] tracking-[-0.01em] sm:text-[2.6rem]">
                Everything around the inbox.
              </h2>
              <p className="mx-auto mt-5 max-w-lg text-[15px] leading-relaxed text-muted-foreground">
                The administration, reporting and integration tools a support
                team needs day to day.
              </p>
            </div>

            <div className="mt-14 overflow-hidden rounded-xl border border-border/80 bg-border/60">
              <div className="grid gap-px sm:grid-cols-2 lg:grid-cols-3">
                {platform.map((item) => (
                  <article
                    key={item.title}
                    className="group bg-card p-7 transition-colors duration-300 hover:bg-card"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors duration-300 group-hover:border-primary/30 group-hover:text-primary">
                      <item.icon className="h-4 w-4" />
                    </span>
                    <h3 className="mt-5 text-[15px] font-semibold tracking-tight">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          className="scroll-mt-24 bg-background py-20 sm:py-28"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="grid gap-14 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-20">
              <div className="lg:sticky lg:top-28 lg:self-start">
                <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
                  <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
                  Getting started
                </p>
                <h2 className="font-display mt-5 text-3xl leading-[1.12] tracking-[-0.01em] sm:text-[2.6rem]">
                  Live in an afternoon,
                  <br />
                  not a quarter.
                </h2>
                <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted-foreground">
                  DeskNaija is designed to be set up by the team that uses it.
                  No implementation project, no long onboarding queue.
                </p>
                <div className="mt-9 flex flex-wrap gap-3">
                  <Button size="lg" asChild className="h-11 rounded-full px-6">
                    <Link href="/signup">
                      Create a workspace <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <Button
                    size="lg"
                    variant="outline"
                    asChild
                    className="h-11 rounded-full px-6"
                  >
                    <Link href="/login">Sign in</Link>
                  </Button>
                </div>
                <p className="mt-5 flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock className="h-3.5 w-3.5 text-primary" />
                  14 days free · No card required
                </p>
              </div>

              <ol className="border-t border-border/70">
                {steps.map((step, index) => (
                  <li
                    key={step.title}
                    className="group grid grid-cols-[auto_minmax(0,1fr)] gap-6 border-b border-border/70 py-8 first:pt-7 sm:gap-9"
                  >
                    <span className="font-display text-[2rem] leading-none text-muted-foreground/45 transition-colors group-hover:text-primary sm:text-[2.4rem]">
                      0{index + 1}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-display text-[1.35rem] leading-snug tracking-tight">
                        {step.title}
                      </h3>
                      <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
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
        <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8 sm:pb-28">
          <div
            className="relative overflow-hidden rounded-2xl px-6 py-16 text-center shadow-xl sm:px-12 sm:py-20"
            style={{ backgroundColor: INK }}
          >
            <div
              className="pointer-events-none absolute -left-24 -top-32 h-[420px] w-[420px] rounded-full bg-[#1E40AF]/45 blur-[110px]"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute -bottom-36 right-0 h-[380px] w-[380px] rounded-full blur-[110px]"
              style={{ backgroundColor: `${BRASS}12` }}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-y-0 left-[12%] w-px bg-gradient-to-b from-transparent via-white/[0.06] to-transparent"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-y-0 right-[12%] w-px bg-gradient-to-b from-transparent via-white/[0.06] to-transparent"
              aria-hidden="true"
            />

            <div className="relative mx-auto max-w-2xl">
              <p
                className="flex items-center justify-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.3em]"
                style={{ color: BRASS_LIGHT }}
              >
                <span
                  className="h-px w-6"
                  style={{ backgroundColor: `${BRASS}99` }}
                  aria-hidden="true"
                />
                Built for Nigerian support teams
                <span
                  className="h-px w-6"
                  style={{ backgroundColor: `${BRASS}99` }}
                  aria-hidden="true"
                />
              </p>
              <h2
                className="font-display mt-6 text-3xl font-normal leading-[1.12] tracking-[-0.01em] sm:text-[2.75rem]"
                style={{ color: IVORY }}
              >
                Try DeskNaija with your team.
              </h2>
              <p className="mx-auto mt-5 max-w-xl text-[15px] leading-relaxed text-[#A9C3D6]">
                Create a workspace, pick a department structure and invite
                agents. It takes a few minutes, and you can cancel any time
                during the trial.
              </p>
              <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Button
                  size="lg"
                  asChild
                  className="h-12 rounded-full px-7 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
                  style={{ backgroundColor: BRASS, color: "#FFFFFF" }}
                >
                  <Link href="/signup">
                    Start a 14-day trial <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <Link
                  href="/portal"
                  className="inline-flex h-12 items-center justify-center rounded-full border border-white/15 px-7 text-sm font-medium text-[#E9EDF1] transition-colors hover:border-white/30 hover:bg-white/[0.05]"
                >
                  Open the help centre demo
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border/70 bg-card">
        <div className="mx-auto max-w-7xl px-5 py-12 sm:px-8">
          <div className="flex flex-col gap-10 md:flex-row md:items-start md:justify-between">
            <div className="max-w-xs">
              <Link href="/" className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/35 text-primary">
                  <Headphones className="h-[17px] w-[17px]" />
                </span>
                <span className="text-[16px] font-semibold tracking-tight">
                  DeskNaija
                </span>
              </Link>
              <p className="mt-4 text-[13.5px] leading-relaxed text-muted-foreground">
                Tickets, live chat and phone calls in one workspace, built for
                Nigerian support teams.
              </p>
            </div>

            <div className="flex gap-14 sm:gap-20">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  Explore
                </p>
                <ul className="mt-4 space-y-2.5 text-[13.5px]">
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
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  Account
                </p>
                <ul className="mt-4 space-y-2.5 text-[13.5px]">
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

          <div className="mt-12 flex flex-col gap-2 border-t border-border/70 pt-6 text-[10.5px] font-medium uppercase tracking-[0.16em] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p>&copy; {new Date().getFullYear()} DeskNaija. All rights reserved.</p>
            <p>Made for support teams across Nigeria</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
