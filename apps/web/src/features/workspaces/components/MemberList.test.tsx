import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { MemberView } from "@open-doing/core/features/workspaces/service";

vi.mock("next-intl/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl/server")>();
  const { createTranslator } = await import("next-intl");
  const { default: zhMessages } = await import("@/i18n/messages/zh.json");

  return {
    ...actual,
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: "zh",
        messages: zhMessages as never,
        namespace: namespace as never,
      }),
  };
});

const { MemberList } = await import("./MemberList");
const { MemberRoleControl } = await import("./MemberRoleControl");
const { RemoveMemberButton } = await import("../members/components/RemoveMemberButton");

const OWNER_ID = "11111111-1111-1111-1111-111111111111";
const MEMBER_ID = "22222222-2222-2222-2222-222222222222";
const GUEST_ID = "33333333-3333-3333-3333-333333333333";
const ADMIN_ID = "44444444-4444-4444-4444-444444444444";

const PROJECT_OPTIONS = [
  { id: "aaaaaaaa-1111-1111-1111-111111111111", name: "官网改版" },
  { id: "aaaaaaaa-2222-2222-2222-222222222222", name: "移动 App" },
];

function member(
  id: string,
  role: "owner" | "admin" | "member" | "guest",
  name: string,
): MemberView {
  return {
    membership: {
      id: `membership-${id}`,
      workspaceId: "workspace-1",
      userId: id,
      role,
      joinedAt: "2026-01-01T00:00:00.000Z",
    },
    user: {
      id,
      uid: `doing_${id.slice(0, 4)}`,
      username: name,
      nickname: name,
      gender: null,
      email: null,
      phone: null,
    },
  };
}

function collectElements(node: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  out.push(node);
  collectElements((node.props as { children?: unknown }).children, out);
  return out;
}

function collectText(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (!isValidElement(node)) return out;
  collectText((node.props as { children?: unknown }).children, out);
  return out;
}

describe("MemberList", () => {
  const members = [
    member(OWNER_ID, "owner", "所有者"),
    member(ADMIN_ID, "admin", "管理员小王"),
    member(MEMBER_ID, "member", "成员小李"),
    member(GUEST_ID, "guest", "游客小张"),
  ];

  it("游客行显示白名单项目名，其他行为占位符", async () => {
    const element = await MemberList({
      members,
      actorRole: "owner",
      guestProjectNames: {
        [GUEST_ID]: ["移动 App", "官网改版"],
      },
      projectOptions: PROJECT_OPTIONS,
      workspaceSlug: "growth",
      canChangeRole: true,
      canRemoveMember: true,
      currentUserId: OWNER_ID,
    });
    const text = collectText(element).join(" ");

    expect(text).toContain("移动 App、官网改版");
  });

  it("owner 视角：成员行有更改角色与移除控件，owner 行没有", async () => {
    const element = await MemberList({
      members,
      actorRole: "owner",
      guestProjectNames: {},
      projectOptions: PROJECT_OPTIONS,
      workspaceSlug: "growth",
      canChangeRole: true,
      canRemoveMember: true,
      currentUserId: OWNER_ID,
    });
    const controls = collectElements(element).filter(
      (el) => el.type === MemberRoleControl,
    );
    const removes = collectElements(element).filter(
      (el) => el.type === RemoveMemberButton,
    );

    // admin/member/guest 三行有更改角色；owner 行不渲染。
    expect(controls.map((el) => (el.props as { userId: string }).userId).sort()).toEqual(
      [ADMIN_ID, GUEST_ID, MEMBER_ID].sort(),
    );
    // 移除按钮不含 owner 行与自己的行。
    expect(
      removes.map((el) => (el.props as { targetUserId: string }).targetUserId).sort(),
    ).toEqual([ADMIN_ID, GUEST_ID, MEMBER_ID].sort());
  });

  it("admin 视角：owner/admin 行无更改角色控件，且不出现管理员选项", async () => {
    const element = await MemberList({
      members,
      actorRole: "admin",
      guestProjectNames: {},
      projectOptions: PROJECT_OPTIONS,
      workspaceSlug: "growth",
      canChangeRole: true,
      canRemoveMember: true,
      currentUserId: OWNER_ID,
    });
    const controls = collectElements(element).filter(
      (el) => el.type === MemberRoleControl,
    );

    expect(
      controls.map((el) => (el.props as { userId: string }).userId).sort(),
    ).toEqual([GUEST_ID, MEMBER_ID].sort());
    for (const control of controls) {
      const props = control.props as { assignableRoles: string[] };
      expect(props.assignableRoles).toEqual(["member", "guest"]);
    }
  });

  it("只读视角（member）：不渲染任何操作控件", async () => {
    const element = await MemberList({
      members,
      actorRole: "member",
      guestProjectNames: {},
      projectOptions: PROJECT_OPTIONS,
    });
    const elements = collectElements(element);

    expect(elements.some((el) => el.type === MemberRoleControl)).toBe(false);
    expect(elements.some((el) => el.type === RemoveMemberButton)).toBe(false);
    expect(collectText(element).join(" ")).not.toContain("操作");
  });
});
