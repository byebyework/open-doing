import { and, asc, eq, inArray, or, type SQL } from "drizzle-orm";

import type { ProjectDependencyDirection, ProjectDependencyRef } from "@open-doing/types";

import { DomainError } from "../../lib/domain-error";
import type { DbClient } from "../../server/db/client";
import { db } from "../../server/db/client";
import { projectDependencies, projects } from "../../server/db/schema";

import { getGuestProjectIds, getMembership } from "../workspaces/permissions";

import { recordProjectActivity } from "./activities";

/** 依赖边校验与环检查的作用域：统一为项目所属工作空间。 */
export type ProjectDependencyScope = { workspaceId: string };

/**
 * 依赖读路径：按方向分组的对方项目 chip（name 升序，含 slug 供跳转）。
 *
 * 可见性随 viewer：非成员返回空；guest 仅看到白名单内对方项目（且本项目
 * 本身须在白名单内），避免泄露未授权项目名称；owner/admin/member 可见全部。
 */
export async function listProjectDependencies(
  projectId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<{ blocking: ProjectDependencyRef[]; blockedBy: ProjectDependencyRef[] }> {
  const empty = { blocking: [], blockedBy: [] };

  const [project] = await client
    .select({ workspaceId: projects.workspaceId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) return empty;

  const membership = await getMembership(project.workspaceId, viewerId, client);
  if (!membership) return empty;

  let visibility: SQL | undefined;
  if (membership.role === "guest") {
    const guestProjectIds = await getGuestProjectIds(
      project.workspaceId,
      viewerId,
      client,
    );
    if (!guestProjectIds.includes(projectId)) return empty;
    visibility = inArray(projects.id, guestProjectIds);
  }

  const blocking = await client
    .select({ id: projects.id, name: projects.name, slug: projects.slug })
    .from(projectDependencies)
    .innerJoin(projects, eq(projectDependencies.blockedId, projects.id))
    .where(
      visibility
        ? and(eq(projectDependencies.blockerId, projectId), visibility)!
        : eq(projectDependencies.blockerId, projectId),
    )
    .orderBy(asc(projects.name));

  const blockedBy = await client
    .select({ id: projects.id, name: projects.name, slug: projects.slug })
    .from(projectDependencies)
    .innerJoin(projects, eq(projectDependencies.blockerId, projects.id))
    .where(
      visibility
        ? and(eq(projectDependencies.blockedId, projectId), visibility)!
        : eq(projectDependencies.blockedId, projectId),
    )
    .orderBy(asc(projects.name));

  return { blocking, blockedBy };
}

async function loadScopeEdges(
  scope: ProjectDependencyScope,
  client: DbClient,
): Promise<Array<{ blockerId: string; blockedId: string }>> {
  return client
    .select({ blockerId: projectDependencies.blockerId, blockedId: projectDependencies.blockedId })
    .from(projectDependencies)
    .innerJoin(projects, eq(projectDependencies.blockerId, projects.id))
    .where(eq(projects.workspaceId, scope.workspaceId));
}

function hasCycle(edges: Array<{ blockerId: string; blockedId: string }>): boolean {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const next = adjacency.get(edge.blockerId) ?? [];
    next.push(edge.blockedId);
    adjacency.set(edge.blockerId, next);
  }

  // WHY: 三色 DFS——1 = 当前递归栈（遇回边即环），2 = 已完结子图。
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (node: string): boolean => {
    const current = state.get(node) ?? 0;
    if (current === 1) return true;
    if (current === 2) return false;
    state.set(node, 1);
    for (const next of adjacency.get(node) ?? []) {
      if (visit(next)) return true;
    }
    state.set(node, 2);
    return false;
  };

  for (const node of adjacency.keys()) {
    if (visit(node)) return true;
  }
  return false;
}

async function assertTargetsInScope(
  scope: ProjectDependencyScope,
  targetIds: string[],
  client: DbClient,
): Promise<void> {
  if (targetIds.length === 0) return;

  const rows = await client
    .select({ id: projects.id, workspaceId: projects.workspaceId })
    .from(projects)
    .where(inArray(projects.id, targetIds));

  if (
    rows.length !== targetIds.length ||
    rows.some((row) => row.workspaceId !== scope.workspaceId)
  ) {
    throw new DomainError("依赖项目不存在或不在同一空间", undefined, {
      key: "dependencyTargetInvalid",
    });
  }
}

export async function resolveProjectRefs(
  ids: string[],
  client: DbClient = db,
): Promise<ProjectDependencyRef[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];

  const rows = await client
    .select({ id: projects.id, name: projects.name, slug: projects.slug })
    .from(projects)
    .where(inArray(projects.id, unique));
  const byId = new Map(rows.map((row) => [row.id, row]));

  return unique
    .filter((id) => byId.has(id))
    .map((id) => byId.get(id)!);
}

