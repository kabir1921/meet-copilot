import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type Database from "better-sqlite3";

export interface Chunk {
  section: string;
  content: string;
}

export interface ImportOptions {
  /** null = general Vantagee-wide material, visible on every call. Set to a client id to scope it to that client only. */
  clientScope: string | null;
  status: "current" | "historical";
  /** Opt-in only: may this document's content be sent to Gemini when Live Assist is on? Defaults to false - most material stays local-only. */
  safeToShare?: boolean;
}

function chunkMarkdownOrText(raw: string): Chunk[] {
  const lines = raw.split(/\r?\n/);
  const chunks: Chunk[] = [];
  let currentSection = "Document start";
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join("\n").trim();
    if (content.length > 0) chunks.push({ section: currentSection, content });
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,6}\s+(.*)/);
    if (headingMatch) {
      flush();
      currentSection = headingMatch[1].trim();
      continue;
    }
    buffer.push(line);
  }
  flush();

  if (chunks.length === 0 && raw.trim().length > 0) {
    chunks.push({ section: "Document start", content: raw.trim() });
  }
  return chunks;
}

async function chunkPdf(buffer: Buffer): Promise<Chunk[]> {
  // Lazily imported so a missing/broken pdf-parse install doesn't break markdown/text import.
  const pdfParse = (await import("pdf-parse")).default;
  const pages: string[] = [];
  await pdfParse(buffer, {
    pagerender: (pageData: { getTextContent: () => Promise<{ items: { str: string }[] }> }) =>
      pageData.getTextContent().then((tc) => {
        const text = tc.items.map((it) => it.str).join(" ");
        pages.push(text);
        return text;
      }),
  });
  return pages
    .map((text, idx) => ({ section: `Page ${idx + 1}`, content: text.trim() }))
    .filter((c) => c.content.length > 0);
}

export async function importDocument(db: Database.Database, filePath: string, opts: ImportOptions): Promise<{ docId: string; chunkCount: number }> {
  const filename = basename(filePath);
  const ext = extname(filePath).toLowerCase();

  let chunks: Chunk[];
  if (ext === ".pdf") {
    chunks = await chunkPdf(readFileSync(filePath));
  } else {
    chunks = chunkMarkdownOrText(readFileSync(filePath, "utf8"));
  }

  const docId = randomUUID();
  const safeToShare = opts.safeToShare ? 1 : 0;
  const insertDoc = db.prepare(
    "INSERT INTO documents (id, filename, client_scope, status, safe_to_share, imported_at) VALUES (?, ?, ?, ?, ?, ?)"
  );
  const insertChunk = db.prepare(
    "INSERT INTO doc_chunks (doc_id, filename, section, client_scope, status, safe_to_share, content) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );

  const tx = db.transaction(() => {
    insertDoc.run(docId, filename, opts.clientScope, opts.status, safeToShare, Date.now());
    for (const chunk of chunks) {
      insertChunk.run(docId, filename, chunk.section, opts.clientScope, opts.status, safeToShare, chunk.content);
    }
  });
  tx();

  return { docId, chunkCount: chunks.length };
}

export function deleteDocument(db: Database.Database, docId: string): void {
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM doc_chunks WHERE doc_id = ?").run(docId);
    db.prepare("DELETE FROM documents WHERE id = ?").run(docId);
  });
  tx();
}

export function listDocuments(db: Database.Database): Array<{ id: string; filename: string; clientScope: string | null; status: string }> {
  const rows = db.prepare("SELECT id, filename, client_scope as clientScope, status FROM documents ORDER BY imported_at DESC").all();
  return rows as Array<{ id: string; filename: string; clientScope: string | null; status: string }>;
}
