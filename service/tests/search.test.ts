import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { importDocument } from "../src/retrieval/documentStore.js";
import { detectConflict, searchDocuments } from "../src/retrieval/search.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(__dirname, "..", "..", "fixtures", "docs");

let db: Database.Database;

beforeEach(async () => {
  db = openDb(":memory:");
  await importDocument(db, join(DOCS_DIR, "vantagee_about.md"), { clientScope: null, status: "current", safeToShare: true });
  await importDocument(db, join(DOCS_DIR, "vantagee_brochure.md"), { clientScope: null, status: "current", safeToShare: true });
  await importDocument(db, join(DOCS_DIR, "approved_pricing_faq.md"), { clientScope: null, status: "current", safeToShare: false });
  await importDocument(db, join(DOCS_DIR, "historical", "old_pricing_2024.md"), { clientScope: null, status: "historical", safeToShare: false });
  await importDocument(db, join(DOCS_DIR, "technical_capability_notes.md"), { clientScope: null, status: "current", safeToShare: false });
  await importDocument(db, join(DOCS_DIR, "client_history", "client_acme.md"), { clientScope: "acme", status: "current" });
  await importDocument(db, join(DOCS_DIR, "client_history", "client_globex.md"), { clientScope: "globex", status: "current" });
});

describe("searchDocuments - client isolation", () => {
  it("finds general Vantagee material regardless of client scope", () => {
    const hits = searchDocuments(db, "tell me about Vantagee data pipelines", null);
    expect(hits.length).toBeGreaterThan(0);
  });

  it("finds Acme-scoped material on an Acme-scoped session", () => {
    const hits = searchDocuments(db, "Acme contract renewal terms", "acme");
    expect(hits.some((h) => h.filename === "client_acme.md")).toBe(true);
  });

  it("never surfaces Acme material on a Globex-scoped session (wrong-client isolation)", () => {
    const hits = searchDocuments(db, "Acme contract renewal terms", "globex");
    expect(hits.some((h) => h.filename === "client_acme.md")).toBe(false);
  });

  it("never surfaces Acme material on a session with no client set", () => {
    const hits = searchDocuments(db, "contract renewal terms migration credit", null);
    expect(hits.some((h) => h.filename === "client_acme.md")).toBe(false);
  });
});

describe("searchDocuments - stale/conflicting pricing", () => {
  it("returns both current and historical pricing hits for the same query", () => {
    const hits = searchDocuments(db, "what is the standard plan pricing", null);
    expect(hits.some((h) => h.status === "current")).toBe(true);
    expect(hits.some((h) => h.status === "historical")).toBe(true);
  });

  it("flags a conflict when current and historical numbers disagree", () => {
    const hits = searchDocuments(db, "what is the standard plan pricing", null);
    const { conflicting, currentHits, historicalHits } = detectConflict(hits);
    expect(conflicting).toBe(true);
    expect(currentHits.length).toBeGreaterThan(0);
    expect(historicalHits.length).toBeGreaterThan(0);
  });

  it("does not flag a conflict when there is no historical hit", () => {
    const hits = searchDocuments(db, "real-time data pipelines streaming", null);
    const { conflicting } = detectConflict(hits);
    expect(conflicting).toBe(false);
  });
});

describe("searchDocuments - safe_to_share", () => {
  it("marks general about/brochure content as safe to share, pricing as not", () => {
    const hits = searchDocuments(db, "tell me about Vantagee data pipelines", null);
    const about = hits.find((h) => h.filename === "vantagee_about.md");
    expect(about?.safeToShare).toBe(true);

    const pricing = searchDocuments(db, "standard plan pricing", null).find((h) => h.filename === "approved_pricing_faq.md");
    expect(pricing?.safeToShare).toBe(false);
  });
});
