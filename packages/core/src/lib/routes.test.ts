import { describe, expect, it } from "vitest";
import {
  createWorkspaceHref,
  documentHref,
  documentsHref,
  invitesHref,
  joinWorkspaceHref,
  moduleHref,
  momentsHref,
  resolveAmbientSpaceRef,
  spaceDashboardHref,
  isSpacePathname,
  workspaceProjectHref,
  workspaceProjectNewHref,
  workspaceSettingsHref,
  workspaceTaskHref,
  type SpaceModule,
} from "./routes";

describe("spaceDashboardHref", () => {
  it("拼接 /space/{workspaceSlug}/dashboard", () => {
    expect(spaceDashboardHref("alice")).toBe("/space/alice/dashboard");
    expect(spaceDashboardHref("growth")).toBe("/space/growth/dashboard");
  });
});

describe("moduleHref", () => {
  it("拼接 /space/{workspaceSlug}/{module}", () => {
    expect(moduleHref("alice", "tasks")).toBe("/space/alice/tasks");
    expect(moduleHref("growth", "analysis")).toBe("/space/growth/analysis");
    expect(moduleHref("growth", "settings")).toBe("/space/growth/settings");
  });

  it("支持 projects 模块", () => {
    expect(moduleHref("alice", "projects")).toBe("/space/alice/projects");
    expect(moduleHref("growth", "projects")).toBe("/space/growth/projects");
  });
});

describe("workspaceTaskHref", () => {
  it("统一任务详情路由 /space/{workspaceSlug}/tasks/{taskRef}（编号或 uuid）", () => {
    expect(workspaceTaskHref("growth", "t1")).toBe("/space/growth/tasks/t1");
    expect(workspaceTaskHref("growth", "ENG-123")).toBe("/space/growth/tasks/ENG-123");
  });
});

describe("workspaceProjectHref", () => {
  it("拼接 /space/{workspaceSlug}/projects/{projectSlug}", () => {
    expect(workspaceProjectHref("growth", "site")).toBe(
      "/space/growth/projects/site",
    );
  });
});

describe("workspaceProjectNewHref", () => {
  it("拼接 /space/{workspaceSlug}/projects/new", () => {
    expect(workspaceProjectNewHref("growth")).toBe("/space/growth/projects/new");
  });
});

describe("workspaceSettingsHref", () => {
  it("拼接 /space/{workspaceSlug}/settings", () => {
    expect(workspaceSettingsHref("growth")).toBe("/space/growth/settings");
  });
});

describe("documents hrefs", () => {
  it("不带空间上下文时保持原固定路由", () => {
    expect(documentsHref()).toBe("/documents");
    expect(documentHref("doc-a")).toBe("/documents/doc-a");
  });

  it("携带 ambient 空间时追加编码后的 space 参数", () => {
    expect(documentsHref("growth")).toBe("/documents?space=growth");
    expect(documentHref("doc-a", "growth")).toBe(
      "/documents/doc-a?space=growth",
    );
    expect(documentsHref("团队 A")).toBe(
      "/documents?space=%E5%9B%A2%E9%98%9F%20A",
    );
  });
});

describe("moments routes", () => {
  it("returns top-level moments href", () => {
    expect(momentsHref()).toBe("/moments");
  });
  it("does not include moments in SpaceModule", () => {
    // @ts-expect-error moments 已不是 SpaceModule
    const removed: SpaceModule = "moments";
    expect(removed).toBe("moments");
  });
});

describe("invitesHref", () => {
  it("返回 /invites", () => {
    expect(invitesHref()).toBe("/invites");
  });
});

describe("createWorkspaceHref / joinWorkspaceHref", () => {
  it("返回 /workspaces/new 与 /workspaces/join", () => {
    expect(createWorkspaceHref()).toBe("/workspaces/new");
    expect(joinWorkspaceHref()).toBe("/workspaces/join");
  });
});

describe("resolveAmbientSpaceRef", () => {
  const slugs = ["growthx", "lab"];
  it("所属工作空间 slug 原样通过", () => {
    expect(resolveAmbientSpaceRef("growthx", slugs)).toBe("growthx");
  });
  it("personal 不再特殊放行；伪造 / 未知 slug 一律拒绝为 null", () => {
    expect(resolveAmbientSpaceRef("personal", slugs)).toBeNull();
    expect(resolveAmbientSpaceRef("personal", ["personal"])).toBe("personal");
    expect(resolveAmbientSpaceRef("evil", slugs)).toBeNull();
    expect(resolveAmbientSpaceRef(null, slugs)).toBeNull();
    expect(resolveAmbientSpaceRef(undefined, slugs)).toBeNull();
    expect(resolveAmbientSpaceRef("", slugs)).toBeNull();
  });
});

describe("isSpacePathname", () => {
  it("空间路由为 true", () => {
    expect(isSpacePathname("/space/alice/dashboard")).toBe(true);
    expect(isSpacePathname("/space/growthx")).toBe(true);
  });
  it("非空间路由为 false", () => {
    expect(isSpacePathname("/about")).toBe(false);
    expect(isSpacePathname("/invites")).toBe(false);
    expect(isSpacePathname("/")).toBe(false);
  });
});
