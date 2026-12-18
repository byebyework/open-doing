import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ErrorCode,
  McpError,
  type ListResourcesResult,
  type ReadResourceResult,
  type Resource,
} from "@modelcontextprotocol/sdk/types.js";

import type { Attachment } from "@open-doing/core/features/attachments/service";
import {
  AttachmentError,
  listProjectAttachments,
  listTaskAttachments,
} from "@open-doing/core/features/attachments/service";
import type { AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { getTeamProjectListWithStats } from "@open-doing/core/features/projects/service";
import { listTeamProjectTasks } from "@open-doing/core/features/tasks/service";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { todayInShanghai } from "@open-doing/core/lib/today";

import {
  getVisibleProjectFile,
  getVisibleTaskFile,
  projectResourceUri,
  readAttachmentContent,
  taskResourceUri,
} from "./tools-files";
import { translatorForUser, type LocalizedUser } from "./i18n";

export const TASK_ATTACHMENT_URI_TEMPLATE = "od://tasks/{taskId}/attachments/{fileId}";
export const PROJECT_ATTACHMENT_URI_TEMPLATE = "od://projects/{projectId}/attachments/{fileId}";

// WHY: resources/read 没有 tools 的 keyed error 通道，SDK 对未注册 URI 也抛
// InvalidParams「Resource … not found」——权限未含、白名单外、不存在三种拒绝
// 全部落同一 McpError（与 SDK 同码同文，防能力探测）。
function resourceNotFound(uri: URL): McpError {
  return new McpError(ErrorCode.InvalidParams, `Resource ${uri} not found`);
}

function toResource(uri: string, file: Attachment): Resource {
  return { uri, name: file.fileName, mimeType: file.mimeType };
}

function toVariable(variables: Record<string, string | string[]>, name: string): string {
  const value = variables[name];
  return typeof value === "string" ? value : "";
}

/** 绑定团队内、项目白名单内的项目列表；非成员 / 空团队按空处理（fail closed）。 */
async function listInScopeProjects(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
): Promise<Array<{ id: string }>> {
  const team = (await listTeamsForUser(user.id)).find((entry) => entry.id === apiKey.teamId);
  if (!team) return [];

  const rows = await getTeamProjectListWithStats(team.id, todayInShanghai());
  const { projectIds } = apiKey;
  const scoped = projectIds === null ? rows : rows.filter((row) => projectIds.includes(row.project.id));
  return scoped.map((row) => ({ id: row.project.id }));
}

// WHY: resources/list 与 resources/read 同过授权门（它们不是 tool，不走
// requireTool）：key 的 tools 未含对应读授权时按「无资源」处理——返回空列表
// 而非独立错误，避免泄露能力差异。
async function listTaskAttachmentResources(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
): Promise<ListResourcesResult> {
  if (!apiKey.tools.includes("read_task_file")) return { resources: [] };
  const resources: Resource[] = [];
  for (const project of await listInScopeProjects(user, apiKey)) {
    const tasks = await listTeamProjectTasks({
      teamId: apiKey.teamId,
      projectId: project.id,
      actorId: user.id,
    });
    for (const task of tasks) {
      for (const file of await listTaskAttachments(task.id, user.id)) {
        resources.push(toResource(taskResourceUri(task.id, file.id), file));
      }
    }
  }
  return { resources };
}

async function listProjectAttachmentResources(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
): Promise<ListResourcesResult> {
  if (!apiKey.tools.includes("read_project_file")) return { resources: [] };
  const resources: Resource[] = [];
  for (const project of await listInScopeProjects(user, apiKey)) {
    for (const file of await listProjectAttachments(project.id, user.id)) {
      resources.push(toResource(projectResourceUri(project.id, file.id), file));
    }
  }
  return { resources };
}

async function readAttachmentResource(
  uri: URL,
  variables: Record<string, string | string[]>,
  input: {
    requiredTool: "read_task_file" | "read_project_file";
    parentIdVariable: string;
    fileIdVariable: string;
    family: "task" | "project";
    user: LocalizedUser;
    apiKey: ResolvedApiKey;
    createStorage: () => AttachmentStorage;
    t: TranslateFn;
  },
): Promise<ReadResourceResult> {
  const { requiredTool, parentIdVariable, fileIdVariable, family, user, apiKey, createStorage, t } =
    input;
  try {
    if (!apiKey.tools.includes(requiredTool)) throw resourceNotFound(uri);
    const parentId = toVariable(variables, parentIdVariable);
    const fileId = toVariable(variables, fileIdVariable);

    const download =
      family === "task"
        ? await getVisibleTaskFile(user, apiKey, parentId, fileId)
        : await getVisibleProjectFile(user, apiKey, parentId, fileId);
    const content = await readAttachmentContent(download, createStorage());

    return {
      contents: [
        content.encoding === "text"
          ? { uri: uri.toString(), mimeType: content.mimeType, text: content.content }
          : { uri: uri.toString(), mimeType: content.mimeType, blob: content.content },
      ],
    };
  } catch (error) {
    if (error instanceof McpError) throw error;
    // WHY: 拒绝类失败（出界 / 不存在）统一落 resourceNotFound；MCP 侧 10MB
    // 限额走 attachments.mcpFileTooLarge——资源通道没有 keyed error 结构，
    // 翻译成可读 message 后按 InvalidRequest 上抛；其余错误（如存储故障）
    // 原样上抛给协议层转 InternalError，不冒充「资源不存在」。
    if (error instanceof AttachmentError) {
      if (error.i18n?.key === "attachments.mcpFileTooLarge") {
        throw new McpError(ErrorCode.InvalidRequest, t("attachments.mcpFileTooLarge"));
      }
      throw resourceNotFound(uri);
    }
    if (error instanceof DomainError) throw resourceNotFound(uri);
    throw error;
  }
}

export function registerAttachmentResources(
  server: McpServer,
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  createStorage: () => AttachmentStorage,
): void {
  const t = translatorForUser(user);
  const readContext = { user, apiKey, createStorage, t };

  server.registerResource(
    "task_attachments",
    new ResourceTemplate(TASK_ATTACHMENT_URI_TEMPLATE, {
      list: () => listTaskAttachmentResources(user, apiKey),
    }),
    {
      description: "A task's attachments, addressable as od://tasks/{taskId}/attachments/{fileId}",
    },
    (uri, variables) =>
      readAttachmentResource(uri, variables, {
        ...readContext,
        requiredTool: "read_task_file",
        parentIdVariable: "taskId",
        fileIdVariable: "fileId",
        family: "task",
      }),
  );

  server.registerResource(
    "project_attachments",
    new ResourceTemplate(PROJECT_ATTACHMENT_URI_TEMPLATE, {
      list: () => listProjectAttachmentResources(user, apiKey),
    }),
    {
      description:
        "A project's attachments, addressable as od://projects/{projectId}/attachments/{fileId}",
    },
    (uri, variables) =>
      readAttachmentResource(uri, variables, {
        ...readContext,
        requiredTool: "read_project_file",
        parentIdVariable: "projectId",
        fileIdVariable: "fileId",
        family: "project",
      }),
  );
}
