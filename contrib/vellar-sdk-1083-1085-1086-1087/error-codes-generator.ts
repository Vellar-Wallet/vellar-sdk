// #1086: generator for the batch section of
// website/content/docs/reference/error-codes.md.
//
// Same contract as scripts/generate-wallet-methods.mjs, the earlier generator
// for a reference page: the generated block sits between
//   <!-- BEGIN GENERATED: batch-errors -->
//   <!-- END GENERATED: batch-errors -->
// and regenerating replaces exactly that block, leaving hand-written prose alone.
//
// EXTENDED FOR THE x402 / AGENT-KEY / MCP-PAYER BATCH (#1060–#1100). It
// introspects every class in BATCH_ERRORS by constructing a real instance and
// reading its `name` and its `code`: the instance's own `code` field from the
// shared base type (VellarTypedError, standing in for #1084) when it has one,
// otherwise the registry code for errors that predate the base type. It refuses
// to render when an entry's class has been renamed, carries no code, or carries
// a code other than the documented one, and when a new batch class does not
// extend the base type.
//
// Check:  npx vitest run contrib/vellar-sdk-1083-1085-1086-1087/error-codes-generator.test.ts
// Write:  VELLAR_WRITE_ERROR_CODES=1 npx vitest run contrib/vellar-sdk-1083-1085-1086-1087/error-codes-generator.test.ts

import { BATCH_ERRORS, VellarTypedError, codeOf, type BatchErrorEntry, type CodeSource } from "./batch-errors";

export const BEGIN_MARKER = "<!-- BEGIN GENERATED: batch-errors -->";
export const END_MARKER = "<!-- END GENERATED: batch-errors -->";

export interface GeneratedRow {
  name: string;
  code: string;
  codeSource: CodeSource;
  pinned: boolean;
  when: string;
  retry: string;
}

/** Build each entry's real class and read what it actually exposes. */
export function introspect(entries: readonly BatchErrorEntry[] = BATCH_ERRORS): GeneratedRow[] {
  const names = new Set<string>();
  return entries.map((entry) => {
    if (names.has(entry.name)) throw new Error(`${entry.name} is listed twice`);
    names.add(entry.name);

    const err = entry.make();
    if (!(err instanceof Error)) throw new Error(`${entry.name}: make() did not return an Error`);
    if (err.name !== entry.name) {
      throw new Error(`${entry.name}: the class now reports name "${err.name}"; update the registry`);
    }
    const found = codeOf(err);
    if (!found) throw new Error(`${entry.name}: no code on the instance and none in the registry`);
    if (found.code !== entry.code) {
      throw new Error(`${entry.name}: instance code "${found.code}" differs from documented "${entry.code}"`);
    }
    if (entry.declaredIn.startsWith("contrib/") && !(err instanceof VellarTypedError && found.source === "instance")) {
      throw new Error(`${entry.name}: a new batch error must extend the shared base type and set its own code`);
    }
    return {
      name: entry.name,
      code: found.code,
      codeSource: found.source,
      pinned: entry.pinned,
      when: entry.when,
      retry: entry.retry,
    };
  });
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** The generated block, markers included. Pinned errors come first (#1087). */
export function renderBatchSection(rows: readonly GeneratedRow[]): string {
  const ordered = [...rows.filter((r) => r.pinned), ...rows.filter((r) => !r.pinned)];
  return [
    BEGIN_MARKER,
    "",
    "## Stable error codes",
    "",
    "Branch on `error.code`, never on the message text. These codes are stable",
    "across releases: a code, once shipped, is never renamed or reused. The first",
    "four are the ones an x402 buyer meets most often.",
    "",
    "| Error | `error.code` | When thrown | Retryable |",
    "| --- | --- | --- | --- |",
    ...ordered.map((r) => `| \`${r.name}\` | \`${r.code}\` | ${cell(r.when)} | ${cell(r.retry)} |`),
    "",
    END_MARKER,
  ].join("\n");
}

/** Replace the generated block in `page`. Missing or misordered markers are an error. */
export function replaceGeneratedSection(page: string, section: string): string {
  const begin = page.indexOf(BEGIN_MARKER);
  const end = page.indexOf(END_MARKER);
  if (begin < 0 || end < 0) throw new Error("error-codes.md has no batch-errors markers");
  if (end < begin) throw new Error("batch-errors END marker comes before BEGIN");
  if (page.indexOf(BEGIN_MARKER, begin + 1) >= 0) throw new Error("batch-errors BEGIN marker appears twice");
  return page.slice(0, begin) + section + page.slice(end + END_MARKER.length);
}

/** The full page with a freshly generated block. */
export function generatePage(page: string, entries: readonly BatchErrorEntry[] = BATCH_ERRORS): string {
  return replaceGeneratedSection(page, renderBatchSection(introspect(entries)));
}
