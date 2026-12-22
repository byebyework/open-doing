"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRightIcon, Loader2Icon, SparklesIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { HintBadge } from "@/components/ui/HintBadge";
import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import { spaceDashboardHref } from "@open-doing/core/lib/routes";
import { applyActionErrors } from "@/lib/action-form";

import { loginAction } from "../actions";
import {
  authFieldClass,
  authInputClass,
  authLabelClass,
  authMetaClass,
  authSubmitClass,
} from "./auth-styles";

/**
 * 登录表单（客户端交互层）。
 *
 * 校验为交互体验兜底，真正的认证与恒定错误文案在 server action。
 * 成功后写入 httpOnly 会话 cookie，再导航到个人空间首页。
 */
export function LoginForm() {
  const router = useRouter();
  const t = useTranslations("auth");
  const tCommon = useTranslations("common");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // zod schema 在组件内构建:必填文案取自 next-intl。
  const schema = z.object({
    username: z.string().min(1, t("usernameRequired")),
    password: z.string().min(1, t("passwordRequired")),
  });
  type LoginValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { username: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);

    try {
      const result = await loginAction({
        username: values.username,
        password: values.password,
      });

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (name, message) =>
            setError(name as keyof LoginValues, { message }),
          onFormError: setFormError,
        });
        return;
      }

      // 登录成功：落地仪表盘消费一次欢迎 toast（sessionStorage 单标记）。
      sessionStorage.setItem("od_welcome", "1");
      router.push(spaceDashboardHref("personal"));
      router.refresh();
    } catch {
      setFormError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <div>
      <div className="mb-3.5 flex items-center gap-1.5 font-mono text-[8.5px] font-semibold tracking-[0.12em] text-[var(--ink-400)]">
        <SparklesIcon className="size-3 text-[var(--purple-600)]" aria-hidden="true" />
        {t("workspaceEyebrow")}
      </div>

      <h1
        id="auth-title"
        className="text-[23px] font-bold leading-[1.28] tracking-[-0.04em] text-[var(--ink-900)] min-[480px]:text-[26px]"
      >
        {t("welcomeBack")}
      </h1>
      <p className="mb-5 mt-1.5 text-[12px] leading-[1.7] text-[var(--ink-500)] min-[768px]:mb-6 min-[768px]:text-[12.5px]">
        {t("loginSubtitle")}
      </p>

      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-4">
          {formError}
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate>
        <div className={`${authFieldClass} mb-4`}>
          <Label htmlFor="login-username" className={`${authLabelClass} mb-1.5`}>
            {t("usernameLabel")}
          </Label>
          <Input
            id="login-username"
            type="text"
            className={authInputClass}
            placeholder={t("usernamePlaceholder")}
            data-testid="auth-username-input"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            aria-invalid={errors.username ? true : undefined}
            aria-describedby={errors.username ? "login-username-error" : undefined}
            disabled={submitting}
            {...register("username")}
          />
          {errors.username ? (
            <p id="login-username-error" className={`${authMetaClass} text-[var(--error)]`}>
              {errors.username.message}
            </p>
          ) : null}
        </div>

        <div className={`${authFieldClass} mb-4`}>
          <div className="mb-1.5 flex min-h-[18px] items-center justify-between gap-2.5">
            <Label htmlFor="login-password" className={authLabelClass}>
              {t("passwordLabel")}
            </Label>
            <HintBadge
              ariaLabel={t("noPasswordRecoveryAria")}
              summary={t("noPasswordRecovery")}
              title={t("noPasswordRecoveryTitle")}
              items={[t("noPasswordRecoveryDetail")]}
              className="-mr-1 min-h-[18px] px-1 text-[10px] text-[var(--ink-400)]"
            />
          </div>
          <Input
            id="login-password"
            type="password"
            className={authInputClass}
            placeholder={t("passwordPlaceholder")}
            data-testid="auth-password-input"
            autoComplete="current-password"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "login-password-error" : undefined}
            disabled={submitting}
            {...register("password")}
          />
          {errors.password ? (
            <p id="login-password-error" className={`${authMetaClass} text-[var(--error)]`}>
              {errors.password.message}
            </p>
          ) : null}
        </div>

        <Button
          type="submit"
          variant="default"
          className={`${authSubmitClass} group`}
          disabled={submitting}
          data-testid="auth-submit-button"
        >
          {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
          <span>{t("signInButton")}</span>
          {!submitting ? (
            <ArrowRightIcon
              className="absolute right-3.5 size-3.5 opacity-65 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:opacity-100"
              aria-hidden="true"
            />
          ) : null}
        </Button>
      </form>

      <p className="mt-3.5 text-center text-[11.5px] leading-relaxed text-[var(--ink-500)]">
        {t("noAccount")}
        <Link
          href="/register"
          className="ml-1 font-semibold text-[var(--purple-600)] underline-offset-4 hover:underline"
        >
          {t("registerNow")}
        </Link>
      </p>
    </div>
  );
}
