import type Database from "better-sqlite3";

export interface SearchHit {
  docId: string;
  filename: string;
  section: string;
  clientScope: string | null;
  status: "current" | "historical";
  safeToShare: boolean;
  content: string;
  rank: number;
}

const STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "what", "whats", "what's", "how", "why",
  "do", "does", "did", "can", "could", "would", "should", "will", "it", "for", "of", "on",
  "in", "to", "and", "or", "about", "us", "we", "our", "your", "you", "tell", "me",
]);

function toFtsQuery(question: string): string | null {
  const words = question
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  if (words.length === 0) return null;
  // Escape double quotes defensively, then quote each term so FTS5 treats punctuation-free tokens literally.
  return words.map((w) => `"${w.replace(/"/g, '""')}"`).join(" OR ");
}

/**
 * Scoped full-text search: only documents with clientScope === null (general
 * Vantagee-wide material) or clientScope === the session's clientId are ever
 * queried - a different client's material is excluded from the SQL itself,
 * not just ranked lower, so it can never surface on the wrong call.
 */
export function searchDocuments(db: Database.Database, question: string, clientId: string | null, limit = 5): SearchHit[] {
  const ftsQuery = toFtsQuery(question);
  if (!ftsQuery) return [];

  const rows = db
    .prepare(
      `SELECT doc_id as docId, filename, section, client_scope as clientScope, status, safe_to_share as safeToShare, content, bm25(doc_chunks) as rank
       FROM doc_chunks
       WHERE doc_chunks MATCH ?
         AND (client_scope IS NULL OR client_scope = ?)
       ORDER BY rank
       LIMIT ?`
    )
    .all(ftsQuery, clientId, limit) as Array<Omit<SearchHit, "safeToShare"> & { safeToShare: number }>;

  return rows.map((r) => ({ ...r, safeToShare: Boolean(r.safeToShare) }));
}

/**
 * Current-material hits and historical-material hits whose content clearly
 * diverges (e.g. different numbers) on the same topic - used to flag
 * stale/conflicting pricing rather than silently picking one.
 */
export function detectConflict(hits: SearchHit[]): { conflicting: boolean; currentHits: SearchHit[]; historicalHits: SearchHit[] } {
  const currentHits = hits.filter((h) => h.status === "current");
  const historicalHits = hits.filter((h) => h.status === "historical");
  if (currentHits.length === 0 || historicalHits.length === 0) {
    return { conflicting: false, currentHits, historicalHits };
  }
  const numbersIn = (s: string) => new Set((s.match(/\$?\d+(\.\d+)?%?/g) ?? []).map((n) => n.replace(/[$%]/g, "")));
  const currentNumbers = new Set(currentHits.flatMap((h) => [...numbersIn(h.content)]));
  const historicalNumbers = new Set(historicalHits.flatMap((h) => [...numbersIn(h.content)]));
  const differs = [...historicalNumbers].some((n) => !currentNumbers.has(n)) && currentNumbers.size > 0;
  return { conflicting: differs, currentHits, historicalHits };
}
