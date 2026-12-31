"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import { applyActionErrors } from "@/lib/action-form";
import { isValidWorkspacePrefix } from "@open-doing/types";

import { updateWorkspacePrefixAction } from "../actions";

/**
 * 工作空间前缀编辑表单（owner/admin；客户端交互层）。
 *
 * 前缀变更只改展示口径（`PREFIX-NUMBER` 现算）；校验与权限在 server action 端再校验。
 */
export function PrefixWorkspaceForm({ workspaceId, prefix }: { workspaceId: string; prefix: string }) {
  const router = useRouter();
  const t = useTranslations("teams");
  const tCommon = useTranslations("common");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const schema = z.object({
    prefix: z
      .string()
      .min(1, t("prefixInvalid"))
      .transform((value) => value.trim().toUpperCase())
      .refine(isValidWorkspacePrefix, t("prefixInvalid")),
  });
  type PrefixWorkspaceValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<PrefixWorkspaceValues>({
    resolver: zodResolver(schema),
    defaultValues: { prefix },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);

    try {
      const result = await updateWorkspacePrefixAction({ workspaceId, prefix: values.prefix });

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (fieldName, message) =>
            setError(fieldName as keyof PrefixWorkspaceValues, { message }),
          onFormError: setFormError,
        });
        return;
      }

      toast.success(t("prefixSaved"));
      router.refresh();
    } catch {
      setFormError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <div className="mt-5 border-t border-[var(--border-subtle)] pt-5">
      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-4">
          {formError}
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate>
        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="workspace-prefix">{t("prefixLabel")}</Label>
          <Input
            id="workspace-prefix"
            type="text"
            className="max-w-[200px] font-mono uppercase"
            placeholder={t("prefixPlaceholder")}
            maxLength={5}
            data-testid="workspace-prefix-input"
            aria-invalid={errors.prefix ? true : undefined}
            aria-describedby={
              errors.prefix ? "workspace-prefix-error" : "workspace-prefix-hint"
            }
            disabled={submitting}
            {...register("prefix")}
          />
          <p id="workspace-prefix-hint" className="text-[12px] text-[var(--ink-400)]">
            {t("prefixHint")}
            <br />
            {t("prefixChangeHint")}
          </p>
          {errors.prefix ? (
            <p id="workspace-prefix-error" className="text-[13px] text-[var(--error)]">
              {errors.prefix.message}
            </p>
          ) : null}
        </div>

        <Button type="submit" size="sm" disabled={submitting} data-testid="workspace-prefix-save">
          {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
          {t("saveChanges")}
        </Button>
      </form>
    </div>
  );
}
