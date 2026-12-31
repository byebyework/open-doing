import { and, asc, eq, like } from "drizzle-orm";
import { isValidWorkspacePrefix } from "@open-doing/types";
import type {
  Gender,
  Workspace,
  WorkspaceMembership,
  WorkspaceRole,
} from "@open-doing/types";

import { generateJoinCode } from "../../lib/join-code";
import type { DomainErrorI18n } from "../../lib/domain-error";
import { slugWithCounter, slugifyName } from "../../lib/slug";
import { db, type DbClient } from "../../server/db/client";
import { isUniqueViolation, uniqueViolationKey } from "../../server/db/errors";
import { users, workspaceGuestProjects, workspaceMemberships, workspaces } from "../../server/db/schema";

import { assertCan, canTransferTo, getMembership, toMembership } from "./permissions";
import { NAME_MAX_LENGTH, NAME_MIN_LENGTH } from "./constants";

export { NAME_MAX_LENGTH, NAME_MIN_LENGTH } from "./constants";

/** slug 计数探测上限与唯一冲突重试上限。 */
const MAX_SLUG_SCAN = 50;
const MAX_SLUG_ATTEMPTS = 5;

/** 调用方传入的是否已是事务 client（drizzle 事务对象带 rollback 方法）。 */
export function isTransactionClient(client: DbClient): boolean {
  return typeof (client as { rollback?: unknown }).rollback === "function";
}

export type WorkspaceErrorCode = "VALIDATION" | "SLUG_FAILED" | "NOT_FOUND";

export type WorkspaceErrorField = "name" | "prefix" | "role" | "projectIds" | "form";

/** 创建工作空间入参。 */
export interface CreateWorkspaceInput {
  name: string;
  prefix: string;
}

/**
 * 工作空间领域错误。
 *
 * `field` 供 Server Action 映射为表单字段错误；不把数据库细节泄露给客户端。
 * `i18n` 为可选翻译通道（与 DomainError 同构）：`message` 保持 zh 兜底，
 * 携带 i18n 时由 action 按请求语言翻译。
 */
export class WorkspaceError extends Error {
  readonly code: WorkspaceErrorCode;
  readonly field: WorkspaceErrorField;
  readonly i18n?: DomainErrorI18n;

  constructor(
    code: WorkspaceErrorCode,
    message: string,
    field: WorkspaceErrorField = "form",
    i18n?: DomainErrorI18n,
  ) {
    super(message);
    this.name = "WorkspaceError";
    this.code = code;
    this.field = field;
    this.i18n = i18n;
  }
}

/** 行 -> 领域对象（时间转 ISO 字符串，保证可序列化）。 */
export function toWorkspace(row: typeof workspaces.$inferSelect): Workspace {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    prefix: row.prefix,
    ownerId: row.ownerId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 工作空间名称校验：trim 后 2–30 字符。 */
function validateName(name: unknown): string {
  const trimmed = typeof name === "string" ? name.trim() : "";

  if (!trimmed) {
    throw new WorkspaceError("VALIDATION", "请输入工作空间名称", "name", {
      key: "nameRequired",
    });
  }
  if (trimmed.length < NAME_MIN_LENGTH || trimmed.length > NAME_MAX_LENGTH) {
    throw new WorkspaceError(
      "VALIDATION",
      `工作空间名称需为 ${NAME_MIN_LENGTH}–${NAME_MAX_LENGTH} 个字符`,
      "name",
      {
        key: "nameLength",
        params: { min: NAME_MIN_LENGTH, max: NAME_MAX_LENGTH },
      },
    );
  }

  return trimmed;
}

/** 工作空间前缀校验：trim 后统一大写，需满足 `^[A-Z][A-Z0-9]{1,4}$`。 */
function validatePrefix(prefix: unknown): string {
  const normalized = typeof prefix === "string" ? prefix.trim().toUpperCase() : "";
  if (!isValidWorkspacePrefix(normalized)) {
    throw new WorkspaceError(
      "VALIDATION",
      "工作空间前缀需为 2–5 位大写字母或数字，且以字母开头",
      "prefix",
      { key: "prefixInvalid" },
    );
  }
  return normalized;
}

/** 前缀在 owner 名下唯一（排除自身）；冲突抛 `prefixTaken`。 */
async function assertPrefixAvailable(
  ownerId: string,
  prefix: string,
  client: DbClient,
  excludeWorkspaceId?: string,
): Promise<void> {
  const [existing] = await client
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.ownerId, ownerId), eq(workspaces.prefix, prefix)))
    .limit(1);
  if (existing && existing.id !== excludeWorkspaceId) {
    throw new WorkspaceError(
      "VALIDATION",
      "该前缀已被你的其它工作空间使用",
      "prefix",
      { key: "prefixTaken" },
    );
  }
}

