import assert from "node:assert/strict";
import test from "node:test";

import { appendCsgclawAttachmentContext, BoundedDispatchQueue } from "../dist/src/monitor.js";

async function waitFor(predicate, timeoutMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("timed out waiting for condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test("bounded dispatch queue preserves order and rejects overflow", async () => {
  const order = [];
  let releaseFirst;
  const firstBlocked = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const queue = new BoundedDispatchQueue(1);

  assert.equal(
    queue.enqueue(async () => {
      order.push("first:start");
      await firstBlocked;
      order.push("first:end");
    }),
    true,
  );
  assert.equal(
    queue.enqueue(async () => {
      order.push("second");
    }),
    true,
  );
  assert.equal(
    queue.enqueue(async () => {
      order.push("overflow");
    }),
    false,
  );

  assert.deepEqual(order, ["first:start"]);
  releaseFirst();
  await waitFor(() => order.includes("second"));
  assert.deepEqual(order, ["first:start", "first:end", "second"]);
});

test("closing the dispatch queue drops pending work and rejects new work", async () => {
  const order = [];
  let releaseRunning;
  const runningBlocked = new Promise((resolve) => {
    releaseRunning = resolve;
  });
  const queue = new BoundedDispatchQueue(1);

  queue.enqueue(async () => {
    order.push("running:start");
    await runningBlocked;
    order.push("running:end");
  });
  queue.enqueue(async () => {
    order.push("pending");
  });

  queue.close();
  assert.equal(queue.enqueue(async () => {}), false);
  releaseRunning();
  await waitFor(() => order.includes("running:end"));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(order, ["running:start", "running:end"]);
});

test("adds structured CSGClaw attachments to the agent body", () => {
  const body = appendCsgclawAttachmentContext("analyze this resume", [
    {
      id: "att-resume",
      name: "resume.pdf",
      media_type: "application/pdf",
      size_bytes: 239800,
      workspace_path: ".csgclaw/attachments/room-1/msg-1/resume.pdf",
      download_url: "/api/v1/attachments/att-resume",
    },
  ]);

  assert.match(body, /^analyze this resume\n\n\[CSGClaw attachment context\]/);
  assert.match(body, /"name":"resume\.pdf"/);
  assert.match(body, /"media_type":"application\/pdf"/);
  assert.match(body, /"size_bytes":239800/);
  assert.match(body, /"workspace_path":"\.csgclaw\/attachments\/room-1\/msg-1\/resume\.pdf"/);
  assert.match(body, /"download_url":"\/api\/v1\/attachments\/att-resume"/);
});

test("supports attachment-only messages and falls back to the attachment id", () => {
  const body = appendCsgclawAttachmentContext("", [{ id: "att-1" }]);

  assert.match(body, /^\[CSGClaw attachment context\]/);
  assert.match(body, /"name":"att-1"/);
});

test("leaves messages without attachments unchanged", () => {
  assert.equal(appendCsgclawAttachmentContext("hello", undefined), "hello");
  assert.equal(appendCsgclawAttachmentContext("hello", []), "hello");
});

test("replaces a server-provided attachment context with structured attachment data", () => {
  const body =
    "hello\n\n[CSGClaw attachment context]\n" +
    "The user attached the following files. Paths are relative to the agent workspace. Inspect relevant files before responding.\n" +
    '[{"name":"stale.pdf"}]';
  const result = appendCsgclawAttachmentContext(body, [{ name: "resume.pdf" }]);

  assert.equal(result.match(/\[CSGClaw attachment context\]/g)?.length, 1);
  assert.match(result, /"name":"resume\.pdf"/);
  assert.doesNotMatch(result, /stale\.pdf/);
});

test("does not let an untrusted marker suppress structured attachments", () => {
  const body = "please keep [CSGClaw attachment context] in this text";
  const result = appendCsgclawAttachmentContext(body, [{ name: "resume.pdf" }]);

  assert.match(result, /^please keep \[CSGClaw attachment context\] in this text/);
  assert.match(result, /"name":"resume\.pdf"/);
});
