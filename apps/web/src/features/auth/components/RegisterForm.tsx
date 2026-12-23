"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CharCounter } from "@/components/ui/CharCounter";
import { ArrowRightIcon, Loader2Icon, SparklesIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMessages, useTranslations } from "next-intl";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { HintBadge } from "@/components/ui/HintBadge";
import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import { Checkbox } from "@/components/ui/shadcn/checkbox";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/shadcn/radio-group";
import { spaceDashboardHref } from "@open-doing/core/lib/routes";
import { applyActionErrors } from "@/lib/action-form";
import { createTranslator, type TranslateFn } from "@open-doing/core/i18n/translate";

import { registerAction } from "../actions";
import {
  authFieldClass,
  authInputClass,
  authLabelClass,
  authMetaClass,
  authSubmitClass,
} from "./auth-styles";
import {
  EMAIL_MAX_LENGTH,
  EMAIL_PATTERN,
  NICKNAME_MAX_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  PHONE_PATTERN,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  USERNAME_PATTERN,
} from "../constants";
import type { AuthInput } from "../service";

/** 性别单选的三个取值（与服务端 AuthInput 的枚举一致）。 */
const GENDER_VALUES = ["male", "female", "secret"] as const;

/**
 * 必填标记：红色 * 号（视觉）+ 屏读文案（i18n）。
 *
 * 星号 aria-hidden，屏幕阅读器读独立的「必填」文案；文案必须走消息包
 * （AtomsShadcn 守卫测试禁止硬编码 sr-only 文案）。
 */
function RequiredMark({ translate }: { translate: (key: string) => string }) {
  return (
    <span className="text-[var(--error)]" data-testid="auth-required-mark">
      <span aria-hidden="true"> *</span>
      <span className="sr-only">{translate("requiredMarkAria")}</span>
    </span>
  );
}

const GENDER_OPTIONS = [
  { value: "male", labelKey: "genderMale" },
  { value: "female", labelKey: "genderFemale" },
  { value: "secret", labelKey: "genderSecret" },
] as const;

export interface RegisterPayloadValues {
  username: string;
  password: string;
  /** 注册码（封测）：表单必填；空值原样提交，由服务端报「请输入注册码」。 */
  registrationCode: string;
  /** 邮箱：表单必填；空值原样提交，由服务端报「请输入邮箱」。 */
  email: string;
  /** 条款同意：勾选时输出 agreeTos: true；未勾选省略该键，由服务端拒绝。 */
  agreeTos: boolean;
  nickname?: string;
  gender?: string;
  phone?: string;
}

/**
 * 表单值 → Server Action 入参。
 *
 * 注册码与邮箱必填，trim 后原样携带（空字符串交给服务端报错）；可选资料
 * 与用户输入方式保持一致：trim 后为空视为未填，直接省略该键，
 * 与服务端「空字符串归一化为 null」的规则对齐。
 */
export function buildRegisterPayload(values: RegisterPayloadValues): AuthInput {
  const payload: AuthInput = {
    username: values.username,
    password: values.password,
    registrationCode: values.registrationCode.trim(),
    email: values.email.trim(),
  };

  if (values.agreeTos) payload.agreeTos = true;

  const nickname = values.nickname?.trim();
  if (nickname) payload.nickname = nickname;

  const gender = values.gender?.trim();
  if (gender) payload.gender = gender;

  const phone = values.phone?.trim();
  if (phone) payload.phone = phone;

  return payload;
}

/**
 * 注册表单 zod schema（导出供测试直接验证字段规则）。
 *
 * `t` 为 auth 命名空间取词函数；确认密码一致用 refine 前端校验。
 * 邮箱必填：trim 后为空报 emailRequired，格式不合法报 emailInvalid。
 */
