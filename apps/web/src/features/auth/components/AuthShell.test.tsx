import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

vi.mock("next/navigation", () => ({
  usePathname: () => "/login",
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/features/landing/actions", () => ({
  setAnonymousLocaleAction: vi.fn(),
}));

import { AuthShell } from "./AuthShell";

function renderShell(): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="zh" messages={zh} timeZone="Asia/Shanghai">
      <AuthShell locale="zh" backHomeLabel={zh.auth.backHome} brandHomeLabel={zh.auth.brandHome}>
        <form data-testid="auth-child">Auth form</form>
      </AuthShell>
    </NextIntlClientProvider>,
  );
}

describe("AuthShell", () => {
  it("renders the localized home navigation, main landmark and form content", () => {
    const markup = renderShell();

    expect(markup).toContain('href="/"');
    expect(markup).toContain(`aria-label="${zh.auth.brandHome}"`);
    expect(markup).toContain(zh.auth.backHome);
    expect(markup).toContain('<main id="auth-main"');
    expect(markup).toContain('data-testid="auth-child"');
    expect(markup).toContain("Auth form");
  });

  it("marks the orbit and both context cards as decorative", () => {
    const markup = renderShell();

    expect(markup).toContain("data-auth-orbit");
    expect(markup.match(/aria-hidden="true"/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(markup).toContain("data-auth-context=\"ai\"");
    expect(markup).toContain("data-auth-context=\"project\"");
  });

  it("starts in login mode and exposes the route-aware panel hook", () => {
    const markup = renderShell();

    expect(markup).toContain('data-auth-mode="login"');
    expect(markup).toContain("data-auth-panel");
  });
});
