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
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  Plus,
  Trash,
  CircleNotch,
  BookOpen,
  Eye,
  Pencil,
  FloppyDisk,
  Globe,
  FileText,
  MagnifyingGlass,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

type Article = {
  id: string;
  title: string;
  slug: string;
  body: string;
  category: string | null;
  categoryId: string | null;
  published: boolean;
  viewCount: number;
  updatedAt: string;
};
export type KbCategory = { id: string; name: string };

function ArticleForm({
  initial,
  categories,
  onSaved,
  onCancel,
}: {
  initial?: Article;
  categories: KbCategory[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    title: initial?.title ?? "",
    categoryId: initial?.categoryId ?? "",
    body: initial?.body ?? "",
    published: initial?.published ?? false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      // Dual-write: categoryId is authoritative; `category` keeps the portal's
      // legacy free-text grouping working.
      const name = categories.find((c) => c.id === form.categoryId)?.name ?? "";
      const payload = { ...form, category: name || null };
      if (!payload.categoryId) payload.category = initial?.category ?? null;
      if (initial)
        await api(`/api/manage/kb-articles/${initial.id}`, {
          method: "PATCH",
          body: payload,
        });
      else
        await api("/api/manage/kb-articles", { method: "POST", body: payload });
      onSaved();
    } catch (e: any) {
      setError(e.message ?? "Could not save article");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
        <div className="space-y-1.5">
          <Label>Title</Label>
          <Input
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="e.g. How to reset your password"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label>Category</Label>
          <Select
            value={form.categoryId}
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            className="h-10"
          >
            <option value="">No category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          {categories.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No categories yet - create them below.
            </p>
          )}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Article body</Label>
        <textarea
          value={form.body}
          onChange={(e) => setForm({ ...form, body: e.target.value })}
          rows={12}
          placeholder={
            "Write clear steps. Blank lines separate paragraphs.\n\n1. First step\n2. Second step"
          }
          className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm leading-relaxed"
          required
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.published}
          onChange={(e) => setForm({ ...form, published: e.target.checked })}
          className="h-4 w-4 accent-primary"
        />
        Published - visible to customers in the help centre
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="brand" disabled={busy}>
          {busy ? (
            <CircleNotch className="h-4 w-4 animate-spin" />
          ) : (
            <FloppyDisk className="h-4 w-4" />
          )}{" "}
          Save article
        </Button>
      </div>
    </form>
  );
}