/** 前缀冲突错误（唯一索引兜底并发竞态时使用）。 */
function prefixTakenError(): WorkspaceError {
  return new WorkspaceError("VALIDATION", "该前缀已被你的其它工作空间使用", "prefix", {
    key: "prefixTaken",
  });
}

/**
 * 在给定 client 内为 base slug 找一个空闲计数后缀。
 *
 * 先按 `like(base + '%')` 扫描已有 slug 取空闲计数，再由外层
 * 唯一约束 23505 重试兜底并发竞态。
 */
async function nextFreeSlug(base: string, client: DbClient): Promise<string> {
  const rows = await client
    .select({ slug: workspaces.slug })
    .from(workspaces)
    .where(like(workspaces.slug, `${base}%`));

  const taken = new Set(rows.map((row) => row.slug));
  for (let n = 1; n <= MAX_SLUG_SCAN; n += 1) {
    const candidate = slugWithCounter(base, n);
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  throw new WorkspaceError("SLUG_FAILED", "工作空间地址生成失败，请稍后重试", "form", {
    key: "slugFailed",
  });
}

/** 默认工作空间 slug 由 username 派生：ASCII 字母数字小写化，空则回退 ws（与迁移口径一致）。 */
function defaultWorkspaceSlugBase(username: string): string {
  const base = username.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return base || "ws";
}

/** 默认工作空间展示名：`{displayName}的工作空间`，展示名缺失时回退 username。 */
function defaultWorkspaceName(user: { name: string | null; username: string }): string {
  const display = user.name?.trim() || user.username;
  return `${display}的工作空间`;
}

/** 默认工作空间前缀基数：username 的 ASCII 字母数字大写前 5 位（与迁移回填同口径）。 */
function defaultWorkspacePrefixBase(username: string): string {
  let base = username.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5);
  if (!base) return "WS";
  if (!/^[A-Z]/.test(base)) base = `W${base.slice(0, 4)}`;
  if (base.length < 2) base = `${base}WS`;
  return base;
}

/** 在 owner 名下为 base 前缀找一个空闲前缀（冲突时追加计数后缀，保持 ≤5 位）。 */
async function nextFreePrefix(base: string, ownerId: string, client: DbClient): Promise<string> {
  const rows = await client
    .select({ prefix: workspaces.prefix })
    .from(workspaces)
    .where(eq(workspaces.ownerId, ownerId));
  const taken = new Set(rows.map((row) => row.prefix));
  if (!taken.has(base)) return base;

  for (let suffix = 2; suffix <= MAX_SLUG_SCAN; suffix += 1) {
    const suffixText = String(suffix);
    const candidate = `${base.slice(0, Math.max(1, 5 - suffixText.length))}${suffixText}`;
    if (!taken.has(candidate)) return candidate;
  }

  throw new WorkspaceError("SLUG_FAILED", "工作空间地址生成失败，请稍后重试", "form", {
    key: "slugFailed",
  });
}

/**
 * 创建工作空间：创建者自动成为 owner，工作空间与成员关系同事务写入。
 *
 * slug 由名称推导（纯中文回退 `team`），重名追加计数后缀；
 * 同时生成全局唯一的 8 位入群码；并发竞态由唯一约束重试兜底。
 */
