import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { openDb } from "./db.js";
import { DATA_DIR, HOST, MODE, PORT, getOrCreateAuthToken, loadSecrets } from "./config.js";
import { createApp } from "./server.js";
import { FixtureSttEngine, type FixtureSegmentSpec } from "./stt/FixtureSttEngine.js";
import type { SttEngine } from "./stt/SttEngine.js";
import { WhisperCppEngine, DEFAULT_WHISPER_OPTIONS } from "./stt/WhisperCppEngine.js";
import { importDocument } from "./retrieval/documentStore.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const FIXTURES_DIR = join(REPO_ROOT, "fixtures");

async function maybeSeedFixtureDocuments(db: ReturnType<typeof openDb>): Promise<void> {
  const already = db.prepare("SELECT COUNT(*) as n FROM documents").get() as { n: number };
  if (already.n > 0) return;

  const docsRoot = join(FIXTURES_DIR, "docs");
  const manifest: Array<{ file: string; clientScope: string | null; status: "current" | "historical"; safeToShare?: boolean }> = [
    { file: "vantagee_about.md", clientScope: null, status: "current", safeToShare: true },
    { file: "vantagee_brochure.md", clientScope: null, status: "current", safeToShare: true },
    { file: "approved_pricing_faq.md", clientScope: null, status: "current", safeToShare: false },
    { file: "technical_capability_notes.md", clientScope: null, status: "current", safeToShare: false },
    { file: "historical/old_pricing_2024.md", clientScope: null, status: "historical", safeToShare: false },
    { file: "client_history/client_acme.md", clientScope: "acme", status: "current", safeToShare: false },
    { file: "client_history/client_globex.md", clientScope: "globex", status: "current", safeToShare: false },
    { file: "arjun_reference/arjun_notes.md", clientScope: null, status: "current", safeToShare: false },
  ];

  for (const entry of manifest) {
    const path = join(docsRoot, entry.file);
    if (!existsSync(path)) continue;
    await importDocument(db, path, { clientScope: entry.clientScope, status: entry.status, safeToShare: entry.safeToShare });
  }
}

function loadFixtureTranscript(): FixtureSegmentSpec[] {
  const path = join(FIXTURES_DIR, "transcript.sample.json");
  return JSON.parse(readFileSync(path, "utf8"));
}

async function main(): Promise<void> {
  const db = openDb();
  await maybeSeedFixtureDocuments(db);

  const authToken = getOrCreateAuthToken();
  const secrets = loadSecrets();

  const createSttEngine = (): SttEngine => {
    if (MODE === "fixture") {
      const segments = loadFixtureTranscript();
      return new FixtureSttEngine(segments, Number(process.env.MEET_COPILOT_FIXTURE_SPEED ?? 1));
    }
    const serverBinPath = process.env.WHISPER_CPP_BIN;
    const modelPath = process.env.WHISPER_CPP_MODEL;
    if (!serverBinPath || !modelPath) {
      throw new Error(
        "Live mode requires WHISPER_CPP_BIN and WHISPER_CPP_MODEL env vars pointing at an installed whisper.cpp server binary and model. See README 'Real offline transcription'."
      );
    }
    return new WhisperCppEngine({ ...DEFAULT_WHISPER_OPTIONS, serverBinPath, modelPath });
  };

  const { httpServer } = createApp({ db, authToken, geminiApiKey: secrets.geminiApiKey, createSttEngine });

  httpServer.listen(PORT, HOST, () => {
    console.log(`Meet Copilot local service listening on ${HOST}:${PORT} (mode: ${MODE})`);
    console.log(`Data dir: ${DATA_DIR}`);
    console.log(`Auth token (also written to ${join(DATA_DIR, "auth_token")}): ${authToken}`);
    console.log(
      secrets.geminiApiKey
        ? "Gemini Live Assist: key found - available as an opt-in per-meeting toggle in the side panel."
        : "Gemini Live Assist: no key configured - create secrets.env in the data dir to enable (see README)."
    );
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
