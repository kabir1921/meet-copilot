import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db.js";
import { importDocument } from "../src/retrieval/documentStore.js";
import { canUseGemini, routeLocalOnly, routeQuestion, type RoutingContext } from "../src/answer/router.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(__dirname, "..", "..", "fixtures", "docs");

let db: Database.Database;
let baseCtx: RoutingContext;

beforeEach(async () => {
  db = openDb(":memory:");
  await importDocument(db, join(DOCS_DIR, "approved_pricing_faq.md"), { clientScope: null, status: "current" });
  await importDocument(db, join(DOCS_DIR, "historical", "old_pricing_2024.md"), { clientScope: null, status: "historical" });

  baseCtx = {
    db,
    clientId: null,
    geminiLiveAssistEnabled: false,
    consentGemini: false,
    strictMode: false,
    geminiApiKey: null,
    contextLines: [],
  };
});

describe("routeLocalOnly - arithmetic", () => {
  it("answers arithmetic deterministically without touching the document store", () => {
    const card = routeLocalOnly("What is two plus two?", baseCtx, 0);
    expect(card?.category).toBe("arithmetic");
    expect(card?.oneLiner).toBe("2+2 = 4");
    expect(card?.sources).toEqual([{ kind: "deterministic" }]);
  });
});

describe("routeLocalOnly - documents", () => {
  it("answers from local documents when there's a match, flagging conflicts", () => {
    const card = routeLocalOnly("what is the standard plan pricing", baseCtx, 0);
    expect(card?.category).toBe("document");
    expect(card?.uncertain).toBe(true);
    expect(card?.sources.some((s) => s.kind === "local-document")).toBe(true);
  });

  it("returns null (no local answer) when nothing matches", () => {
    const card = routeLocalOnly("what do you think about quantum computing trends", baseCtx, 0);
    expect(card).toBeNull();
  });
});

describe("canUseGemini", () => {
  it("is false when strict mode is on even if everything else is enabled", () => {
    expect(canUseGemini({ ...baseCtx, strictMode: true, geminiLiveAssistEnabled: true, consentGemini: true, geminiApiKey: "key" })).toBe(false);
  });

  it("is false without a configured API key", () => {
    expect(canUseGemini({ ...baseCtx, geminiLiveAssistEnabled: true, consentGemini: true, geminiApiKey: null })).toBe(false);
  });

  it("is false without consent even if the toggle is on", () => {
    expect(canUseGemini({ ...baseCtx, geminiLiveAssistEnabled: true, consentGemini: false, geminiApiKey: "key" })).toBe(false);
  });

  it("is true only when strict mode is off, toggle is on, consent given, and a key exists", () => {
    expect(canUseGemini({ ...baseCtx, geminiLiveAssistEnabled: true, consentGemini: true, geminiApiKey: "key" })).toBe(true);
  });
});

describe("routeQuestion - unavailable path", () => {
  it("returns 'unavailable' instead of guessing when there's no local match and Gemini is off", async () => {
    const cards = [];
    for await (const c of routeQuestion("what do you think about quantum computing trends", baseCtx, 0)) cards.push(c);
    expect(cards).toHaveLength(1);
    expect(cards[0].category).toBe("unavailable");
    expect(cards[0].oneLiner).toMatch(/needs public lookup/i);
  });

  it("never calls fetch when Gemini is unreachable for this session", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for await (const _c of routeQuestion("what do you think about quantum computing trends", baseCtx, 0)) {
      // drain
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
