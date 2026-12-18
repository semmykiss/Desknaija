import type { Metadata } from "next";
import { WidgetDemoControls } from "@/components/widget-demo-controls";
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
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            Premium live chat · SalesIQ-style
          </div>
          <div className="gradient-brand mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl text-3xl font-bold text-white shadow-xl shadow-primary/30">
            D
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
            DeskNaija Live Chat Widget
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
            This page simulates a customer&apos;s website. The chat bubble in the bottom-right corner is the real,
            embeddable widget — visitor intelligence, typing indicators, offline messaging and CSAT, all wired to the
            DeskNaija agent inbox.
          </p>
        </div>

        {/* Test controls */}
        <div className="mb-10">
          <WidgetDemoControls />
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
                className="group rounded-2xl border border-border bg-card p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-md"
              >
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary/15">
                  <f.icon className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">{f.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* How it works */}
        <div className="mb-10 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.step} className="rounded-2xl border border-border bg-card p-5 shadow-sm">
              <div className="gradient-brand mb-3 flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white">
                {s.step}
              </div>
              <h3 className="text-sm font-semibold text-foreground">{s.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{s.desc}</p>
            </div>
          ))}
        </div>

        {/* Embed snippet */}
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Embed on any website</h2>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Drop this one script tag on any page. Configure the tenant, color, greeting and whether to show the pre-chat form.
          </p>
          <pre className="mt-4 overflow-x-auto rounded-xl border border-border bg-muted/40 p-4 text-xs leading-relaxed text-foreground/80">
            {`<script
  src="http://localhost:3000/widget.js"
  data-tenant="desknaija-demo"
  data-primary="#14b8a6"
  data-greeting="Hi there! 👋 How can we help?"
  data-prechat="true">
</script>`}
          </pre>
          <p className="mt-3 text-xs text-muted-foreground">
            Or control it programmatically:{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-primary">DeskNaijaChat.open()</code>{" "}
            /{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-primary">
              DeskNaijaChat.init({"{ tenant: \"desknaija-demo\" }"})
            </code>
          </p>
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