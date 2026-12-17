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
  Menu,
} from "lucide-react";

const pillars = [
  {
    icon: MessageSquareText,
    title: "Ticketing that thinks",
    description:
      "Smart routing, Nigerian-aware SLAs, automation and a customer portal that works on 2G. Every conversation, one timeline.",
    color: "from-indigo-500 to-violet-600",
  },
  {
    icon: MessageSquareText,
    title: "Live chat that converts",
    description:
      "Embed a beautiful chat widget, see who's browsing, jump in proactively, and turn chats into tickets without losing context.",
    color: "from-sky-500 to-blue-600",
  },
  {
    icon: PhoneCall,
    title: "Call center, unified",
    description:
      "Cloud telephony with local numbers, IVR, call recording with consent, click-to-call and callback for low-data customers.",
    color: "from-emerald-500 to-teal-600",
  },
];

const features = [
  { icon: Sparkles, title: "AI Copilot", text: "Draft replies, summarise threads, auto-tag and detect sentiment — bring your own model key." },
  { icon: Globe2, title: "Built for Nigeria", text: "WhatsApp-first, Pidgin & local languages, USSD/SMS fallback, Paystack-ready workflows." },
  { icon: ShieldCheck, title: "Compliant by design", text: "NDPA-ready data controls and NCC-compliant call recording consent." },
  { icon: Zap, title: "Fast to deploy", text: "Multi-tenant SaaS with role-based access, SSO and 2FA out of the box." },
];

export default function LandingPage() {
  return (
    <main className="min-h-screen bg-white">
      {/* Nav */}
      <header className="sticky top-0 z-50 border-b bg-white/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2">
            <div className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl text-white font-bold">D</div>
            <span className="text-xl font-bold tracking-tight">DeskNaija</span>
          </Link>
          <nav className="hidden items-center gap-8 text-sm font-medium md:flex">
            <a href="#product" className="text-muted-foreground hover:text-foreground">Product</a>
            <a href="#why" className="text-muted-foreground hover:text-foreground">Why DeskNaija</a>
            <a href="#channels" className="text-muted-foreground hover:text-foreground">Channels</a>
          </nav>
          <div className="flex items-center gap-2">
            <Button variant="ghost" asChild className="hidden sm:inline-flex">
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild>
              <Link href="/signup">Get started <ArrowRight className="h-4 w-4" /></Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(60%_40%_at_50%_0%,hsl(243_75%_96%)_0%,transparent_70%)]" />
        <div className="mx-auto max-w-7xl px-6 py-24 text-center">
          <Badge variant="info" className="mb-6 gap-1 px-3 py-1">
            <Sparkles className="h-3 w-3" /> Now in early access — ticketing, chat & calls in one place
          </Badge>
          <h1 className="mx-auto max-w-4xl text-5xl font-extrabold leading-[1.08] tracking-tight sm:text-6xl lg:text-7xl">
            One inbox. <span className="text-gradient">Every conversation.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">
            DeskNaija is the premium service desk built for African businesses. Tickets, live chat and call center —
            woven into one customer timeline, with AI and local superpowers baked in.
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button size="lg" asChild className="gradient-brand px-8 text-base">
              <Link href="/signup">Start free <ArrowRight className="h-5 w-5" /></Link>
            </Button>
            <Button size="lg" variant="outline" asChild className="px-8 text-base">
              <Link href="/login">Sign in to your workspace</Link>
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">No credit card required · Set up in minutes</p>
        </div>
      </section>

      {/* Pillars */}
      <section id="channels" className="border-t bg-slate-50/50 py-20">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-12 text-center">
            <p className="text-sm font-semibold uppercase tracking-widest text-primary">Three products. One platform.</p>
            <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Everything your support team needs</h2>
            <p className="mx-auto mt-3 max-w-2xl text-muted-foreground">
              Stop juggling disconnected tools. Route a chat to a call, escalate a call to a ticket — context follows the customer.
            </p>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {pillars.map((p, i) => (
              <div key={i} className="group rounded-2xl border bg-white p-7 shadow-sm transition hover:-translate-y-1 hover:shadow-lg">
                <div className={`mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br ${p.color} text-white`}>
                  <p.icon className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-semibold">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Why */}
      <section id="why" className="py-20">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid items-center gap-12 lg:grid-cols-2">
            <div>
              <p className="text-sm font-semibold uppercase tracking-widest text-primary">Built different</p>
              <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
                International quality. <br /> Nigerian reality.
              </h2>
              <p className="mt-4 text-muted-foreground">
                Global tools weren't built for how Africa communicates. DeskNaija is: WhatsApp-first, low-bandwidth friendly,
                and ready for the payment and telephony ecosystems your customers actually use.
              </p>
              <ul className="mt-6 space-y-3">
                {[
                  "WhatsApp messages land as trackable tickets",
                  "USSD & SMS fallback when data is scarce",
                  "Paystack, Flutterwave & Monnify workflows",
                  "Nigerian Pidgin, Hausa, Yoruba & Igbo AI replies",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {features.map((f, i) => (
                <div key={i} className="rounded-xl border bg-white p-5">
                  <f.icon className="mb-3 h-6 w-6 text-primary" />
                  <h3 className="font-semibold">{f.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="border-t bg-slate-50 py-20">
        <div className="mx-auto max-w-4xl px-6 text-center">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Ready to transform support?</h2>
          <p className="mt-3 text-muted-foreground">Join the early access list and be among the first to run the complete DeskNaija suite.</p>
          <Button size="lg" asChild className="gradient-brand mt-8 px-8">
            <Link href="/signup">Create your workspace <ArrowRight className="h-5 w-5" /></Link>
          </Button>
        </div>
      </section>

      <footer className="border-t py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-6 text-sm text-muted-foreground sm:flex-row">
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
