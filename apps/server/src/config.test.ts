import { expect, test } from "bun:test";
import { appEnv, cloudDatabase, loadConfig } from "./config.ts";

const ch = { CLICKHOUSE_URL: "https://ch.example:8443", CLICKHOUSE_USER: "u", CLICKHOUSE_PASSWORD: "p" };

test("AUDIT_CLUE_ENV is local by default, production on the server, and nothing else", () => {
  expect(appEnv({})).toBe("local");
  expect(appEnv({ AUDIT_CLUE_ENV: "production" })).toBe("production");
  expect(() => appEnv({ AUDIT_CLUE_ENV: "prod" })).toThrow("AUDIT_CLUE_ENV must be one of");
});

test("production and development never share a ClickHouse database", () => {
  expect(cloudDatabase(loadConfig("final", { ...ch, AUDIT_CLUE_ENV: "production" }))).toBe("audit_clue_final");
  expect(cloudDatabase(loadConfig("final", { ...ch }))).toBe("audit_clue_dev_final");
  expect(cloudDatabase(loadConfig("local-acme", { ...ch }))).toBe("audit_clue_dev_local_acme");
  expect(cloudDatabase(loadConfig("final", { ...ch, CLICKHOUSE_DATABASE_PREFIX: "team_x" }))).toBe("team_x_final");
});
