"use client";

import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/shadcn/button";
import { Checkbox } from "@/components/ui/shadcn/checkbox";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import {
  RadioGroup,
  RadioGroupItem,
} from "@/components/ui/shadcn/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/shadcn/select";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/shadcn/sheet";
import {
  MCP_TOOL_NAMES,
  READ_TOOLS,
  WRITE_TOOLS,
  type McpToolName,
} from "@open-doing/core/features/mcp/tool-scope";

import { generateApiKeyAction, listWorkspaceProjectOptionsAction } from "../actions";

export interface GenerateTokenDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: { id: string; name: string }[];
  /** WHY: 明文只进面板内存态（刷新/导航即失），回调由面板持有、区块 B 消费。 */
  onGenerated: (sessionKey: { id: string; key: string }) => void;
}

type Preset = "readonly" | "collab" | null;
type ProjectScope = "all" | "selected";
type ExpiryValue = "30" | "90" | "180" | "permanent";
type FieldName = "workspace" | "tools" | "projects";
type FieldError = { field: FieldName; message: string };

// WHY: 校验失败把焦点送到首个无效控件（模态内键盘/读屏用户的通行做法），
// 而不是留在提交按钮上。
function focusInvalidField(field: FieldName): void {
  const id =
    field === "workspace"
      ? "generate-workspace"
      : field === "tools"
        ? `generate-tool-${MCP_TOOL_NAMES[0]}`
        : "generate-project-scope-all";
  document.getElementById(id)?.focus();
}

const PRESETS = [
  { value: "readonly", labelKey: "presetReadOnly" },
  { value: "collab", labelKey: "presetTaskCollab" },
] as const satisfies readonly { value: Exclude<Preset, null>; labelKey: string }[];

const EXPIRY_OPTIONS = [
  { value: "30", labelKey: "expiry30" },
  { value: "90", labelKey: "expiry90" },
  { value: "180", labelKey: "expiry180" },
  { value: "permanent", labelKey: "expiresPermanent" },
] as const satisfies readonly { value: ExpiryValue; labelKey: string }[];

/**
 * 生成 Token 弹窗：手选工作空间 → 权限预设（只读/任务协作）+ 工具勾选清单 +
 * 项目范围多选 + 有效期。
 *
 * 工作空间由用户显式选择（页面是账号级的，不随侧栏空间上下文变动）；项目选项
 * 在工作空间切换时经 `listWorkspaceProjectOptionsAction` 按需拉取并清空已选。预设只
 * 预填工具勾选，手动增删即视为自定义（radio 回到未选中）。提交走
 * `generateApiKeyAction`（服务端独立重校验），成功后明文交回面板内存态。
 * 幂等约定同 create-code-dialog：`!open || pending` 防退出保持双发。
 */
