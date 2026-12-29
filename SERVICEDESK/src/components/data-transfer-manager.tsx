"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-header";
import { formatRelative } from "@/lib/utils";
import {
  Database,
  DownloadSimple,
  UploadSimple,
  FileXls,
  FileCode,
  CircleNotch,
  CheckCircle,
  Warning,
  ClockCounterClockwise,
} from "@phosphor-icons/react/ssr";

export type TransferEntityOption = {
  entity: "customers" | "tickets" | "kb_articles";
  label: string;
  plural: string;
  description: string;
  count: number;
  canExport: boolean;
  canImport: boolean;
};

export type TransferJobRow = {
  id: string;
  kind: string;
  entity: string;
  format: string;
  filename: string | null;
  status: string;
  totalRows: number;
  createdRows: number;
  updatedRows: number;
  skippedRows: number;
  errors: Array<{ row?: number; message: string }>;
  createdAt: string;
};

export type ImportSummaryView = {
  entity: string;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  status: string;
  errors: Array<{ row?: number; message: string }>;
};

const STATUS_STYLE: Record<string, string> = {
  completed: "bg-success/15 text-success",
  partial: "bg-warning/15 text-warning",
  failed: "bg-destructive/10 text-destructive",
};

export function DataTransferManager({
  entities,
  jobs,
  canExport,
  canImport,
}: {
  entities: TransferEntityOption[];
  jobs: TransferJobRow[];
  canExport: boolean;
  canImport: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState("");
  const [importEntity, setImportEntity] = useState<string>("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<ImportSummaryView | null>(null);

  async function downloadExport(entity: string, format: "csv" | "json") {
    setError("");
    setExporting(`${entity}:${format}`);
    try {
      const res = await fetch(
        `/api/manage/data/export?entity=${encodeURIComponent(entity)}&format=${format}`,
        {
          credentials: "same-origin",
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Export failed");
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? `desknaija-${entity}.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting("");
    }
  }

  async function submitImport(file: File) {
    if (!importEntity) {
      setError("Choose what to import first.");
      return;
    }
    setError("");
    setSummary(null);
    setImporting(true);
    try {
      const form = new FormData();
      form.set("entity", importEntity);
      form.set("file", file);
      const res = await fetch("/api/manage/data/import", {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok && !body.status) {
        throw new Error(body.error ?? "Import failed");
      }
      setSummary(body as ImportSummaryView);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Import / Export"
        subtitle="Download workspace data as CSV or JSON, and bulk-import customers, tickets and knowledge base articles."
        icon={<Database className="h-5 w-5" />}
      />

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {entities.map((item) => (
          <Card key={item.entity} className="flex flex-col">
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileXls className="h-4 w-4 text-primary" />
                    {item.plural}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {item.description}
                  </CardDescription>
                </div>
                <Badge variant="secondary">{item.count.toLocaleString()}</Badge>
              </div>
            </CardHeader>
            <CardContent className="mt-auto space-y-4">
              {item.canExport && canExport && (
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Export
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(exporting)}
                      onClick={() => downloadExport(item.entity, "csv")}
                    >
                      {exporting === `${item.entity}:csv` ? (
                        <CircleNotch className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <DownloadSimple className="mr-1.5 h-4 w-4" />
                      )}
                      CSV
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(exporting)}
                      onClick={() => downloadExport(item.entity, "json")}
                    >
                      {exporting === `${item.entity}:json` ? (
                        <CircleNotch className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <FileCode className="mr-1.5 h-4 w-4" />
                      )}
                      JSON
                    </Button>
                  </div>
                </div>
              )}
              {item.canImport && canImport && (
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Import
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setImportEntity(item.entity);
                        fileRef.current?.click();
                      }}
                      disabled={importing}
                    >
                      {importing && importEntity === item.entity ? (
                        <CircleNotch className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <UploadSimple className="mr-1.5 h-4 w-4" />
                      )}
                      Upload CSV
                    </Button>
                    <a
                      href={`/api/manage/data/template?entity=${encodeURIComponent(item.entity)}`}
                      className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                    >
                      Download template
                    </a>
                  </div>
                </div>
              )}
              {!item.canExport && !item.canImport && (
                <p className="text-xs text-muted-foreground">
                  You do not have permission to transfer this data.
                </p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void submitImport(file);
        }}
      />

      {summary && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              {summary.status === "failed" ? (
                <Warning className="h-4 w-4 text-destructive" />
              ) : (
                <CheckCircle className="h-4 w-4 text-success" />
              )}
              Import {summary.status}
            </CardTitle>
            <CardDescription>
              {summary.total} row{summary.total === 1 ? "" : "s"} processed:{" "}
              {summary.created} created, {summary.updated} updated,{""}
              {summary.skipped} skipped.
            </CardDescription>
          </CardHeader>
          {summary.errors.length > 0 && (
            <CardContent>
              <div className="max-h-64 overflow-y-auto rounded-md border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">Issue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {summary.errors.map((err, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 text-muted-foreground">
                          {err.row ?? "-"}
                        </td>
                        <td className="px-3 py-1.5">{err.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ClockCounterClockwise className="h-4 w-4" />
            Transfer history
          </CardTitle>
          <CardDescription>
            Recent exports and imports for this workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {jobs.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">
              No transfers yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-y bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">When</th>
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="px-4 py-2 font-medium">Entity</th>
                    <th className="px-4 py-2 font-medium">File</th>
                    <th className="px-4 py-2 font-medium">Rows</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td
                        suppressHydrationWarning
                        className="whitespace-nowrap px-4 py-2 text-muted-foreground"
                      >
                        {formatRelative(job.createdAt)}
                      </td>
                      <td className="px-4 py-2 capitalize">{job.kind}</td>
                      <td className="px-4 py-2">
                        {job.entity.replace(/_/g, "")}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-2 text-muted-foreground">
                        {job.filename ?? "-"}
                      </td>
                      <td className="px-4 py-2">
                        {job.kind === "import"
                          ? `${job.totalRows} (${job.createdRows} new, ${job.updatedRows} updated, ${job.skippedRows} skipped)`
                          : `${job.totalRows} ${job.format.toUpperCase()}`}
                      </td>
                      <td className="px-4 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                            STATUS_STYLE[job.status] ??
                            "bg-muted text-muted-foreground"
                          }`}
                        >
                          {job.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
