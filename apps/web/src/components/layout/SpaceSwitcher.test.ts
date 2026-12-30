import { describe, expect, it } from "vitest";

import { selectedSpaceKey } from "./SpaceSwitcher";

describe("selectedSpaceKey", () => {
  it("/space/{slug} 命中对应工作空间", () => {
    expect(selectedSpaceKey("/space/growth", ["growth", "ops"])).toBe("growth");
  });

  it("工作空间子路径（任务/项目）仍命中该工作空间", () => {
    expect(
      selectedSpaceKey("/space/growth/projects/p1/tasks/t1", ["growth", "ops"]),
    ).toBe("growth");
  });

  it("无个人空间特判：/space/personal 不命中任何工作空间", () => {
    expect(selectedSpaceKey("/space/personal", ["growth"])).toBeNull();
    expect(selectedSpaceKey("/space/personal/tasks/t1", ["growth"])).toBeNull();
  });

  it("非我的工作空间不选中", () => {
    expect(selectedSpaceKey("/space/ops", ["growth"])).toBeNull();
  });

  it("不在 workspaceSlugs 中的空间不选中", () => {
    expect(selectedSpaceKey("/space/unknown-team", ["growth"])).toBeNull();
  });

  it("其他路由不选中任何空间", () => {
    expect(selectedSpaceKey("/invites", ["growth"])).toBeNull();
  });

  it("新建工作空间页不选中任何空间", () => {
    expect(selectedSpaceKey("/workspaces/new", ["growth"])).toBeNull();
  });

  it("凭码加入页不选中任何空间", () => {
    expect(selectedSpaceKey("/workspaces/join", ["growth"])).toBeNull();
  });
});

describe("selectedSpaceKey urlSpace 分支", () => {
  const slugs = ["growthx", "lab"];
  it("非空间路由 + ambient 工作空间 slug → 返回该 slug", () => {
    expect(selectedSpaceKey("/about", slugs, "growthx")).toBe("growthx");
  });
  it("非空间路由无 ambient → null（现状）", () => {
    expect(selectedSpaceKey("/about", slugs)).toBeNull();
  });
  it("ambient 由调用方白名单过滤（resolveAmbientSpaceRef）后透传", () => {
    // personal 已不被 resolveAmbientSpaceRef 放行，这里只覆盖透传语义。
    expect(selectedSpaceKey("/invites", slugs, "growthx")).toBe("growthx");
  });
  it("空间路由忽略 ambient（pathname 为准）", () => {
    expect(selectedSpaceKey("/space/lab/dashboard", slugs, "growthx")).toBe("lab");
  });
});
