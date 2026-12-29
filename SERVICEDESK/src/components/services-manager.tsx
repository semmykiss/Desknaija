"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  Lifebuoy,
  Plus,
  CircleNotch,
  Power,
  Pencil,
  X,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

export type ServiceRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  departmentId: string | null;
  isActive: boolean;
  position: number;
};

type Department = { id: string; name: string };

export function ServicesManager({
  services,
  departments,
}: {
  services: ServiceRow[];
  departments: Department[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState({
    name: "",
    description: "",
    departmentId: "",
    position: 0,
  });
  const [form, setForm] = useState({
    name: "",
    description: "",
    departmentId: "",
    position: 0,
  });

  const deptName = (id: string | null) =>
    id
      ? (departments.find((d) => d.id === id)?.name ?? "Department")
      : "Tenant-wide";

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service catalogue"
        subtitle="Services customers can pick from in the portal. Each request filed against a service is tagged with it so the right team can pick it up. Deactivate to hide a service without breaking old tickets."
        icon={<Lifebuoy className="h-5 w-5" />}
      />

      {error && (
        <div
          className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          role="alert"
        >
          {error}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {services.length === 0 && (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                No services yet. Create your first one.
              </CardContent>
            </Card>
          )}
          {services.map((s) => {
            const isEditing = editing === s.id;
            return (
              <Card key={s.id} className={cn(!s.isActive && "opacity-70")}>
                <CardContent className="space-y-3 p-5">
                  {isEditing ? (
                    <div className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Input
                          value={edit.name}
                          onChange={(e) =>
                            setEdit({ ...edit, name: e.target.value })
                          }
                          aria-label="Service name"
                        />
                        <Select
                          value={edit.departmentId}
                          onChange={(e) =>
                            setEdit({ ...edit, departmentId: e.target.value })
                          }
                          className="h-10"
                        >
                          <option value="">Tenant-wide</option>
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <Input
                        value={edit.description}
                        onChange={(e) =>
                          setEdit({ ...edit, description: e.target.value })
                        }
                        placeholder="Description"
                        aria-label="Service description"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={busy === s.id}
                          onClick={() =>
                            run(s.id, async () => {
                              await api(`/api/manage/services/${s.id}`, {
                                method: "PATCH",
                                body: {
                                  name: edit.name,
                                  description: edit.description || null,
                                  departmentId: edit.departmentId || null,
                                  position: edit.position,
                                },
                              });
                              setEditing(null);
                            })
                          }
                        >
                          {busy === s.id && (
                            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                          )}{" "}
                          Save
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditing(null)}
                        >
                          <X className="h-3.5 w-3.5" /> Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="flex items-center gap-2 font-medium">
                          {s.name}
                          <span className="font-mono text-xs font-normal text-muted-foreground">
                            {s.slug}
                          </span>
                          {!s.isActive && (
                            <Badge variant="secondary">Inactive</Badge>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {s.description || "No description"} ·{" "}
                          {deptName(s.departmentId)}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(s.id);
                            setEdit({
                              name: s.name,
                              description: s.description ?? "",
                              departmentId: s.departmentId ?? "",
                              position: s.position,
                            });
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === s.id + ":active"}
                          onClick={() =>
                            run(s.id + ":active", () =>
                              api(`/api/manage/services/${s.id}`, {
                                method: "PATCH",
                                body: { isActive: !s.isActive },
                              }),
                            )
                          }
                        >
                          <Power className="h-3.5 w-3.5" />{" "}
                          {s.isActive ? "Deactivate" : "Reactivate"}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" /> New service
            </CardTitle>
            <CardDescription>
              Shown in the portal catalogue; requests can be filed against it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                run("create-service", async () => {
                  await api("/api/manage/services", {
                    method: "POST",
                    body: {
                      name: form.name,
                      description: form.description || null,
                      departmentId: form.departmentId || null,
                      position: form.position,
                    },
                  });
                  setForm({
                    name: "",
                    description: "",
                    departmentId: "",
                    position: 0,
                  });
                });
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="svc-name">Name</Label>
                <Input
                  id="svc-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Refunds & billing"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="svc-desc">Description</Label>
                <Input
                  id="svc-desc"
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="What this service covers"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Scope</Label>
                <Select
                  value={form.departmentId}
                  onChange={(e) =>
                    setForm({ ...form, departmentId: e.target.value })
                  }
                  className="h-10"
                >
                  <option value="">Tenant-wide</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="submit"
                className="w-full"
                disabled={busy === "create-service"}
              >
                {busy === "create-service" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <Lifebuoy className="h-4 w-4" />
                )}{" "}
                Create service
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