export function createRegisterSchema(t: TranslateFn) {
  return z
    .object({
      username: z
        .string()
        .min(1, t("usernameRequired"))
        .min(USERNAME_MIN_LENGTH, t("usernameLength", { min: USERNAME_MIN_LENGTH, max: USERNAME_MAX_LENGTH }))
        .max(USERNAME_MAX_LENGTH, t("usernameLength", { min: USERNAME_MIN_LENGTH, max: USERNAME_MAX_LENGTH }))
        .regex(USERNAME_PATTERN, t("usernameInvalid")),
      password: z
        .string()
        .min(1, t("passwordRequired"))
        .min(PASSWORD_MIN_LENGTH, t("passwordMinLength", { min: PASSWORD_MIN_LENGTH }))
        .max(PASSWORD_MAX_BYTES, t("passwordTooLong")),
      confirmPassword: z.string().min(1, t("confirmPasswordRequired")),
      registrationCode: z.string().min(1, t("registrationCodeRequired")),
      nickname: z
        .string()
        .refine(
          (value) => value.trim().length <= NICKNAME_MAX_LENGTH,
          t("nicknameMaxLength", { max: NICKNAME_MAX_LENGTH }),
        )
        .optional(),
      gender: z.enum(GENDER_VALUES).optional(),
      email: z
        .string()
        .trim()
        .min(1, t("emailRequired"))
        .max(EMAIL_MAX_LENGTH, t("emailTooLong"))
        .refine((value) => value === "" || EMAIL_PATTERN.test(value), t("emailInvalid")),
      phone: z
        .string()
        .refine(
          (value) => value.trim() === "" || PHONE_PATTERN.test(value.trim()),
          t("phoneInvalid"),
        )
        .optional(),
      // 条款同意：未勾选（false/undefined）均报 agreeRequired，与服务端一致。
      agreeTos: z.boolean().refine((value) => value === true, t("agreeRequired")),
    })
    .refine((values) => values.password === values.confirmPassword, {
      path: ["confirmPassword"],
      message: t("passwordMismatch"),
    });
}

/**
 * 注册表单（客户端交互层）。
 *
 * 用户名/密码/确认密码/邮箱必填；昵称、性别、电话选填，前端校验规则与
 * 服务端 registerUser 一致。确认密码只在前端校验；注册成功后 action 写入
 * 会话 cookie，页面直接进入个人空间首页。
 */
