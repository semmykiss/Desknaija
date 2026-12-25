/**
 * Knowledge-base suggestions for live chat agents.
 *
 * Pure keyword overlap scoring over published KB articles - no external model,
 * no SDK. The agent's in-progress draft is matched against article titles/bodies
 * and the top suggestions are surfaced (never auto-sent).
 */

export type CopilotArticle = {
  id: string;
  title: string;
  slug: string;
  body: string;
};

export type CopilotSuggestion = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  score: number;
};

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "but",
  "is",
  "are",
  "was",
  "were",
  "be",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "at",
  "by",
  "from",
  "it",
  "this",
  "that",
  "i",
  "you",
  "we",
  "my",
  "your",
  "our",
  "how",
  "do",
  "can",
  "could",
  "would",
  "please",
  "help",
  "me",
  "what",
  "when",
  "where",
  "not",
]);

/** Extract meaningful lowercase terms from a text (deduped). */
export function extractTerms(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  );
}

/**
 * Score one article against query terms: title matches weigh 3x, body 1x.
 * Returns 0 when there is no overlap.
 */
export function scoreArticle(article: CopilotArticle, terms: string[]): number {
  if (terms.length === 0) return 0;
  const title = article.title.toLowerCase();
  const body = article.body.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (title.includes(term)) score += 3;
    if (body.includes(term)) score += 1;
  }
  return score;
}

/** Build a short excerpt around the first matching term. */
export function buildExcerpt(body: string, terms: string[], max = 180): string {
  const lower = body.toLowerCase();
  let idx = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found >= 0) {
      idx = found;
      break;
    }
  }
  const start = idx < 0 ? 0 : Math.max(0, idx - 40);
  const slice = body
    .slice(start, start + max)
    .replace(/\s+/g, " ")
    .trim();
  return `${start > 0 ? "…" : ""}${slice}${start + max < body.length ? "…" : ""}`;
}

/** Return the top N suggestions for an in-progress agent draft. */
export function suggestArticles(
  draft: string,
  articles: CopilotArticle[],
  limit = 3,
): CopilotSuggestion[] {
  const terms = extractTerms(draft);
  if (terms.length === 0) return [];
  return articles
    .map((article) => {
      const score = scoreArticle(article, terms);
      return {
        id: article.id,
        title: article.title,
        slug: article.slug,
        excerpt: buildExcerpt(article.body, terms),
        score,
      };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
