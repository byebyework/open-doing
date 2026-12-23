import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROJECT_LIST_VIEW,
  parseProjectListView,
  projectListViewToParams,
  type ProjectListView,
} from "./project-list-view";

describe("project list view URL state", () => {
  it("falls back to defaults for missing or invalid params", () => {
    expect(parseProjectListView({})).toEqual(DEFAULT_PROJECT_LIST_VIEW);
    expect(
      parseProjectListView({
        status: "unknown,in_progress",
        priority: "urgent,high",
        sort: "magic",
        page: "-3",
      }),
    ).toMatchObject({
      statuses: ["in_progress"],
      priorities: ["high"],
      sort: "created_asc",
      page: 1,
    });
  });

  it("parses multiple values, repeated params, keyword and page", () => {
    const view = parseProjectListView({
      status: ["in_progress,completed"],
      priority: ["high", "medium"],
      tag: "t1,t2",
      q: " 官网 ",
      sort: "due_asc",
      page: "3",
    });
    expect(view).toEqual({
      statuses: ["in_progress", "completed"],
      priorities: ["high", "medium"],
      tagIds: ["t1", "t2"],
      keyword: "官网",
      sort: "due_asc",
      page: 3,
    });
  });

  it("drops tags outside the available tag set", () => {
    const view = parseProjectListView(
      { tag: "t1,missing" },
      new Set(["t1"]),
    );
    expect(view.tagIds).toEqual(["t1"]);
  });

  it("round-trips through compact URL params and preserves unrelated params", () => {
    const view: ProjectListView = {
      ...DEFAULT_PROJECT_LIST_VIEW,
      statuses: ["in_progress", "completed"],
      priorities: ["high"],
      tagIds: ["t1"],
      keyword: "官网",
      sort: "priority_desc" as const,
      page: 2,
    };
    const params = projectListViewToParams(view, new URLSearchParams("tab=tasks"));
    expect(params.get("tab")).toBe("tasks");
    expect(params.get("status")).toBe("in_progress,completed");
    expect(params.get("priority")).toBe("high");
    expect(params.get("tag")).toBe("t1");
    expect(params.get("q")).toBe("官网");
    expect(params.get("sort")).toBe("priority_desc");
    expect(params.get("page")).toBe("2");
    expect(parseProjectListView(params)).toEqual(view);
  });

  it("omits default values from the URL", () => {
    const params = projectListViewToParams(DEFAULT_PROJECT_LIST_VIEW);
    expect(params.toString()).toBe("");
  });
});