/** 按方向对 from/to 做集合 diff，各落一条 dependency_added / dependency_removed 动态。 */
export async function recordDependencyDiffActivity(
  input: {
    projectId: string;
    actorId: string;
    direction: ProjectDependencyDirection;
    fromIds: string[];
    toIds: string[];
    resolve: (ids: string[], client: DbClient) => Promise<ProjectDependencyRef[]>;
  },
  client: DbClient,
): Promise<void> {
  const from = new Set(input.fromIds);
  const to = new Set(input.toIds);
  const addedIds = [...to].filter((id) => !from.has(id));
  const removedIds = [...from].filter((id) => !to.has(id));

  if (addedIds.length > 0) {
    const addedRefs = await input.resolve(addedIds, client);
    await recordProjectActivity(
      {
        projectId: input.projectId,
        actorId: input.actorId,
        type: "dependency_added",
        payload: { kind: "refs", direction: input.direction, from: [], to: addedRefs },
      },
      client,
    );
  }

  if (removedIds.length > 0) {
    const removedRefs = await input.resolve(removedIds, client);
    await recordProjectActivity(
      {
        projectId: input.projectId,
        actorId: input.actorId,
        type: "dependency_removed",
        payload: { kind: "refs", direction: input.direction, from: removedRefs, to: [] },
      },
      client,
    );
  }
}

/**
 * 全量覆写本项目两个方向的依赖边：去重 → 自环 / 同空间 / 禁环校验
 * （环检查基于最终边集合：scope 内既有边去掉本项目边 ∪ 新输入）→
 * 删旧插新 → 每方向按差集落 activity。
 */
export async function syncProjectDependencies(
  input: {
    scope: ProjectDependencyScope;
    projectId: string;
    actorId: string;
    blocking: string[];
    blockedBy: string[];
  },
  client: DbClient = db,
): Promise<void> {
  const blocking = [...new Set(input.blocking)];
  const blockedBy = [...new Set(input.blockedBy)];

  if (blocking.includes(input.projectId) || blockedBy.includes(input.projectId)) {
    throw new DomainError("项目不能依赖自己", undefined, { key: "dependencySelf" });
  }

  const targetIds = [...new Set([...blocking, ...blockedBy])];
  await assertTargetsInScope(input.scope, targetIds, client);

  const scopeEdges = await loadScopeEdges(input.scope, client);
  const finalEdges = [
    ...scopeEdges.filter(
      (edge) => edge.blockerId !== input.projectId && edge.blockedId !== input.projectId,
    ),
    ...blocking.map((blockedId) => ({ blockerId: input.projectId, blockedId })),
    ...blockedBy.map((blockerId) => ({ blockerId, blockedId: input.projectId })),
  ];
  if (hasCycle(finalEdges)) {
    throw new DomainError("依赖关系不能形成循环", undefined, { key: "dependencyCycle" });
  }

  const ownRows = await client
    .select({ blockerId: projectDependencies.blockerId, blockedId: projectDependencies.blockedId })
    .from(projectDependencies)
    .where(
      or(
        eq(projectDependencies.blockerId, input.projectId),
        eq(projectDependencies.blockedId, input.projectId),
      ),
    );
  const existingBlocking = ownRows
    .filter((row) => row.blockerId === input.projectId)
    .map((row) => row.blockedId);
  const existingBlockedBy = ownRows
    .filter((row) => row.blockedId === input.projectId)
    .map((row) => row.blockerId);

  await client.transaction(async (tx) => {
    await tx
      .delete(projectDependencies)
      .where(
        or(
          eq(projectDependencies.blockerId, input.projectId),
          eq(projectDependencies.blockedId, input.projectId),
        ),
      );

    if (blocking.length > 0) {
      await tx
        .insert(projectDependencies)
        .values(blocking.map((blockedId) => ({ blockerId: input.projectId, blockedId })));
    }
    if (blockedBy.length > 0) {
      await tx
        .insert(projectDependencies)
        .values(blockedBy.map((blockerId) => ({ blockerId, blockedId: input.projectId })));
    }

    await recordDependencyDiffActivity(
      {
        projectId: input.projectId,
        actorId: input.actorId,
        direction: "blocking",
        fromIds: existingBlocking,
        toIds: blocking,
        resolve: resolveProjectRefs,
      },
      tx,
    );
    await recordDependencyDiffActivity(
      {
        projectId: input.projectId,
        actorId: input.actorId,
        direction: "blockedBy",
        fromIds: existingBlockedBy,
        toIds: blockedBy,
        resolve: resolveProjectRefs,
      },
      tx,
    );
  });
}