export async function createWorkspace(
  input: CreateWorkspaceInput,
  actorId: string,
  client: DbClient = db,
): Promise<Workspace> {
  const name = validateName(input?.name);
  const prefix = validatePrefix(input?.prefix);
  const base = slugifyName(name);

  const attemptInsert = async (tx: DbClient): Promise<Workspace> => {
    await assertPrefixAvailable(actorId, prefix, tx);
    const slug = await nextFreeSlug(base, tx);
    const [workspaceRow] = await tx
      .insert(workspaces)
      .values({ name, slug, prefix, ownerId: actorId, joinCode: generateJoinCode() })
      .returning();

    await tx.insert(workspaceMemberships).values({
      workspaceId: workspaceRow!.id,
      userId: actorId,
      role: "owner",
    });

    return toWorkspace(workspaceRow!);
  };

  // 已在事务内（嵌套调用）时直接复用，避免重复开事务。
  if (isTransactionClient(client)) {
    return attemptInsert(client);
  }

  for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt += 1) {
    try {
      return await client.transaction(attemptInsert);
    } catch (error) {
      if (uniqueViolationKey(error) === "workspaces_owner_id_prefix_unique") {
        throw prefixTakenError();
      }
      if (!isUniqueViolation(error)) throw error;
      // slug / join_code 并发冲突：重扫计数接重试。
    }
  }

  throw new WorkspaceError("SLUG_FAILED", "工作空间地址生成失败，请稍后重试", "form", {
    key: "slugFailed",
  });
}

/** 按 id 查工作空间，未命中返回 null。 */
export async function getWorkspaceById(
  workspaceId: string,
  client: DbClient = db,
): Promise<Workspace | null> {
  const [row] = await client
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return row ? toWorkspace(row) : null;
}

/** 按 slug 查工作空间，未命中返回 null（调用方决定 404 语义）。 */
export async function getWorkspaceBySlug(
  slug: string,
  client: DbClient = db,
): Promise<Workspace | null> {
  const [row] = await client
    .select()
    .from(workspaces)
    .where(eq(workspaces.slug, slug))
    .limit(1);
  return row ? toWorkspace(row) : null;
}

/** 用户所在的全部工作空间，按创建时间升序（侧栏 / 切换器数据源）。 */
export async function listWorkspacesForUser(
  userId: string,
  client: DbClient = db,
): Promise<Workspace[]> {
  const rows = await client
    .select({ workspace: workspaces })
    .from(workspaces)
    .innerJoin(workspaceMemberships, eq(workspaceMemberships.workspaceId, workspaces.id))
    .where(eq(workspaceMemberships.userId, userId))
    .orderBy(asc(workspaces.createdAt));

  return rows.map((row) => toWorkspace(row.workspace));
}

/** 用户所在工作空间及本人在其中的角色（侧栏切换器数据源）。 */
export interface WorkspaceWithRole {
  workspace: Workspace;
  role: WorkspaceRole;
}

/** 用户所在的全部工作空间及本人角色，按创建时间升序。 */
export async function listWorkspacesWithRoleForUser(
  userId: string,
  client: DbClient = db,
): Promise<WorkspaceWithRole[]> {
  const rows = await client
    .select({ workspace: workspaces, role: workspaceMemberships.role })
    .from(workspaces)
    .innerJoin(workspaceMemberships, eq(workspaceMemberships.workspaceId, workspaces.id))
    .where(eq(workspaceMemberships.userId, userId))
    .orderBy(asc(workspaces.createdAt));

  return rows.map((row) => ({ workspace: toWorkspace(row.workspace), role: row.role }));
}

/**
 * 修改工作空间名称：owner/admin 可操作，slug 保持不变。
 */
