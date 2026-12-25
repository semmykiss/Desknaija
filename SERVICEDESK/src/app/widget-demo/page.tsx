import type { Metadata } from "next";
import Link from "next/link";
import { WidgetDemoControls, OpenWidgetButton } from "@/components/widget-demo-controls";
import { WidgetEmbedSnippet } from "@/components/widget-embed-snippet";
import {
  MessageSquare,
  UserCheck,
  Globe,
  WifiOff,
  Star,
  Keyboard,
  Radar,
  ShieldCheck,
  Sparkles,
  ArrowRight,
  Inbox,
  MessageCircle,
  CheckCircle2,
} from "lucide-react";

export const metadata: Metadata = {
  title: "Live Chat Widget Demo — DeskNaija",
  description: "Test the embeddable DeskNaija live chat widget — a premium, SalesIQ-style chat with visitor intelligence, typing indicators, offline messaging and CSAT.",
};

const FEATURES = [
  { icon: UserCheck, title: "Pre-chat form", desc: "Captures name & email before the conversation starts — qualified leads, not anonymous bubbles." },
  { icon: Radar, title: "Proactive invite", desc: "A friendly invitation pops up after a few seconds to start conversations you'd otherwise miss." },
  { icon: Globe, title: "Visitor intelligence", desc: "Agents see the visitor's current page, referrer, landing page, device and page views." },
  { icon: Keyboard, title: "Typing indicators", desc: "Both sides see when the other is typing — conversations feel truly live." },
  { icon: WifiOff, title: "Offline messaging", desc: "When no agents are online, visitors leave a message that's flagged for follow-up." },
  { icon: Star, title: "Chat CSAT", desc: "After resolution, visitors rate the experience with stars and a comment." },
];

const STEPS = [
  { step: "1", title: "Chat from here", desc: "Open the bubble, fill the pre-chat form, send a message." },
  { step: "2", title: "Watch it land", desc: "It appears instantly in the agent inbox at /dashboard/chat." },
  { step: "3", title: "Reply & resolve", desc: "Answer as an agent, then Resolve — the visitor gets the CSAT prompt." },
];

