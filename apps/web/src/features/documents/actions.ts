"use server";

import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";
import {
  createDocument,
  deleteDocument,
  linkDocument,
  listLinkableDocuments,
  listSpaceDocuments,
  migrateLocation,
  toggleDocumentPin,
  unlinkDocument,
  updateDocument,
  type Document,
  type DocLocation,
} from "@open-doing/core/features/documents/service";
import { DomainError } from "@open-doing/core/lib/domain-error";

import type { ActionResult } from "@/features/auth/actions";

type Failure = Extract<ActionResult<never>, { ok: false }>;

/** Server Action 入参里的空间声明（serializable）；personal 的 ownerId 服务端取会话用户。 */
export type DocumentSpaceInput = { kind: "personal" } | { kind: "team"; teamId: string };

export type DocumentTargetInput = { projectId: string } | { taskId: string };

/**
 * DocumentError -> 字段错误（key 自带 documents 命名空间前缀，直接翻译）；
 * 未知错误只返回通用提示，避免泄露内部信息。
 */
async function toFailure(error: unknown): Promise<Failure> {
  if (error instanceof DomainError && error.i18n) {
    const failures = await standardFailuresForRequest();
    return {
      ok: false,
      errors: {
        [error.field ?? "form"]: failures.custom(error.i18n.key, error.i18n.params)
          .errors.form!,
      },
    };
  }
  console.error("[documents] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/** 会话用户 -> 服务层 DocSpace；personal 的 ownerId 恒为会话本人。 */
function resolveSpace(
  user: { id: string },
  input?: DocumentSpaceInput,
): { kind: "personal"; ownerId: string } | { kind: "team"; teamId: string } {
  if (!input || input.kind === "personal") {
    return { kind: "personal", ownerId: user.id };
  }
  return { kind: "team", teamId: input.teamId };
}

/** 挂靠目标只允许二选一，防止伪造双字段入参。 */
function resolveTarget(input: DocumentTargetInput): DocumentTargetInput | null {
  if (typeof input !== "object" || input === null) return null;
  const hasProject = "projectId" in input && typeof input.projectId === "string" && input.projectId.length > 0;
  const hasTask = "taskId" in input && typeof input.taskId === "string" && input.taskId.length > 0;
  if (hasProject === hasTask) return null;
  if (hasProject) {
    return { projectId: (input as { projectId: string }).projectId };
  }
  return { taskId: (input as { taskId: string }).taskId };
}

/**
 * 创建文档（「+ 新建文档」立即创建流）：space 缺省为会话用户个人空间，
 * 新文档 location 默认私有（服务层语义）。
 */
export async function createDocumentAction(input: {
  space?: DocumentSpaceInput;
  title?: string;
  content?: string;
  locationType?: DocLocation;
  locationProjectId?: string;
  parentId?: string;
}): Promise<ActionResult<Document>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const document = await createDocument({
      actorId: user.id,
      space: resolveSpace(user, input?.space),
      ...(input?.title !== undefined ? { title: input.title } : {}),
      ...(input?.content !== undefined ? { content: input.content } : {}),
      ...(input?.locationType !== undefined ? { locationType: input.locationType } : {}),
      ...(input?.locationProjectId !== undefined
        ? { locationProjectId: input.locationProjectId }
        : {}),
      ...(input?.parentId !== undefined ? { parentId: input.parentId } : {}),
    });
    return { ok: true, data: document };
  } catch (error) {
    return toFailure(error);
  }
}

/** 编辑标题 / 内容（可见即可编辑的协作语义）。 */
export async function updateDocumentAction(
  documentId: string,
  input: { title?: string; content?: string },
): Promise<ActionResult<Document>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const document = await updateDocument({
      documentId,
      actorId: user.id,
      ...(input?.title !== undefined ? { title: input.title } : {}),
      ...(input?.content !== undefined ? { content: input.content } : {}),
    });
    return { ok: true, data: document };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除文档（作者本人或空间 owner / admin）；子树与挂靠 / 置顶级联清理。 */
export async function deleteDocumentAction(
  documentId: string,
): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    await deleteDocument({ documentId, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/**
 * 迁移根文档 location（Share 弹窗 / Move to 菜单同源）。目标团队上下文由
 * 服务层从文档本身推导（私有文档没有团队上下文，服务层按不存在拒绝）。
 */
export async function migrateLocationAction(input: {
  documentId: string;
  locationType: DocLocation;
  locationProjectId?: string;
}): Promise<ActionResult<Document>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const document = await migrateLocation({
      documentId: input.documentId,
      actorId: user.id,
      locationType: input.locationType,
      ...(input.locationProjectId !== undefined
        ? { locationProjectId: input.locationProjectId }
        : {}),
    });
    return { ok: true, data: document };
  } catch (error) {
    return toFailure(error);
  }
}

/**
 * 挂靠文档到项目 / 任务；私有文档挂团队对象时服务层抛
 * `documents.privateLinkUpgradeRequired`，确认后带 `allowShareUpgrade` 重调。
 */
export async function linkDocumentAction(input: {
  documentId: string;
  target: DocumentTargetInput;
  allowShareUpgrade?: boolean;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  const target = resolveTarget(input.target);
  if (!target) return (await standardFailuresForRequest()).unexpected();

  try {
    await linkDocument({
      documentId: input.documentId,
      actorId: user.id,
      target,
      ...(input.allowShareUpgrade ? { allowShareUpgrade: true } : {}),
    });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 解除挂靠。 */
export async function unlinkDocumentAction(input: {
  documentId: string;
  target: DocumentTargetInput;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  const target = resolveTarget(input.target);
  if (!target) return (await standardFailuresForRequest()).unexpected();

  try {
    await unlinkDocument({ documentId: input.documentId, actorId: user.id, target });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 置顶 / 取消置顶（每用户每文档一份）。 */
export async function toggleDocumentPinAction(
  documentId: string,
): Promise<ActionResult<{ pinned: boolean }>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const result = await toggleDocumentPin({ documentId, userId: user.id });
    return { ok: true, data: result };
  } catch (error) {
    return toFailure(error);
  }
}

/** 空间文档列表（只列根文档；tab / 搜索由调用方传入）。 */
export async function listSpaceDocumentsAction(input: {
  space: DocumentSpaceInput;
  tab?: "recent" | "mine" | "shared";
  search?: string;
}): Promise<ActionResult<Document[]>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const documents = await listSpaceDocuments({
      viewerId: user.id,
      space: resolveSpace(user, input?.space),
      ...(input?.tab !== undefined ? { tab: input.tab } : {}),
      ...(input?.search ? { search: input.search } : {}),
    });
    return { ok: true, data: documents };
  } catch (error) {
    return toFailure(error);
  }
}

/** 选取文档弹窗数据源：空间内可见根文档，排除已挂靠到目标对象的文档。 */
export async function listLinkableDocumentsAction(input: {
  space: DocumentSpaceInput;
  excludeTarget: DocumentTargetInput;
  search?: string;
}): Promise<ActionResult<Document[]>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  const target = resolveTarget(input?.excludeTarget);
  if (!target) return (await standardFailuresForRequest()).unexpected();

  try {
    const documents = await listLinkableDocuments({
      viewerId: user.id,
      space: resolveSpace(user, input.space),
      excludeTarget: target,
      ...(input.search ? { search: input.search } : {}),
    });
    return { ok: true, data: documents };
  } catch (error) {
    return toFailure(error);
  }
}
