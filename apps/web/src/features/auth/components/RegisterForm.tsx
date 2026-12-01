"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CharCounter } from "@/components/ui/CharCounter";
import { Loader2Icon } from "lucide-react";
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
import { BrandMark } from "@/components/ui/BrandMark";
import { applyActionErrors } from "@/lib/action-form";
import { createTranslator, type TranslateFn } from "@open-doing/core/i18n/translate";

import { registerAction } from "../actions";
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
      <BrandMark className="h-10 w-10" />

      <h1 className="mb-2 mt-5 text-[26px] font-extrabold tracking-[-0.01em] text-[var(--ink-900)]">
        {t("createAccount")}
      </h1>
      <p className="mb-6 text-[14px] text-[var(--ink-500)]">{t("registerSubtitle")}</p>

      {formError ? (
        <Alert variant="destructive" role="alert" className="mb-5">
          {formError}
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate>
        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-username">
            {t("usernameLabel")}
            <RequiredMark translate={tPlain} />
          </Label>
          <Input
            id="register-username"
            type="text"
            className="h-10"
            placeholder={t("usernameRegisterPlaceholder")}
            data-testid="auth-username-input"
            autoComplete="username"
            autoFocus
            aria-invalid={errors.username ? true : undefined}
            aria-describedby={
              errors.username ? "register-username-error" : "register-username-extra"
            }
            disabled={submitting}
            {...register("username")}
          />
                      <CharCounter value={usernameValue} max={USERNAME_MAX_LENGTH} />
{errors.username ? (
            <p id="register-username-error" className="text-[12.5px] text-[var(--error)]">
              {errors.username.message}
            </p>
          ) : (
            <p id="register-username-extra" className="text-[12px] text-[var(--ink-400)]">
              {t("usernameExtra")}
            </p>
          )}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-password">
            {t("passwordLabel")}
            <RequiredMark translate={tPlain} />
          </Label>
          <Input
            id="register-password"
            type="password"
            className="h-10"
            placeholder={t("passwordRegisterPlaceholder")}
            data-testid="auth-password-input"
            autoComplete="new-password"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? "register-password-error" : undefined}
            disabled={submitting}
            {...register("password")}
          />
          {errors.password ? (
            <p id="register-password-error" className="text-[12.5px] text-[var(--error)]">
              {errors.password.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-confirm-password">
            {t("confirmPasswordLabel")}
            <RequiredMark translate={tPlain} />
          </Label>
          <Input
            id="register-confirm-password"
            type="password"
            className="h-10"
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
              className="text-[12.5px] text-[var(--error)]"
            >
              {errors.confirmPassword.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-nickname">{t("nicknameLabel")}</Label>
          <Input
            id="register-nickname"
            type="text"
            className="h-10"
            placeholder={t("nicknamePlaceholder")}
            data-testid="auth-nickname-input"
            autoComplete="nickname"
            aria-invalid={errors.nickname ? true : undefined}
            aria-describedby={errors.nickname ? "register-nickname-error" : undefined}
            disabled={submitting}
            {...register("nickname")}
          />
                      <CharCounter value={nicknameValue ?? ""} max={NICKNAME_MAX_LENGTH} />
{errors.nickname ? (
            <p id="register-nickname-error" className="text-[12.5px] text-[var(--error)]">
              {errors.nickname.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label id="register-gender-label">{t("genderLabel")}</Label>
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
                className="flex flex-wrap items-center gap-x-5 gap-y-2"
              >
                {GENDER_OPTIONS.map((option) => (
                  <div key={option.value} className="flex items-center gap-2">
                    <RadioGroupItem
                      id={`register-gender-${option.value}`}
                      value={option.value}
                      data-testid={`auth-gender-${option.value}`}
                      aria-label={t(option.labelKey)}
                    />
                    <Label
                      htmlFor={`register-gender-${option.value}`}
                      className="text-[13px] font-normal text-[var(--ink-700)]"
                    >
                      {t(option.labelKey)}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            )}
          />
          {errors.gender ? (
            <p id="register-gender-error" className="text-[12.5px] text-[var(--error)]">
              {errors.gender.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-email">
            {t("emailLabel")}
            <RequiredMark translate={tPlain} />
          </Label>
          <Input
            id="register-email"
            type="email"
            className="h-10"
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
            <p id="register-email-error" className="text-[12.5px] text-[var(--error)]">
              {errors.email.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-phone">{t("phoneLabel")}</Label>
          <Input
            id="register-phone"
            type="tel"
            className="h-10"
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
            <p id="register-phone-error" className="text-[12.5px] text-[var(--error)]">
              {errors.phone.message}
            </p>
          ) : null}
        </div>

        <div className="mb-4 flex flex-col gap-2">
          <Label htmlFor="register-registration-code">
            {t("registrationCodeLabel")}
            <RequiredMark translate={tPlain} />
          </Label>
          <Input
            id="register-registration-code"
            type="text"
            className="h-10 font-mono uppercase"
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
            <p id="register-registration-code-error" className="text-[12.5px] text-[var(--error)]">
              {errors.registrationCode.message}
            </p>
          ) : null}
        </div>

        {/* 条款同意（2026-11-16）：单勾选覆盖两份文档，链接新窗口打开 legal 页。 */}
        <Controller
          control={control}
          name="agreeTos"
          render={({ field }) => (
            <div className="mb-5 flex items-start gap-2.5">
              <Checkbox
                id="register-agree-tos"
                checked={field.value ?? false}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                disabled={submitting}
                data-testid="auth-agree-checkbox"
                aria-invalid={errors.agreeTos ? true : undefined}
                aria-describedby={errors.agreeTos ? "register-agree-tos-error" : undefined}
              />
              <Label
                htmlFor="register-agree-tos"
                className="text-[13px] font-normal leading-5 text-[var(--ink-700)]"
              >
                {t("agreeLabel")}{" "}
                <Link href="/legal/privacy" target="_blank" className="text-[var(--purple-600)]">
                  {t("privacyPolicyLink")}
                </Link>{" "}
                {t("agreeJoin")}{" "}
                <Link href="/legal/terms" target="_blank" className="text-[var(--purple-600)]">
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
            className="mb-4 text-[12.5px] text-[var(--error)]"
          >
            {errors.agreeTos.message}
          </p>
        ) : null}

        {/* UID 信息块收敛为 ⓘ 徽章：GA 摘要 + 弹层保留原有文案与示例格式。 */}
        <div className="mb-5 flex justify-end">
          <HintBadge
            ariaLabel={t("uidHintAria")}
            summary={t("uidHintSummary")}
            title={t("uidHintTitle")}
          >
            {t("uidHintBefore")}{" "}
            <b className="font-mono">doing_xxxx</b>{" "}
            {t("uidHintAfter")}
          </HintBadge>
        </div>

        <Button
          type="submit"
          variant="gradient"
          size="lg"
          className="w-full font-semibold"
          disabled={submitting}
          data-testid="auth-submit-button"
        >
          {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
          {t("signUpButton")}
        </Button>
      </form>

      <p className="mt-5 text-center text-[13px] text-[var(--ink-500)]">
        {t("hasAccount")}{" "}
        <Link href="/login" className="font-semibold text-[var(--purple-600)]">
          {t("signInInstead")}
        </Link>
      </p>
    </div>
  );
}
