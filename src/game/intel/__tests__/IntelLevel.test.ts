import { describe, expect, it } from "vitest";
import {
  buildRivalView,
  getNextIntelUnlockDescription,
} from "../IntelLevel.ts";
import type { AICompany } from "../../../data/types.ts";

function makeCompany(): AICompany {
  return {
    id: "rival-1",
    name: "Rival Co",
    ceoName: "CEO",
    personality: "steadyHauler",
    bankrupt: false,
    activeRoutes: [{}, {}, {}],
    cash: 42_000,
    contractsCompleted: 7,
    aiHub: { tier: 2 },
    techState: { completedTechIds: [] },
  } as unknown as AICompany;
}

describe("buildRivalView intel tiers", () => {
  it("T0 shows routeCount only", () => {
    const v = buildRivalView(makeCompany(), 0);
    expect(v.routeCount).toBe(3);
    expect(v.techBranch).toBeUndefined();
    expect(v.hubTier).toBeUndefined();
    expect(v.usedCapacity).toBeUndefined();
    expect(v.cash).toBeUndefined();
  });
  it("T1 adds tech", () => {
    const v = buildRivalView(makeCompany(), 1);
    expect(v.techBranch).toBeDefined();
    expect(v.techTier).toBeDefined();
    expect(v.hubTier).toBeUndefined();
  });
  it("T2 adds hub/contracts", () => {
    const v = buildRivalView(makeCompany(), 2);
    expect(v.hubTier).toBe(2);
    expect(v.contractsCompleted).toBe(7);
    expect(v.usedCapacity).toBeUndefined();
  });
  it("T3 adds capacity", () => {
    const v = buildRivalView(makeCompany(), 3);
    expect(v.usedCapacity).toBe(0);
    expect(v.cash).toBeUndefined();
  });
  it("T4 adds cash", () => {
    expect(buildRivalView(makeCompany(), 4).cash).toBe(42_000);
  });
});

describe("getNextIntelUnlockDescription", () => {
  it("matches schedule", () => {
    expect(getNextIntelUnlockDescription(0)).toContain("T1");
    expect(getNextIntelUnlockDescription(1)).toContain("T2");
    expect(getNextIntelUnlockDescription(2)).toContain("T3");
    expect(getNextIntelUnlockDescription(3)).toContain("T4");
    expect(getNextIntelUnlockDescription(4)).toBeNull();
  });
});
