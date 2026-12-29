"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Card,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { formatRelative } from "@/lib/utils";
import {
  Archive,
  Waveform,
  Checks,
  FileText,
  CircleNotch,
  EnvelopeOpen,
  ArrowsClockwise,
  Voicemail,
} from "@phosphor-icons/react/ssr";
import { formatDuration, type VoicemailRow } from "./types";

type TranscriptionConfig = {
  configured: boolean;
  mode: "live" | "mock" | "unavailable";
  provider?: string;
  model?: string;
};

const FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "new", label: "New" },
  { value: "read", label: "Read" },
  { value: "archived", label: "Archived" },
];

function transcriptBadge(status: string): {
  variant: "success" | "warning" | "destructive" | "secondary" | "info";
  label: string;
} {
  switch (status) {
    case "completed":
      return { variant: "success", label: "Transcribed" };
    case "pending":
      return { variant: "info", label: "Transcribing..." };
    case "failed":
      return { variant: "destructive", label: "Failed" };
    case "unavailable":
      return { variant: "warning", label: "Not configured" };
    default:
      return { variant: "secondary", label: status };
  }
}

export function VoicemailsPanel({ canManage }: { canManage: boolean }) {
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState<VoicemailRow[]>([]);
  const [config, setConfig] = useState<TranscriptionConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (status: string) => {
    setLoading(true);
    setError("");
    try {
      const query = status ? `?status=${encodeURIComponent(status)}` : "";
      const data = await api<{ rows: VoicemailRow[] }>(
        `/api/manage/calls/voicemails${query}`,
      );
      setRows(data.rows ?? []);
    } catch (err: any) {
      setError(err?.message ?? "Could not load voicemails");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  useEffect(() => {
    api<TranscriptionConfig>("/api/manage/calls/voicemails/config")
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);

  async function patchStatus(row: VoicemailRow, status: "new" | "read" | "archived") {
    setBusy(`${status}-${row.id}`);
    setError("");
    setNotice("");
    try {
      const data = await api<{ row: VoicemailRow }>(
        `/api/manage/calls/voicemails/${row.id}`,
        { method: "PATCH", body: { status } },
      );
      setRows((list) => {
        if (filter && status !== filter) {
          return list.filter((r) => r.id !== row.id);
        }
        return list.map((r) => (r.id === row.id ? data.row : r));
      });
      setNotice(
        status === "read"
          ? "Voicemail marked as heard."
          : status === "archived"
            ? "Voicemail archived."
            : "Voicemail marked as new.",
      );
    } catch (err: any) {
      setError(err?.message ?? "Could not update voicemail");
    } finally {
      setBusy("");
    }
  }

  async function transcribe(row: VoicemailRow) {
    setBusy(`transcribe-${row.id}`);
    setError("");
    setNotice("");
    try {
      const data = await api<{ transcribed: boolean; row: VoicemailRow }>(
        `/api/manage/calls/voicemails/${row.id}/transcribe`,
        { method: "POST" },
      );
      setRows((list) => list.map((r) => (r.id === row.id ? data.row : r)));
      setNotice(
        data.transcribed
          ? "Voicemail transcribed."
          : data.row.transcriptError ??
              "Transcription is not available right now.",
      );
    } catch (err: any) {
      setError(err?.message ?? "Could not transcribe voicemail");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-4">
      <Card className="!pt-0">
        <CardContent className="!pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Voicemail className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">Voicemails</p>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                  Callers who choose a voicemail IVR option leave a message that
                  is transcribed with speech-to-text. Audio is streamed through
                  the authenticated API, never exposed as a provider URL.
                </p>
              </div>
            </div>
            <Badge
              variant={
                config?.mode === "live"
                  ? "success"
                  : config?.mode === "mock"
                    ? "info"
                    : "warning"
              }
              size="sm"
              className="shrink-0"
            >
              <Waveform className="mr-1 h-3 w-3" />
              {config?.mode === "live"
                ? `Transcription: ${config.provider}/${config.model}`
                : config?.mode === "mock"
                  ? "Transcription: mock mode"
                  : "Transcription: not configured"}
            </Badge>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.value || "all"}
              type="button"
              onClick={() => setFilter(f.value)}
              className={
                filter === f.value
                  ? "rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
                  : "rounded-full bg-muted/60 px-3 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            >
              {f.label}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void load(filter)}
          disabled={loading}
        >
          {loading ? (
            <CircleNotch className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArrowsClockwise className="mr-1.5 h-3.5 w-3.5" />
          )}
          Refresh
        </Button>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-success/10 px-4 py-2.5 text-sm text-success">
          {notice}
        </div>
      )}
      {config && config.mode === "unavailable" && (
        <div className="rounded-lg border border-dashed px-4 py-2.5 text-xs text-muted-foreground">
          Speech-to-text is not configured on the server. Set{" "}
          <code className="rounded bg-muted px-1 py-0.5">TRANSCRIPTION_API_KEY</code>{" "}
          (and optionally{" "}
          <code className="rounded bg-muted px-1 py-0.5">TRANSCRIPTION_MODEL</code>
          ), or use{" "}
          <code className="rounded bg-muted px-1 py-0.5">TRANSCRIPTION_PROVIDER=mock</code>{" "}
          for testing. You can still listen to voicemail recordings.
        </div>
      )}

      {loading && rows.length === 0 ? (
        <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
          <CircleNotch className="mr-2 h-4 w-4 animate-spin" /> Loading voicemails...
        </div>
      ) : rows.length === 0 ? (
        <Card className="!pt-0">
          <CardContent className="!pt-10 !pb-10 text-center">
            <Voicemail className="mx-auto h-6 w-6 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">No voicemails here</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Add a voicemail option to an IVR menu so callers can leave a
              message when no agent is available.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map((v) => {
            const badge = transcriptBadge(v.transcriptStatus);
            return (
              <div key={v.id} className="rounded-xl border bg-card px-4 py-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">
                        {v.fromNumber ?? "Unknown caller"}
                      </p>
                      <Badge
                        variant={
                          v.status === "new"
                            ? "info"
                            : v.status === "archived"
                              ? "secondary"
                              : "success"
                        }
                        size="sm"
                        className="capitalize"
                      >
                        {v.status}
                      </Badge>
                      <Badge variant={badge.variant} size="sm">
                        {badge.label}
                      </Badge>
                    </div>
                    <p
                      suppressHydrationWarning
                      className="mt-1 text-xs text-muted-foreground"
                    >
                      {formatRelative(v.createdAt)} ·{" "}
                      {formatDuration(v.durationSeconds)}
                      {v.callSid ? ` · Call ${v.callSid}` : ""}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {v.status === "new" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void patchStatus(v, "read")}
                          disabled={busy === `read-${v.id}`}
                        >
                          <Checks className="mr-1 h-3.5 w-3.5" /> Mark heard
                        </Button>
                      ) : v.status === "read" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void patchStatus(v, "new")}
                          disabled={busy === `new-${v.id}`}
                        >
                          <EnvelopeOpen className="mr-1 h-3.5 w-3.5" /> Mark new
                        </Button>
                      ) : null}
                      {v.status !== "archived" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void patchStatus(v, "archived")}
                          disabled={busy === `archived-${v.id}`}
                        >
                          <Archive className="mr-1 h-3.5 w-3.5" /> Archive
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void transcribe(v)}
                        disabled={
                          busy === `transcribe-${v.id}` ||
                          !v.hasRecording ||
                          v.transcriptStatus === "pending"
                        }
                        title={
                          v.hasRecording
                            ? "Run speech-to-text"
                            : "No recording attached"
                        }
                      >
                        {busy === `transcribe-${v.id}` ? (
                          <CircleNotch className="mr-1 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FileText className="mr-1 h-3.5 w-3.5" />
                        )}
                        {v.transcript ? "Re-transcribe" : "Transcribe"}
                      </Button>
                    </div>
                  )}
                </div>

                {v.hasRecording && (
                  <audio
                    controls
                    preload="none"
                    src={`/api/manage/calls/voicemails/${v.id}/media`}
                    className="mt-2.5 h-9 w-full"
                    onPlay={() => {
                      if (v.status === "new" && canManage) {
                        void patchStatus(v, "read");
                      }
                    }}
                  />
                )}

                {v.transcript ? (
                  <div className="mt-2.5 rounded-lg border border-dashed bg-muted/20 px-3 py-2">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Transcript
                      {v.transcriptProvider ? ` · ${v.transcriptProvider}` : ""}
                      {v.transcriptModel ? ` / ${v.transcriptModel}` : ""}
                    </p>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed">
                      {v.transcript}
                    </p>
                  </div>
                ) : v.transcriptError ? (
                  <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
                    {v.transcriptError}
                  </p>
                ) : v.transcriptStatus === "pending" ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Transcription is in progress. Refresh in a moment.
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
