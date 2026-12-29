export type AnswerCategory = "arithmetic" | "document" | "gemini" | "unavailable";
export type SourceLabel =
  | { kind: "local-document"; filename: string; section: string; status: "current" | "historical" }
  | { kind: "gemini"; note: "external general knowledge - not verified against local documents" }
  | { kind: "deterministic" };

export interface AnswerCard {
  questionText: string;
  category: AnswerCategory;
  oneLiner: string;
  bullets: string[];
  sources: SourceLabel[];
  uncertain: boolean;
  uncertaintyNote?: string;
  createdAtMs: number;
}
