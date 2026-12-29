import { Eye, ShieldCheck } from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";

/**
 * Persistent visual reminder that Supervisor Monitor is a silent observation
 * mode: tickets are read-only and live chat allows only staff-only internal
 * notes, never customer-visible replies or participant signals.
 */
export function SilentMonitorNotice({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/5 px-2.5 py-1 text-[11px] font-semibold text-primary",
          className,
        )}
        title="Silent monitor mode. Public replies are disabled; only staff-only internal notes are allowed on live chats. Agents and customers are not notified and no presence, typing or read signals are sent."
      >
        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
        Silent monitor mode
      </span>
    );
  }
  return (
    <div
      role="note"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/[0.04] px-4 py-3 text-sm",
        className,
      )}
    >
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-card text-primary">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="font-medium text-foreground">
          Silent monitor mode
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          For quality assurance and training development. Public chat replies
          are disabled in monitor mode; supervisors can only leave staff-only
          internal notes for the handling agent. Agents and customers are not
          notified, and monitoring never sends typing, presence, read receipts
          or public replies into their conversations.
        </p>
      </div>
    </div>
  );
}
