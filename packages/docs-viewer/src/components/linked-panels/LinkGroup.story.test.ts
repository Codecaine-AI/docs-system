import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { LinkGroup } from "./LinkGroup";

describe("LinkGroup", () => {
  test("story: a key lights while it is hovered, focused or pinned, and the whole chain lights with any of its keys", () => {
    const linkGroup = Story.parts(LinkGroup, { model: { hoverKey: "a", pinnedKey: "b" }, props: {} });
    expect(linkGroup.lit(["a"])).toBe(true);
    expect(linkGroup.lit(["b"])).toBe(true);
    expect(linkGroup.lit(["c"])).toBe(false);
    expect(linkGroup.lit(["c", "a"])).toBe(true);
    expect(linkGroup.pinned(["a"])).toBe(false);
    expect(linkGroup.pinned(["c", "b"])).toBe(true);
  });

  test("story: nothing lights with no hover and no pin", () => {
    const linkGroup = Story.parts(LinkGroup, { model: { hoverKey: null, pinnedKey: null }, props: {} });
    expect(linkGroup.lit(["a"])).toBe(false);
    expect(linkGroup.pinned(["a"])).toBe(false);
  });
});
