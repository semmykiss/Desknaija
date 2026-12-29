"use client";

import { useState } from "react";
import {
  Copy,
  Check,
} from "@phosphor-icons/react/ssr";

const SNIPPET = `<script
 src="http://localhost:3000/widget.js?v=12"
 data-tenant="desknaija-demo"
 data-primary="#4c1d95"
 data-greeting="Hi there! How can we help?"
 data-prechat="true"
 data-stun="stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302,stun:stun2.l.google.com:19302,stun:global.stun.servers.ttls.net:3478,stun:stun.cloudflare.com:3478">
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
    <div className="rounded-xl border border-border bg-card p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            Embed on your site
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Add this script tag to any page. Set the workspace, colour, greeting
            and whether to show the pre-chat form.
          </p>
        </div>
        <button
          onClick={copy}
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-xs font-medium transition-colors hover:bg-muted/50"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="mt-4 overflow-x-auto rounded-lg border border-border bg-muted/40 p-4 text-xs leading-relaxed text-foreground/80">
        {SNIPPET}
      </pre>
      <p className="mt-3 text-xs text-muted-foreground">
        Or control it programmatically:{""}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-primary">
          DeskNaijaChat.open()
        </code>{" "}
        /{""}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-primary">
          DeskNaijaChat.init({'{ tenant: "desknaija-demo" }'})
        </code>
      </p>
    </div>
  );
}
