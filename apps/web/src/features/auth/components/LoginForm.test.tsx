import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("../actions", () => ({ loginAction: vi.fn() }));

import { LoginForm } from "./LoginForm";

function renderLoginForm(): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Shanghai">
      <LoginForm />
    </NextIntlClientProvider>,
  );
}

function tagWithTestId(markup: string, tag: "input" | "button", testId: string): string {
  const match = markup.match(new RegExp(`<${tag}\\b[^>]*data-testid="${testId}"[^>]*>`));
  if (!match) throw new Error(`missing ${tag} ${testId}`);
  return match[0];
}

describe("LoginForm auth contract", () => {
  it("preserves username and password manager semantics and labelled fields", () => {
    const markup = renderLoginForm();
    const username = tagWithTestId(markup, "input", "auth-username-input");
    const password = tagWithTestId(markup, "input", "auth-password-input");

    expect(username).toContain('type="text"');
    expect(username).toContain('autoComplete="username"');
    expect(password).toContain('type="password"');
    expect(password).toContain('autoComplete="current-password"');
    expect(markup).toContain('<label');
    expect(markup).toContain('for="login-username"');
    expect(markup).toContain('for="login-password"');
  });

  it("keeps recovery help, submit and registration navigation", () => {
    const markup = renderLoginForm();

    expect(markup).toContain(zh.auth.noPasswordRecovery);
    expect(tagWithTestId(markup, "button", "auth-submit-button")).toBeTruthy();
    expect(markup).toContain('href="/register"');
  });

  it("uses 44px touch controls that settle to 40px on desktop", () => {
    const markup = renderLoginForm();
    const submit = tagWithTestId(markup, "button", "auth-submit-button");

    expect(submit).toContain("h-11");
    expect(submit).toContain("min-[768px]:h-10");
  });
});
