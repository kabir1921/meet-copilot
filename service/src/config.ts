import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// All persistent data lives outside the git repo and outside iCloud-synced
// locations (~/Library/Application Support is not part of iCloud Drive /
// Desktop & Documents sync). Nothing here is ever written under the repo.
export const DATA_DIR =
  process.env.MEET_COPILOT_DATA_DIR ?? join(homedir(), "Library", "Application Support", "MeetCopilot");

export const DB_PATH = join(DATA_DIR, "copilot.sqlite");
export const SECRETS_PATH = process.env.MEET_COPILOT_SECRETS_PATH ?? join(DATA_DIR, "secrets.env");
export const TOKEN_PATH = join(DATA_DIR, "auth_token");

export const MODE: "fixture" | "live" = process.env.MEET_COPILOT_MODE === "live" ? "live" : "fixture";

export const PORT = Number(process.env.MEET_COPILOT_PORT ?? 8765);
export const HOST = "127.0.0.1"; // loopback only, never 0.0.0.0

function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

/** Per-install auth token the extension must present on every WS connection. */
export function getOrCreateAuthToken(): string {
  ensureDataDir();
  if (existsSync(TOKEN_PATH)) {
    return readFileSync(TOKEN_PATH, "utf8").trim();
  }
  const token = randomBytes(32).toString("hex");
  writeFileSync(TOKEN_PATH, token, { mode: 0o600 });
  chmodSync(TOKEN_PATH, 0o600);
  return token;
}

export interface Secrets {
  geminiApiKey: string | null;
}

/**
 * Loads secrets.env (KEY=VALUE per line) from the data dir. This file is
 * never committed to git and is not created automatically: the user opts in
 * by creating it themselves (see README) when they want Gemini Live Assist.
 */
export function loadSecrets(): Secrets {
  ensureDataDir();
  if (!existsSync(SECRETS_PATH)) {
    return { geminiApiKey: null };
  }
  const raw = readFileSync(SECRETS_PATH, "utf8");
  const vars: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    vars[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return { geminiApiKey: vars.GEMINI_API_KEY || null };
}

export function ensureDataDirExists(): void {
  ensureDataDir();
}
