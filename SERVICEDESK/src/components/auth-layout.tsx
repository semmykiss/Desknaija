import Link from "next/link";
import {
  Headphones,
  ShieldCheck,
} from "@phosphor-icons/react/ssr";
import { ThemeToggle } from "@/components/theme-toggle";

const points = [
  "One inbox for tickets, live chat and phone calls",
  "SLA targets tuned to Nigerian business hours",
  "Granular roles, approvals and an audit trail",
];

/**
 * Shared shell for sign in, sign up and password recovery.
 * An corporate-blue brand panel on the left, a quiet form on the right.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative min-h-screen bg-background lg:grid lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
      {/* Brand panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#202B36] px-14 py-12 text-[#E9EDF1] lg:flex xl:px-20 xl:py-14">
        {/* Restrained ambient light */}
        <div
          className="pointer-events-none absolute -left-32 -top-40 h-[560px] w-[560px] rounded-full bg-[#1E40AF]/45 blur-[130px]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-48 right-0 h-[460px] w-[460px] rounded-full bg-[#A9C3D6]/[0.07] blur-[120px]"
          aria-hidden="true"
        />
        {/* Fine vertical hairlines */}
        <div
          className="pointer-events-none absolute inset-y-0 left-[18%] w-px bg-gradient-to-b from-transparent via-white/[0.05] to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-y-0 right-[14%] w-px bg-gradient-to-b from-transparent via-white/[0.05] to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-transparent via-transparent to-black/30"
          aria-hidden="true"
        />

        {/* Brand */}
        <div className="relative flex items-center justify-between gap-4">
          <Link
            href="/"
            className="group flex w-fit items-center gap-3.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A9C3D6]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[#A9C3D6]/55 text-[#A9C3D6] transition-colors group-hover:border-[#A9C3D6]">
              <Headphones className="h-[18px] w-[18px]" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-[17px] font-semibold tracking-tight text-[#E9EDF1]">
                DeskNaija
              </span>
              <span className="mt-1.5 text-[9.5px] font-medium uppercase tracking-[0.28em] text-[#A9C3D6]/85">
                Customer support
              </span>
            </span>
          </Link>
          <span className="hidden text-[10px] font-medium uppercase tracking-[0.26em] text-white/35 xl:block">
            Lagos · Nigeria
          </span>
        </div>

        {/* Hero */}
        <div className="relative my-10 max-w-[31rem]">
          <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.3em] text-[#A9C3D6]/90">
            <span className="h-px w-7 bg-[#A9C3D6]/60" aria-hidden="true" />
            Support, considered
          </p>
          <h1 className="font-display mt-7 text-[2.75rem] font-normal leading-[1.1] tracking-[-0.01em] text-[#E9EDF1] xl:text-[3.15rem]">
            Every conversation,
            <br />
            <em className="italic text-[#A9C3D6]">considered.</em>
          </h1>
          <p className="mt-6 max-w-md text-[14.5px] leading-[1.75] text-[#A9C3D6]">
            Tickets, live chat and phone calls in one calm workspace — with
            SLA tracking, a self-service portal and reporting your team will
            actually open every morning.
          </p>

          <div className="mt-9 h-px w-14 bg-[#A9C3D6]/50" aria-hidden="true" />

          <ul className="mt-8 space-y-3.5">
            {points.map((point) => (
              <li
                key={point}
                className="flex items-baseline gap-3.5 text-[13.5px] leading-relaxed text-[#DCE2E8]"
              >
                <span
                  className="mt-[7px] h-[5px] w-[5px] shrink-0 rotate-45 border border-[#A9C3D6]/80"
                  aria-hidden="true"
                />
                {point}
              </li>
            ))}
          </ul>
        </div>

        {/* Footer quote + legal */}
        <div className="relative">
          <figure className="max-w-md">
            <blockquote className="font-display text-[15.5px] italic leading-relaxed text-[#E9EDF1]">
              &ldquo;The first support tool our team genuinely enjoys opening
              every morning.&rdquo;
            </blockquote>
            <figcaption className="mt-2.5 text-[10px] font-medium uppercase tracking-[0.24em] text-white/40">
              Support Lead &middot; Lagos
            </figcaption>
          </figure>
          <div className="mt-7 flex items-center justify-between gap-4 border-t border-white/[0.08] pt-5 text-[10px] font-medium uppercase tracking-[0.2em] text-white/35">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-[#A9C3D6]/70" />
              MFA &middot; Audit trail
            </span>
            <span>&copy; {new Date().getFullYear()} DeskNaija</span>
          </div>
        </div>
      </aside>

      {/* Form panel */}
      <section className="relative flex min-h-screen flex-col items-center justify-center bg-background px-5 py-14 sm:px-10 lg:px-14">
        <ThemeToggle
          tone="outline"
          className="absolute right-5 top-5 z-50 sm:right-7 sm:top-7"
        />

        <div className="relative w-full max-w-[400px]">
          <Link
            href="/"
            className="mb-10 flex w-fit items-center gap-3 lg:hidden"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/30 text-primary">
              <Headphones className="h-[18px] w-[18px]" />
            </span>
            <span className="text-lg font-semibold tracking-tight">
              DeskNaija
            </span>
          </Link>

          <div className="animate-slide-up">{children}</div>

          <p className="mt-10 border-t border-border/60 pt-5 text-center text-[10.5px] font-medium uppercase tracking-[0.18em] text-muted-foreground/80">
            Protected by encrypted sessions and optional two-factor auth
          </p>
        </div>
      </section>
    </main>
  );
}
