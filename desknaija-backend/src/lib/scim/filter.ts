/**
 * SCIM 2.0 filter parser/evaluator (pure).
 *
 * Supports the RFC 7644 filter subset identity providers use in practice:
 * comparisons (`eq`, `ne`, `co`, `sw`, `ew`, `gt`, `ge`, `lt`, `le`, `pr`),
 * boolean `and` / `or` / `not`, and parentheses. Attribute names are
 * case-insensitive; string comparison is case-insensitive (SCIM's default for
 * non-caseExact attributes).
 */

export class ScimFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScimFilterError";
  }
}

export type ScimFilterOperator =
  "eq" | "ne" | "co" | "sw" | "ew" | "gt" | "ge" | "lt" | "le" | "pr";

export type ScimFilterValue = string | number | boolean | null;

export type ScimFilterNode =
  | { type: "and"; left: ScimFilterNode; right: ScimFilterNode }
  | { type: "or"; left: ScimFilterNode; right: ScimFilterNode }
  | { type: "not"; expr: ScimFilterNode }
  | {
      type: "compare";
      attribute: string;
      operator: ScimFilterOperator;
      value: ScimFilterValue;
    };

type Token =
  | { kind: "ident"; value: string }
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "bool"; value: boolean }
  | { kind: "null"; value: null }
  | { kind: "lparen" }
  | { kind: "rparen" };

const OPERATORS = new Set<ScimFilterOperator>([
  "eq",
  "ne",
  "co",
  "sw",
  "ew",
  "gt",
  "ge",
  "lt",
  "le",
  "pr",
]);

function tokenize(raw: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i++;
      continue;
    }
    if (ch === '"') {
      i++;
      let value = "";
      let closed = false;
      while (i < raw.length) {
        const c = raw[i];
        if (c === "\\") {
          const next = raw[i + 1];
          if (next === undefined)
            throw new ScimFilterError("Unterminated escape in string");
          if (next === "n") value += "\n";
          else if (next === "t") value += "\t";
          else value += next;
          i += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          i++;
          break;
        }
        value += c;
        i++;
      }
      if (!closed) throw new ScimFilterError("Unterminated string literal");
      tokens.push({ kind: "string", value });
      continue;
    }
    const rest = raw.slice(i);
    const numberMatch = /^-?\d+(?:\.\d+)?/.exec(rest);
    if (numberMatch) {
      tokens.push({ kind: "number", value: Number(numberMatch[0]) });
      i += numberMatch[0].length;
      continue;
    }
    const identMatch = /^[A-Za-z_][A-Za-z0-9_.:$@-]*/.exec(rest);
    if (identMatch) {
      let word = identMatch[0];
      let consumed = word.length;
      // Value-path filter suffix, e.g. emails[type eq "work"].value
      while (raw[i + consumed] === "[") {
        let j = i + consumed + 1;
        let inQuotes = false;
        while (j < raw.length) {
          const c = raw[j];
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (c === '"') inQuotes = !inQuotes;
          else if (c === "]" && !inQuotes) break;
          j++;
        }
        if (j >= raw.length)
          throw new ScimFilterError("Unterminated value filter");
        word += raw.slice(i + consumed, j + 1);
        consumed = j + 1 - i;
        const suffix = /^[A-Za-z0-9_.$]*/.exec(raw.slice(i + consumed));
        if (suffix && suffix[0]) {
          word += suffix[0];
          consumed += suffix[0].length;
        }
      }
      const lower = word.toLowerCase();
      if (lower === "true" || lower === "false")
        tokens.push({ kind: "bool", value: lower === "true" });
      else if (lower === "null") tokens.push({ kind: "null", value: null });
      else tokens.push({ kind: "ident", value: word });
      i += consumed;
      continue;
    }
    throw new ScimFilterError(`Unexpected character '${ch}' at position ${i}`);
  }
  return tokens;
}

/** Normalize attribute paths: strip schema URN prefix and value-path filters. */
export function normalizeScimAttribute(attr: string): string {
  let a = attr.trim().replace(/\[[^\]]*\]/g, "");
  const parts = a.split(":");
  if (parts.length > 1) a = parts[parts.length - 1];
  return a.toLowerCase();
}

