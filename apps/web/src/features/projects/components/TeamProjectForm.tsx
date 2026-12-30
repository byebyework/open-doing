"use client";

import type {
  Project,
  ProjectDependencyCandidate,
  ProjectDependencyRef,
  ProjectMemberRef,
  Tag,
} from "@open-doing/types";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { workspaceProjectHref } from "@open-doing/core/lib/routes";

import { ProjectForm } from "./ProjectForm";

/** 工作空间项目表单入参：传 `project` 即编辑态，否则新建。 */
export interface TeamProjectFormProps {
  workspaceId: string;
  project?: {
    id: string;
    name: string;
    description?: string;
    startDate?: string | null;
    endDate?: string | null;
    priority?: Project["priority"];
    tags?: Tag[];
    dependencies?: { blocking: ProjectDependencyRef[]; blockedBy: ProjectDependencyRef[] };
  };
  /** 成功后回调（页面跳转 / 弹窗关闭由调用方决定）。 */
  onSuccess: (project: Project) => void;
  /** 取消（编辑弹窗内使用）。 */
  onCancel?: () => void;
  /** 项目类型标签池（RSC 注入；打标入口，空池不渲染）。 */
  projectTagPool?: Tag[];
  /** 工作空间成员池（RSC 注入；负责人/成员 pill 数据源）。 */
  memberPool?: ProjectMemberRef[];
  /** 依赖候选池（RSC 注入；同工作空间全量项目）。 */
  dependencyPool?: ProjectDependencyCandidate[];
  /** Radix exit-hold 幂等闸：弹窗关闭（含退出保持窗口）时为 false。 */
  open?: boolean;
}

/**
 * 工作空间项目表单（新建与编辑共用）：共享 `ProjectForm` 的薄壳。
 * 字段错误按 `field` 回填到表单项，表单级错误在顶部展示；提交中禁用表单。
 */
export function TeamProjectForm({
  workspaceId,
  project,
  onSuccess,
  onCancel,
  projectTagPool = [],
  memberPool,
  dependencyPool,
  open = true,
}: TeamProjectFormProps) {
  return (
    <ProjectForm
      workspaceId={workspaceId}
      project={project}
      projectTagPool={projectTagPool}
      memberPool={memberPool}
      dependencyPool={dependencyPool}
      onSuccess={onSuccess}
      onCancel={onCancel}
      testIdPrefix="workspace-project"
      open={open}
    />
  );
}

/**
 * 「新建项目」页的 client 包装件：成功后跳到新项目页。
 */
export function TeamProjectCreatePanel({
  workspaceId,
  workspaceSlug,
  projectTagPool = [],
  memberPool,
  dependencyPool,
}: {
  workspaceId: string;
  workspaceSlug: string;
  /** 项目类型标签池（RSC 注入；空池不渲染标签区）。 */
  projectTagPool?: Tag[];
  /** 工作空间成员池（RSC 注入）。 */
  memberPool?: ProjectMemberRef[];
  /** 依赖候选池（RSC 注入；同工作空间全量项目）。 */
  dependencyPool: ProjectDependencyCandidate[];
}) {
  const router = useRouter();
  const t = useTranslations("projects");

  return (
    <ProjectForm
      workspaceId={workspaceId}
      projectTagPool={projectTagPool}
      memberPool={memberPool}
      dependencyPool={dependencyPool}
      onSuccess={(project) => {
        toast.success(t("projectCreated"));
        router.push(workspaceProjectHref(workspaceSlug, project.slug));
        router.refresh();
      }}
      testIdPrefix="workspace-project"
    />
  );
}
