import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { importDocument, listDocuments, deleteDocument } from "../src/retrieval/documentStore.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(__dirname, "..", "..", "fixtures", "docs");

let db: Database.Database;

beforeEach(() => {
  db = openDb(":memory:");
});

describe("importDocument", () => {
  it("chunks a markdown file by heading and records metadata", async () => {
    const { docId, chunkCount } = await importDocument(db, join(DOCS_DIR, "vantagee_about.md"), {
      clientScope: null,
      status: "current",
      safeToShare: true,
    });
    expect(chunkCount).toBeGreaterThan(1);

    const chunks = db.prepare("SELECT section, content FROM doc_chunks WHERE doc_id = ?").all(docId) as Array<{ section: string; content: string }>;
    expect(chunks.some((c) => c.section.toLowerCase().includes("what we do"))).toBe(true);
  });

  it("records client scope and status", async () => {
    await importDocument(db, join(DOCS_DIR, "client_history", "client_acme.md"), { clientScope: "acme", status: "current" });
    const docs = listDocuments(db);
    expect(docs).toHaveLength(1);
    expect(docs[0].clientScope).toBe("acme");
  });

  it("can be deleted without affecting other documents", async () => {
    const a = await importDocument(db, join(DOCS_DIR, "vantagee_about.md"), { clientScope: null, status: "current" });
    await importDocument(db, join(DOCS_DIR, "vantagee_brochure.md"), { clientScope: null, status: "current" });

    deleteDocument(db, a.docId);

    expect(listDocuments(db)).toHaveLength(1);
    const remainingChunks = db.prepare("SELECT COUNT(*) as n FROM doc_chunks WHERE doc_id = ?").get(a.docId) as { n: number };
    expect(remainingChunks.n).toBe(0);
  });
});
