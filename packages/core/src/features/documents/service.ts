import { and, asc, desc, eq, ilike, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";

import { recordProjectActivity } from "../projects/activities";
import { resolveVisibleProject } from "../projects/service";
import { resolveVisibleTask } from "../tasks/service";
import {
  can,
  canAccessProject,
  getGuestProjectIds,
  getMembership,
  type WorkspaceRole,
} from "../workspaces/permissions";
import { DomainError } from "../../lib/domain-error";
import { isUuid } from "../../lib/task-fields";
import { db, type DbClient } from "../../server/db/client";
import {
  documentLinks,
  documentPins,
  documents,
  projects,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  type ProjectActivityPayload,
} from "../../server/db/schema";
import {
  canCreateDocument,
  canDeleteDocument,
  canEditDocument,
  type DocLocation,
} from "./permissions";

export type { DocLocation };

/** 文档所在空间：私有（owner 本人）或工作空间。 */
export type DocSpace =
  | { kind: "private"; ownerId: string }
  | { kind: "workspace"; workspaceId: string };

/** 跨边界传递的文档领域模型（展示名由服务层解析好）。 */
export interface Document {
  id: string;
  parentId: string | null;
  locationType: DocLocation;
  workspaceId: string | null;
  ownerId: string | null;
  locationProjectId: string | null;
  title: string;
  content: string;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export type DocumentErrorKey =
  | "documents.notFound"
  | "documents.deleteDenied"
  | "documents.titleRequired"
  | "documents.privateLinkUpgradeRequired";

/** 文档领域错误：key 进 `documents` 命名空间，由 action / route 层翻译。 */
export class DocumentError extends DomainError {
  constructor(message: string, key: DocumentErrorKey, field?: string) {
    super(message, field, { key });
    this.name = "DocumentError";
  }
}

type DocumentRow = typeof documents.$inferSelect;

function notFound(): DocumentError {
  return new DocumentError("文档不存在或无权访问", "documents.notFound");
}

/** LIKE/ILIKE 按字面匹配：转义 `%`、`_` 与转义符 `\` 本身（PG 默认转义符为反斜杠）。 */
function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

/** 作者展示名（昵称优先，回退用户名）。 */
async function displayNameOf(
  userId: string,
  client: DbClient,
): Promise<{ name: string; username: string | null }> {
  const [row] = await client
    .select({ name: users.name, username: users.username })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? { name: "", username: null };
}

/** 数据库行 -> 可跨边界传递的领域 Document（展示名：昵称优先，回退用户名）。 */
function toDocument(row: DocumentRow, creatorName: string, creatorUsername: string | null): Document {
  return {
    id: row.id,
    parentId: row.parentId,
    locationType: row.locationType,
    workspaceId: row.workspaceId,
    ownerId: row.ownerId,
    locationProjectId: row.locationProjectId,
    title: row.title,
    content: row.content,
    createdById: row.createdById,
    createdByName: creatorName || creatorUsername || "",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * 读取文档行并判定 viewer 可见性；不可见 / 不存在 / 非法 id 一律返回 null。
 *
 * location 冗余落在每行上（子文档复制父文档，父迁移时同步子树），可见性
 * 直接按自身行判定：private → viewer 是 owner；workspace → owner / admin /
 * member；project → 成员，或 guest 且项目在白名单内。不可见一律按不存在
 * 处理，不泄露存在性。
 */
async function findVisibleDocument(
  documentId: string,
  viewerId: string,
  client: DbClient,
): Promise<{
  row: DocumentRow;
  creatorName: string;
  creatorUsername: string | null;
  role: WorkspaceRole | null;
} | null> {
  if (!isUuid(documentId)) return null;

  const [found] = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documents)
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(eq(documents.id, documentId))
    .limit(1);
  if (!found) return null;

  const role = found.row.workspaceId
    ? ((await getMembership(found.row.workspaceId, viewerId, client))?.role ?? null)
    : null;
  let visible: boolean;
  if (found.row.locationType === "private") {
    visible = found.row.ownerId === viewerId;
  } else if (found.row.locationType === "workspace") {
    visible = role === "owner" || role === "admin" || role === "member";
  } else if (found.row.locationProjectId === null || found.row.workspaceId === null) {
    visible = false;
  } else if (role !== "guest") {
    visible = role !== null;
  } else {
    const guestProjectIds = await getGuestProjectIds(found.row.workspaceId, viewerId, client);
    visible = canAccessProject(role, guestProjectIds, found.row.locationProjectId);
  }
  if (!visible) return null;

  return {
    row: found.row,
    creatorName: found.creatorName ?? "",
    creatorUsername: found.creatorUsername,
    role,
  };
}

/** 显式传入的标题不允许空白（无标题文档用缺省空串表达，不走本校验）。 */
function assertTitleNotBlank(title: string | undefined, key: "documents.titleRequired"): void {
  if (title !== undefined && title.trim() === "") {
    throw new DocumentError("标题不能为空", key, "title");
  }
}

/** 收集根文档与其全部后代 id（层级不限，逐层下探）。 */
async function collectSubtreeIds(rootId: string, client: DbClient): Promise<string[]> {
  const ids = [rootId];
  let frontier = [rootId];
  while (frontier.length > 0) {
    const children = await client
      .select({ id: documents.id })
      .from(documents)
      .where(inArray(documents.parentId, frontier));
    if (children.length === 0) break;
    frontier = children.map((child) => child.id);
    ids.push(...frontier);
  }
  return ids;
}

/** 把整棵子树的 location 冗余字段刷成给定值（父迁移时保持子树一致）。 */
async function applyLocationToSubtree(
  rootId: string,
  location: { locationType: DocLocation; workspaceId: string | null; ownerId: string | null; locationProjectId: string | null },
  client: DbClient,
): Promise<void> {
  const ids = await collectSubtreeIds(rootId, client);
  await client
    .update(documents)
    .set(location)
    .where(inArray(documents.id, ids));
}

/**
 * 创建文档。默认 private 空标题（「无标题文档」立即创建流）；
 * workspace / project location 须在工作空间且 actor 是 owner / admin /
 * member（guest 只读）；project location 须属于该工作空间。带 parentId 时
 * 按子文档创建：父须与 space 同空间且对 actor 可见，location 字段冗余
 * 复制父文档。
 */
export async function createDocument(
  input: {
    actorId: string;
    space: DocSpace;
    title?: string;
    content?: string;
    locationType?: DocLocation;
    locationProjectId?: string;
    parentId?: string;
    client?: DbClient;
  },
): Promise<Document> {
  const client = input.client ?? db;
  assertTitleNotBlank(input.title, "documents.titleRequired");

  if (input.parentId !== undefined) {
    if (!isUuid(input.parentId)) throw notFound();
    const parent = await findVisibleDocument(input.parentId, input.actorId, client);
    if (!parent) throw notFound();
    if (parent.row.locationType !== "private" && !canCreateDocument(parent.role)) {
      throw notFound();
    }

    // 父文档必须与本调用声明的空间一致：private 父只属于其 owner 的私有空间。
    const parentSpace: DocSpace =
      parent.row.locationType === "private"
        ? { kind: "private", ownerId: parent.row.ownerId! }
        : { kind: "workspace", workspaceId: parent.row.workspaceId! };
    const sameSpace =
      input.space.kind === "private"
        ? parentSpace.kind === "private" && parentSpace.ownerId === input.space.ownerId
        : parentSpace.kind === "workspace" && parentSpace.workspaceId === input.space.workspaceId;
    if (!sameSpace) throw notFound();

    // 私有父文档只有作者本人可见，子文档归属沿用作者；工作空间父文档归属工作空间。
    const [row] = await client
      .insert(documents)
      .values({
        workspaceId: parent.row.workspaceId,
        ownerId: parent.row.locationType === "private" ? input.actorId : null,
        locationType: parent.row.locationType,
        locationProjectId: parent.row.locationProjectId,
        parentId: input.parentId,
        title: input.title ?? "",
        content: input.content ?? "",
        createdById: input.actorId,
      })
      .returning();
    const actor = await displayNameOf(input.actorId, client);
    return toDocument(row!, actor.name, actor.username);
  }

  const locationType = input.locationType ?? "private";
  if (locationType === "private") {
    if (input.space.kind === "private") {
      if (input.actorId !== input.space.ownerId) throw notFound();
    } else {
      const membership = await getMembership(input.space.workspaceId, input.actorId, client);
      if (!membership || !canCreateDocument(membership.role)) throw notFound();
    }
    const [row] = await client
      .insert(documents)
      .values({
        workspaceId: null,
        ownerId: input.actorId,
        locationType,
        locationProjectId: null,
        title: input.title ?? "",
        content: input.content ?? "",
        createdById: input.actorId,
      })
      .returning();
    const actor = await displayNameOf(input.actorId, client);
    return toDocument(row!, actor.name, actor.username);
  }

  if (input.space.kind !== "workspace") throw notFound();
  const membership = await getMembership(input.space.workspaceId, input.actorId, client);
  if (!membership || !canCreateDocument(membership.role)) throw notFound();

  let locationProjectId: string | null = null;
  if (locationType === "project") {
    if (!input.locationProjectId || !isUuid(input.locationProjectId)) throw notFound();
    const [project] = await client
      .select({ workspaceId: projects.workspaceId })
      .from(projects)
      .where(eq(projects.id, input.locationProjectId))
      .limit(1);
    if (!project || project.workspaceId !== input.space.workspaceId) throw notFound();
    locationProjectId = input.locationProjectId;
  }

  const [row] = await client
    .insert(documents)
    .values({
      workspaceId: input.space.workspaceId,
      ownerId: null,
      locationType,
      locationProjectId,
      title: input.title ?? "",
      content: input.content ?? "",
      createdById: input.actorId,
    })
    .returning();
  const actor = await displayNameOf(input.actorId, client);
  return toDocument(row!, actor.name, actor.username);
}

/** 读取单篇文档；不可见 / 不存在一律 `documents.notFound`。 */
export async function getDocument(
  documentId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Document> {
  const found = await findVisibleDocument(documentId, viewerId, client);
  if (!found) throw notFound();
  return toDocument(found.row, found.creatorName, found.creatorUsername);
}

/** 编辑内容（可见即可编辑的协作语义）；不可见按不存在处理，成功刷 updatedAt。 */
export async function updateDocument(
  input: {
    documentId: string;
    actorId: string;
    title?: string;
    content?: string;
    client?: DbClient;
  },
): Promise<Document> {
  const client = input.client ?? db;
  assertTitleNotBlank(input.title, "documents.titleRequired");

  const found = await findVisibleDocument(input.documentId, input.actorId, client);
  if (!found) throw notFound();
  if (
    !canEditDocument({
      locationType: found.row.locationType,
      ownerId: found.row.ownerId,
      actorId: input.actorId,
      role: found.role,
    })
  ) {
    throw notFound();
  }

  const [row] = await client
    .update(documents)
    .set({
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      updatedAt: new Date(),
    })
    .where(eq(documents.id, input.documentId))
    .returning();
  return toDocument(row!, found.creatorName, found.creatorUsername);
}

/**
 * 迁移根文档 location（Share 弹窗 / Move to 菜单同源；子文档不可迁移）。
 *
 * 迁移后整棵子树的 location 冗余字段同步刷新。目标校验：
 * - private → 归属迁移者本人；仅作者可私有化（WHY: 删除权始终跟着
 *   `createdById`，非作者私有化会造出「可见者删不掉、作者看不见」的
 *   永久孤儿，故非作者的 private 迁移按不存在拒绝）；
 * - workspace → 文档当前所属工作空间（guest 不可；private 文档没有工作空间
 *   上下文，按不存在拒绝——Share 面板对私有文档只提供 私有 / 项目）；
 * - project → 项目须属于文档当前工作空间；private 文档迁移时须是目标项目
 *   所在工作空间的非 guest 成员（私有文档从无工作空间迁出）。
 *
 * 迁移不刷 updatedAt、不写 activity（spec：location 迁移不写动态）。
 */
export async function migrateLocation(
  input: {
    documentId: string;
    actorId: string;
    locationType: DocLocation;
    locationProjectId?: string;
    client?: DbClient;
  },
): Promise<Document> {
  const client = input.client ?? db;
  const found = await findVisibleDocument(input.documentId, input.actorId, client);
  if (!found) throw notFound();
  // 仅根文档可迁移：子文档的共享即父文档的共享（spec）。
  if (found.row.parentId !== null) throw notFound();
  if (
    !canEditDocument({
      locationType: found.row.locationType,
      ownerId: found.row.ownerId,
      actorId: input.actorId,
      role: found.role,
    })
  ) {
    throw notFound();
  }

  const { row } = found;
  if (input.locationType === "private") {
    if (row.createdById !== input.actorId) throw notFound();
    await applyLocationToSubtree(
      row.id,
      { locationType: "private", workspaceId: null, ownerId: input.actorId, locationProjectId: null },
      client,
    );
  } else if (input.locationType === "workspace") {
    if (row.workspaceId === null) throw notFound();
    await applyLocationToSubtree(
      row.id,
      { locationType: "workspace", workspaceId: row.workspaceId, ownerId: null, locationProjectId: null },
      client,
    );
  } else {
    if (!input.locationProjectId || !isUuid(input.locationProjectId)) throw notFound();
    const [project] = await client
      .select({ workspaceId: projects.workspaceId })
      .from(projects)
      .where(eq(projects.id, input.locationProjectId))
      .limit(1);
    if (!project) throw notFound();
    if (row.workspaceId !== null && project.workspaceId !== row.workspaceId) throw notFound();
    const targetRole =
      row.workspaceId === null
        ? ((await getMembership(project.workspaceId, input.actorId, client))?.role ?? null)
        : found.role;
    if (!can(targetRole, "workspace:manage_projects")) throw notFound();
    await applyLocationToSubtree(
      row.id,
      {
        locationType: "project",
        workspaceId: project.workspaceId,
        ownerId: null,
        locationProjectId: input.locationProjectId,
      },
      client,
    );
  }

  return getDocument(input.documentId, input.actorId, client);
}

/** 挂靠目标（已对 actor 校验存在与可见）：工作空间目标携带升级所需的落点项目。 */
type LinkTarget = {
  kind: "workspace";
  workspaceId: string;
  projectId: string | null;
  taskProjectId: string | null;
};

/** 解析挂靠目标的存在性与 actor 可见性；不可见 / 不存在返回 null。 */
async function resolveLinkTarget(
  target: { projectId: string } | { taskId: string },
  actorId: string,
  client: DbClient,
): Promise<LinkTarget | null> {
  if ("projectId" in target) {
    const context = await resolveVisibleProject(actorId, target.projectId, client);
    if (!context) return null;
    return {
      kind: "workspace",
      workspaceId: context.workspaceId,
      projectId: target.projectId,
      taskProjectId: null,
    };
  }

  const context = await resolveVisibleTask(target.taskId, actorId, client);
  if (!context) return null;
  return {
    kind: "workspace",
    workspaceId: context.task.workspaceId,
    projectId: null,
    taskProjectId: context.task.projectId,
  };
}

/**
 * 挂靠文档到项目 / 任务（纯引用，不授予可见性）。
 *
 * 校验：文档对 actor 可见且可编辑（guest 只读）+ 目标对 actor 可见 +
 * 同空间（工作空间文档只能挂同工作空间对象），否则一律 `documents.notFound`。
 * 私有文档挂到工作空间对象时走两阶段升级：未传 `allowShareUpgrade` 抛
 * `documents.privateLinkUpgradeRequired`（action 层据此弹确认）；确认后
 * location 迁移到目标对应值（项目 / 任务所属项目）并同步子树。重复挂靠
 * 幂等 no-op。项目侧挂靠写 `document_linked` activity（任务侧不写）。
 */
export async function linkDocument(
  input: {
    documentId: string;
    actorId: string;
    target: { projectId: string } | { taskId: string };
    allowShareUpgrade?: boolean;
    client?: DbClient;
  },
): Promise<void> {
  const client = input.client ?? db;
  const found = await findVisibleDocument(input.documentId, input.actorId, client);
  if (!found) throw notFound();
  if (
    !canEditDocument({
      locationType: found.row.locationType,
      ownerId: found.row.ownerId,
      actorId: input.actorId,
      role: found.role,
    })
  ) {
    throw notFound();
  }
  const target = await resolveLinkTarget(input.target, input.actorId, client);
  if (!target) throw notFound();

  const targetProjectId = target.projectId ?? target.taskProjectId;

  // 同空间校验：私有文档属于作者私有空间；升级目标是 actor 所在工作空间时不按跨空间拒绝。
  if (found.row.locationType !== "private" && found.row.workspaceId !== target.workspaceId) {
    throw notFound();
  }

  const [existing] = await client
    .select({ id: documentLinks.id })
    .from(documentLinks)
    .where(
      and(
        eq(documentLinks.documentId, input.documentId),
        "projectId" in input.target
          ? eq(documentLinks.projectId, input.target.projectId)
          : eq(documentLinks.taskId, input.target.taskId),
      ),
    )
    .limit(1);
  if (existing) return;

  if (found.row.locationType === "private") {
    if (!targetProjectId) throw notFound();
    const membership = await getMembership(target.workspaceId, input.actorId, client);
    if (!membership || !can(membership.role, "workspace:manage_projects")) throw notFound();
    if (!input.allowShareUpgrade) {
      throw new DocumentError(
        "该文档当前为私有，挂靠后将共享到对应工作空间 / 项目",
        "documents.privateLinkUpgradeRequired",
      );
    }
    await applyLocationToSubtree(
      found.row.id,
      {
        locationType: "project",
        workspaceId: target.workspaceId,
        ownerId: null,
        locationProjectId: targetProjectId,
      },
      client,
    );
  }

  const inserted = await client
    .insert(documentLinks)
    .values({
      documentId: input.documentId,
      projectId: "projectId" in input.target ? input.target.projectId : null,
      taskId: "taskId" in input.target ? input.target.taskId : null,
    })
    .onConflictDoNothing()
    .returning({ id: documentLinks.id });

  // WHY: 只有项目侧挂靠进项目时间线（append-only 审计流），任务侧不产生动态；
  // 竞态下 onConflictDoNothing 空返回视为已被并发请求挂靠，不重复留痕。
  if (inserted.length > 0 && "projectId" in input.target) {
    const payload: ProjectActivityPayload = {
      kind: "document_linked",
      name: found.row.title,
    };
    await recordProjectActivity(
      {
        projectId: input.target.projectId,
        actorId: input.actorId,
        type: "document_linked",
        payload,
      },
      client,
    );
  }
}

/**
 * 删除文档：作者本人或空间 owner / admin（成员删除他人文档抛
 * `documents.deleteDenied`）。子树与挂靠 / 置顶行由外键级联清理；
 * 已写入文档正文的对象存储图片成为孤儿，属可接受损耗（spec）。
 */
export async function deleteDocument(
  input: { documentId: string; actorId: string; client?: DbClient },
): Promise<void> {
  const client = input.client ?? db;
  const found = await findVisibleDocument(input.documentId, input.actorId, client);
  if (!found) throw notFound();

  if (
    !canDeleteDocument({
      role: found.role,
      actorId: input.actorId,
      createdById: found.row.createdById,
    })
  ) {
    throw new DocumentError("没有权限删除该文档", "documents.deleteDenied");
  }

  await client.delete(documents).where(eq(documents.id, input.documentId));
}

/** 解除挂靠；链不存在（含跨空间、文档不可见）一律 `documents.notFound`。 */
export async function unlinkDocument(
  input: {
    documentId: string;
    actorId: string;
    target: { projectId: string } | { taskId: string };
    client?: DbClient;
  },
): Promise<void> {
  const client = input.client ?? db;
  const found = await findVisibleDocument(input.documentId, input.actorId, client);
  if (!found) throw notFound();
  if (
    !canEditDocument({
      locationType: found.row.locationType,
      ownerId: found.row.ownerId,
      actorId: input.actorId,
      role: found.role,
    })
  ) {
    throw notFound();
  }

  const [link] = await client
    .select({ id: documentLinks.id })
    .from(documentLinks)
    .where(
      and(
        eq(documentLinks.documentId, input.documentId),
        "projectId" in input.target
          ? eq(documentLinks.projectId, input.target.projectId)
          : eq(documentLinks.taskId, input.target.taskId),
      ),
    )
    .limit(1);
  if (!link) throw notFound();

  await client.delete(documentLinks).where(eq(documentLinks.id, link.id));

  if ("projectId" in input.target) {
    const payload: ProjectActivityPayload = {
      kind: "document_unlinked",
      name: found.row.title,
    };
    await recordProjectActivity(
      {
        projectId: input.target.projectId,
        actorId: input.actorId,
        type: "document_unlinked",
        payload,
      },
      client,
    );
  }
}

/** 列出挂靠在某项目下的文档；宿主不可见按不存在拒绝。 */
export async function listProjectDocuments(
  projectId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Document[]> {
  const context = await resolveVisibleProject(viewerId, projectId, client);
  if (!context) throw notFound();

  const rows = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documentLinks)
    .innerJoin(documents, eq(documentLinks.documentId, documents.id))
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(
      and(eq(documentLinks.projectId, projectId), await rowVisibilityCondition(viewerId, client)),
    )
    .orderBy(desc(documents.updatedAt));
  return rows.map(({ row, creatorName, creatorUsername }) => toDocument(row, creatorName ?? "", creatorUsername));
}

/** 列出挂靠在某任务下的文档（同 `listProjectDocuments` 口径）。 */
export async function listTaskDocuments(
  taskId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Document[]> {
  const context = await resolveVisibleTask(taskId, viewerId, client);
  if (!context) throw notFound();

  const rows = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documentLinks)
    .innerJoin(documents, eq(documentLinks.documentId, documents.id))
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(and(eq(documentLinks.taskId, taskId), await rowVisibilityCondition(viewerId, client)))
    .orderBy(desc(documents.updatedAt));
  return rows.map(({ row, creatorName, creatorUsername }) => toDocument(row, creatorName ?? "", creatorUsername));
}

/**
 * 空间列表的可见范围：
 * - private 空间 = 该 owner 的私有文档（只可能对本人可见）；
 * - workspace 空间 = 成员可见工作空间文档（含 project location），guest
 *   仅见白名单项目的 project location 文档；两者都附带本人私有文档。
 */
async function spaceVisibilityCondition(
  space: DocSpace,
  viewerId: string,
  client: DbClient,
): Promise<SQL> {
  const ownPrivate = and(eq(documents.ownerId, viewerId), eq(documents.locationType, "private"))!;
  if (space.kind === "private") {
    if (space.ownerId !== viewerId) return sql`false`;
    return ownPrivate;
  }
  const membership = await getMembership(space.workspaceId, viewerId, client);
  if (!membership) return ownPrivate;
  if (membership.role !== "guest") {
    return or(eq(documents.workspaceId, space.workspaceId), ownPrivate)!;
  }
  const guestProjectIds = await getGuestProjectIds(space.workspaceId, viewerId, client);
  if (guestProjectIds.length === 0) return ownPrivate;
  return or(
    and(
      eq(documents.workspaceId, space.workspaceId),
      eq(documents.locationType, "project"),
      inArray(documents.locationProjectId, guestProjectIds),
    ),
    ownPrivate,
  )!;
}

/**
 * 行级可见性谓词（与 `findVisibleDocument` 同口径）：private → 仅本人；
 * workspace → owner / admin / member；project → 成员，或 guest 且项目在
 * 白名单内。列表 SQL 直接用它过滤，防止挂靠行里混入已迁回私有、他人
 * 不可见，或 guest 不该看到的 workspace 文档。
 */
async function rowVisibilityCondition(viewerId: string, client: DbClient): Promise<SQL> {
  const memberships = await client
    .select({
      workspaceId: workspaceMemberships.workspaceId,
      membershipId: workspaceMemberships.id,
      role: workspaceMemberships.role,
    })
    .from(workspaceMemberships)
    .where(eq(workspaceMemberships.userId, viewerId));

  const predicates: SQL[] = [
    and(eq(documents.locationType, "private"), eq(documents.ownerId, viewerId))!,
  ];

  const memberWorkspaceIds = memberships
    .filter((row) => row.role !== "guest")
    .map((row) => row.workspaceId);
  if (memberWorkspaceIds.length > 0) {
    predicates.push(
      and(eq(documents.locationType, "workspace"), inArray(documents.workspaceId, memberWorkspaceIds))!,
    );
    predicates.push(
      and(eq(documents.locationType, "project"), inArray(documents.workspaceId, memberWorkspaceIds))!,
    );
  }

  const guestMemberships = memberships.filter((row) => row.role === "guest");
  if (guestMemberships.length > 0) {
    const workspaceByMembership = new Map(
      guestMemberships.map((row) => [row.membershipId, row.workspaceId]),
    );
    const guestProjectRows = await client
      .select({
        membershipId: workspaceGuestProjects.membershipId,
        projectId: workspaceGuestProjects.projectId,
      })
      .from(workspaceGuestProjects)
      .where(
        inArray(
          workspaceGuestProjects.membershipId,
          guestMemberships.map((row) => row.membershipId),
        ),
      );
    const projectsByWorkspace = new Map<string, string[]>();
    for (const row of guestProjectRows) {
      const workspaceId = workspaceByMembership.get(row.membershipId);
      if (!workspaceId) continue;
      const projectIds = projectsByWorkspace.get(workspaceId) ?? [];
      projectIds.push(row.projectId);
      projectsByWorkspace.set(workspaceId, projectIds);
    }
    for (const [workspaceId, projectIds] of projectsByWorkspace) {
      predicates.push(
        and(
          eq(documents.locationType, "project"),
          eq(documents.workspaceId, workspaceId),
          inArray(documents.locationProjectId, projectIds),
        )!,
      );
    }
  }

  return predicates.length === 1 ? predicates[0]! : or(...predicates)!;
}

/**
 * 空间文档列表（索引页数据源）：只列根文档；`tab=mine` 只看本人创建，
 * `tab=shared` 只看他人创建；`search` 按标题模糊匹配。按 updatedAt 倒序。
 */
export async function listSpaceDocuments(
  input: {
    viewerId: string;
    space: DocSpace;
    tab?: "recent" | "mine" | "shared";
    search?: string;
    client?: DbClient;
  },
): Promise<Document[]> {
  const client = input.client ?? db;
  const conditions = [
    isNull(documents.parentId),
    await spaceVisibilityCondition(input.space, input.viewerId, client),
  ];
  if (input.tab === "mine") conditions.push(eq(documents.createdById, input.viewerId));
  if (input.tab === "shared") conditions.push(ne(documents.createdById, input.viewerId));
  if (input.search) {
    conditions.push(ilike(documents.title, `%${escapeLikePattern(input.search)}%`));
  }

  const rows = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documents)
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(and(...conditions))
    .orderBy(desc(documents.updatedAt));
  return rows.map(({ row, creatorName, creatorUsername }) => toDocument(row, creatorName ?? "", creatorUsername));
}

/** 列出直接子文档（一层）；父文档不可见按不存在拒绝。 */
export async function listChildDocuments(
  documentId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Document[]> {
  const found = await findVisibleDocument(documentId, viewerId, client);
  if (!found) throw notFound();

  const rows = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documents)
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(eq(documents.parentId, documentId))
    .orderBy(asc(documents.createdAt));
  return rows.map(({ row, creatorName, creatorUsername }) => toDocument(row, creatorName ?? "", creatorUsername));
}

/**
 * 置顶 / 取消置顶（每用户每文档一份）；文档不可见或非根文档按不存在拒绝。
 * WHY: 置顶卡片区与索引选取弹窗都只枚举根文档，子文档置顶后将无处解除，
 * 故 pin 入口（编辑器 ⋯ 菜单）与服务层都限定根文档。
 */
export async function toggleDocumentPin(
  input: { documentId: string; userId: string; client?: DbClient },
): Promise<{ pinned: boolean }> {
  const client = input.client ?? db;
  const found = await findVisibleDocument(input.documentId, input.userId, client);
  if (!found) throw notFound();
  if (found.row.parentId !== null) throw notFound();

  const [existing] = await client
    .select({ documentId: documentPins.documentId })
    .from(documentPins)
    .where(and(eq(documentPins.userId, input.userId), eq(documentPins.documentId, input.documentId)))
    .limit(1);

  if (existing) {
    await client
      .delete(documentPins)
      .where(and(eq(documentPins.userId, input.userId), eq(documentPins.documentId, input.documentId)));
    return { pinned: false };
  }

  await client
    .insert(documentPins)
    .values({ userId: input.userId, documentId: input.documentId })
    .onConflictDoNothing();
  return { pinned: true };
}

/** 当前用户置顶的文档（索引页卡片区）；已不可见的置顶不再出现。 */
export async function listPinnedDocuments(
  userId: string,
  client: DbClient = db,
): Promise<Document[]> {
  const visibility = await rowVisibilityCondition(userId, client);

  const rows = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documentPins)
    .innerJoin(documents, eq(documentPins.documentId, documents.id))
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(and(eq(documentPins.userId, userId), visibility))
    .orderBy(desc(documents.updatedAt));
  return rows.map(({ row, creatorName, creatorUsername }) => toDocument(row, creatorName ?? "", creatorUsername));
}

/** 选取文档弹窗数据源：空间内可见根文档，排除已挂靠到目标对象的文档。 */
export async function listLinkableDocuments(
  input: {
    viewerId: string;
    space: DocSpace;
    excludeTarget: { projectId: string } | { taskId: string };
    search?: string;
    client?: DbClient;
  },
): Promise<Document[]> {
  const client = input.client ?? db;
  const conditions = [
    isNull(documents.parentId),
    await spaceVisibilityCondition(input.space, input.viewerId, client),
  ];
  if (input.search) {
    conditions.push(ilike(documents.title, `%${escapeLikePattern(input.search)}%`));
  }

  const linkedIds = await client
    .select({ documentId: documentLinks.documentId })
    .from(documentLinks)
    .where(
      "projectId" in input.excludeTarget
        ? eq(documentLinks.projectId, input.excludeTarget.projectId)
        : eq(documentLinks.taskId, input.excludeTarget.taskId),
    );
  if (linkedIds.length > 0) {
    conditions.push(notInArray(documents.id, linkedIds.map((row) => row.documentId)));
  }

  const rows = await client
    .select({ row: documents, creatorName: users.name, creatorUsername: users.username })
    .from(documents)
    .leftJoin(users, eq(documents.createdById, users.id))
    .where(and(...conditions))
    .orderBy(desc(documents.updatedAt));
  return rows.map(({ row, creatorName, creatorUsername }) => toDocument(row, creatorName ?? "", creatorUsername));
}
