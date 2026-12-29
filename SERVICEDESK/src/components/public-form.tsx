"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import {
  WarningCircle,
  CheckCircle,
  CircleNotch,
  PaperPlaneTilt,
} from "@phosphor-icons/react/ssr";

export type PublicFormField = {
  key: string;
  label: string;
  type: "text" | "email" | "tel" | "textarea" | "select" | "checkbox";
  required?: boolean;
  placeholder?: string;
  helpText?: string;
  options?: string[];
};

export type PublicFormProps = {
  tenantSlug: string;
  form: {
    slug: string;
    name: string;
    description: string | null;
    fields: PublicFormField[];
    settings: {
      title?: string;
      description?: string;
      submitLabel?: string;
      successMessage?: string;
      redirectUrl?: string;
    };
  };
  workspace: {
    name: string;
    accentColor: string;
    logoUrl: string | null;
    supportEmail: string | null;
  };
};

export function PublicForm({ tenantSlug, form, workspace }: PublicFormProps) {
  const [values, setValues] = useState<Record<string, string | boolean>>(() => {
    const init: Record<string, string | boolean> = {};
    for (const f of form.fields)
      init[f.key] = f.type === "checkbox" ? false : "";
    return init;
  });
  const [honeypot, setHoneypot] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    successMessage: string;
    ticketNumber: number;
    redirectUrl: string | null;
  } | null>(null);

  const heading = form.settings.title || form.name;
  const description = form.settings.description ?? form.description;
  const submitLabel = form.settings.submitLabel || "Submit";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `/api/forms/${encodeURIComponent(form.slug)}?tenant=${encodeURIComponent(tenantSlug)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-desknija-tenant": tenantSlug,
          },
          body: JSON.stringify({
            ...values,
            website_url: honeypot,
            tenant: tenantSlug,
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        successMessage?: string;
        ticketNumber?: number;
        redirectUrl?: string | null;
        error?: string;
      } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not submit the form. Please try again.");
        return;
      }
      if (data?.redirectUrl) {
        window.location.assign(data.redirectUrl);
        return;
      }
      setResult({
        successMessage:
          data?.successMessage ?? "Thanks! Your request has been received.",
        ticketNumber: data?.ticketNumber ?? 0,
        redirectUrl: null,
      });
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div
        className="h-1.5 w-full"
        style={{ backgroundColor: workspace.accentColor }}
        aria-hidden
      />
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-14">
        <header className="mb-6 flex items-center gap-3">
          {workspace.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={workspace.logoUrl}
              alt=""
              className="h-9 w-auto max-w-[160px] object-contain"
            />
          ) : (
            <span
              className="flex h-10 w-10 items-center justify-center rounded-xl font-display text-base font-normal text-primary-foreground"
              style={{ backgroundColor: workspace.accentColor }}
            >
              {workspace.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div>
            <p className="text-sm font-semibold">{workspace.name}</p>
            {workspace.supportEmail && (
              <p className="text-[11px] text-muted-foreground">
                {workspace.supportEmail}
              </p>
            )}
          </div>
        </header>

        <section className="rounded-xl border border-border/70 bg-card p-6 sm:p-8">
          {result ? (
            <div className="space-y-4 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-brass/45 text-brass-text">
                <CheckCircle className="h-6 w-6" weight="light" />
              </span>
              <p className="flex items-center justify-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
                <span className="h-px w-5 bg-brass/70" aria-hidden="true" />
                Submitted
                <span className="h-px w-5 bg-brass/70" aria-hidden="true" />
              </p>
              <h1 className="font-display text-[2rem] font-normal leading-[1.12] tracking-[-0.01em]">
                Request received
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {result.successMessage}
              </p>
              {result.ticketNumber > 0 && (
                <p className="text-xs text-muted-foreground">
                  Reference:{" "}
                  <span className="font-mono font-semibold text-foreground">
                    #{result.ticketNumber}
                  </span>
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setResult(null);
                  const reset: Record<string, string | boolean> = {};
                  for (const f of form.fields)
                    reset[f.key] = f.type === "checkbox" ? false : "";
                  setValues(reset);
                }}
              >
                Submit another response
              </Button>
            </div>
          ) : (
            <>
              <p className="mb-2 flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
                <span
                  className="h-px w-5"
                  style={{ backgroundColor: workspace.accentColor }}
                  aria-hidden="true"
                />
                Support request
              </p>
              <h1 className="font-display text-[2rem] font-normal leading-[1.12] tracking-[-0.01em]">
                {heading}
              </h1>
              {description && (
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {description}
                </p>
              )}

              <form onSubmit={submit} className="mt-6 space-y-4">
                {/* Honeypot: hidden from people, tempting to bots. */}
                <div
                  className="absolute -left-[9999px] top-auto h-0 w-0 overflow-hidden"
                  aria-hidden="true"
                >
                  <label htmlFor="pf-website-url">Website</label>
                  <input
                    id="pf-website-url"
                    name="website_url"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                {form.fields.map((f) => {
                  const fieldId = `pf-${f.key}`;
                  if (f.type === "checkbox") {
                    return (
                      <div key={f.key} className="space-y-1">
                        <label
                          htmlFor={fieldId}
                          className="flex items-start gap-2.5 text-sm"
                        >
                          <input
                            id={fieldId}
                            type="checkbox"
                            checked={values[f.key] === true}
                            required={f.required}
                            onChange={(e) =>
                              setValues((v) => ({
                                ...v,
                                [f.key]: e.target.checked,
                              }))
                            }
                            className="mt-0.5 h-4 w-4 rounded border-input"
                          />
                          <span>
                            {f.label}
                            {f.required && (
                              <span
                                className="ml-0.5 text-destructive"
                                aria-hidden
                              >
                                *
                              </span>
                            )}
                            {f.helpText && (
                              <span className="block text-xs text-muted-foreground">
                                {f.helpText}
                              </span>
                            )}
                          </span>
                        </label>
                      </div>
                    );
                  }
                  return (
                    <div key={f.key} className="space-y-1.5">
                      <Label htmlFor={fieldId}>
                        {f.label}
                        {f.required && (
                          <span className="ml-0.5 text-destructive" aria-hidden>
                            *
                          </span>
                        )}
                      </Label>
                      {f.type === "textarea" ? (
                        <Textarea
                          id={fieldId}
                          value={String(values[f.key] ?? "")}
                          onChange={(e) =>
                            setValues((v) => ({
                              ...v,
                              [f.key]: e.target.value,
                            }))
                          }
                          placeholder={f.placeholder}
                          required={f.required}
                          rows={4}
                          maxLength={5000}
                          className="rounded-xl"
                        />
                      ) : f.type === "select" ? (
                        <Select
                          id={fieldId}
                          value={String(values[f.key] ?? "")}
                          onChange={(e) =>
                            setValues((v) => ({
                              ...v,
                              [f.key]: e.target.value,
                            }))
                          }
                          required={f.required}
                          className="h-10 rounded-xl"
                        >
                          <option value="">
                            {f.placeholder || "Choose an option"}
                          </option>
                          {(f.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          id={fieldId}
                          type={
                            f.type === "tel"
                              ? "tel"
                              : f.type === "email"
                                ? "email"
                                : "text"
                          }
                          value={String(values[f.key] ?? "")}
                          onChange={(e) =>
                            setValues((v) => ({
                              ...v,
                              [f.key]: e.target.value,
                            }))
                          }
                          placeholder={f.placeholder}
                          required={f.required}
                          maxLength={5000}
                          autoComplete={
                            f.type === "email"
                              ? "email"
                              : f.type === "tel"
                                ? "tel"
                                : f.key === "name"
                                  ? "name"
                                  : "off"
                          }
                          className="h-10 rounded-xl"
                        />
                      )}
                      {f.helpText && (
                        <p className="text-[11px] text-muted-foreground">
                          {f.helpText}
                        </p>
                      )}
                    </div>
                  );
                })}

                {error && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
                  >
                    <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
                  </p>
                )}

                <Button
                  type="submit"
                  variant="brand"
                  size="lg"
                  disabled={busy}
                  className="w-full rounded-xl"
                >
                  {busy ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <PaperPlaneTilt className="h-4 w-4" />
                  )}{" "}
                  {busy ? "Submitting..." : submitLabel}
                </Button>
                <p className="text-center text-[11px] text-muted-foreground">
                  Submitting opens a support request with {workspace.name}.
                  We&apos;ll reply by email.
                </p>
              </form>
            </>
          )}
        </section>

        <p className="mt-6 text-center text-[11px] text-muted-foreground">
          Powered by DeskNaija
        </p>
      </div>
    </main>
  );
}
