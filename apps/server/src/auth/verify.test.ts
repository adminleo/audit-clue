/** VonageVerify against a fake SDK client: the request it builds, code checks and errors (no network). */
import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type VerifyClient, VonageVerify, verifierFromEnv } from "./verify.ts";

function fakeClient(opts: { status?: string; fail?: boolean } = {}) {
  const calls: Parameters<VerifyClient["newRequest"]>[0][] = [];
  const client: VerifyClient = {
    async newRequest(params) {
      calls.push(params);
      if (opts.fail)
        throw Object.assign(new Error("boom +4915100000004"), {
          response: { status: 401, statusText: "Unauthorized" },
        });
      return { requestId: "req-1" };
    },
    async checkCode(_id, code) {
      if (code !== "123456") throw new Error("invalid code");
      return opts.status ?? "completed";
    },
  };
  return { client, calls };
}

describe("VonageVerify (SDK)", () => {
  test("sends the fallback chain without the plus sign, 6 digits, channel timeout", async () => {
    const { client, calls } = fakeClient();
    const v = new VonageVerify(client, ["whatsapp_interactive", "sms", "voice"], {
      brand: "Audit Clue",
      channelTimeout: 45,
    });
    expect(await v.start("+4915100000004")).toBe("req-1");
    expect(calls[0]).toEqual({
      brand: "Audit Clue",
      codeLength: 6,
      channelTimeout: 45,
      workflow: [
        { channel: "whatsapp_interactive", to: "4915100000004" },
        { channel: "sms", to: "4915100000004" },
        { channel: "voice", to: "4915100000004" },
      ],
    });
  });

  test("a right code completes; a wrong one is false, not an exception", async () => {
    const v = new VonageVerify(fakeClient().client);
    expect(await v.check("req-1", "123456")).toBe(true);
    expect(await v.check("req-1", "000000")).toBe(false);
    expect(await new VonageVerify(fakeClient({ status: "failed" }).client).check("req-1", "123456")).toBe(false);
  });

  test("a failed start reports only the HTTP status, never request data", async () => {
    const v = new VonageVerify(fakeClient({ fail: true }).client);
    const err = await v.start("+4915100000004").catch((e: Error) => e);
    expect((err as Error).message).toBe("verify start failed: HTTP 401 Unauthorized");
  });

  test("real mode needs an application ID and private key", () => {
    expect(() => verifierFromEnv({ VONAGE_API_KEY: "k", VONAGE_API_SECRET: "s" })).toThrow(/VONAGE_APPLICATION_ID/);
    const dir = mkdtempSync(join(tmpdir(), "vonage-"));
    const key = join(dir, "private.key");
    writeFileSync(
      key,
      generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }),
    );
    const v = verifierFromEnv({
      VONAGE_APPLICATION_ID: "00000000-0000-0000-0000-000000000000",
      VONAGE_PRIVATE_KEY_PATH: key,
    });
    expect(v.mock).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