export async function renameWorkspace(
  input: { workspaceId: string; actorId: string; name: string },
  client: DbClient = db,
): Promise<Workspace> {
  const name = validateName(input?.name);

  const membership = await getMembership(input.workspaceId, input.actorId, client);
  assertCan(membership?.role ?? null, "workspace:rename");

  const [row] = await client
    .update(workspaces)
    .set({ name })
    .where(eq(workspaces.id, input.workspaceId))
    .returning();
  if (!row) {
    throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", { key: "workspaceMissing" });
  }

  return toWorkspace(row);
}

/**
 * 修改工作空间前缀：owner/admin 可操作（`workspace:settings`）；同 owner 唯一。
 *
 * 仅改 `workspaces.prefix`；任务编号的展示值随之变化（`PREFIX-NUMBER` 现算）。
 */
export async function updateWorkspacePrefix(
  input: { workspaceId: string; actorId: string; prefix: string },
  client: DbClient = db,
): Promise<Workspace> {
  const prefix = validatePrefix(input?.prefix);

  const [workspace] = await client
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, input.workspaceId))
    .limit(1);
  if (!workspace) {
    throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", { key: "workspaceMissing" });
  }

  const membership = await getMembership(input.workspaceId, input.actorId, client);
  assertCan(membership?.role ?? null, "workspace:settings");

  await assertPrefixAvailable(workspace.ownerId, prefix, client, workspace.id);

  try {
    const [row] = await client
      .update(workspaces)
      .set({ prefix })
      .where(eq(workspaces.id, input.workspaceId))
      .returning();
    if (!row) {
      throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", { key: "workspaceMissing" });
    }
    return toWorkspace(row);
  } catch (error) {
    if (uniqueViolationKey(error) === "workspaces_owner_id_prefix_unique") {
      throw prefixTakenError();
    }
    throw error;
  }
}

/** 查询用户的默认工作空间（users.default_workspace_id），未设置返回 null。 */
export async function getDefaultWorkspaceForUser(
  userId: string,
  client: DbClient = db,
): Promise<Workspace | null> {
  const [row] = await client
    .select({ workspace: workspaces })
    .from(users)
    .innerJoin(workspaces, eq(users.defaultWorkspaceId, workspaces.id))
    .where(eq(users.id, userId))
    .limit(1);
  return row ? toWorkspace(row.workspace) : null;
}

/**
 * 为新用户创建默认工作空间（注册 hook / 数据补齐使用）。
 *
 * - 幂等：若用户已有 `default_workspace_id`，直接返回现有工作空间；
 * - 名称 `{displayName}的工作空间`，slug 由 username 派生，冲突追加 `-2`…；
 * - 写 owner 成员关系并更新 `users.default_workspace_id`；
 * - 入群码照常生成但默认关闭凭码加入（与存量迁移口径一致）。
 */
export async function createDefaultWorkspaceForUser(
  user: { id: string; name: string | null; username: string },
  client: DbClient,
): Promise<Workspace> {
  const attemptInsert = async (tx: DbClient): Promise<Workspace> => {
    const [userRow] = await tx
      .select({ defaultWorkspaceId: users.defaultWorkspaceId })
      .from(users)
      .where(eq(users.id, user.id))
      .for("update");
    if (!userRow) {
      throw new WorkspaceError("NOT_FOUND", "用户不存在", "form", { key: "userMissing" });
    }

    if (userRow.defaultWorkspaceId) {
      const [existing] = await tx
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, userRow.defaultWorkspaceId))
        .limit(1);
      if (existing) return toWorkspace(existing);
    }

    const name = defaultWorkspaceName(user);
    const slug = await nextFreeSlug(defaultWorkspaceSlugBase(user.username), tx);
    const prefix = await nextFreePrefix(
      defaultWorkspacePrefixBase(user.username),
      user.id,
      tx,
    );
    const [workspaceRow] = await tx
      .insert(workspaces)
      .values({
        name,
        slug,
        prefix,
        ownerId: user.id,
        joinCode: generateJoinCode(),
        joinCodeEnabled: false,
      })
      .returning();

    await tx.insert(workspaceMemberships).values({
      workspaceId: workspaceRow!.id,
      userId: user.id,
      role: "owner",
    });
    await tx
      .update(users)
      .set({ defaultWorkspaceId: workspaceRow!.id })
      .where(eq(users.id, user.id));

    return toWorkspace(workspaceRow!);
  };

  if (isTransactionClient(client)) {
    return attemptInsert(client);
  }

  for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt += 1) {
    try {
      return await client.transaction(attemptInsert);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // slug / join_code 并发冲突：重扫计数后重试。
    }
  }

  throw new WorkspaceError("SLUG_FAILED", "工作空间地址生成失败，请稍后重试", "form", {
    key: "slugFailed",
  });
}