export function RegisterForm() {
  const router = useRouter();
  const t = useTranslations("auth");
  const tCommon = useTranslations("common");
  // 校验规则由 createRegisterSchema 构建；取词用同一份 messages 的 auth
  // 子树构造 TranslateFn（key 为 string），与 next-intl 运行时同源。
  // 同一 TranslateFn 也喂给 RequiredMark（屏读「必填」文案）。
  const tPlain = createTranslator(useMessages().auth);
  const schema = createRegisterSchema(tPlain);
  type RegisterValues = z.infer<typeof schema>;
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
    watch,
  } = useForm<RegisterValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      username: "",
      password: "",
      confirmPassword: "",
      registrationCode: "",
      nickname: "",
      gender: undefined,
      email: "",
      phone: "",
      agreeTos: false,
    },
  });

  const usernameValue = watch("username");
  const nicknameValue = watch("nickname");

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);

    try {
      const result = await registerAction(buildRegisterPayload(values));

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (name, message) =>
            setError(name as keyof RegisterValues, { message }),
          onFormError: setFormError,
        });
        return;
      }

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
        className="text-[23px] font-bold leading-[1.28] tracking-[-0.04em] text-[var(--ink-900)] min-[480px]:text-[24px]"
      >
        {t("createAccount")}
      </h1>
      <p className="mb-4 mt-1.5 text-[12px] leading-[1.7] text-[var(--ink-500)] min-[768px]:mb-5 min-[768px]:text-[12.5px]">
        {t("registerSubtitle")}
      </p>

      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-4">
          {formError}
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate>
        <div
          data-auth-register-grid
          className="grid min-w-0 grid-cols-1 gap-y-5 min-[768px]:grid-cols-2 min-[768px]:gap-x-7 supports-[grid-template-rows:subgrid]:min-[768px]:grid-rows-[auto_repeat(4,auto)] supports-[grid-template-rows:subgrid]:min-[768px]:gap-y-3.5"
        >
          <section
            data-auth-column="account"
            className="flex min-w-0 flex-col gap-3.5 supports-[grid-template-rows:subgrid]:min-[768px]:grid supports-[grid-template-rows:subgrid]:min-[768px]:row-[1/span_5] supports-[grid-template-rows:subgrid]:min-[768px]:grid-rows-subgrid"
          >
            <h2 className="flex min-h-[18px] items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.025em] text-[var(--ink-500)]">
              <span className="font-mono text-[8px] font-medium text-[var(--ink-400)]">01</span>
              {t("accountSection")}
            </h2>

            <div data-auth-field="username" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-username" className={authLabelClass}>
                  {t("usernameLabel")}
                  <RequiredMark translate={tPlain} />
                </Label>
              </div>
              <Input
                id="register-username"
                type="text"
                className={authInputClass}
                placeholder={t("usernameRegisterPlaceholder")}
                data-testid="auth-username-input"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                aria-invalid={errors.username ? true : undefined}
                aria-describedby={
                  errors.username ? "register-username-error" : "register-username-extra"
                }
                disabled={submitting}
                {...register("username")}
              />
              <div className="mt-1.5 flex items-start justify-between gap-2">
                {errors.username ? (
                  <p
                    id="register-username-error"
                    className="min-w-0 flex-1 text-[11px] leading-[1.55] text-[var(--error)]"
                  >
                    {errors.username.message}
                  </p>
                ) : (
                  <p
                    id="register-username-extra"
                    className="min-w-0 flex-1 text-[11px] leading-[1.55] text-[var(--ink-500)]"
                  >
                    {t("usernameExtra")}
                  </p>
                )}
                <CharCounter
                  value={usernameValue}
                  max={USERNAME_MAX_LENGTH}
                  className="mt-0 shrink-0 pl-1 text-[10px] text-[var(--ink-500)]"
                />
              </div>
            </div>

            <div data-auth-field="password" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-password" className={authLabelClass}>
                  {t("passwordLabel")}
                  <RequiredMark translate={tPlain} />
                </Label>
              </div>
              <Input
                id="register-password"
                type="password"
                className={authInputClass}
                placeholder={t("passwordRegisterPlaceholder")}
                data-testid="auth-password-input"
                autoComplete="new-password"
                aria-invalid={errors.password ? true : undefined}
                aria-describedby={errors.password ? "register-password-error" : undefined}
                disabled={submitting}
                {...register("password")}
              />
              {errors.password ? (
                <p id="register-password-error" className={`${authMetaClass} text-[var(--error)]`}>
                  {errors.password.message}
                </p>
              ) : null}
            </div>

            <div data-auth-field="confirmPassword" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-confirm-password" className={authLabelClass}>
                  {t("confirmPasswordLabel")}
                  <RequiredMark translate={tPlain} />
                </Label>
              </div>
              <Input
                id="register-confirm-password"
                type="password"
                className={authInputClass}
                placeholder={t("confirmPasswordPlaceholder")}
                data-testid="auth-password-confirm-input"
                autoComplete="new-password"
                aria-invalid={errors.confirmPassword ? true : undefined}
                aria-describedby={
                  errors.confirmPassword ? "register-confirm-password-error" : undefined
                }
                disabled={submitting}
                {...register("confirmPassword")}
              />
              {errors.confirmPassword ? (
                <p
                  id="register-confirm-password-error"
                  className={`${authMetaClass} text-[var(--error)]`}
                >
                  {errors.confirmPassword.message}
                </p>
              ) : null}
            </div>

            <div data-auth-field="email" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-email" className={authLabelClass}>
                  {t("emailLabel")}
                  <RequiredMark translate={tPlain} />
                </Label>
              </div>
              <Input
                id="register-email"
                type="email"
                className={authInputClass}
                placeholder={t("emailPlaceholder")}
                data-testid="auth-email-input"
                autoComplete="email"
                inputMode="email"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "register-email-error" : undefined}
                disabled={submitting}
                {...register("email")}
              />
              {errors.email ? (
                <p id="register-email-error" className={`${authMetaClass} text-[var(--error)]`}>
                  {errors.email.message}
                </p>
              ) : null}
            </div>
          </section>

          <section
            data-auth-column="profile"
            className="flex min-w-0 flex-col gap-3.5 supports-[grid-template-rows:subgrid]:min-[768px]:grid supports-[grid-template-rows:subgrid]:min-[768px]:row-[1/span_5] supports-[grid-template-rows:subgrid]:min-[768px]:grid-rows-subgrid"
          >
            <h2 className="flex min-h-[18px] items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.025em] text-[var(--ink-500)]">
              <span className="font-mono text-[8px] font-medium text-[var(--ink-400)]">02</span>
              {t("profileSection")}
              <span className="ml-auto text-[10px] font-normal tracking-normal text-[var(--ink-500)]">
                {t("optionalProfile")}
              </span>
            </h2>

            <div data-auth-field="nickname" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-nickname" className={authLabelClass}>
                  {t("nicknameLabel")}
                </Label>
              </div>
              <Input
                id="register-nickname"
                type="text"
                className={authInputClass}
                placeholder={t("nicknamePlaceholder")}
                data-testid="auth-nickname-input"
                autoComplete="nickname"
                aria-invalid={errors.nickname ? true : undefined}
                aria-describedby={errors.nickname ? "register-nickname-error" : undefined}
                disabled={submitting}
                {...register("nickname")}
              />
              <div className="mt-1.5 flex items-start justify-between gap-2">
                {errors.nickname ? (
                  <p
                    id="register-nickname-error"
                    className="min-w-0 flex-1 text-[11px] leading-[1.55] text-[var(--error)]"
                  >
                    {errors.nickname.message}
                  </p>
                ) : null}
                <CharCounter
                  value={nicknameValue ?? ""}
                  max={NICKNAME_MAX_LENGTH}
                  className="mt-0 shrink-0 pl-1 text-[10px] text-[var(--ink-500)]"
                />
              </div>
            </div>

            <div data-auth-field="phone" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-phone" className={authLabelClass}>
                  {t("phoneLabel")}
                </Label>
              </div>
              <Input
                id="register-phone"
                type="tel"
                className={authInputClass}
                placeholder={t("phonePlaceholder")}
                data-testid="auth-phone-input"
                autoComplete="tel"
                inputMode="tel"
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={errors.phone ? "register-phone-error" : undefined}
                disabled={submitting}
                {...register("phone")}
              />
              {errors.phone ? (
                <p id="register-phone-error" className={`${authMetaClass} text-[var(--error)]`}>
                  {errors.phone.message}
                </p>
              ) : null}
            </div>

            <div data-auth-field="gender" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label id="register-gender-label" className={authLabelClass}>
                  {t("genderLabel")}
                </Label>
              </div>
              <Controller
                control={control}
                name="gender"
                render={({ field }) => (
                  <RadioGroup
                    name={field.name}
                    value={field.value ?? ""}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    ref={field.ref}
                    disabled={submitting}
                    aria-labelledby="register-gender-label"
                    aria-invalid={errors.gender ? true : undefined}
                    aria-describedby={errors.gender ? "register-gender-error" : undefined}
                    data-auth-gender-control
                    className="grid h-11 min-[768px]:h-10 grid-cols-3 gap-1.5"
                  >
                    {GENDER_OPTIONS.map((option) => (
                      <div
                        key={option.value}
                        className="flex min-w-0 items-center justify-center gap-1.5 rounded-[var(--radius-btn)] border border-[var(--border-default)] bg-[var(--surface-white)]/75 px-2 transition-colors duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--surface-white)] focus-within:border-[var(--purple-300)]"
                      >
                        <RadioGroupItem
                          id={`register-gender-${option.value}`}
                          value={option.value}
                          data-testid={`auth-gender-${option.value}`}
                          aria-label={t(option.labelKey)}
                          className="size-3.5"
                        />
                        <Label
                          htmlFor={`register-gender-${option.value}`}
                          className="cursor-pointer text-[11.5px] font-medium text-[var(--ink-700)]"
                        >
                          {t(option.labelKey)}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                )}
              />
              {errors.gender ? (
                <p id="register-gender-error" className={`${authMetaClass} text-[var(--error)]`}>
                  {errors.gender.message}
                </p>
              ) : null}
            </div>

            <div data-auth-field="registrationCode" className={authFieldClass}>
              <div className="mb-1.5 flex min-h-[18px] items-center">
                <Label htmlFor="register-registration-code" className={authLabelClass}>
                  <span className="mr-0.5 font-mono text-[8px] font-medium text-[var(--ink-400)]">
                    03
                  </span>
                  <span className="font-medium text-[var(--ink-400)]">
                    {t("inviteSection")}
                  </span>
                  <span aria-hidden="true" className="mx-0.5 text-[var(--ink-400)]">
                    /
                  </span>
                  {t("registrationCodeLabel")}
                  <RequiredMark translate={tPlain} />
                </Label>
              </div>
              <Input
                id="register-registration-code"
                type="text"
                className={`${authInputClass} font-mono uppercase tracking-[0.035em]`}
                placeholder={t("registrationCodePlaceholder")}
                data-testid="auth-registration-code-input"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-invalid={errors.registrationCode ? true : undefined}
                aria-describedby={
                  errors.registrationCode ? "register-registration-code-error" : undefined
                }
                disabled={submitting}
                {...register("registrationCode")}
              />
              {errors.registrationCode ? (
                <p
                  id="register-registration-code-error"
                  className={`${authMetaClass} text-[var(--error)]`}
                >
                  {errors.registrationCode.message}
                </p>
              ) : null}
            </div>
          </section>
        </div>

        <div
          data-auth-register-bottom
          className="mt-4 border-t border-[var(--border-subtle)] pt-3.5"
        >
          <div className="flex flex-col gap-2 min-[640px]:flex-row min-[640px]:items-start min-[640px]:justify-between min-[640px]:gap-4">
            <div className="min-w-0 flex-1">
              <Controller
                control={control}
                name="agreeTos"
                render={({ field }) => (
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="register-agree-tos"
                      checked={field.value ?? false}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                      disabled={submitting}
                      data-testid="auth-agree-checkbox"
                      aria-invalid={errors.agreeTos ? true : undefined}
                      aria-describedby={errors.agreeTos ? "register-agree-tos-error" : undefined}
                      className="mt-0.5 size-4"
                    />
                    <Label
                      htmlFor="register-agree-tos"
                      className="text-[11px] font-normal leading-[1.65] text-[var(--ink-500)]"
                    >
                      {t("agreeLabel")}{" "}
                      <Link
                        href="/legal/privacy"
                        target="_blank"
                        className="text-[var(--accent-lavender-text)] underline-offset-2 hover:underline"
                      >
                        {t("privacyPolicyLink")}
                      </Link>{" "}
                      {t("agreeJoin")}{" "}
                      <Link
                        href="/legal/terms"
                        target="_blank"
                        className="text-[var(--accent-lavender-text)] underline-offset-2 hover:underline"
                      >
                        {t("termsLink")}
                      </Link>
                    </Label>
                  </div>
                )}
              />
              {errors.agreeTos ? (
                <p
                  id="register-agree-tos-error"
                  data-testid="auth-agree-tos-error"
                  className={`${authMetaClass} text-[var(--error)]`}
                >
                  {errors.agreeTos.message}
                </p>
              ) : null}
            </div>

            <div className="flex justify-end min-[640px]:shrink-0">
              <HintBadge
                ariaLabel={t("uidHintAria")}
                summary={t("uidHintSummary")}
                title={t("uidHintTitle")}
                className="-mr-1 min-h-[22px] px-1 text-[10px] text-[var(--ink-500)]"
              >
                {t("uidHintBefore")}{" "}
                <b className="font-mono">doing_xxxx</b>{" "}
                {t("uidHintAfter")}
              </HintBadge>
            </div>
          </div>

          <Button
            type="submit"
            variant="default"
            className={`${authSubmitClass} group mt-3.5`}
            disabled={submitting}
            data-testid="auth-submit-button"
          >
            {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
            <span>{t("signUpButton")}</span>
            {!submitting ? (
              <ArrowRightIcon
                className="absolute right-3.5 size-3.5 opacity-65 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:opacity-100"
                aria-hidden="true"
              />
            ) : null}
          </Button>
        </div>
      </form>

      <p className="mt-3.5 text-center text-[11.5px] leading-relaxed text-[var(--ink-500)]">
        {t("hasAccount")}
        <Link
          href="/login"
          className="ml-1 font-semibold text-[var(--purple-600)] underline-offset-4 hover:underline"
        >
          {t("signInInstead")}
        </Link>
      </p>
    </div>
  );
}
