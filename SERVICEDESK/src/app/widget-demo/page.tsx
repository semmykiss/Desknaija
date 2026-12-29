import type { Metadata } from "next";
import Link from "next/link";
import {
  WidgetDemoControls,
  OpenWidgetButton,
} from "@/components/widget-demo-controls";
import { WidgetEmbedSnippet } from "@/components/widget-embed-snippet";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  Tray,
} from "@phosphor-icons/react/ssr";

export const metadata: Metadata = {
  title: "Live chat widget demo - DeskNaija",
  description:
    "Test page for the DeskNaija live chat widget: pre-chat form, visitor context, offline messaging and CSAT.",
};

export default function WidgetDemoPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <header className="mb-8">
          <div className="flex items-start justify-between gap-4">
            <p className="text-sm font-medium text-primary">DeskNaija</p>
            <ThemeToggle tone="outline" />
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
            Live chat widget demo
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            The chat bubble in the bottom-right corner is the real embeddable
            widget. Send a message here and it will appear in the agent inbox at{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
              /dashboard/chat
            </code>
            .
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <OpenWidgetButton />
            <Link
              href="/dashboard/chat"
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium transition-colors hover:bg-muted/50"
            >
              <Tray className="h-4 w-4" /> Agent inbox
            </Link>
          </div>
          <dl className="mt-5 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <div className="flex gap-1.5">
              <dt>Workspace:</dt>
              <dd className="font-mono">desknaija-demo</dd>
            </div>
            <div className="flex gap-1.5">
              <dt>Pre-chat form:</dt>
              <dd>on</dd>
            </div>
          </dl>
        </header>

        <div className="space-y-6">
          <WidgetDemoControls />
          <WidgetEmbedSnippet />
        </div>

        <p className="mt-8 text-xs text-muted-foreground">
          This page is only for testing. The widget script tag stays loaded in
          the bottom-right bubble while you use the controls above.
        </p>
      </div>

      <script
        dangerouslySetInnerHTML={{
          __html: `
 var s = document.createElement('script');
 s.src = '/widget.js?v=12';
 s.setAttribute('data-tenant', 'desknaija-demo');
 s.setAttribute('data-greeting', 'Hi there! How can we help you today?');
 s.setAttribute('data-prechat', 'true');
 document.body.appendChild(s);
 `,
        }}
      />
    </main>
  );
}