/** 工作空间是否受默认工作空间保护（owner 的 default_workspace_id 指向它）。 */
async function isDefaultWorkspace(
  workspace: typeof workspaces.$inferSelect,
  client: DbClient,
): Promise<boolean> {
  const [owner] = await client
    .select({ defaultWorkspaceId: users.defaultWorkspaceId })
    .from(users)
    .where(eq(users.id, workspace.ownerId))
    .limit(1);
  return owner?.defaultWorkspaceId === workspace.id;
}

/**
 * 解散工作空间：仅 owner 可操作；默认工作空间不可解散。
 *
 * 只删除 `workspaces` 行；项目 / 任务 / 成员关系 / 游客白名单等
 * 由数据库外键 `ON DELETE CASCADE` 兜底清理，应用层不手动删子表。
 */
export async function dissolveWorkspace(
  input: { workspaceId: string; actorId: string },
  client: DbClient = db,
): Promise<void> {
  const run = async (tx: DbClient): Promise<void> => {
    const [workspace] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, input.workspaceId))
      .limit(1);
    if (!workspace) {
      throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", { key: "workspaceMissing" });
    }

    const membership = await getMembership(input.workspaceId, input.actorId, tx);
    assertCan(membership?.role ?? null, "workspace:dissolve");

    if (await isDefaultWorkspace(workspace, tx)) {
      throw new WorkspaceError("VALIDATION", "默认工作空间不可解散", "form", {
        key: "defaultWorkspaceProtected",
      });
    }

    await tx.delete(workspaces).where(eq(workspaces.id, input.workspaceId));
  };

  return isTransactionClient(client) ? run(client) : client.transaction(run);
}

/**
 * 转让工作空间所有权：仅 owner 可操作；默认工作空间不可转让。
 *
 * - 受让人须是现有 member/admin（不能是 guest、不能是 owner、不能是自己）；
 * - 同一事务内完成三处写入：`workspaces.owner_id`、受让人 membership → owner、
 *   原 owner membership → admin，保证工作空间内恰一个 owner。
 */
