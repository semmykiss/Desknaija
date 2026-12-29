"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CircleNotch } from "@phosphor-icons/react/ssr";
import {
  TicketSearchPicker,
  type TicketPickerOption,
} from "@/components/ticket-search-picker";
import {
  TASK_CASE_TYPE_OPTIONS,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  toDateInputValue,
  type TaskOptions,
  type TaskView,
} from "@/components/task-types";

export type TaskFormPayload = {
  title: string;
  description: string | null;
  status: string;
  priority: string;
  caseType: string;
  ticketId: string | null;
  customerId: string | null;
  companyId: string | null;
  assigneeId: string | null;
  departmentId: string | null;
  groupId: string | null;
  dueAt: string | null;
  checklist: Array<{ id?: string; text: string; done: boolean }>;
};

export function TaskFormDialog({
  open,
  mode,
  task,
  options,
  defaultTicketId = null,
  defaultCustomerId = null,
  defaultCompanyId = null,
  defaultStatus = null,
  saving,
  serverError,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  mode: "create" | "edit";
  task: TaskView | null;
  options: TaskOptions;
  defaultTicketId?: string | null;
  defaultCustomerId?: string | null;
  defaultCompanyId?: string | null;
  defaultStatus?: string | null;
  saving: boolean;
  serverError: string | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: TaskFormPayload) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [caseType, setCaseType] = useState("general");
  const [priority, setPriority] = useState("medium");
  const [status, setStatus] = useState("open");
  const [ticketId, setTicketId] = useState("");
  const [selectedTicket, setSelectedTicket] = useState<TicketPickerOption | null>(
    null,
  );
  const [customerId, setCustomerId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [checklistText, setChecklistText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (mode === "edit" && task) {
      setTitle(task.title);
      setDescription(task.description ?? "");
      setCaseType(task.caseType || "general");
      setPriority(task.priority);
      setStatus(task.status);
      setTicketId(task.ticketId ?? "");
      const linked = task.ticketId
        ? options.tickets.find((t) => t.id === task.ticketId) ?? {
            id: task.ticketId,
            number: task.ticketNumber,
            subject: task.ticketSubject ?? "Linked ticket",
          }
        : null;
      setSelectedTicket(linked);
      setCustomerId(task.customerId ?? "");
      setCompanyId(task.companyId ?? "");
      setAssigneeId(task.assigneeId ?? "");
      setDepartmentId(task.departmentId ?? "");
      setGroupId(task.groupId ?? "");
      setDueDate(toDateInputValue(task.dueAt));
      setChecklistText(task.checklist.map((i) => i.text).join("\n"));
    } else {
      setTitle("");
      setDescription("");
      setCaseType(
        defaultTicketId ? "ticket" : defaultCustomerId ? "customer" : defaultCompanyId ? "company" : "general",
      );
      setPriority("medium");
      setStatus(defaultStatus ?? "open");
      setTicketId(defaultTicketId ?? "");
      const linked = defaultTicketId
        ? options.tickets.find((t) => t.id === defaultTicketId) ?? null
        : null;
      setSelectedTicket(linked);
      setCustomerId(defaultCustomerId ?? "");
      setCompanyId(defaultCompanyId ?? "");
      setAssigneeId("");
      setDepartmentId("");
      setGroupId("");
      setDueDate("");
      setChecklistText("");
    }
    // Only reset when the dialog opens or switches task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, task?.id]);

  const visibleGroups = useMemo(
    () =>
      options.groups.filter(
        (g) => !departmentId || g.departmentId === departmentId,
      ),
    [options.groups, departmentId],
  );

  const initialTickets = useMemo<TicketPickerOption[]>(
    () =>
      options.tickets.map((t) => ({
        id: t.id,
        number: t.number,
        subject: t.subject,
      })),
    [options.tickets],
  );

  function handleTicketSelect(ticket: TicketPickerOption) {
    setTicketId(ticket.id);
    setSelectedTicket(ticket);
    if (caseType === "general" || caseType === "ticket") setCaseType("ticket");
  }
  function handleTicketClear() {
    setTicketId("");
    setSelectedTicket(null);
  }
  function handleCustomerChange(value: string) {
    setCustomerId(value);
    if (value && (caseType === "general" || caseType === "customer"))
      setCaseType("customer");
  }
  function handleCompanyChange(value: string) {
    setCompanyId(value);
    if (value && (caseType === "general" || caseType === "company"))
      setCaseType("company");
  }
  function handleDepartmentChange(value: string) {
    setDepartmentId(value);
    if (groupId) {
      const g = options.groups.find((x) => x.id === groupId);
      if (g && value && g.departmentId && g.departmentId !== value) setGroupId("");
    }
  }
  function handleGroupChange(value: string) {
    setGroupId(value);
    if (value && !departmentId) {
      const g = options.groups.find((x) => x.id === value);
      if (g?.departmentId) setDepartmentId(g.departmentId);
    }
  }

  function buildChecklist() {
    const existing = task?.checklist ?? [];
    const lines = checklistText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.map((line) => {
      const match = existing.find(
        (item) => item.text.toLowerCase() === line.toLowerCase(),
      );
      return match
        ? { id: match.id, text: line, done: match.done }
        : { text: line, done: false };
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Task title is required.");
      return;
    }
    setError("");
    await onSubmit({
      title: trimmed,
      description: description.trim() || null,
      status,
      priority,
      caseType,
      ticketId: ticketId || null,
      customerId: customerId || null,
      companyId: companyId || null,
      assigneeId: assigneeId || null,
      departmentId: departmentId || null,
      groupId: groupId || null,
      dueAt: dueDate
        ? new Date(`${dueDate}T23:59:00`).toISOString()
        : null,
      checklist: buildChecklist(),
    });
  }

  const shownError = error || serverError;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "New task" : "Edit task"}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "Create a task, optionally link it to a case, and assign it to an agent or department."
              : "Update the task details, assignment, due date or checklist."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {shownError && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {shownError}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="task-title">Title</Label>
            <Input
              id="task-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Follow up on pending refund"
              maxLength={300}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-description">Description</Label>
            <Textarea
              id="task-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What needs to be done and any context the assignee should know."
              rows={3}
              maxLength={10000}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-case-type">Case type</Label>
              <Select
                id="task-case-type"
                value={caseType}
                onChange={(e) => setCaseType(e.target.value)}
              >
                {TASK_CASE_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-priority">Priority</Label>
              <Select
                id="task-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                {TASK_PRIORITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-status">Status</Label>
              <Select
                id="task-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {TASK_STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-muted/20 p-3.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Assignment &amp; schedule
            </p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="task-assignee">Assignee</Label>
                <Select
                  id="task-assignee"
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {options.assignees.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-due">Due date</Label>
                <Input
                  id="task-due"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-department">Department</Label>
                <Select
                  id="task-department"
                  value={departmentId}
                  onChange={(e) => handleDepartmentChange(e.target.value)}
                >
                  <option value="">No department</option>
                  {options.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-group">Team / group</Label>
                <Select
                  id="task-group"
                  value={groupId}
                  onChange={(e) => handleGroupChange(e.target.value)}
                >
                  <option value="">No group</option>
                  {visibleGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-muted/20 p-3.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Linked case (optional)
            </p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="task-ticket-search">Ticket</Label>
                <TicketSearchPicker
                  selected={selectedTicket}
                  initialTickets={initialTickets}
                  onSelect={handleTicketSelect}
                  onClear={handleTicketClear}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-customer">Customer</Label>
                <Select
                  id="task-customer"
                  value={customerId}
                  onChange={(e) => handleCustomerChange(e.target.value)}
                >
                  <option value="">No customer</option>
                  {options.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-company">Company</Label>
                <Select
                  id="task-company"
                  value={companyId}
                  onChange={(e) => handleCompanyChange(e.target.value)}
                >
                  <option value="">No company</option>
                  {options.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="task-checklist">Checklist (optional)</Label>
            <Textarea
              id="task-checklist"
              value={checklistText}
              onChange={(e) => setChecklistText(e.target.value)}
              placeholder={"One step per line\ne.g. Confirm refund details\nSend confirmation email"}
              rows={3}
            />
            <p className="text-[11px] text-muted-foreground">
              One step per line. You can tick items off from the task detail panel.
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={saving}>
              {saving && (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              )}
              {mode === "create" ? "Create task" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
