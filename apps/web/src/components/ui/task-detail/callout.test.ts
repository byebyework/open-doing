import { describe, expect, it } from "vitest";

import {
  assigneeCalloutKey,
  shouldShowAssigneeCallout,
} from "./callout";

const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

describe("shouldShowAssigneeCallout", () => {
  it("团队态当前用户就是责任人时显示", () => {
    expect(
      shouldShowAssigneeCallout({
        space: "team",
        currentUserId: ME,
        assigneeId: ME,
        canEdit: true,
      }),
    ).toBe(true);
  });

  it("团队态当前用户不是责任人时隐藏（即使拥有改派权限）", () => {
    // 旧实现用 canAssign 判断，owner/admin 会看到「你是此任务的责任人」。
    expect(
      shouldShowAssigneeCallout({
        space: "team",
        currentUserId: ME,
        assigneeId: OTHER,
        canEdit: true,
      }),
    ).toBe(false);
  });

  it("团队态缺少当前用户时不显示身份断言", () => {
    expect(
      shouldShowAssigneeCallout({
        space: "team",
        currentUserId: undefined,
        assigneeId: ME,
        canEdit: true,
      }),
    ).toBe(false);
  });

  it("团队态任务未指派时不显示", () => {
    expect(
      shouldShowAssigneeCallout({
        space: "team",
        currentUserId: ME,
        assigneeId: null,
        canEdit: true,
      }),
    ).toBe(false);
  });

  it("非责任人不显示 callout", () => {
    expect(
      shouldShowAssigneeCallout({
        currentUserId: ME,
        assigneeId: "someone-else",
        canEdit: true,
      }),
    ).toBe(false);
  });

  it("缺少当前用户时不显示 callout", () => {
    expect(
      shouldShowAssigneeCallout({
        currentUserId: null,
        assigneeId: ME,
        canEdit: true,
      }),
    ).toBe(false);
  });
});

describe("assigneeCalloutKey", () => {
  it("可编辑时返回带编辑说明的 key", () => {
    expect(assigneeCalloutKey(true)).toBe("assigneeCalloutEditable");
  });

  it("不可编辑时返回不含编辑说明的 key", () => {
    expect(assigneeCalloutKey(false)).toBe("assigneeCallout");
  });
});
