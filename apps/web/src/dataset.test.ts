/// <reference types="bun" />
import { expect, test } from "bun:test";
import { challengeDatasetLabel, isChallengeDataset, teamDatasetKey } from "./dataset.ts";

test("challenge datasets and team-shared datasets are cleanly distinguished", () => {
  expect(isChallengeDataset("final")).toBe(true);
  expect(isChallengeDataset("practice")).toBe(true);
  expect(isChallengeDataset(teamDatasetKey("d-123"))).toBe(false);
  expect(isChallengeDataset(null)).toBe(false);
  expect(challengeDatasetLabel("final")).toBe("Final");
  expect(challengeDatasetLabel("practice")).toBe("Practice");
});
