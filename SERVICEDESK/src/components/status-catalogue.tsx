"use client";

import { createContext, useContext, useMemo } from "react";

export type StatusOption = {
  id?: string;
  key: string;
  label: string;
  stage: string;
  color: string;
  position?: number;
  isActive?: boolean;
  isDefault?: boolean;
};

const BUILT_IN: StatusOption[] = [
  {
    key: "open",
    label: "Open",
    stage: "open",
    color: "#4C1D95",
    position: 0,
    isActive: true,
  },
  {
    key: "pending",
    label: "Pending",
    stage: "pending",
    color: "#8A5A0A",
    position: 1,
    isActive: true,
  },
  {
    key: "resolved",
    label: "Resolved",
    stage: "resolved",
    color: "#1D6B43",
    position: 2,
    isActive: true,
  },
  {
    key: "closed",
    label: "Closed",
    stage: "closed",
    color: "#635B76",
    position: 3,
    isActive: true,
  },
];

const StatusCatalogueContext = createContext<StatusOption[]>(BUILT_IN);

export function StatusCatalogueProvider({
  statuses,
  children,
}: {
  statuses: StatusOption[];
  children: React.ReactNode;
}) {
  const value = statuses && statuses.length ? statuses : BUILT_IN;
  return (
    <StatusCatalogueContext.Provider value={value}>
      {children}
    </StatusCatalogueContext.Provider>
  );
}

export function useStatusCatalogue(): StatusOption[] {
  return useContext(StatusCatalogueContext);
}

/** Statuses an agent may pick from (active ones, plus the current value's def). */
export function useActiveStatusOptions(): StatusOption[] {
  const statuses = useStatusCatalogue();
  return useMemo(
    () => statuses.filter((s) => s.isActive !== false),
    [statuses],
  );
}

export function findStatus(
  statuses: StatusOption[],
  key: string,
): StatusOption | undefined {
  return statuses.find((s) => s.key === key);
}

export function statusLabelOf(statuses: StatusOption[], key: string): string {
  return (
    findStatus(statuses, key)?.label ??
    key.replace(/[_-]+/g, "").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

export function statusStageOf(statuses: StatusOption[], key: string): string {
  const def = findStatus(statuses, key);
  if (def) return def.stage;
  if (key === "pending" || key === "resolved" || key === "closed") return key;
  return "open";
}

/** Badge variant linked to the workflow stage (colour is applied separately). */
export function statusVariantForStage(
  stage: string,
): "open" | "pending" | "resolved" | "secondary" | "breached" {
  if (stage === "open") return "open";
  if (stage === "pending") return "pending";
  if (stage === "resolved") return "resolved";
  if (stage === "closed") return "secondary";
  return "secondary";
}