export async function transferWorkspace(
  input: { workspaceId: string; actorId: string; targetUserId: string },
  client: DbClient = db,
): Promise<Workspace> {
  const run = async (tx: DbClient): Promise<Workspace> => {
    const [workspace] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, input.workspaceId))
      .limit(1)
      .for("update");
    if (!workspace) {
      throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", { key: "workspaceMissing" });
    }

    const actorMembership = await getMembership(input.workspaceId, input.actorId, tx);
    assertCan(actorMembership?.role ?? null, "workspace:transfer");

    if (await isDefaultWorkspace(workspace, tx)) {
      throw new WorkspaceError("VALIDATION", "默认工作空间不可转让", "form", {
        key: "defaultWorkspaceTransferProtected",
      });
    }

    if (input.targetUserId === input.actorId) {
      throw new WorkspaceError("VALIDATION", "不能转让给自己", "form", { key: "selfTransfer" });
    }

    const targetMembership = await getMembership(input.workspaceId, input.targetUserId, tx);
    if (!targetMembership) {
      throw new WorkspaceError("VALIDATION", "目标用户不是工作空间成员", "form", {
        key: "targetNotMember",
      });
    }
    if (!canTransferTo(targetMembership.role)) {
      throw new WorkspaceError("VALIDATION", "只能转让给成员或管理员", "form", {
        key: "targetNotEligible",
      });
    }

    // 受让人名下已有同前缀工作空间时，转让会使 (owner_id, prefix) 冲突。
    const [conflict] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(
        and(eq(workspaces.ownerId, input.targetUserId), eq(workspaces.prefix, workspace.prefix)),
      )
      .limit(1);
    if (conflict) {
      throw new WorkspaceError("VALIDATION", "前缀冲突", "form", {
        key: "transferPrefixConflict",
      });
    }

    let updated: typeof workspaces.$inferSelect | undefined;
    try {
      [updated] = await tx
        .update(workspaces)
        .set({ ownerId: input.targetUserId })
        .where(eq(workspaces.id, input.workspaceId))
        .returning();
    } catch (error) {
      if (uniqueViolationKey(error) === "workspaces_owner_id_prefix_unique") {
        throw new WorkspaceError("VALIDATION", "前缀冲突", "form", {
          key: "transferPrefixConflict",
        });
      }
      throw error;
    }
    if (!updated) {
      throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", { key: "workspaceMissing" });
    }
    await tx
      .update(workspaceMemberships)
      .set({ role: "owner" })
      .where(
        and(
          eq(workspaceMemberships.workspaceId, input.workspaceId),
          eq(workspaceMemberships.userId, input.targetUserId),
        ),
      );
    await tx
      .update(workspaceMemberships)
      .set({ role: "admin" })
      .where(
        and(
          eq(workspaceMemberships.workspaceId, input.workspaceId),
          eq(workspaceMemberships.userId, input.actorId),
        ),
      );

    return toWorkspace(updated);
  };

  return isTransactionClient(client) ? run(client) : client.transaction(run);
}

/** 成员视图：成员关系 + 展示用的用户信息。 */
export interface MemberView {
  membership: WorkspaceMembership;
  user: {
    id: string;
    uid: string;
    username: string;
    /** 展示名候选：UI 侧用 `displayName(user)` 解析（username 仅用于登录）。 */
    nickname: string | null;
    /** 可选资料：未填写为 null，成员表以「—」占位。 */
    gender: Gender | null;
    email: string | null;
    phone: string | null;
  };
}

/** 工作空间成员只读列表，按加入时间升序。 */
export async function listMembers(
  workspaceId: string,
  client: DbClient = db,
): Promise<MemberView[]> {
  const rows = await client
    .select({
      membership: workspaceMemberships,
      user: {
        id: users.id,
        uid: users.uid,
        username: users.username,
        nickname: users.name,
        gender: users.gender,
        email: users.email,
        phone: users.phone,
      },
    })
    .from(workspaceMemberships)
    .innerJoin(users, eq(users.id, workspaceMemberships.userId))
    .where(eq(workspaceMemberships.workspaceId, workspaceId))
    .orderBy(asc(workspaceMemberships.joinedAt));

  return rows.map((row) => ({
    membership: toMembership(row.membership),
    user: row.user,
  }));
}

/** 工作空间游客项目白名单：userId → projectId[]（供成员列表展示）。 */
export async function listGuestProjects(
  workspaceId: string,
  client: DbClient = db,
): Promise<Record<string, string[]>> {
  const rows = await client
    .select({
      userId: workspaceMemberships.userId,
      projectId: workspaceGuestProjects.projectId,
    })
    .from(workspaceGuestProjects)
    .innerJoin(
      workspaceMemberships,
      eq(workspaceGuestProjects.membershipId, workspaceMemberships.id),
    )
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspaceId),
        eq(workspaceMemberships.role, "guest"),
      ),
    );

  const result: Record<string, string[]> = {};
  for (const row of rows) {
    (result[row.userId] ??= []).push(row.projectId);
  }
  for (const projectIds of Object.values(result)) {
    projectIds.sort();
  }
  return result;
}
