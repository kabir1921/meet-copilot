import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import WebSocket from "ws";
import { openDb } from "../../src/db.js";
import { createApp } from "../../src/server.js";
import { FixtureSttEngine, type FixtureSegmentSpec } from "../../src/stt/FixtureSttEngine.js";
import { importDocument } from "../../src/retrieval/documentStore.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(__dirname, "..", "..", "..", "fixtures", "docs");

export const TEST_TOKEN = "test-token";

export interface TestServerHandle {
  db: Database.Database;
  port: number;
  sockets: Set<WebSocket>;
  close: () => Promise<void>;
}

export async function seedFixtureDocuments(db: Database.Database): Promise<void> {
  await importDocument(db, join(DOCS_DIR, "vantagee_about.md"), { clientScope: null, status: "current", safeToShare: true });
  await importDocument(db, join(DOCS_DIR, "approved_pricing_faq.md"), { clientScope: null, status: "current", safeToShare: false });
  await importDocument(db, join(DOCS_DIR, "historical", "old_pricing_2024.md"), { clientScope: null, status: "historical", safeToShare: false });
  await importDocument(db, join(DOCS_DIR, "technical_capability_notes.md"), { clientScope: null, status: "current", safeToShare: false });
  await importDocument(db, join(DOCS_DIR, "client_history", "client_acme.md"), { clientScope: "acme", status: "current" });
  await importDocument(db, join(DOCS_DIR, "client_history", "client_globex.md"), { clientScope: "globex", status: "current" });
}

export async function startTestServer(
  fixtureSegments: FixtureSegmentSpec[],
  opts: { geminiApiKey?: string | null; speedMultiplier?: number; seedDocs?: boolean } = {}
): Promise<TestServerHandle> {
  const db = openDb(":memory:");
  if (opts.seedDocs !== false) await seedFixtureDocuments(db);

  const { httpServer, wss } = createApp({
    db,
    authToken: TEST_TOKEN,
    geminiApiKey: opts.geminiApiKey ?? null,
    createSttEngine: () => new FixtureSttEngine(fixtureSegments, opts.speedMultiplier ?? 20),
  });

  const port = await new Promise<number>((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => {
      const addr = httpServer.address();
      if (typeof addr === "object" && addr) resolve(addr.port);
    });
  });

  return {
    db,
    port,
    sockets: wss.clients as unknown as Set<WebSocket>,
    close: () =>
      new Promise((resolve) => {
        for (const client of wss.clients) client.terminate();
        httpServer.close(() => resolve());
        // close() only waits for in-flight connections to end; terminate() above makes that immediate,
        // but guard against any straggler by resolving after a short grace period regardless.
        setTimeout(resolve, 200);
      }),
  };
}

export function connect(port: number, token: string = TEST_TOKEN): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
}

export function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}

export function collectMessages(ws: WebSocket): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [];
  ws.on("message", (raw: Buffer) => {
    messages.push(JSON.parse(raw.toString()));
  });
  return messages;
}

export async function waitFor(
  messages: Record<string, unknown>[],
  predicate: (m: Record<string, unknown>) => boolean,
  timeoutMs = 4000
): Promise<Record<string, unknown>> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for message matching predicate. Seen: ${JSON.stringify(messages)}`);
}

export function send(ws: WebSocket, type: string, payload: Record<string, unknown> = {}): void {
  ws.send(JSON.stringify({ type, ...payload }));
}