export default function WidgetDemoPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-background text-foreground">
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[500px] w-[800px] -translate-x-1/2 rounded-full bg-primary/[0.08] blur-[120px]" />
      <div className="pointer-events-none absolute top-1/3 -right-40 h-[400px] w-[400px] rounded-full bg-info/[0.1] blur-[100px]" />

      <div className="relative mx-auto max-w-5xl px-6 py-16">
        {/* Hero */}
        <div className="mb-12 text-center">
          <div className="animate-fade-in mb-6 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            Premium live chat · SalesIQ-style
          </div>
          <h1 className="animate-slide-up mx-auto max-w-3xl text-4xl font-bold tracking-tight text-foreground sm:text-5xl [animation-delay:80ms]">
            The chat widget, <span className="text-gradient">embedded on any site</span>
          </h1>
          <p className="animate-slide-up mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground [animation-delay:160ms]">
            This page simulates a customer&apos;s website. The chat bubble in the bottom-right corner is the real,
            embeddable widget — visitor intelligence, typing indicators, offline messaging and CSAT, all wired to the
            DeskNaija agent inbox.
          </p>
          <div className="animate-slide-up mt-8 flex flex-wrap items-center justify-center gap-3 [animation-delay:240ms]">
            <OpenWidgetButton />
            <Link
              href="/dashboard/chat"
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-card px-5 text-sm font-semibold text-foreground transition hover:bg-muted/40"
            >
              <Inbox className="h-4 w-4" /> See the agent inbox <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="animate-fade-in mt-6 flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium text-muted-foreground [animation-delay:320ms]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" /> Widget live on this page
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
              Tenant: <code className="font-mono text-[10px] text-primary">desknaija-demo</code>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1">
              Pre-chat form: <span className="text-success">on</span>
            </span>
          </div>
        </div>

        {/* Simulated customer website */}
        <div className="animate-slide-up relative mb-12 [animation-delay:200ms]">
          <div className="pointer-events-none absolute -inset-x-6 -top-6 bottom-0 -z-10 rounded-[32px] bg-[radial-gradient(50%_60%_at_50%_30%,hsl(var(--primary)/0.12),transparent)] blur-2xl" />
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-xl)]">
            {/* Browser chrome */}
            <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
              <span className="flex gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-destructive/60" />
                <span className="h-2.5 w-2.5 rounded-full bg-warning/60" />
                <span className="h-2.5 w-2.5 rounded-full bg-success/60" />
              </span>
              <span className="mx-auto flex max-w-sm flex-1 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3 w-3 text-success" /> www.lagosthreads.ng
              </span>
              <span className="w-12" />
            </div>
            {/* Fake site content */}
            <div className="relative p-6 sm:p-8">
              <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
              <div className="relative">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary">Lagos Threads Co.</p>
                <p className="mt-2 max-w-md text-lg font-bold tracking-tight text-foreground">
                  Handmade ankara pieces, shipped across Nigeria in 48 hours.
                </p>
                <div className="mt-4 flex gap-2">
                  <span className="gradient-brand inline-flex h-8 items-center rounded-lg px-3 text-[11px] font-semibold text-white">Shop new arrivals</span>
                  <span className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-[11px] font-semibold text-muted-foreground">Track my order</span>
                </div>
                {/* Widget preview bubble inside the mock site */}
                <div className="pointer-events-none absolute -bottom-2 right-0 hidden sm:block">
                  <div className="animate-float-slow flex items-end gap-2">
                    <div className="rounded-2xl rounded-br-sm border border-border bg-card p-3 shadow-[var(--shadow-lg)]">
                      <p className="text-[11px] font-semibold text-foreground">Support team</p>
                      <p className="mt-0.5 max-w-[180px] text-[11px] leading-relaxed text-muted-foreground">
                        Hi there! 👋 How can we help you today?
                      </p>
                    </div>
                    <span className="gradient-brand flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow-lg shadow-primary/30">
                      <MessageCircle className="h-5 w-5" />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <p className="mt-3 text-center text-[11px] text-muted-foreground">
            A mock customer site — the real widget bubble is live in the bottom-right corner of this page.
          </p>
        </div>

        {/* Test controls */}
        <div className="mb-10" id="test-controls">
          <WidgetDemoControls />
        </div>

        {/* How it works */}
        <div className="mb-10">
          <h2 className="mb-5 text-center text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground/70">
            How it works
          </h2>
          <div className="relative grid gap-4 sm:grid-cols-3">
            <span aria-hidden className="absolute left-[calc(50%+2.5rem)] right-[calc(-50%+2.5rem)] top-7 hidden border-t-2 border-dashed border-border sm:block" />
            {STEPS.map((s) => (
              <div key={s.step} className="surface-panel relative p-5">
                <div className="gradient-brand mb-3 flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white shadow-md shadow-primary/25">
                  {s.step}
                </div>
                <h3 className="text-sm font-semibold text-foreground">{s.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Feature grid */}
        <div className="mb-10">
          <h2 className="mb-5 text-center text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground/70">
            What&apos;s built in
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className="group surface-panel p-5 transition-all hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-[var(--shadow-md)]"
              >
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20 transition-colors group-hover:bg-primary/15">
                  <f.icon className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">{f.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Embed snippet */}
        <div className="mb-10">
          <WidgetEmbedSnippet />
        </div>

        {/* Closing checklist */}
        <div className="surface-panel flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:justify-between sm:text-left">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Ready to put it on your own site?</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Every conversation lands in the same unified inbox — no extra tooling required.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-success" /> One script tag</span>
            <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-success" /> Tenant-aware</span>
            <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-success" /> Free during early access</span>
          </div>
        </div>

        <p className="mt-10 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground/70">
          <MessageSquare className="h-3 w-3" />
          DeskNaija · Live Chat widget demo · the bubble in the corner is live
        </p>
      </div>

      {/* The embeddable widget (?v= busts any cached copy during development) */}
      <script
        dangerouslySetInnerHTML={{
          __html: `
            var s = document.createElement('script');
            s.src = '/widget.js?v=4';
            s.setAttribute('data-tenant', 'desknaija-demo');
            s.setAttribute('data-greeting', 'Hi there! 👋 How can we help you today?');
            s.setAttribute('data-prechat', 'true');
            document.body.appendChild(s);
          `,
        }}
      />
    </main>
  );
}
