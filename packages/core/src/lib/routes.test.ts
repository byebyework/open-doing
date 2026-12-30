import { describe, expect, it } from "vitest";
import {
  createTeamHref,
  documentHref,
  documentsHref,
  invitesHref,
  joinTeamHref,
  moduleHref,
  momentsHref,
  personalProjectHref,
  personalTaskHref,
  resolveAmbientSpaceRef,
  spaceDashboardHref,
  isSpacePathname,
  teamProjectHref,
  teamProjectNewHref,
  teamSettingsHref,
  teamTaskHref,
  workspaceTaskHref,
  type SpaceModule,
} from "./routes";

describe("spaceDashboardHref", () => {
  it("拼接 /space/{spaceRef}/dashboard", () => {
    expect(spaceDashboardHref("personal")).toBe("/space/personal/dashboard");
    expect(spaceDashboardHref("growth")).toBe("/space/growth/dashboard");
  });
});

describe("moduleHref", () => {
  it("拼接 /space/{spaceRef}/{module}", () => {
    expect(moduleHref("personal", "tasks")).toBe("/space/personal/tasks");
    expect(moduleHref("growth", "analysis")).toBe("/space/growth/analysis");
    expect(moduleHref("growth", "settings")).toBe("/space/growth/settings");
  });

  it("支持 projects 模块", () => {
    expect(moduleHref("personal", "projects")).toBe("/space/personal/projects");
    expect(moduleHref("growth", "projects")).toBe("/space/growth/projects");
  });
});

describe("personalTaskHref", () => {
  it("拼接 /space/personal/tasks/{taskId}", () => {
    expect(personalTaskHref("t1")).toBe("/space/personal/tasks/t1");
  });
});

describe("personalProjectHref", () => {
  it("拼接 /space/personal/projects/{projectSlug}", () => {
    expect(personalProjectHref("site")).toBe("/space/personal/projects/site");
  });
});

describe("teamTaskHref", () => {
  it("拼接 /space/{teamSlug}/projects/{projectSlug}/tasks/{taskId}", () => {
    expect(teamTaskHref("growth", "site", "t1")).toBe(
      "/space/growth/projects/site/tasks/t1",
    );
  });
});

describe("workspaceTaskHref", () => {
  it("拼接 /space/{workspaceSlug}/tasks/{taskId}", () => {
    expect(workspaceTaskHref("growth", "t1")).toBe("/space/growth/tasks/t1");
  });
});

describe("teamProjectHref", () => {
  it("拼接 /space/{teamSlug}/projects/{projectSlug}", () => {
    expect(teamProjectHref("growth", "site")).toBe(
      "/space/growth/projects/site",
    );
  });
});

describe("teamProjectNewHref", () => {
  it("拼接 /space/{teamSlug}/projects/new", () => {
    expect(teamProjectNewHref("growth")).toBe("/space/growth/projects/new");
  });
});

describe("teamSettingsHref", () => {
  it("拼接 /space/{teamSlug}/settings", () => {
    expect(teamSettingsHref("growth")).toBe("/space/growth/settings");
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

describe("createTeamHref", () => {
  it("返回 /teams/new", () => {
    expect(createTeamHref()).toBe("/teams/new");
  });
});

describe("joinTeamHref", () => {
  it("返回 /teams/join", () => {
    expect(joinTeamHref()).toBe("/teams/join");
  });
});

describe("resolveAmbientSpaceRef", () => {
  const slugs = ["growthx", "lab"];
  it("personal 与所属团队 slug 原样通过", () => {
    expect(resolveAmbientSpaceRef("personal", slugs)).toBe("personal");
    expect(resolveAmbientSpaceRef("growthx", slugs)).toBe("growthx");
  });
  it("伪造 / 未知的 slug 一律拒绝为 null（安全：不渲染未知团队）", () => {
    expect(resolveAmbientSpaceRef("evil", slugs)).toBeNull();
    expect(resolveAmbientSpaceRef(null, slugs)).toBeNull();
    expect(resolveAmbientSpaceRef(undefined, slugs)).toBeNull();
    expect(resolveAmbientSpaceRef("", slugs)).toBeNull();
  });
});

describe("isSpacePathname", () => {
  it("空间路由为 true", () => {
    expect(isSpacePathname("/space/personal/dashboard")).toBe(true);
    expect(isSpacePathname("/space/growthx")).toBe(true);
  });
  it("非空间路由为 false", () => {
    expect(isSpacePathname("/about")).toBe(false);
    expect(isSpacePathname("/invites")).toBe(false);
    expect(isSpacePathname("/")).toBe(false);
  });
});
