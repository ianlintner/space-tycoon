import { describe, expect, it } from "vitest";
import { PlanetType } from "../types.ts";
import { PLANET_TYPE_NAMES, planetTypeName } from "../planetNames.ts";

describe("planetTypeName", () => {
  it.each(Object.values(PlanetType))(
    "returns a human-readable name for %s",
    (type) => {
      const name = planetTypeName(type);
      expect(name).toBeTruthy();
      expect(name).not.toBe(type);
      expect(name).toMatch(/^[A-Z]/);
      expect(name).not.toMatch(/[A-Z]{2,}/);
    },
  );

  it("covers every PlanetType exactly once", () => {
    expect(Object.keys(PLANET_TYPE_NAMES).sort()).toEqual(
      Object.values(PlanetType).sort(),
    );
  });

  it("falls back to a readable form for an unknown type", () => {
    expect(planetTypeName("unknownType" as PlanetType)).toBe("Unknown Type");
  });
});
