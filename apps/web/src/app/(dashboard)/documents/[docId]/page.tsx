import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/features/auth/session";
import { DocumentEditor } from "@/features/documents/components/DocumentEditor";
import {
  getDocument,
  listChildDocuments,
  listPinnedDocuments,
  type Document,
} from "@open-doing/core/features/documents/service";
import { canEditDocument } from "@open-doing/core/features/documents/permissions";
import { listProjectsForWorkspaces } from "@open-doing/core/features/projects/service";
import { getMembership } from "@open-doing/core/features/workspaces/permissions";
import { listWorkspacesForUser } from "@open-doing/core/features/workspaces/service";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ docId: string }>;
}): Promise<Metadata> {
  const { docId } = await params;
  const user = await requireUser();
  const t = await getTranslations("documents");
  try {
    const doc = await getDocument(docId, user.id);
    return { title: doc.title === "" ? t("noTitle") : doc.title };
  } catch {
    return { title: t("noTitle") };
  }
}

/**
 * 文档编辑页（RSC）：可见性由 getDocument 判定（不可见 / 不存在一律
 * notFound 兜底），编辑权服务端按 canEditDocument 算好传入；父链 / 子文档
 * / 项目池 / 置顶态一次取齐传给客户端编辑器。
 */
export default async function DocumentPage({
  params,
}: {
  params: Promise<{ docId: string }>;
}) {
  const { docId } = await params;
  const user = await requireUser();

  let doc: Document;
  try {
    doc = await getDocument(docId, user.id);
  } catch {
    notFound();
  }

  const workspaces = await listWorkspacesForUser(user.id);
  const role = doc.workspaceId
    ? ((await getMembership(doc.workspaceId, user.id))?.role ?? null)
    : null;
  const canEdit = canEditDocument({
    locationType: doc.locationType,
    ownerId: doc.ownerId,
    actorId: user.id,
    role,
  });

  const parentChain: Document[] = [];
  let cursor = doc;
  while (cursor.parentId !== null) {
    const parent = await getDocument(cursor.parentId, user.id);
    parentChain.unshift(parent);
    cursor = parent;
  }

  // Share 迁移的项目池：工作空间 / 项目文档 → 本工作空间项目；私有文档 →
  // 本人所在全部工作空间的项目（迁移服务层只允许迁往 actor 有成员身份的项目）。
  const projectWorkspaceIds = doc.workspaceId
    ? [doc.workspaceId]
    : workspaces.map((workspace) => workspace.id);
  const [childDocuments, projects, pinned] = await Promise.all([
    listChildDocuments(doc.id, user.id),
    listProjectsForWorkspaces(projectWorkspaceIds, user.id),
    listPinnedDocuments(user.id),
  ]);

  const workspace = workspaces.find((entry) => entry.id === doc.workspaceId);

  return (
    <DocumentEditor
      doc={doc}
      space={
        workspace
          ? { kind: "team", teamSlug: workspace.slug }
          : { kind: "personal" }
      }
      canEdit={canEdit}
      parentChain={parentChain}
      childDocuments={childDocuments}
      projectOptions={projects.map((project) => ({
        id: project.id,
        name: project.name,
      }))}
      pinned={pinned.some((entry) => entry.id === doc.id)}
    />
  );
}
