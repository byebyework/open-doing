"use client";

import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/shadcn/button";
import { Checkbox } from "@/components/ui/shadcn/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";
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
  SCOPE_VALUES,
  type McpScope,
} from "@open-doing/core/features/mcp/tool-scope";

import { generateApiKeyAction, listTeamProjectOptionsAction } from "../actions";

export interface GenerateTokenDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teams: { id: string; name: string }[];
  /** WHY: 明文只进面板内存态（刷新/导航即失），回调由面板持有、区块 B 消费。 */
  onGenerated: (sessionKey: { id: string; key: string }) => void;
}

type Preset = "readonly" | "collab" | "custom";
type ProjectScope = "all" | "selected";
type ExpiryValue = "30" | "90" | "180" | "permanent";

const PRESETS = [
  { value: "readonly", labelKey: "presetReadOnly" },
  { value: "collab", labelKey: "presetTaskCollab" },
  { value: "custom", labelKey: "presetCustom" },
] as const satisfies readonly { value: Preset; labelKey: string }[];

const SCOPE_LABEL_KEYS = {
  read: "customScopeReadOnly",
  task_write: "customScopeTaskWrite",
  project_admin: "customScopeProjectAdmin",
} as const satisfies Record<McpScope, string>;

// WHY: 遍历 SCOPE_VALUES 而非手写 scope 字面量——新增 scope 时勾选列表自动
// 跟随（Record 穷举同时强制补齐文案键）；「暂无工具使用」备注按 project_admin
// 的值挂载而非列表位置。labelKey 保持字面量联合以通过 next-intl 消息键检查，
// noteKey 显式可选以保证解构时每个元素都有该属性。
const CUSTOM_SCOPES: readonly {
  scope: McpScope;
  labelKey: (typeof SCOPE_LABEL_KEYS)[McpScope];
  noteKey?: "customScopeProjectAdminNote";
}[] = SCOPE_VALUES.map((scope) => ({
  scope,
  labelKey: SCOPE_LABEL_KEYS[scope],
  noteKey: scope === "project_admin" ? "customScopeProjectAdminNote" : undefined,
}));

const EXPIRY_OPTIONS = [
  { value: "30", labelKey: "expiry30" },
  { value: "90", labelKey: "expiry90" },
  { value: "180", labelKey: "expiry180" },
  { value: "permanent", labelKey: "expiresPermanent" },
] as const satisfies readonly { value: ExpiryValue; labelKey: string }[];

/**
 * 生成 Token 弹窗：手选团队 → 权限预设（自定义展开三选）+ 项目范围多选 + 有效期。
 *
 * 团队由用户显式选择（页面是账号级的，不随侧栏空间上下文变动）；项目选项
 * 在团队切换时经 `listTeamProjectOptionsAction` 按需拉取并清空已选。提交走
 * `generateApiKeyAction`（服务端独立重校验），成功后明文交回面板内存态。
 * 幂等约定同 create-code-dialog：`!open || pending` 防退出保持双发。
 */
