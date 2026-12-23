import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSessionStore } from "../../src/session";
import {
  createFileStorageAdapter,
  createSerializedMemoryAdapter,
  exampleSession,
  runRestartDemo,
  type SerializedCell,
} from "./session-store-adapters";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "vellar-1098-"));
  file = join(dir, "nested", "session.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("createSessionStore outside a browser: survives a process restart (#1098)", () => {
  it("file adapter: a second store restores the first store's session, a third sees the logout", async () => {
    const result = await runRestartDemo(() => createFileStorageAdapter(file));

    expect(result.beforeRestart.lastActiveAt).toBe("2026-12-01T09:05:00.000Z");
    expect(result.afterRestart).toEqual({ status: "connected", session: result.beforeRestart });
    expect(result.afterEnd).toEqual({ status: "disconnected", session: null });
  });

  it("serialized memory adapter: same restart behaviour across separate adapter instances", async () => {
    const cell: SerializedCell = { value: null };
    const result = await runRestartDemo(() => createSerializedMemoryAdapter(cell));

    expect(result.afterRestart).toEqual({ status: "connected", session: result.beforeRestart });
    expect(result.afterEnd.status).toBe("disconnected");
    expect(cell.value).toBeNull();
  });

  it("keeps optional fields (keyId, serverSessionId) through the round trip", async () => {
    const result = await runRestartDemo(() => createFileStorageAdapter(file));
    expect(result.afterRestart.session).toMatchObject({
      keyId: exampleSession().keyId,
      serverSessionId: "server-session-connect",
    });
  });

  it("restored session is a copy, not the first process's object", async () => {
    const cell: SerializedCell = { value: null };
    const first = createSessionStore(createSerializedMemoryAdapter(cell));
    await first.getState().start(exampleSession());
    const second = createSessionStore(createSerializedMemoryAdapter(cell));
    await second.getState().restore();
    expect(second.getState().session).toEqual(first.getState().session);
    expect(second.getState().session).not.toBe(first.getState().session);
  });

  it("writes the file atomically and leaves no temp file behind", async () => {
    const adapter = createFileStorageAdapter(file);
    await adapter.save(exampleSession());
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(exampleSession());
    expect(await readdir(join(dir, "nested"))).toEqual(["session.json"]);
  });
});

describe("non-browser adapter failure modes (#1098)", () => {
  it("a missing file restores as disconnected", async () => {
    const store = createSessionStore(createFileStorageAdapter(file));
    await store.getState().restore();
    expect(store.getState()).toMatchObject({ status: "disconnected", session: null });
  });

  it("corrupt JSON throws from load() but restores as disconnected instead of crashing", async () => {
    const adapter = createFileStorageAdapter(join(dir, "session.json"));
    await writeFile(join(dir, "session.json"), "{not json", "utf8");
    await expect(adapter.load()).rejects.toThrow(SyntaxError);

    const store = createSessionStore(adapter);
    await store.getState().restore();
    expect(store.getState().status).toBe("disconnected");
  });

  it("well-formed JSON that is not a WalletSession loads as null", async () => {
    await writeFile(join(dir, "session.json"), JSON.stringify({ accountId: "C1", network: "futurenet" }), "utf8");
    await expect(createFileStorageAdapter(join(dir, "session.json")).load()).resolves.toBeNull();

    const cell: SerializedCell = { value: JSON.stringify({ ...exampleSession(), authMethod: "password" }) };
    await expect(createSerializedMemoryAdapter(cell).load()).resolves.toBeNull();
  });

  it("an unreadable path (a directory) surfaces from load() and restores as disconnected", async () => {
    const adapter = createFileStorageAdapter(dir);
    await expect(adapter.load()).rejects.toThrow();
    const store = createSessionStore(adapter);
    await store.getState().restore();
    expect(store.getState().status).toBe("disconnected");
  });

  it("a failing save propagates from start() and the store stays disconnected", async () => {
    await writeFile(join(dir, "blocker"), "", "utf8");
    const store = createSessionStore(createFileStorageAdapter(join(dir, "blocker", "session.json")));
    await expect(store.getState().start(exampleSession())).rejects.toThrow();
    expect(store.getState().session).toBeNull();
  });

  it("clear() on a missing file is a no-op", async () => {
    await expect(createFileStorageAdapter(file).clear()).resolves.toBeUndefined();
  });
});
