"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  DEFAULT_TERMINOLOGY,
  TERMINOLOGY_FIELDS,
  type Terminology,
} from "@/lib/terminology";
import { ModuleIcon } from "@/components/module-icon";
import {
  Check,
  CircleNotch,
  Palette,
  FloppyDisk,
  Package,
  ArrowUUpLeft,
  Stack,
  ArrowRight,
  ShieldCheck,
  Buildings,
  SlidersHorizontal,
} from "@phosphor-icons/react/ssr";

export type PresetCard = {
  key: string;
  name: string;
  tagline: string;
  description: string;
  icon: string;
  color: string;
  ticketTypeCount: number;
  customFieldCount: number;
  tagCount: number;
  moduleCount: number;
  customFields: { name: string; fieldType: string; options?: string[] }[];
  ticketTypes: { name: string; description: string }[];
  modules: {
    name: string;
    slug: string;
    description: string;
    icon: string;
    fieldCount: number;
  }[];
  terminology: Partial<Terminology>;
};

type Customization = {
  industry: string | null;
  industryName: string | null;
  terminology: Terminology;
  appliedPresets: Record<string, string>;
};

export function WorkspaceStudio({
  presets,
  initialCustomization,
  canManage,
}: {
  presets: PresetCard[];
  initialCustomization: Customization;
  canManage: boolean;
}) {
  const router = useRouter();
  const [customization, setCustomization] =
    useState<Customization>(initialCustomization);
  const [form, setForm] = useState<Terminology>(
    initialCustomization.terminology,
  );
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState<{ ok: boolean; message: string } | null>(
    null,
  );
  const [appliedKey, setAppliedKey] = useState<string | null>(null);

  const dirty = TERMINOLOGY_FIELDS.some(
    (f) => form[f.key] !== customization.terminology[f.key],
  );
  const active = presets.find((p) => p.key === customization.industry) ?? null;

  async function saveTerminology(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || busy) return;
    setBusy("terms");
    setFlash(null);
    try {
      const res = await api<{ customization: Customization }>(
        "/api/manage/customization",
        {
          method: "PATCH",
          body: { terminology: form },
        },
      );
      setCustomization(res.customization);
      setForm(res.customization.terminology);
      setFlash({
        ok: true,
        message:
          "Workspace terminology saved. Dashboard navigation and labels now use these names.",
      });
      router.refresh();
    } catch (e: any) {
      setFlash({
        ok: false,
        message: e?.message ?? "Could not save terminology",
      });
    } finally {
      setBusy("");
    }
  }

  function resetTerminology() {
    setForm(DEFAULT_TERMINOLOGY);
    setFlash(null);
  }

  async function applyPreset(preset: PresetCard) {
    if (!canManage || busy) return;
    setBusy(`apply:${preset.key}`);
    setFlash(null);
    setAppliedKey(preset.key);
    try {
      const res = await api<{
        preset: { name: string };
        created: {
          ticketTypes: number;
          customFields: number;
          tags: number;
          modules: number;
        };
        customization: Customization;
      }>("/api/manage/presets", { method: "POST", body: { key: preset.key } });
      setCustomization(res.customization);
      setForm(res.customization.terminology);
      const c = res.created;
      const added = c.ticketTypes + c.customFields + c.tags + c.modules;
      setFlash({
        ok: true,
        message:
          added > 0
            ? `Applied ${res.preset.name}: added ${c.ticketTypes} ticket types, ${c.customFields} fields, ${c.tags} tags and ${c.modules} modules. Nothing existing was changed.`
            : `${res.preset.name} is already applied - all of its ticket types, fields, tags and modules exist. Terminology refreshed.`,
      });
      router.refresh();
    } catch (e: any) {
      setFlash({
        ok: false,
        message: e?.message ?? "Could not apply industry pack",
      });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Studio"
        subtitle="Make DeskNaija speak your industry's language. Apply an industry pack, rename core objects and design your own registers - no code required."
        icon={<Palette className="h-5 w-5" />}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/modules">
              <Stack className="h-4 w-4" /> Manage modules
            </Link>
          </Button>
        }
      />

      {!canManage && (
        <p className="rounded-xl border border-warning/25 bg-warning/10 px-4 py-2.5 text-sm text-warning">
          You can view workspace customisation but need the tenant-scoped{" "}
          <code className="font-mono text-xs">customize.manage</code> permission
          to change it.
        </p>
      )}

      {flash && (
        <p
          role="status"
          className={cn(
            "rounded-xl border px-4 py-2.5 text-sm",
            flash.ok
              ? "border-success/25 bg-success/10 text-success"
              : "border-destructive/20 bg-destructive/10 text-destructive",
          )}
        >
          {flash.message}
        </p>
      )}

      {/* Current setup */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white"
              style={{
                backgroundColor: active?.color ?? "hsl(var(--primary))",
              }}
            >
              <ModuleIcon
                name={active?.icon ?? "headset"}
                className="h-5 w-5"
              />
            </span>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Current workspace language
              </p>
              <h2 className="font-display text-[1.3rem] font-normal tracking-[-0.01em]">
                {active ? active.name : "General support"}
              </h2>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                {active
                  ? active.description
                  : "Pick an industry pack below or customise terminology yourself. Existing tickets, fields and records are never deleted or overwritten."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                <Badge variant="secondary">
                  Requests are called &ldquo;
                  {customization.terminology.ticketPlural}&rdquo;
                </Badge>
                <Badge variant="secondary">
                  Contacts are called &ldquo;
                  {customization.terminology.customerPlural}&rdquo;
                </Badge>
                <Badge variant="secondary">
                  Staff are called &ldquo;
                  {customization.terminology.agentPlural}&rdquo;
                </Badge>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/organisation">
                <Buildings className="h-3.5 w-3.5" /> Ticket setup
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/modules">
                <Stack className="h-3.5 w-3.5" /> Modules
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Industry packs */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-[1.45rem] font-normal tracking-[-0.01em]">
              <Package className="h-4 w-4 text-brass-text" /> Industry packs
            </h2>
            <p className="text-xs text-muted-foreground">
              Each pack seeds terminology, ticket types, custom fields, tags and
              custom modules. Re-applying only fills in missing pieces.
            </p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {presets.map((preset) => {
            const isActive = customization.industry === preset.key;
            const applying = busy === `apply:${preset.key}`;
            return (
              <Card
                key={preset.key}
                className={cn(
                  "flex flex-col transition-shadow",
                  isActive &&
                    "border-primary/40 ring-1 ring-inset ring-primary/20",
                  appliedKey === preset.key && !isActive && "border-primary/30",
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white"
                      style={{ backgroundColor: preset.color }}
                    >
                      <ModuleIcon name={preset.icon} className="h-5 w-5" />
                    </span>
                    {isActive && (
                      <Badge variant="success">
                        <Check className="h-3 w-3" /> Active
                      </Badge>
                    )}
                  </div>
                  <div className="pt-1">
                    <CardTitle className="text-[15px] leading-snug">
                      {preset.name}
                    </CardTitle>
                    <CardDescription className="mt-0.5 text-xs">
                      {preset.tagline}
                    </CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3 pt-0">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {preset.description}
                  </p>
                  <div className="rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] leading-relaxed">
                    <p className="font-medium text-foreground">
                      {preset.ticketTypeCount} ticket types -{" "}
                      {preset.customFieldCount} custom fields -{" "}
                      {preset.tagCount} tags - {preset.moduleCount} modules
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      <span className="font-medium text-foreground/80">
                        Terminology:
                      </span>{" "}
                      {Object.values(preset.terminology).slice(0, 4).join(",")}
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      <span className="font-medium text-foreground/80">
                        Registers:
                      </span>
                      {""}
                      {preset.modules.map((m) => m.name).join(",") || "None"}
                    </p>
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-muted-foreground">
                      {customization.appliedPresets[preset.key]
                        ? `Last applied ${new Date(customization.appliedPresets[preset.key]!).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`
                        : "Not applied yet"}
                    </span>
                    <Button
                      size="sm"
                      variant={isActive ? "outline" : "brand"}
                      disabled={!canManage || Boolean(busy)}
                      onClick={() => void applyPreset(preset)}
                    >
                      {applying ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : isActive ? (
                        <ArrowUUpLeft className="h-3.5 w-3.5" />
                      ) : (
                        <Package className="h-3.5 w-3.5" />
                      )}
                      {isActive ? "Re-apply pack" : "Apply pack"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Terminology */}
        <Card className="xl:col-span-2">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  <SlidersHorizontal className="h-4 w-4 text-primary" />{" "}
                  Terminology &amp; labels
                </CardTitle>
                <CardDescription>
                  Rename the core objects across dashboard navigation and
                  labels. Leave a field as-is to keep the default.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveTerminology} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {TERMINOLOGY_FIELDS.map((f) => (
                  <div key={f.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`term-${f.key}`}>{f.label}</Label>
                      {form[f.key] !== DEFAULT_TERMINOLOGY[f.key] && (
                        <span className="text-[10px] font-medium uppercase tracking-wide text-primary">
                          custom
                        </span>
                      )}
                    </div>
                    <Input
                      id={`term-${f.key}`}
                      value={form[f.key]}
                      maxLength={f.max}
                      disabled={!canManage}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          [f.key]: e.target.value,
                        }))
                      }
                      placeholder={DEFAULT_TERMINOLOGY[f.key]}
                    />
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      {f.hint}
                    </p>
                  </div>
                ))}
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={resetTerminology}
                    disabled={busy === "terms"}
                  >
                    <ArrowUUpLeft className="h-3.5 w-3.5" /> Reset form to defaults
                  </Button>
                  <div className="flex items-center gap-2">
                    {dirty && (
                      <span className="text-xs text-warning">
                        Unsaved changes
                      </span>
                    )}
                    <Button
                      type="submit"
                      variant="brand"
                      size="sm"
                      disabled={!dirty || busy === "terms"}
                    >
                      {busy === "terms" ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FloppyDisk className="h-3.5 w-3.5" />
                      )}
                      Save terminology
                    </Button>
                  </div>
                </div>
              )}
            </form>
          </CardContent>
        </Card>

        {/* How it works / next steps */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <ShieldCheck className="h-4 w-4 text-primary" /> Safe by design
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
              <p className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />{" "}
                Packs only add missing ticket types, fields, tags and modules.
              </p>
              <p className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />{" "}
                Existing tickets, custom field values and records are untouched.
              </p>
              <p className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />{" "}
                Switching packs keeps earlier taxonomy so no history is lost.
              </p>
              <p className="flex gap-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />{" "}
                Every change is recorded in the audit log.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-[15px]">Build on your pack</CardTitle>
              <CardDescription>
                After applying a pack, fine-tune the details.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Link
                href="/dashboard/organisation"
                className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2.5 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-primary/5"
              >
                <span>Edit ticket types &amp; custom fields</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
              <Link
                href="/dashboard/modules"
                className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2.5 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-primary/5"
              >
                <span>Design custom modules &amp; records</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
              <Link
                href="/dashboard/sla"
                className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2.5 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-primary/5"
              >
                <span>Tune SLA policies</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
              <Link
                href="/dashboard/automations"
                className="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2.5 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-primary/5"
              >
                <span>Add routing automations</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