export function GenerateTokenDialog({
  open,
  onOpenChange,
  teams,
  onGenerated,
}: GenerateTokenDialogProps) {
  const t = useTranslations("mcpPage");
  const tCommon = useTranslations("common");
  const router = useRouter();

  const [name, setName] = useState("");
  const [teamId, setTeamId] = useState("");
  const [teamProjects, setTeamProjects] = useState<
    { id: string; name: string }[]
  >([]);
  const [preset, setPreset] = useState<Preset>("collab");
  const [customScopes, setCustomScopes] = useState<McpScope[]>([]);
  const [projectScope, setProjectScope] = useState<ProjectScope>("all");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<ExpiryValue>("90");
  const [pending, setPending] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  // WHY: 每次打开重置草稿走渲染期同步而非 useEffect——仓库约定业务组件
  // 禁用 effect setState，组件常驻以保住退出保持期的状态。
  const [syncedOpen, setSyncedOpen] = useState(open);
  if (open !== syncedOpen) {
    setSyncedOpen(open);
    if (open) {
      setName("");
      setTeamId("");
      setTeamProjects([]);
      setPreset("collab");
      setCustomScopes([]);
      setProjectScope("all");
      setSelectedProjectIds([]);
      setExpiry("90");
      setFieldError(null);
    }
  }

  const scopes: McpScope[] =
    preset === "readonly"
      ? ["read"]
      : preset === "collab"
        ? ["read", "task_write"]
        : customScopes;

  function closeDialog(): void {
    if (pending) return;
    onOpenChange(false);
  }

  // WHY: 事件处理器内拉取（仓库约定业务组件禁 useEffect）；切换团队先清空
  // 旧项目与已选，避免上一团队的选项在新团队名下短暂可见。
  async function handleTeamChange(nextTeamId: string): Promise<void> {
    setTeamId(nextTeamId);
    setTeamProjects([]);
    setSelectedProjectIds([]);
    setFieldError(null);
    try {
      const result = await listTeamProjectOptionsAction(nextTeamId);
      if (result.ok) {
        setTeamProjects(result.data);
      } else {
        toast.error(result.errors.form ?? t("createFailed"));
      }
    } catch {
      toast.error(tCommon("networkError"));
    }
  }

  async function onSubmit(): Promise<void> {
    if (!open || pending) return;
    if (!teamId) {
      setFieldError(t("teamRequired"));
      return;
    }
    if (preset === "custom" && customScopes.length === 0) {
      setFieldError(t("scopeRequired"));
      return;
    }
    if (projectScope === "selected" && selectedProjectIds.length === 0) {
      setFieldError(t("projectRequired"));
      return;
    }

    setPending(true);
    setFieldError(null);
    try {
      const result = await generateApiKeyAction({
        name: name.trim() || undefined,
        teamId,
        scopes,
        projectIds: projectScope === "all" ? null : selectedProjectIds,
        expiresDays:
          expiry === "permanent" ? null : (Number(expiry) as 30 | 90 | 180),
      });
      if (!result.ok) {
        setFieldError(result.errors.form ?? t("createFailed"));
        return;
      }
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
    <Dialog
      open={open}
      onOpenChange={(next) => (!next ? closeDialog() : onOpenChange(true))}
    >
      <DialogContent className="max-w-lg" data-testid="generate-token-dialog">
        <DialogHeader>
          <DialogTitle>{t("generateDialogTitle")}</DialogTitle>
        </DialogHeader>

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
          <Label htmlFor="generate-team">{t("teamLabel")}</Label>
          <Select
            value={teamId}
            onValueChange={(value) => void handleTeamChange(value)}
            disabled={pending}
          >
            <SelectTrigger
              id="generate-team"
              className="w-full"
              data-testid="generate-team-select"
            >
              <SelectValue placeholder={t("teamPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              {teams.map((team) => (
                <SelectItem key={team.id} value={team.id}>
                  {team.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-2">
          <Label id="generate-preset-label">{t("presetLabel")}</Label>
          <RadioGroup
            value={preset}
            onValueChange={(value) => setPreset(value as Preset)}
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

          {preset === "custom" ? (
            <div
              className="flex flex-col gap-2 pl-6"
              data-testid="generate-custom-scopes"
            >
              {CUSTOM_SCOPES.map(({ scope, labelKey, noteKey }) => (
                <div key={scope} className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`generate-scope-${scope}`}
                      checked={customScopes.includes(scope)}
                      disabled={pending}
                      onCheckedChange={(checked) =>
                        setCustomScopes((prev) =>
                          checked === true
                            ? [...prev, scope]
                            : prev.filter((item) => item !== scope),
                        )
                      }
                      data-testid={`generate-scope-${scope}`}
                    />
                    <Label
                      htmlFor={`generate-scope-${scope}`}
                      className="text-[13px] font-normal text-[var(--ink-700)]"
                    >
                      {t(labelKey)}
                    </Label>
                  </div>
                  {noteKey ? (
                    <p className="pl-6 text-[12px] text-[color:var(--color-text-muted)]">
                      {t(noteKey)}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <Label id="generate-project-scope-label">
            {t("projectScopeLabel")}
          </Label>
          <RadioGroup
            value={projectScope}
            onValueChange={(value) => setProjectScope(value as ProjectScope)}
            disabled={pending}
            aria-labelledby="generate-project-scope-label"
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
            {teamProjects.length > 0 ? (
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id="generate-project-scope-selected"
                  value="selected"
                  data-testid="generate-project-scope-selected"
                />
                <Label
                  htmlFor="generate-project-scope-selected"
                  className="text-[13px] font-normal text-[var(--ink-700)]"
                >
                  {t("projectScopeSelected")}
                </Label>
              </div>
            ) : null}
          </RadioGroup>

          {projectScope === "selected" && teamProjects.length > 0 ? (
            <div
              className="max-h-40 space-y-1.5 overflow-y-auto rounded-[var(--radius-8)] border border-[var(--line-200)] p-2"
              data-testid="generate-project-list"
            >
              {teamProjects.map((project) => (
                <div key={project.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`generate-project-${project.id}`}
                    checked={selectedProjectIds.includes(project.id)}
                    disabled={pending}
                    onCheckedChange={(checked) =>
                      setSelectedProjectIds((prev) =>
                        checked === true
                          ? [...prev, project.id]
                          : prev.filter((id) => id !== project.id),
                      )
                    }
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

        {fieldError ? (
          <p
            className="text-[12px] text-[var(--error)]"
            role="alert"
            data-testid="generate-error"
          >
            {fieldError}
          </p>
        ) : null}

        <DialogFooter>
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
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