/** direction → 边的两端：blocking = 本项目挡住 target；blockedBy = target 挡住本项目。 */
function dependencyEdge(
  projectId: string,
  targetId: string,
  direction: ProjectDependencyDirection,
): { blockerId: string; blockedId: string } {
  return direction === "blocking"
    ? { blockerId: projectId, blockedId: targetId }
    : { blockerId: targetId, blockedId: projectId };
}

/**
 * 即时新增一条依赖边（无权限校验，权限在 service 薄包装）：
 * 自环 / 同空间校验 → 已存在则幂等返回 → 环检查（既有边 ∪ 新边）→
 * `onConflictDoNothing` 插入 → 落一条 `dependency_added`（payload 带 direction）。
 */
export async function addProjectDependency(
  input: {
    scope: ProjectDependencyScope;
    projectId: string;
    actorId: string;
    direction: ProjectDependencyDirection;
    targetId: string;
  },
  client: DbClient = db,
): Promise<void> {
  if (input.targetId === input.projectId) {
    throw new DomainError("项目不能依赖自己", undefined, { key: "dependencySelf" });
  }
  await assertTargetsInScope(input.scope, [input.targetId], client);

  const edge = dependencyEdge(input.projectId, input.targetId, input.direction);

  const [existing] = await client
    .select({ id: projectDependencies.id })
    .from(projectDependencies)
    .where(
      and(
        eq(projectDependencies.blockerId, edge.blockerId),
        eq(projectDependencies.blockedId, edge.blockedId),
      ),
    )
    .limit(1);
  if (existing) return;

  const scopeEdges = await loadScopeEdges(input.scope, client);
  if (hasCycle([...scopeEdges, edge])) {
    throw new DomainError("依赖关系不能形成循环", undefined, { key: "dependencyCycle" });
  }

  const inserted = await client
    .insert(projectDependencies)
    .values(edge)
    .onConflictDoNothing()
    .returning({ id: projectDependencies.id });
  if (inserted.length === 0) return;

  const [targetRef] = await resolveProjectRefs([input.targetId], client);
  await recordProjectActivity(
    {
      projectId: input.projectId,
      actorId: input.actorId,
      type: "dependency_added",
      payload: {
        kind: "refs",
        direction: input.direction,
        from: [],
        to: targetRef ? [targetRef] : [],
      },
    },
    client,
  );
}

/**
 * 即时删除一条依赖边（无权限校验）：先读既有边（取 names + 存在性）→
 * 边不存在则幂等返回 → delete → 落一条 `dependency_removed`（payload 带 direction）。
 */
export async function removeProjectDependency(
  input: {
    projectId: string;
    actorId: string;
    direction: ProjectDependencyDirection;
    targetId: string;
  },
  client: DbClient = db,
): Promise<void> {
  const edge = dependencyEdge(input.projectId, input.targetId, input.direction);

  const [existing] = await client
    .select({ id: projectDependencies.id })
    .from(projectDependencies)
    .where(
      and(
        eq(projectDependencies.blockerId, edge.blockerId),
        eq(projectDependencies.blockedId, edge.blockedId),
      ),
    )
    .limit(1);
  if (!existing) return;

  const [targetRef] = await resolveProjectRefs([input.targetId], client);

  await client
    .delete(projectDependencies)
    .where(
      and(
        eq(projectDependencies.blockerId, edge.blockerId),
        eq(projectDependencies.blockedId, edge.blockedId),
      ),
    );

  await recordProjectActivity(
    {
      projectId: input.projectId,
      actorId: input.actorId,
      type: "dependency_removed",
      payload: {
        kind: "refs",
        direction: input.direction,
        from: targetRef ? [targetRef] : [],
        to: [],
      },
    },
    client,
  );
}
