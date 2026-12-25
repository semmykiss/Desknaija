/**
 * Phase 2f - SCIM 2.0 unit tests (pure modules).
 */
import { describe, expect, it } from "vitest";
import {
  generateScimToken,
  hashScimTokenSecret,
  parseScimToken,
  verifyScimTokenSecret,
} from "@/lib/scim/token";
import {
  compileScimFilter,
  evaluateScimFilter,
  parseScimFilter,
  ScimFilterError,
  scimFilterAttributes,
} from "@/lib/scim/filter";
import {
  applyGroupPatch,
  applyUserPatch,
  parseScimGroupInput,
  parseScimPatchRequest,
  parseScimUserInput,
  ScimPatchError,
} from "@/lib/scim/patch";
import {
  parseScimPagination,
  parseScimSort,
  scimErrorBody,
  scimListResponse,
} from "@/lib/scim/protocol";

describe("SCIM token generation and verification", () => {
  it("generates unique dns_<id>_<secret> tokens with matching prefix and hash", () => {
    const a = generateScimToken();
    const b = generateScimToken();
    expect(a.token).toMatch(/^dns_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(a.prefix).toBe(`dns_${a.tokenId}`);
    expect(a.token.startsWith(a.prefix + "_")).toBe(true);
    expect(a.token).not.toBe(b.token);
    expect(a.secretHash).toBe(hashScimTokenSecret(a.tokenId, parseScimToken(a.token)!.secret));
  });

  it("parses only well-formed tokens and rejects malformed input", () => {
    const generated = generateScimToken();
    expect(parseScimToken(generated.token)).toMatchObject({ tokenId: generated.tokenId });
    for (const bad of [null, undefined, "", "not-a-token", "dnk_0123456789abcdef_" + "A".repeat(43), generated.token + "x"]) {
      expect(parseScimToken(bad as string | null | undefined)).toBeNull();
    }
  });

  it("verifies the secret in constant time and rejects tampering", () => {
    const generated = generateScimToken();
    const parsed = parseScimToken(generated.token)!;
    expect(verifyScimTokenSecret(parsed.tokenId, parsed.secret, generated.secretHash)).toBe(true);
    expect(verifyScimTokenSecret(parsed.tokenId, parsed.secret.slice(0, -1) + (parsed.secret.endsWith("A") ? "B" : "A"), generated.secretHash)).toBe(false);
    expect(verifyScimTokenSecret(parsed.tokenId, parsed.secret, "not-a-hash")).toBe(false);
  });
});

describe("SCIM filter parser and evaluator", () => {
  const user = { username: "Ada@Example.test", displayname: "Ada Lovelace", active: true, title: "Engineer", externalid: "ext-1" };
  const resolve = (attr: string) => (user as Record<string, unknown>)[attr];

  it("parses comparisons and reports referenced attributes", () => {
    const ast = parseScimFilter('userName eq "ada@example.test" and active eq true');
    expect(ast.type).toBe("and");
    expect(scimFilterAttributes(ast).sort()).toEqual(["active", "username"]);
    expect(evaluateScimFilter(ast, resolve)).toBe(true);
  });

  it("supports case-insensitive string operators co, sw, ew, ne and pr", () => {
    expect(evaluateScimFilter(parseScimFilter('displayName co "love"'), resolve)).toBe(true);
    expect(evaluateScimFilter(parseScimFilter('displayName sw "ada"'), resolve)).toBe(true);
    expect(evaluateScimFilter(parseScimFilter('displayName ew "lace"'), resolve)).toBe(true);
    expect(evaluateScimFilter(parseScimFilter('title ne "Manager"'), resolve)).toBe(true);
    expect(evaluateScimFilter(parseScimFilter("externalId pr"), resolve)).toBe(true);
    expect(evaluateScimFilter(parseScimFilter('title eq "Engineer"'), resolve)).toBe(true);
  });

  it("supports or, not and parentheses with correct precedence", () => {
    const ast = parseScimFilter('(title eq "Engineer" or title eq "Manager") and not (active eq false)');
    expect(evaluateScimFilter(ast, resolve)).toBe(true);
    const falseAst = parseScimFilter('title eq "Engineer" and (active eq false or title eq "Manager")');
    expect(evaluateScimFilter(falseAst, resolve)).toBe(false);
  });

  it("normalizes schema-qualified and value-filtered attribute names", () => {
    const ast = parseScimFilter('urn:ietf:params:scim:schemas:core:2.0:User:userName eq "ada@example.test"');
    expect(scimFilterAttributes(ast)).toEqual(["username"]);
    const valueFilter = parseScimFilter('emails[type eq "work"].value eq "ada@example.test"');
    expect(scimFilterAttributes(valueFilter)).toEqual(["emails.value"]);
  });

  it("rejects syntax errors and unknown attributes through compileScimFilter", () => {
    expect(() => parseScimFilter('userName eq')).toThrow(ScimFilterError);
    expect(() => parseScimFilter('userName xx "a"')).toThrow(ScimFilterError);
    expect(() => parseScimFilter('userName eq "unterminated')).toThrow(ScimFilterError);
    expect(() => compileScimFilter('password eq "x"', ["username"])).toThrow(ScimFilterError);
    expect(compileScimFilter(null, ["username"])).toBeNull();
    expect(compileScimFilter("userName eq \"ada@example.test\"", ["userName"])!(resolve)).toBe(true);
  });
});

describe("SCIM user PATCH/PUT handling", () => {
  const base = { userName: "ada@example.test", displayName: "Ada Lovelace", title: "Engineer", externalId: "ext-1", active: true };

  it("validates PatchOp request bodies", () => {
    expect(parseScimPatchRequest({ Operations: [{ op: "Replace", path: "active", value: "False" }] })).toHaveLength(1);
    expect(() => parseScimPatchRequest({})).toThrow(ScimPatchError);
    expect(() => parseScimPatchRequest({ Operations: [] })).toThrow(ScimPatchError);
    expect(() => parseScimPatchRequest({ Operations: [{ op: "move", path: "active", value: true }] })).toThrow(ScimPatchError);
    expect(() => parseScimPatchRequest({ Operations: [{ op: "replace", path: "active" }] })).toThrow(ScimPatchError);
  });

  it("applies active, name, title, externalId and email replacements", () => {
    const ops = parseScimPatchRequest({
      Operations: [
        { op: "Replace", path: "active", value: "False" },
        { op: "Replace", path: "name.givenName", value: "Augusta" },
        { op: "Replace", path: "title", value: "Principal Engineer" },
        { op: "Replace", path: "externalId", value: "ext-2" },
        { op: "Replace", path: "emails", value: [{ value: "Augusta@Example.test", primary: true }] },
      ],
    });
    const result = applyUserPatch(base, ops);
    expect(result.state).toEqual({
      userName: "Augusta@Example.test",
      displayName: "Augusta Lovelace",
      title: "Principal Engineer",
      externalId: "ext-2",
      active: false,
    });
    expect(result.changedFields.sort()).toEqual(["active", "displayName", "externalId", "title", "userName"]);
  });

  it("expands path-less replace operations and supports removing optional fields", () => {
    const ops = parseScimPatchRequest({
      Operations: [{ op: "Replace", value: { displayName: "Ada King", title: null } }],
    });
    // pathless title null is rejected because title must be a string; use remove instead
    expect(() => applyUserPatch(base, ops)).toThrow(ScimPatchError);
    const removeOps = parseScimPatchRequest({
      Operations: [
        { op: "Replace", value: { displayName: "Ada King" } },
        { op: "Remove", path: "title" },
        { op: "Remove", path: "externalId" },
      ],
    });
    const result = applyUserPatch(base, removeOps);
    expect(result.state).toMatchObject({ displayName: "Ada King", title: null, externalId: null });
  });

  it("rejects unsupported paths and invalid values", () => {
    expect(() => applyUserPatch(base, [{ op: "replace", path: "password", value: "x" }])).toThrow(ScimPatchError);
    expect(() => applyUserPatch(base, [{ op: "replace", path: "active", value: "maybe" }])).toThrow(ScimPatchError);
    expect(() => applyUserPatch(base, [{ op: "replace", path: "displayName", value: "" }])).toThrow(ScimPatchError);
  });

  it("parses SCIM POST/PUT user bodies with defaults", () => {
    const state = parseScimUserInput({ userName: "grace@example.test", name: { givenName: "Grace", familyName: "Hopper" } });
    expect(state).toEqual({
      userName: "grace@example.test",
      displayName: "Grace Hopper",
      title: null,
      externalId: null,
      active: true,
    });
    expect(() => parseScimUserInput({})).toThrow(ScimPatchError);
    expect(() => parseScimUserInput({ userName: "x@example.test", active: "maybe" })).toThrow(ScimPatchError);
  });
});

describe("SCIM group PATCH/PUT handling", () => {
  const base = { displayName: "Support", externalId: "grp-1", memberIds: ["u1", "u2"] };

  it("adds, removes and replaces group members", () => {
    const add = applyGroupPatch(base, [{ op: "add", path: "members", value: [{ value: "u3" }] }]).state;
    expect(add.memberIds).toEqual(["u1", "u2", "u3"]);

    const removeByValue = applyGroupPatch(add, [{ op: "remove", path: "members", value: [{ value: "u2" }] }]).state;
    expect(removeByValue.memberIds).toEqual(["u1", "u3"]);

    const removeByFilter = applyGroupPatch(add, [{ op: "remove", path: 'members[value eq "u1"]' }]).state;
    expect(removeByFilter.memberIds).toEqual(["u2", "u3"]);

    const replace = applyGroupPatch(add, [{ op: "replace", path: "members", value: [{ value: "u9" }] }]).state;
    expect(replace.memberIds).toEqual(["u9"]);
  });

  it("handles path-less displayName/members updates and externalId removal", () => {
    const result = applyGroupPatch(base, [
      { op: "replace", value: { displayName: "Tier 2", members: [{ value: "u7" }] } },
      { op: "remove", path: "externalId" },
    ]);
    expect(result.state).toEqual({ displayName: "Tier 2", externalId: null, memberIds: ["u7"] });
  });

  it("parses group bodies and rejects unsupported paths", () => {
    expect(parseScimGroupInput({ displayName: "Billing", externalId: "ext", members: [{ value: "u1" }, "u2"] })).toEqual({
      displayName: "Billing",
      externalId: "ext",
      memberIds: ["u1", "u2"],
    });
    expect(() => parseScimGroupInput({ displayName: "" })).toThrow(ScimPatchError);
    expect(() => applyGroupPatch(base, [{ op: "replace", path: "owners", value: [] }])).toThrow(ScimPatchError);
  });
});

describe("SCIM protocol helpers", () => {
  it("parses pagination bounds and caps page size", () => {
    expect(parseScimPagination(new URLSearchParams(""))).toEqual({ startIndex: 1, count: 100 });
    expect(parseScimPagination(new URLSearchParams("startIndex=3&count=9999"))).toEqual({ startIndex: 3, count: 200 });
    expect(parseScimPagination(new URLSearchParams("startIndex=0"))).toBeNull();
    expect(parseScimPagination(new URLSearchParams("count=-1"))).toBeNull();
    expect(parseScimPagination(new URLSearchParams("startIndex=abc"))).toBeNull();
  });

  it("parses sorting against an allow-list", () => {
    expect(parseScimSort(new URLSearchParams("sortBy=userName&sortOrder=descending"), ["userName", "id"])).toEqual({
      sortBy: "userName",
      sortOrder: "descending",
    });
    expect(parseScimSort(new URLSearchParams("sortBy=password"), ["userName"])).toBeNull();
    expect(parseScimSort(new URLSearchParams("sortOrder=sideways"), ["userName"])).toBeNull();
  });

  it("builds SCIM error and list envelopes", () => {
    expect(scimErrorBody(409, "duplicate", "uniqueness")).toMatchObject({
      status: "409",
      detail: "duplicate",
      scimType: "uniqueness",
    });
    const list = scimListResponse([{ id: "1" }], 5, 2);
    expect(list).toMatchObject({ totalResults: 5, startIndex: 2, itemsPerPage: 1, Resources: [{ id: "1" }] });
  });
});