export function GenerateTokenDialog({
  open,
  onOpenChange,
  workspaces,
  onGenerated,
}: GenerateTokenDialogProps) {
  const t = useTranslations("mcpPage");
  const tCommon = useTranslations("common");
  const router = useRouter();

  const [name, setName] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaceProjects, setWorkspaceProjects] = useState<
    { id: string; name: string }[]
  >([]);
  const [preset, setPreset] = useState<Preset>("readonly");
  const [selectedTools, setSelectedTools] = useState<McpToolName[]>([
    ...READ_TOOLS,
  ]);
  const [projectScope, setProjectScope] = useState<ProjectScope>("all");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<ExpiryValue>("90");
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);

  // WHY: 每次打开重置草稿走渲染期同步而非 useEffect——仓库约定业务组件
  // 禁用 effect setState，组件常驻以保住退出保持期的状态。
  const [syncedOpen, setSyncedOpen] = useState(open);
  if (open !== syncedOpen) {
    setSyncedOpen(open);
    if (open) {
      setName("");
      setWorkspaceId("");
      setWorkspaceProjects([]);
      setPreset("readonly");
      setSelectedTools([...READ_TOOLS]);
      setProjectScope("all");
      setSelectedProjectIds([]);
      setExpiry("90");
      setFieldError(null);
    }
  }

  function closeDialog(): void {
    if (pending) return;
    onOpenChange(false);
  }

  // WHY: 事件处理器内拉取（仓库约定业务组件禁 useEffect）；切换工作空间先清空
  // 旧项目、已选与项目范围——0 项目的新工作空间下 scope 若停在 "selected" 会让
  // 单选组显示不出选中态。
  async function handleWorkspaceChange(nextWorkspaceId: string): Promise<void> {
    setWorkspaceId(nextWorkspaceId);
    setWorkspaceProjects([]);
    setSelectedProjectIds([]);
    setProjectScope("all");
    setFieldError(null);
    try {
      const result = await listWorkspaceProjectOptionsAction(nextWorkspaceId);
      if (result.ok) {
        setWorkspaceProjects(result.data);
      } else {
        toast.error(result.errors.form ?? t("createFailed"));
      }
    } catch {
      toast.error(tCommon("networkError"));
    }
  }

  function clearFieldErrorOnEdit(field: FieldName): void {
    setFieldError((prev) => (prev?.field === field ? null : prev));
  }

  async function onSubmit(): Promise<void> {
    if (!open || pending) return;
    if (!workspaceId) {
      setFieldError({ field: "workspace", message: t("workspaceRequired") });
      focusInvalidField("workspace");
      return;
    }
    if (selectedTools.length === 0) {
      setFieldError({ field: "tools", message: t("toolRequired") });
      focusInvalidField("tools");
      return;
    }
    if (projectScope === "selected" && selectedProjectIds.length === 0) {
      setFieldError({ field: "projects", message: t("projectRequired") });
      focusInvalidField("projects");
      return;
    }

    setPending(true);
    setFieldError(null);
    try {
      const result = await generateApiKeyAction({
        name: name.trim() || undefined,
        workspaceId,
        tools: selectedTools,
        projectIds: projectScope === "all" ? null : selectedProjectIds,
        expiresDays:
          expiry === "permanent" ? null : (Number(expiry) as 30 | 90 | 180),
      });
      if (!result.ok) {
        setFieldError({
          field: "workspace",
          message: result.errors.form ?? t("createFailed"),
        });
        focusInvalidField("workspace");
        return;
      }
      toast.success(t("generated"));
      onGenerated({ id: result.data.id, key: result.data.key });
      router.refresh();
      onOpenChange(false);
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => (!next ? closeDialog() : onOpenChange(true))}
    >
      <SheetContent
        side="right"
        data-testid="generate-token-dialog"
        className="gap-0 sm:max-w-[520px]"
      >
        <SheetHeader className="border-b border-[var(--border-subtle)] px-6 py-4">
          <SheetTitle className="text-[16px] leading-none font-semibold">
            {t("generateDialogTitle")}
          </SheetTitle>
        </SheetHeader>
        <div
          data-slot="generate-token-body"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="generate-token-name">{t("nameLabel")}</Label>
            <Input
              id="generate-token-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("namePlaceholder")}
              maxLength={64}
              autoFocus
              disabled={pending}
              data-testid="generate-token-name-input"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="generate-workspace">{t("workspaceLabel")}</Label>
            <Select
              value={workspaceId}
              onValueChange={(value) => void handleWorkspaceChange(value)}
              disabled={pending}
            >
              <SelectTrigger
                id="generate-workspace"
                className="w-full"
                aria-describedby={
                  fieldError?.field === "workspace"
                    ? "generate-error-workspace"
                    : undefined
                }
                data-testid="generate-workspace-select"
              >
                <SelectValue placeholder={t("workspacePlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {workspaces.map((workspace) => (
                  <SelectItem key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fieldError?.field === "workspace" ? (
              <p
                id="generate-error-workspace"
                className="text-[12px] text-[var(--error)]"
                role="alert"
                data-testid="generate-error"
              >
                {fieldError.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label id="generate-preset-label">{t("presetLabel")}</Label>
            <RadioGroup
              value={preset ?? ""}
              onValueChange={(value) => {
                setPreset(value as Exclude<Preset, null>);
                setSelectedTools(
                  value === "readonly"
                    ? [...READ_TOOLS]
                    : [...READ_TOOLS, ...WRITE_TOOLS],
                );
                clearFieldErrorOnEdit("tools");
              }}
              disabled={pending}
              aria-labelledby="generate-preset-label"
              className="flex flex-col gap-2"
            >
              {PRESETS.map((option) => (
                <div key={option.value} className="flex items-center gap-2">
                  <RadioGroupItem
                    id={`generate-preset-${option.value}`}
                    value={option.value}
                    data-testid={`generate-preset-${option.value}`}
                  />
                  <Label
                    htmlFor={`generate-preset-${option.value}`}
                    className="text-[13px] font-normal text-[var(--ink-700)]"
                  >
                    {t(option.labelKey)}
                  </Label>
                </div>
              ))}
            </RadioGroup>

            <div
              role="group"
              aria-label={t("presetLabel")}
              aria-describedby={
                fieldError?.field === "tools" ? "generate-error-tools" : undefined
              }
              className="flex flex-col gap-2 pl-6"
              data-testid="generate-tool-list"
            >
              {MCP_TOOL_NAMES.map((name) => (
                <div key={name} className="flex items-center gap-2">
                  <Checkbox
                    id={`generate-tool-${name}`}
                    checked={selectedTools.includes(name)}
                    disabled={pending}
                    onCheckedChange={(checked) => {
                      setSelectedTools((prev) =>
                        checked === true
                          ? prev.includes(name)
                            ? prev
                            : [...prev, name]
                          : prev.filter((item) => item !== name),
                      );
                      setPreset(null);
                      clearFieldErrorOnEdit("tools");
                    }}
                    data-testid={`generate-tool-${name}`}
                  />
                  <Label
                    htmlFor={`generate-tool-${name}`}
                    className="text-[13px] font-normal text-[var(--ink-700)]"
                  >
                    {t(`toolDesc_${name}`)}
                  </Label>
                </div>
              ))}
              {fieldError?.field === "tools" ? (
                <p
                  id="generate-error-tools"
                  className="text-[12px] text-[var(--error)]"
                  role="alert"
                  data-testid="generate-error"
                >
                  {fieldError.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label id="generate-project-scope-label">
              {t("projectScopeLabel")}
            </Label>
            <RadioGroup
              value={projectScope}
              onValueChange={(value) => {
                setProjectScope(value as ProjectScope);
                clearFieldErrorOnEdit("projects");
              }}
              disabled={pending}
              aria-labelledby="generate-project-scope-label"
              aria-describedby={
                fieldError?.field === "projects"
                  ? "generate-error-projects"
                  : undefined
              }
              className="flex flex-col gap-2"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id="generate-project-scope-all"
                  value="all"
                  data-testid="generate-project-scope-all"
                />
                <Label
                  htmlFor="generate-project-scope-all"
                  className="text-[13px] font-normal text-[var(--ink-700)]"
                >
                  {t("projectsAll")}
                </Label>
              </div>
              {/* WHY: 选项恒在、仅禁用态切换——随工作空间项目数出没会让弹窗内容
                  高度跳变（切换工作空间时抖动）。 */}
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id="generate-project-scope-selected"
                  value="selected"
                  disabled={workspaceProjects.length === 0}
                  data-testid="generate-project-scope-selected"
                />
                <Label
                  htmlFor="generate-project-scope-selected"
                  className="text-[13px] font-normal text-[var(--ink-700)]"
                >
                  {t("projectScopeSelected")}
                </Label>
              </div>
            </RadioGroup>

            {projectScope === "selected" && workspaceProjects.length > 0 ? (
              <div
                className="max-h-40 space-y-1.5 overflow-y-auto rounded-[var(--radius-8)] border border-[var(--border-default)] p-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                data-testid="generate-project-list"
              >
                {workspaceProjects.map((project) => (
                  <div key={project.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`generate-project-${project.id}`}
                      checked={selectedProjectIds.includes(project.id)}
                      disabled={pending}
                      onCheckedChange={(checked) => {
                        setSelectedProjectIds((prev) =>
                          checked === true
                            ? [...prev, project.id]
                            : prev.filter((id) => id !== project.id),
                        );
                        clearFieldErrorOnEdit("projects");
                      }}
                      data-testid={`generate-project-${project.id}`}
                    />
                    <Label
                      htmlFor={`generate-project-${project.id}`}
                      className="truncate text-[13px] font-normal text-[var(--ink-700)]"
                    >
                      {project.name}
                    </Label>
                  </div>
                ))}
              </div>
            ) : null}
            {fieldError?.field === "projects" ? (
              <p
                id="generate-error-projects"
                className="text-[12px] text-[var(--error)]"
                role="alert"
                data-testid="generate-error"
              >
                {fieldError.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="generate-expiry">{t("expiryLabel")}</Label>
            <Select
              value={expiry}
              onValueChange={(value) => setExpiry(value as ExpiryValue)}
              disabled={pending}
            >
              <SelectTrigger
                id="generate-expiry"
                className="w-full"
                data-testid="generate-expiry-select"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPIRY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <SheetFooter className="flex-row justify-end gap-2 border-t border-[var(--border-subtle)] px-6 py-4">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={closeDialog}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            type="button"
            onClick={onSubmit}
            disabled={pending}
            data-testid="generate-submit"
          >
            {pending ? (
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
            ) : null}
            {t("submit")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