class Parser {
  private pos = 0;
  constructor(private tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token {
    const t = this.tokens[this.pos++];
    if (!t) throw new ScimFilterError("Unexpected end of filter");
    return t;
  }

  private isKeyword(t: Token | undefined, keyword: string): boolean {
    return t?.kind === "ident" && t.value.toLowerCase() === keyword;
  }

  parse(): ScimFilterNode {
    if (!this.tokens.length) throw new ScimFilterError("Filter is empty");
    const node = this.parseOr();
    if (this.pos < this.tokens.length)
      throw new ScimFilterError("Unexpected token in filter");
    return node;
  }

  private parseOr(): ScimFilterNode {
    let left = this.parseAnd();
    while (this.isKeyword(this.peek(), "or")) {
      this.next();
      const right = this.parseAnd();
      left = { type: "or", left, right };
    }
    return left;
  }

  private parseAnd(): ScimFilterNode {
    let left = this.parseNot();
    while (this.isKeyword(this.peek(), "and")) {
      this.next();
      const right = this.parseNot();
      left = { type: "and", left, right };
    }
    return left;
  }

  private parseNot(): ScimFilterNode {
    if (this.isKeyword(this.peek(), "not")) {
      this.next();
      return { type: "not", expr: this.parseNot() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ScimFilterNode {
    const t = this.peek();
    if (!t) throw new ScimFilterError("Unexpected end of filter");
    if (t.kind === "lparen") {
      this.next();
      const expr = this.parseOr();
      const close = this.next();
      if (close.kind !== "rparen") throw new ScimFilterError("Expected ')'");
      return expr;
    }
    if (t.kind !== "ident")
      throw new ScimFilterError("Expected an attribute name");
    const attrToken = this.next();
    if (attrToken.kind !== "ident")
      throw new ScimFilterError("Expected an attribute name");
    const attribute = normalizeScimAttribute(attrToken.value);
    if (!attribute) throw new ScimFilterError("Expected an attribute name");
    const opToken = this.next();
    if (
      opToken.kind !== "ident" ||
      !OPERATORS.has(opToken.value.toLowerCase() as ScimFilterOperator)
    ) {
      throw new ScimFilterError(`Unsupported filter operator`);
    }
    const operator = opToken.value.toLowerCase() as ScimFilterOperator;
    if (operator === "pr") {
      return { type: "compare", attribute, operator, value: null };
    }
    const valueToken = this.next();
    if (
      valueToken.kind === "string" ||
      valueToken.kind === "number" ||
      valueToken.kind === "bool" ||
      valueToken.kind === "null"
    ) {
      return { type: "compare", attribute, operator, value: valueToken.value };
    }
    throw new ScimFilterError("Expected a filter value");
  }
}

export function parseScimFilter(raw: string): ScimFilterNode {
  return new Parser(tokenize(raw)).parse();
}

function compareValues(
  actual: unknown,
  operator: ScimFilterOperator,
  expected: ScimFilterValue,
): boolean {
  if (operator === "pr")
    return actual !== null && actual !== undefined && actual !== "";
  if (actual === null || actual === undefined) return operator === "ne";
  if (Array.isArray(actual)) {
    if (operator === "ne")
      return actual.every((v) => compareValues(v, operator, expected));
    return actual.some((v) => compareValues(v, operator, expected));
  }
  if (typeof actual === "boolean" || typeof expected === "boolean") {
    const a =
      typeof actual === "string"
        ? actual.toLowerCase() === "true"
        : Boolean(actual);
    const b =
      typeof expected === "string"
        ? expected.toLowerCase() === "true"
        : Boolean(expected);
    if (operator === "eq") return a === b;
    if (operator === "ne") return a !== b;
    return false;
  }
  if (typeof actual === "number" || typeof expected === "number") {
    const a = Number(actual);
    const b = Number(expected);
    if (Number.isNaN(a) || Number.isNaN(b)) return operator === "ne";
    switch (operator) {
      case "eq":
        return a === b;
      case "ne":
        return a !== b;
      case "gt":
        return a > b;
      case "ge":
        return a >= b;
      case "lt":
        return a < b;
      case "le":
        return a <= b;
      default:
        return false;
    }
  }
  const a = String(actual).toLowerCase();
  const b = String(expected ?? "").toLowerCase();
  switch (operator) {
    case "eq":
      return a === b;
    case "ne":
      return a !== b;
    case "co":
      return a.includes(b);
    case "sw":
      return a.startsWith(b);
    case "ew":
      return a.endsWith(b);
    case "gt":
      return a > b;
    case "ge":
      return a >= b;
    case "lt":
      return a < b;
    case "le":
      return a <= b;
    default:
      return false;
  }
}

/** Collect every attribute referenced by a parsed filter (normalized). */
export function scimFilterAttributes(node: ScimFilterNode): string[] {
  const out = new Set<string>();
  const walk = (n: ScimFilterNode) => {
    if (n.type === "compare") out.add(n.attribute);
    else if (n.type === "not") walk(n.expr);
    else {
      walk(n.left);
      walk(n.right);
    }
  };
  walk(node);
  return [...out];
}

export function evaluateScimFilter(
  node: ScimFilterNode,
  resolve: (attribute: string) => unknown,
): boolean {
  switch (node.type) {
    case "and":
      return (
        evaluateScimFilter(node.left, resolve) &&
        evaluateScimFilter(node.right, resolve)
      );
    case "or":
      return (
        evaluateScimFilter(node.left, resolve) ||
        evaluateScimFilter(node.right, resolve)
      );
    case "not":
      return !evaluateScimFilter(node.expr, resolve);
    case "compare":
      return compareValues(resolve(node.attribute), node.operator, node.value);
  }
}

/**
 * Parse and validate a filter against an allowed attribute list, returning a
 * predicate. Throws ScimFilterError on syntax errors or unknown attributes.
 */
export function compileScimFilter(
  raw: string | null | undefined,
  allowedAttributes: string[],
): ((resolve: (attribute: string) => unknown) => boolean) | null {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const ast = parseScimFilter(raw);
  const allowed = new Set(allowedAttributes.map(normalizeScimAttribute));
  for (const attr of scimFilterAttributes(ast)) {
    if (!allowed.has(attr))
      throw new ScimFilterError(`Unsupported filter attribute: ${attr}`);
  }
  return (resolve) => evaluateScimFilter(ast, resolve);
}
