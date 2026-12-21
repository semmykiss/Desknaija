"use client";

import { useState } from "react";
import { ShieldCheck, Copy, Check } from "lucide-react";

const SNIPPET = `<script
  src="http://localhost:3000/widget.js"
  data-tenant="desknaija-demo"
  data-primary="#14b8a6"
  data-greeting="Hi there! 👋 How can we help?"
  data-prechat="true">
</script>`;

export function WidgetEmbedSnippet() {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(SNIPPET);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="surface-panel p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-foreground">Embed on any website</h2>
            <p className="text-xs text-muted-foreground">
              Drop this one script tag on any page. Configure the tenant, color, greeting and whether to show the pre-chat form.
            </p>
          </div>
        </div>
        <button
          onClick={copy}
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold text-foreground/80 transition hover:bg-muted/40"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="mt-4 overflow-x-auto rounded-xl border border-border bg-muted/40 p-4 text-xs leading-relaxed text-foreground/80">
        {SNIPPET}
      </pre>
      <p className="mt-3 text-xs text-muted-foreground">
        Or control it programmatically:{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-primary">DeskNaijaChat.open()</code> /{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-primary">
          DeskNaijaChat.init({"{ tenant: \"desknaija-demo\" }"})
        </code>
      </p>
    </div>
  );
}
