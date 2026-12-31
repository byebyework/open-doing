"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CharCounter } from "@/components/ui/CharCounter";
import { NAME_MAX_LENGTH } from "@open-doing/core/features/workspaces/constants";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import { applyActionErrors } from "@/lib/action-form";
import { isValidWorkspacePrefix, suggestFreeWorkspacePrefix } from "@open-doing/types";
import { workspaceSettingsHref } from "@open-doing/core/lib/routes";

import { createWorkspaceAction } from "../actions";

/**
 * 创建工作空间表单（客户端交互层）。
 *
 * 校验为交互体验兜底，真正的校验与错误文案在 server action；
 * 成功后导航到工作空间设置页并刷新服务端数据（侧栏即时出现新工作空间）。
 */
export function CreateWorkspaceForm({
  takenPrefixes = [],
}: {
  takenPrefixes?: string[];
}) {
  const router = useRouter();
  const t = useTranslations("teams");
  const tCommon = useTranslations("common");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // zod schema 在组件内构建:必填文案取自 next-intl。前缀提交前统一大写。
  const schema = z.object({
    name: z.string().min(1, t("nameRequired")),
    prefix: z
      .string()
      .min(1, t("prefixInvalid"))
      .transform((value) => value.trim().toUpperCase())
      .refine(isValidWorkspacePrefix, t("prefixInvalid")),
  });
  type CreateWorkspaceValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, dirtyFields },
    watch,
  } = useForm<CreateWorkspaceValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", prefix: "" },
  });

  const nameValue = watch("name");

  // WHY: 前缀跟随名称自动建议，但用户手动编辑后不再覆盖（dirtyFields 判定）。
  const autoSuggestPrefix = (event: React.ChangeEvent<HTMLInputElement>): void => {
    if (!dirtyFields.prefix) {
      setValue("prefix", suggestFreeWorkspacePrefix(event.target.value, takenPrefixes), { shouldValidate: false });
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);

    try {
      const result = await createWorkspaceAction({ name: values.name, prefix: values.prefix });

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (name, message) =>
            setError(name as keyof CreateWorkspaceValues, { message }),
          onFormError: setFormError,
        });
        return;
      }

      router.push(workspaceSettingsHref(result.data.slug));
      router.refresh();
    } catch {
      setFormError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <div>
      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-5">
          {formError}
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate>
        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="create-workspace-name">{t("nameLabel")}</Label>
          <Input
            id="create-workspace-name"
            type="text"
            className="h-10"
            placeholder={t("namePlaceholder")}
            maxLength={30}
            data-testid="workspace-name-input"
            autoFocus
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "create-workspace-name-error" : undefined}
            disabled={submitting}
            {...register("name", { onChange: autoSuggestPrefix })}
          />
          <CharCounter value={nameValue} max={NAME_MAX_LENGTH} />
            {errors.name ? (
            <p id="create-workspace-name-error" className="text-[13px] text-[var(--error)]">
              {errors.name.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="create-workspace-prefix">{t("prefixLabel")}</Label>
          <Input
            id="create-workspace-prefix"
            type="text"
            className="h-10 font-mono uppercase"
            placeholder={t("prefixPlaceholder")}
            maxLength={5}
            data-testid="workspace-prefix-input"
            aria-invalid={errors.prefix ? true : undefined}
            aria-describedby={
              errors.prefix ? "create-workspace-prefix-error" : "create-workspace-prefix-hint"
            }
            disabled={submitting}
            {...register("prefix")}
          />
          <p id="create-workspace-prefix-hint" className="text-[12px] text-[var(--ink-400)]">
            {t("prefixHint")}
          </p>
          {errors.prefix ? (
            <p id="create-workspace-prefix-error" className="text-[13px] text-[var(--error)]">
              {errors.prefix.message}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          size="lg"
          className="w-full font-semibold"
          disabled={submitting}
          data-testid="create-workspace-button"
        >
          {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
          {t("createTitle")}
        </Button>
      </form>
    </div>
  );
}
