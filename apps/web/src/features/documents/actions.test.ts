import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import {
  DocumentError,
  type Document,
} from "@open-doing/core/features/documents/service";

import {
  createDocumentAction,
  deleteDocumentAction,
  linkDocumentAction,
  listLinkableDocumentsAction,
  listSpaceDocumentsAction,
  migrateLocationAction,
  toggleDocumentPinAction,
  unlinkDocumentAction,
  updateDocumentAction,
} from "./actions";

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
} from "@open-doing/core/features/documents/service";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射；
 * 服务层行为在 core 的 service.test.ts 覆盖，这里 mock 掉。
 */
vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/documents/service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@open-doing/core/features/documents/service")>();
  return {
    ...actual,
    createDocument: vi.fn(),
    updateDocument: vi.fn(),
    deleteDocument: vi.fn(),
    migrateLocation: vi.fn(),
    linkDocument: vi.fn(),
    unlinkDocument: vi.fn(),
    toggleDocumentPin: vi.fn(),
    listSpaceDocuments: vi.fn(),
    listLinkableDocuments: vi.fn(),
  };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockCreate = vi.mocked(createDocument);
const mockUpdate = vi.mocked(updateDocument);
const mockDelete = vi.mocked(deleteDocument);
const mockMigrate = vi.mocked(migrateLocation);
const mockLink = vi.mocked(linkDocument);
const mockUnlink = vi.mocked(unlinkDocument);
const mockTogglePin = vi.mocked(toggleDocumentPin);
const mockListSpace = vi.mocked(listSpaceDocuments);
const mockListLinkable = vi.mocked(listLinkableDocuments);

const DOC_ID = "00000000-0000-0000-0000-0000000000d0";
const WORKSPACE_ID = "00000000-0000-0000-0000-0000000000e0";

const fakeDoc: Document = {
  id: DOC_ID,
  parentId: null,
  locationType: "private",
  workspaceId: null,
  ownerId: "u1",
  locationProjectId: null,
  title: "会议纪要",
  content: "",
  createdById: "u1",
  createdByName: "林夏",
  createdAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:00.000Z",
};