export function KbManager({
  articles,
  categories,
  canManage,
}: {
  articles: Article[];
  categories: KbCategory[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"none" | "new" | string>("none");
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [showCats, setShowCats] = useState(false);
  const [newCat, setNewCat] = useState("");

  const nameOf = (id: string | null) =>
    categories.find((c) => c.id === id)?.name ?? null;
  const filtered = articles.filter((a) => {
    if (category !== "all" && (a.categoryId ?? "") !== category) return false;
    if (
      query.trim() &&
      !`${a.title} ${a.body}`.toLowerCase().includes(query.toLowerCase())
    )
      return false;
    return true;
  });

  async function addCategory() {
    if (!newCat.trim()) return;
    setBusy("cat-new");
    try {
      await api("/api/manage/kb-categories", {
        method: "POST",
        body: { name: newCat.trim() },
      });
      setNewCat("");
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function removeCategory(id: string) {
    if (
      !confirm(
        "Delete this category? Articles keep their text but lose the category link.",
      )
    )
      return;
    setBusy("cat-" + id);
    try {
      await api(`/api/manage/kb-categories/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function togglePublish(a: Article) {
    setBusy(a.id);
    try {
      await api(`/api/manage/kb-articles/${a.id}`, {
        method: "PATCH",
        body: { published: !a.published },
      });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this article? This cannot be undone.")) return;
    setBusy(id);
    try {
      await api(`/api/manage/kb-articles/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Base"
        subtitle="Help articles customers can browse and search in the portal."
        icon={<BookOpen className="h-5 w-5" />}
        action={
          mode !== "new" ? (
            <Button variant="brand" onClick={() => setMode("new")}>
              <Plus className="h-4 w-4" /> New article
            </Button>
          ) : undefined
        }
      />

      {mode === "new" && (
        <Card className="border-primary/30">
          <CardHeader>
            <CardTitle className="text-base">New article</CardTitle>
          </CardHeader>
          <CardContent>
            <ArticleForm
              categories={categories}
              onSaved={() => {
                setMode("none");
                router.refresh();
              }}
              onCancel={() => setMode("none")}
            />
          </CardContent>
        </Card>
      )}

      {canManage && (
        <Card>
          <CardContent className="p-4">
            <button
              onClick={() => setShowCats((s) => !s)}
              className="flex w-full items-center justify-between text-sm font-medium"
            >
              <span>Categories ({categories.length})</span>
              <span className="text-xs text-muted-foreground">
                {showCats ? "Hide" : "Manage"}
              </span>
            </button>
            {showCats && (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {categories.map((c) => (
                    <span
                      key={c.id}
                      className="inline-flex items-center gap-1.5 rounded border px-3 py-1 text-xs"
                    >
                      {c.name}
                      <button
                        onClick={() => removeCategory(c.id)}
                        disabled={busy === "cat-" + c.id}
                        className="text-muted-foreground hover:text-destructive"
                        title="Delete category"
                      >
                        <Trash className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  {categories.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No categories yet.
                    </p>
                  )}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addCategory();
                  }}
                  className="flex max-w-sm gap-2"
                >
                  <Input
                    value={newCat}
                    onChange={(e) => setNewCat(e.target.value)}
                    placeholder="New category name"
                    className="h-9"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    disabled={busy === "cat-new" || !newCat.trim()}
                  >
                    {busy === "cat-new" ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}{" "}
                    Add
                  </Button>
                </form>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <MagnifyingGlass className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search articles…"
            className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm"
          />
        </div>
        <button
          onClick={() => setCategory("all")}
          className={cn(
            "rounded-full px-3 py-1 text-xs font-medium",
            category === "all"
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground hover:bg-muted",
          )}
        >
          All ({articles.length})
        </button>
        {categories.map((c) => {
          const n = articles.filter((a) => a.categoryId === c.id).length;
          return (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium",
                category === c.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted",
              )}
            >
              {c.name} ({n})
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 p-14 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
              <BookOpen className="h-6 w-6 text-muted-foreground/70" />
            </div>
            <p className="font-medium">
              {articles.length === 0
                ? "No articles yet"
                : "No articles match your filter"}
            </p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {articles.length === 0
                ? "Write your first help article - it will appear in the customer portal once published."
                : "Try a different search or category."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {filtered.map((a) => (
            <Card key={a.id}>
              <CardContent className="p-5">
                {mode === a.id ? (
                  <ArticleForm
                    initial={a}
                    categories={categories}
                    onSaved={() => {
                      setMode("none");
                      router.refresh();
                    }}
                    onCancel={() => setMode("none")}
                  />
                ) : (
                  <>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      {(nameOf(a.categoryId) ?? a.category) && (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {nameOf(a.categoryId) ?? a.category}
                        </span>
                      )}
                      <button
                        onClick={() => togglePublish(a)}
                        disabled={busy === a.id}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition",
                          a.published
                            ? "bg-success/15 text-success hover:bg-success/25"
                            : "bg-warning/15 text-warning hover:bg-warning/25",
                        )}
                        title="Click to toggle"
                      >
                        {a.published ? (
                          <Globe className="h-3 w-3" />
                        ) : (
                          <FileText className="h-3 w-3" />
                        )}{" "}
                        {a.published ? "Published" : "Draft"}
                      </button>
                    </div>
                    <h3 className="font-semibold">{a.title}</h3>
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground">
                      {a.body}
                    </p>
                    <div className="mt-3 flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Eye className="h-3 w-3" /> {a.viewCount} views
                      </span>
                      <span suppressHydrationWarning>
                        Updated {formatRelative(a.updatedAt)}
                      </span>
                      <div className="ml-auto flex items-center gap-1">
                        {a.published && (
                          <a
                            href={`/portal/kb/${a.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-md p-1.5 hover:bg-muted hover:text-foreground"
                            title="Preview in portal"
                          >
                            <Globe className="h-3.5 w-3.5" />
                          </a>
                        )}
                        <button
                          onClick={() => setMode(a.id)}
                          className="rounded-md p-1.5 hover:bg-muted hover:text-foreground"
                          title="Edit"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => remove(a.id)}
                          disabled={busy === a.id}
                          className="rounded-md p-1.5 hover:bg-destructive/10 hover:text-destructive"
                          title="Delete"
                        >
                          <Trash className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
