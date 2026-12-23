import { describe, expect, it } from "vitest";

import {
  readSearchParam,
  readSearchParamValues,
  writeSearchParam,
  writeSearchParamValues,
} from "./list-view-url";

describe("list view URL params", () => {
  it("reads scalar values from Next.js search-param bags", () => {
    expect(readSearchParam({ q: "alpha", page: ["2"] }, "q")).toBe("alpha");
    expect(readSearchParam({ page: ["2"] }, "page")).toBe("2");
    expect(readSearchParam({}, "missing")).toBeUndefined();
  });

  it("supports comma-separated and repeated values and removes duplicates", () => {
    const bag = { status: "in_progress,completed", priority: ["high,medium", "high"] };
    expect(readSearchParamValues(bag, "status")).toEqual(["in_progress", "completed"]);
    expect(readSearchParamValues(bag, "priority")).toEqual(["high", "medium"]);
    expect(
      readSearchParamValues(new URLSearchParams("tag=a&tag=b&tag=a"), "tag"),
    ).toEqual(["a", "b"]);
    expect(readSearchParamValues({ status: " , " }, "status")).toEqual([]);
  });

  it("writes and clears values", () => {
    const params = new URLSearchParams("keep=1");
    writeSearchParamValues(params, "status", ["in_progress", "completed"]);
    writeSearchParam(params, "page", 2);
    expect(params.toString()).toBe("keep=1&status=in_progress%2Ccompleted&page=2");

    writeSearchParamValues(params, "status", []);
    writeSearchParam(params, "page", null);
    expect(params.toString()).toBe("keep=1");
  });
});