describe("documents actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：返回 form 级错误，且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const [created, updated, deleted, toggled, listed] = await Promise.all([
      createDocumentAction({}),
      updateDocumentAction(DOC_ID, { title: "X" }),
      deleteDocumentAction(DOC_ID),
      toggleDocumentPinAction(DOC_ID),
      listSpaceDocumentsAction({ space: { workspaceId: WORKSPACE_ID } }),
    ]);

    for (const result of [created, updated, deleted, toggled, listed]) {
      expect(result).toMatchObject({
        ok: false,
        errors: { form: expect.any(String) },
      });
    }
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockTogglePin).not.toHaveBeenCalled();
    expect(mockListSpace).not.toHaveBeenCalled();
  });

  it("登录成功：未声明空间即私有文档（ownerId = 会话用户）", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockCreate.mockResolvedValue(fakeDoc);

    await expect(createDocumentAction({})).resolves.toEqual({
      ok: true,
      data: fakeDoc,
    });
    expect(mockCreate).toHaveBeenCalledWith({
      actorId: "u1",
      space: { kind: "private", ownerId: "u1" },
    });
  });

  it("登录成功：工作空间透传 workspaceId；编辑 / 删除 / 迁移照传 documentId", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockCreate.mockResolvedValue(fakeDoc);
    mockUpdate.mockResolvedValue(fakeDoc);
    mockDelete.mockResolvedValue(undefined);
    mockMigrate.mockResolvedValue(fakeDoc);

    await expect(
      createDocumentAction({ space: { workspaceId: WORKSPACE_ID } }),
    ).resolves.toMatchObject({ ok: true });
    expect(mockCreate).toHaveBeenCalledWith({
      actorId: "u1",
      space: { kind: "workspace", workspaceId: WORKSPACE_ID },
    });

    await expect(
      updateDocumentAction(DOC_ID, { title: "新标题" }),
    ).resolves.toMatchObject({ ok: true });
    expect(mockUpdate).toHaveBeenCalledWith({
      documentId: DOC_ID,
      actorId: "u1",
      title: "新标题",
    });

    await expect(deleteDocumentAction(DOC_ID)).resolves.toMatchObject({ ok: true });
    expect(mockDelete).toHaveBeenCalledWith({ documentId: DOC_ID, actorId: "u1" });

    await expect(
      migrateLocationAction({
        documentId: DOC_ID,
        locationType: "workspace",
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(mockMigrate).toHaveBeenCalledWith({
      documentId: DOC_ID,
      actorId: "u1",
      locationType: "workspace",
    });
  });

  it("toggleDocumentPinAction 往返：置顶 / 取消置顶透传返回值", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockTogglePin.mockResolvedValueOnce({ pinned: true });
    mockTogglePin.mockResolvedValueOnce({ pinned: false });

    await expect(toggleDocumentPinAction(DOC_ID)).resolves.toEqual({
      ok: true,
      data: { pinned: true },
    });
    await expect(toggleDocumentPinAction(DOC_ID)).resolves.toEqual({
      ok: true,
      data: { pinned: false },
    });
    expect(mockTogglePin).toHaveBeenCalledTimes(2);
    expect(mockTogglePin).toHaveBeenCalledWith({ documentId: DOC_ID, userId: "u1" });
  });

  it("linkDocumentAction 透传 target 与 allowShareUpgrade", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockLink.mockResolvedValue(undefined);
    mockUnlink.mockResolvedValue(undefined);

    await expect(
      linkDocumentAction({
        documentId: DOC_ID,
        target: { projectId: WORKSPACE_ID },
        allowShareUpgrade: true,
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(mockLink).toHaveBeenCalledWith({
      documentId: DOC_ID,
      actorId: "u1",
      target: { projectId: WORKSPACE_ID },
      allowShareUpgrade: true,
    });

    await expect(
      unlinkDocumentAction({ documentId: DOC_ID, target: { taskId: DOC_ID } }),
    ).resolves.toMatchObject({ ok: true });
    expect(mockUnlink).toHaveBeenCalledWith({
      documentId: DOC_ID,
      actorId: "u1",
      target: { taskId: DOC_ID },
    });
  });

  it("listSpaceDocumentsAction / listLinkableDocumentsAction 透传查询参数", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockListSpace.mockResolvedValue([fakeDoc]);
    mockListLinkable.mockResolvedValue([fakeDoc]);

    await expect(
      listSpaceDocumentsAction(
        { space: { workspaceId: WORKSPACE_ID }, tab: "mine" },
      ),
    ).resolves.toEqual({ ok: true, data: [fakeDoc] });
    expect(mockListSpace).toHaveBeenCalledWith({
      viewerId: "u1",
      space: { kind: "workspace", workspaceId: WORKSPACE_ID },
      tab: "mine",
    });

    await expect(
      listLinkableDocumentsAction({
        space: { workspaceId: WORKSPACE_ID },
        excludeTarget: { projectId: WORKSPACE_ID },
        search: "纪要",
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(mockListLinkable).toHaveBeenCalledWith({
      viewerId: "u1",
      space: { kind: "workspace", workspaceId: WORKSPACE_ID },
      excludeTarget: { projectId: WORKSPACE_ID },
      search: "纪要",
    });
  });

  it("DocumentError：映射到 documents 命名空间文案（field 缺省 form）", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockDelete.mockRejectedValue(
      new DocumentError("没有权限删除该文档", "documents.deleteDenied"),
    );

    const result = await deleteDocumentAction(DOC_ID);
    expect(result).toMatchObject({ ok: false, errors: { form: "没有权限删除该文档" } });
  });

  it("DocumentError：带 field 时映射回对应字段", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockUpdate.mockRejectedValue(
      new DocumentError("标题不能为空", "documents.titleRequired", "title"),
    );

    const result = await updateDocumentAction(DOC_ID, { title: "  " });
    expect(result).toMatchObject({ ok: false, errors: { title: expect.any(String) } });
  });

  it("未知错误：不泄露内部信息，返回通用提示", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockTogglePin.mockRejectedValue(new Error("db down"));

    const result = await toggleDocumentPinAction(DOC_ID);
    expect(result).toMatchObject({ ok: false, errors: { form: expect.any(String) } });
    expect(result.ok === false && result.errors.form).not.toContain("db down");
  });
});
