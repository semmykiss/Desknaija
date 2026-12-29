import { describe, expect, it } from "vitest";
import {
  ACCESS_MODULES,
  MODULE_PRESETS,
  deriveModuleSelectionFromPermissions,
  normalizeModuleSelection,
  permissionsForModule,
  permissionsForSelection,
} from "@/lib/authz/modules";
import { isPermissionCode } from "@/lib/authz/permissions";

describe("job-description module access", () => {
  it("every module and preset references known permission codes and keys", () => {
    const keys = new Set<string>();
    for (const mod of ACCESS_MODULES) {
      expect(keys.has(mod.key)).toBe(false);
      keys.add(mod.key);
      for (const code of [...mod.view, ...(mod.manage ?? [])]) {
        expect(isPermissionCode(code), `${mod.key}: ${code}`).toBe(true);
      }
    }
    const presetKeys = new Set<string>();
    for (const preset of MODULE_PRESETS) {
      expect(presetKeys.has(preset.key)).toBe(false);
      presetKeys.add(preset.key);
      for (const selection of preset.modules) {
        const mod = ACCESS_MODULES.find((m) => m.key === selection.key);
        expect(mod, `${preset.key}: ${selection.key}`).toBeTruthy();
        if (selection.level === "manage") {
          expect(mod?.manage?.length ?? 0).toBeGreaterThan(0);
        }
      }
    }
  });

  it("view grants read permissions while manage includes view plus actions", () => {
    const tickets = ACCESS_MODULES.find((m) => m.key === "tickets")!;
    expect(permissionsForModule(tickets, "view")).toEqual(["ticket.view"]);
    const manage = permissionsForModule(tickets, "manage");
    expect(manage).toContain("ticket.view");
    expect(manage).toContain("ticket.reply");
    expect(manage).toContain("ticket.close");
  });

  it("normalizes selections, rejects unknown/duplicate/unsupported manage", () => {
    expect(
      normalizeModuleSelection([
        { key: "tickets", level: "manage" },
        { key: "analytics", level: "view" },
      ]),
    ).toEqual({
      ok: true,
      value: [
        { key: "tickets", level: "manage" },
        { key: "analytics", level: "view" },
      ],
    });
    expect(normalizeModuleSelection("nope").ok).toBe(false);
    expect(
      normalizeModuleSelection([{ key: "tickets", level: "admin" }]).ok,
    ).toBe(false);
    expect(
      normalizeModuleSelection([{ key: "missing.module", level: "view" }]).ok,
    ).toBe(false);
    expect(
      normalizeModuleSelection([
        { key: "tickets", level: "view" },
        { key: "tickets", level: "manage" },
      ]).ok,
    ).toBe(false);
    expect(
      normalizeModuleSelection([{ key: "analytics", level: "manage" }]).ok,
    ).toBe(false);
  });

  it("derives visible modules from role permissions without inventing manage", () => {
    const modules = deriveModuleSelectionFromPermissions([
      "ticket.view",
      "customer.view",
      "report.view",
      "report.executive",
      "platform.operate",
    ]);
    expect(modules).toEqual(
      expect.arrayContaining([
        { key: "tickets", level: "view" },
        { key: "customers", level: "view" },
        { key: "analytics", level: "view" },
      ]),
    );
    expect(modules.find((m) => m.key === "tickets")?.level).toBe("view");
  });

  it("grants the Executive Report through the Reports & Analytics module", () => {
    const analytics = ACCESS_MODULES.find((m) => m.key === "analytics")!;
    expect(analytics.view).toContain("report.view");
    expect(analytics.view).toContain("report.executive");
    const perms = permissionsForSelection([{ key: "analytics", level: "view" }]);
    expect(perms).toEqual(
      expect.arrayContaining(["report.view", "report.executive"]),
    );
  });

  it("expands a selection into a deduplicated permission set", () => {
    const perms = permissionsForSelection([
      { key: "tickets", level: "view" },
      { key: "live_chat", level: "manage" },
    ]);
    expect(perms).toContain("ticket.view");
    expect(perms).toContain("chat.view");
    expect(perms).toContain("chat.reply");
    expect(perms).toContain("chat.manage");
    expect(perms).not.toContain("ticket.reply");
  });
});
