// #1098: createSessionStore's pluggable storage outside a browser. Two
// SessionStorageAdapter implementations for a CLI tool or a server-side agent
// process, plus a demo of a session surviving a simulated process restart.
//
// Run the mocked version with:
//   npx vitest run contrib/vellar-sdk-1096-1097-1098-1099/session-store-adapters.test.ts

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  createSessionStore,
  isWalletSession,
  type SessionStatus,
  type SessionStorageAdapter,
} from "../../src/session";
import type { WalletSession } from "../../src/types";
import { WALLET_C_ADDRESS, KEY_ID } from "./fakes";

/**
 * File-backed adapter. Same contract as the SDK's createWebStorageAdapter:
 * a missing file loads as null, a well-formed file that is not a session loads
 * as null, and unparseable JSON throws (store.restore() turns that into
 * "disconnected" instead of crashing). Writes go to a temp file first and are
 * renamed into place, so a crash mid-write never leaves a half-written session.
 */
export function createFileStorageAdapter(filePath: string): SessionStorageAdapter {
  return {
    async load() {
      let raw: string;
      try {
        raw = await readFile(filePath, "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
      const parsed: unknown = JSON.parse(raw);
      return isWalletSession(parsed) ? parsed : null;
    },
    async save(session) {
      await mkdir(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(session, null, 2), "utf8");
      await rename(tmp, filePath);
    },
    async clear() {
      await rm(filePath, { force: true });
    },
  };
}

/** Where a serialized session lives: a file, a KV row, a Redis key. */
export interface SerializedCell {
  value: string | null;
}

/**
 * In-memory adapter that stores the session as a JSON string, the way any
 * external store would. Unlike the SDK's createMemoryStorageAdapter (which
 * holds the live object), two stores built on the same cell share state only
 * through serialization, so this behaves like a real process boundary.
 */
export function createSerializedMemoryAdapter(cell: SerializedCell = { value: null }): SessionStorageAdapter {
  return {
    async load() {
      if (cell.value === null) return null;
      const parsed: unknown = JSON.parse(cell.value);
      return isWalletSession(parsed) ? parsed : null;
    },
    async save(session) {
      cell.value = JSON.stringify(session);
    },
    async clear() {
      cell.value = null;
    },
  };
}

export function exampleSession(at = new Date("2026-12-01T09:00:00.000Z")): WalletSession {
  return {
    accountId: WALLET_C_ADDRESS,
    network: "testnet",
    connected: true,
    authMethod: "passkey",
    createdAt: at.toISOString(),
    lastActiveAt: at.toISOString(),
    keyId: KEY_ID,
    serverSessionId: "server-session-connect",
  };
}

export interface RestartDemoResult {
  /** What the first process held right before it exited. */
  beforeRestart: WalletSession;
  /** What the second process restored from the same storage. */
  afterRestart: { status: SessionStatus; session: WalletSession | null };
  /** What a third process sees after the second one ended the session. */
  afterEnd: { status: SessionStatus; session: WalletSession | null };
}

/**
 * Simulates three process lifetimes against one underlying storage:
 * 1. start a session, record activity, dispose (process exits);
 * 2. a fresh store restores the session, then ends it (logout);
 * 3. another fresh store restores and finds nothing.
 *
 * `makeAdapter` is called once per "process", the way each process would open
 * its own handle to the same file or cell.
 */
export async function runRestartDemo(
  makeAdapter: () => SessionStorageAdapter,
  session: WalletSession = exampleSession(),
  activityAt = new Date("2026-12-01T09:05:00.000Z"),
): Promise<RestartDemoResult> {
  const first = createSessionStore(makeAdapter());
  await first.getState().start(session);
  await first.getState().touch(activityAt);
  const beforeRestart = first.getState().session as WalletSession;
  first.getState().dispose();

  const second = createSessionStore(makeAdapter());
  await second.getState().restore();
  const afterRestart = { status: second.getState().status, session: second.getState().session };
  await second.getState().end();
  second.getState().dispose();

  const third = createSessionStore(makeAdapter());
  await third.getState().restore();
  const afterEnd = { status: third.getState().status, session: third.getState().session };
  third.getState().dispose();

  return { beforeRestart, afterRestart, afterEnd };
}
