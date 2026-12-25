/**
 * Keyword matching backing the widget's self-service search. Given a visitor
 * question it finds the most relevant published knowledge-base article(s) and
 * returns a short excerpt, or suggests handing off to a human agent.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { kbArticles } from "@/lib/db/schema";

const STOP = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "is",
  "are",
  "was",
  "were",
  "to",
  "of",
  "in",
  "for",
  "on",
  "my",
  "our",
  "i",
  "we",
  "you",
  "your",
  "can",
  "do",
  "does",
  "how",
  "what",
  "why",
  "when",
  "where",
  "with",
  "have",
  "has",
  "this",
  "that",
  "it",
  "be",
  "me",
  "please",
  "need",
  "help",
]);

export function questionTerms(input: string): string[] {
  const terms = (input ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
  return [...new Set(terms)].slice(0, 12);
}

export function stripMarkdown(text: string): string {
  return (text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`\-]+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function excerptAround(
  body: string,
  terms: string[],
  maxLen = 260,
): string {
  const plain = stripMarkdown(body);
  if (!plain) return "";
  const lower = plain.toLowerCase();
  let idx = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (idx < 0 || i < idx)) idx = i;
  }
  const start = Math.max(0, idx < 0 ? 0 : idx - 60);
  const slice = plain.slice(start, start + maxLen).trim();
  return (
    (start > 0 ? "..." : "") +
    slice +
    (start + maxLen < plain.length ? "..." : "")
  );
}

export type AnswerSource = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
};

export type AnswerBotResult = {
  matched: boolean;
  answer: string | null;
  sources: AnswerSource[];
  suggestHandoff: boolean;
};

export function scoreArticle(
  terms: string[],
  article: { title: string; body: string },
): number {
  const title = article.title.toLowerCase();
  const body = article.body.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (title.includes(term)) score += 3;
    else if (body.includes(term)) score += 1;
  }
  return score;
}

/** Public answer lookup for a workspace. Only published articles are used. */
export async function answerFromKnowledgeBase(
  tenantId: string,
  question: string,
): Promise<AnswerBotResult> {
  const terms = questionTerms(question);
  if (!terms.length) {
    return { matched: false, answer: null, sources: [], suggestHandoff: true };
  }
  const rows = await db
    .select({
      id: kbArticles.id,
      title: kbArticles.title,
      slug: kbArticles.slug,
      body: kbArticles.body,
    })
    .from(kbArticles)
    .where(
      and(eq(kbArticles.tenantId, tenantId), eq(kbArticles.published, true)),
    );
  const scored = rows
    .map((r) => ({ ...r, score: scoreArticle(terms, r) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  if (!scored.length) {
    return { matched: false, answer: null, sources: [], suggestHandoff: true };
  }
  const top = scored[0];
  const sources: AnswerSource[] = scored.map((r) => ({
    id: r.id,
    title: r.title,
    slug: r.slug,
    excerpt: excerptAround(r.body, terms),
  }));
  const answer = `${excerptAround(top.body, terms, 420)}`;
  return {
    matched: true,
    answer,
    sources,
    suggestHandoff: scored[0].score < 3,
  };
}
