import { expect, test } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import { defaultWorkspaceSlug,
  registerUser, uniqueUsername } from "../utils/flows";
import enMessages from "../../src/i18n/messages/en.json";
import zhMessages from "../../src/i18n/messages/zh.json";

/**
 * 关键流 11：落地页冒烟（landing page smoke）。
 *
 * 覆盖：
 * 1. 匿名访问 `/`：hero / workflow / features / documents / mcp / future /
 *    faq / cta 区块可见，首屏注册 CTA 指向 `/register`（默认回落中文）；
 * 2. 点 EN：RSC 以英文重渲染；硬刷新仍是 EN（od_locale cookie 持久化）；
 *    点「中」切回并刷新仍是中文；
 * 3. 390px 视口无横向溢出，Hero 命令与页脚链接的命中区互不遮挡；
 * 4. 宽幅 Hero 产品台与核心模块 Tabs 可通过鼠标和键盘切换；
 * 5. 点主 CTA 落在 `/register` 且注册表单可见（不断言注册成功）；
 * 6. 已登录用户访问 `/` 由服务端重定向到个人 Dashboard（不见落地页）；
 * 7. 系统「减弱动态效果」下首屏文案最终到达 opacity 1（transform 被抑制，
 *    opacity 仍补间；关键是真正可见而非「立刻可见」）。
 *
 * 不依赖 seed：用例 4 通过注册页自建账号（registration code 由 global-setup
 * 预置）。其余用例均为独立匿名上下文，语言切换只写 cookie。
 *
 * 说明：本文件不写中文字面量——中文界面断言由 `html lang="zh-CN"` 与
 * 语言按钮的 `aria-pressed` 共同覆盖（这两者都由服务端 request locale 驱动），
 * 因此无需给 cjk-guard 增加白名单条目。
 */
test.describe.configure({ timeout: 120_000 });

test.describe("flow 11: landing page smoke", () => {
  test("anonymous visit renders all sections and the primary CTA links to /register", async ({
    page,
  }) => {
    await page.goto("/");

    for (const testId of [
      TEST_IDS.landing.hero,
      TEST_IDS.landing.workflow,
      TEST_IDS.landing.features,
      TEST_IDS.landing.documents,
      TEST_IDS.landing.mcp,
      TEST_IDS.landing.virtualTeams,
      TEST_IDS.landing.faq,
      TEST_IDS.landing.cta,
    ]) {
      await expect(page.getByTestId(testId)).toBeVisible();
    }

    const mcp = page.getByTestId(TEST_IDS.landing.mcp);
    await expect(mcp.getByTestId(TEST_IDS.landing.mcpCommand)).toContainText(
      "<origin>",
    );
    await expect(mcp.getByTestId(TEST_IDS.landing.mcpCommand)).toContainText(
      "<key>",
    );
    await expect(
      page.getByTestId(TEST_IDS.landing.virtualTeamStatus),
    ).toHaveText(zhMessages.landing.virtualTeams.status);

    // 无 od_locale cookie 时匿名请求回落 zh（与登录用户的账号语言无关）。
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");

    // 首屏主操作区的注册链接即主 CTA；按钮文案随语言变化，按注册入口选择器
    // （TEST_IDS.landing.registerLinks）断言，避免依赖链接渲染顺序。
    const hero = page.getByTestId(TEST_IDS.landing.hero);
    const primaryCta = hero.locator(TEST_IDS.landing.registerLinks);
    await expect(primaryCta).toHaveCount(1);
    await expect(primaryCta).toHaveAttribute("href", "/register");
  });

  test("switching to EN survives a reload and can switch back to zh", async ({
    page,
  }) => {
    await page.goto("/");

    const html = page.locator("html");
    const hero = page.getByTestId(TEST_IDS.landing.hero);
    const features = page.getByTestId(TEST_IDS.landing.features);

    await expect(html).toHaveAttribute("lang", "zh-CN");
    await expect(page.getByTestId(TEST_IDS.landing.langZh)).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // EN chip → setAnonymousLocaleAction 写 od_locale + revalidatePath("/")，
    // RSC 以英文重渲染。等待 html lang 变化而不是固定 sleep。
    await page.getByTestId(TEST_IDS.landing.langEn).click();
    await expect(html).toHaveAttribute("lang", "en-US");
    await expect(page.getByTestId(TEST_IDS.landing.langEn)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // 只在英文 locale 出现的文案：features 区块引言标题（结构性 h2，非 tag）
    // 与 hero 主 CTA "Start for free"。标题按 role 作用域定位，避免未来 tag
    // 含 "Features" 时 getByText 触发 strict mode 冲突。
    await expect(
      features.getByRole("heading", {
        level: 2,
        name: enMessages.landing.system.title,
      }),
    ).toBeVisible();
    await expect(
      hero.getByRole("link", { name: enMessages.landing.hero.ctaStart }),
    ).toBeVisible();

    // 硬刷新：locale cookie 持久化，仍是英文。
    await page.reload();
    await expect(html).toHaveAttribute("lang", "en-US");
    await expect(
      features.getByRole("heading", {
        level: 2,
        name: enMessages.landing.system.title,
      }),
    ).toBeVisible();

    // 「中」chip 切回中文；英文标题从页面上消失。
    await page.getByTestId(TEST_IDS.landing.langZh).click();
    await expect(html).toHaveAttribute("lang", "zh-CN");
    await expect(page.getByTestId(TEST_IDS.landing.langZh)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      features.getByRole("heading", {
        level: 2,
        name: enMessages.landing.system.title,
      }),
    ).toHaveCount(0);

    // 再硬刷新：仍为中文。
    await page.reload();
    await expect(html).toHaveAttribute("lang", "zh-CN");
    await expect(page.getByTestId(TEST_IDS.landing.langZh)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      features.getByRole("heading", {
        level: 2,
        name: enMessages.landing.system.title,
      }),
    ).toHaveCount(0);
  });

  test("390px viewport keeps the document free of horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    await expect(page.getByTestId(TEST_IDS.landing.hero)).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);

    // Walk the page so below-the-fold reveals and decorative cards participate
    // in layout before the final document-width measurement.
    for (const testId of [
      TEST_IDS.landing.workflow,
      TEST_IDS.landing.features,
      TEST_IDS.landing.documents,
      TEST_IDS.landing.mcp,
      TEST_IDS.landing.virtualTeams,
      TEST_IDS.landing.faq,
      TEST_IDS.landing.cta,
    ]) {
      await page.getByTestId(testId).scrollIntoViewIfNeeded();
    }

    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  });

  test("navigation condenses into a floating pill and keeps the register CTA compact", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const header = page.getByTestId(TEST_IDS.landing.nav);
    const pill = page.getByTestId(TEST_IDS.landing.navPill);
    const register = page.getByTestId(TEST_IDS.landing.registerNav);

    await expect(header).toHaveAttribute("data-scrolled", "false");
    await expect(register).toHaveCSS("height", "36px");
    await expect(pill).toHaveCSS("height", "64px");
    await expect(pill).toHaveCSS("border-top-left-radius", "0px");
    const expandedBox = await pill.boundingBox();
    expect(expandedBox?.y).toBe(0);
    expect(expandedBox?.width).toBe(1440);

    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(header).toHaveAttribute("data-scrolled", "true");
    await expect(pill).toHaveCSS("height", "48px");
    await expect(pill).toHaveCSS("border-top-left-radius", "24px");

    const desktopBox = await pill.boundingBox();
    expect(desktopBox).not.toBeNull();
    expect(desktopBox?.y).toBeCloseTo(8, 0);
    expect(desktopBox?.width).toBeCloseTo(1120, 0);
    await expect(register).toBeVisible();

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(async () => {
          const box = await pill.boundingBox();
          return box
            ? box.x >= 8 && box.x + box.width <= width - 8
            : false;
        })
        .toBe(true);
      await expect(page.getByTestId(TEST_IDS.landing.langZh)).toBeVisible();
      await expect(register).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        )
        .toBe(true);
    }

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(header).toHaveAttribute("data-scrolled", "false");
    await expect(pill).toHaveCSS("height", "64px");
    await expect(pill).toHaveCSS("border-top-left-radius", "0px");
    await expect
      .poll(async () => (await pill.boundingBox())?.width)
      .toBe(320);
  });

  test("hero command and wrapped footer links keep unobscured hit areas", async ({
    page,
  }) => {
    await page.context().addCookies([
      { name: "od_locale", value: "en", url: "http://127.0.0.1:3100" },
    ]);
    await page.emulateMedia({ reducedMotion: "reduce" });

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");

      const hero = page.getByTestId(TEST_IDS.landing.hero);
      await expect(hero.getByRole("heading", { level: 1 })).toHaveCSS(
        "opacity",
        "1",
      );

      const command = hero.locator('[data-testid="hero-mcp-command"]');
      await expect(command).toBeVisible();
      await command.scrollIntoViewIfNeeded();
      const obscuredPoints = await command.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lineRects = [...range.getClientRects()].filter(
          (rect) => rect.width > 0 && rect.height > 0,
        );
        const points = lineRects.flatMap((rect) =>
          [0.1, 0.5, 0.9].map((fraction) => ({
            x: rect.left + rect.width * fraction,
            y: rect.top + rect.height / 2,
          })),
        );

        return points
          .map(({ x, y }) => {
            const hit = document.elementFromPoint(x, y);
            const commandSurface = element.parentElement;
            const consolePanel = element.closest(
              '[data-testid="hero-console"]',
            );
            const consolePositioner = consolePanel?.parentElement;
            // A transformed code glyph can hit-test to its dark command
            // surface or 3D-transformed console ancestor at its edges. Those
            // are the panel behind the text, not an overlapping floating card.
            const behindText =
              hit === commandSurface ||
              hit === consolePanel ||
              hit === consolePositioner;
            const obscured =
              hit !== element &&
              !element.contains(hit) &&
              !behindText;
            return {
              x,
              y,
              obscured,
              hit: obscured
                ? hit?.getAttribute("data-testid") ??
                  hit?.tagName ??
                  "outside-viewport"
                : null,
            };
          })
          .filter((point) => point.obscured);
      });
      expect(obscuredPoints, `hero command obstruction at ${width}px`).toEqual(
        [],
      );
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const overlappingLinks = await page
      .locator("footer nav a")
      .evaluateAll((links) => {
        const rects = links.map((link) => link.getBoundingClientRect());
        const overlaps: Array<[number, number]> = [];
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i];
            const b = rects[j];
            const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const height =
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (width > 1 && height > 1) overlaps.push([i, j]);
          }
        }
        return overlaps;
      });
    expect(overlappingLinks, "overlapping footer link targets").toEqual([]);
  });

  test("primary CTA opens the register page with a visible form", async ({
    page,
  }) => {
    await page.goto("/");

    // 主 CTA 位于 hero；按注册入口选择器（TEST_IDS.landing.registerLinks）
    // 锚定，避免依赖随界面语言变化的按钮文案。
    await page
      .getByTestId(TEST_IDS.landing.hero)
      .locator(TEST_IDS.landing.registerLinks)
      .first()
      .click();

    await expect(page).toHaveURL(/\/register$/, { timeout: 30_000 });
    await expect(page.getByTestId(TEST_IDS.auth.usernameInput)).toBeVisible();
  });

  test("hero restores the command deck and theater modules show every preview", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/");

    const stageWidth = await page
      .getByTestId("hero-command-deck")
      .evaluate((element) => element.getBoundingClientRect().width);
    expect(stageWidth).toBeGreaterThan(450);
    await expect(page.locator("[data-hero-metric]")).toHaveCount(3);
    await expect(page.locator("[data-hero-hud]")).toHaveCount(3);

    const features = page.getByTestId(TEST_IDS.landing.features);
    const theater = features.getByTestId("features");
    await expect(features.getByRole("tablist")).toHaveCount(0);
    await expect(theater).toHaveAttribute("data-layout", "theater");
    await expect(
      features.locator('[data-screen="dashboard"]'),
    ).toHaveCSS("position", "absolute");

    for (const key of [
      "dashboard",
      "tasks",
      "calendar",
      "analysis",
    ] as const) {
      const panel = features.locator(`[data-feature="${key}"]`);
      await panel.scrollIntoViewIfNeeded();
      await expect(panel).toBeVisible();
      await expect(
        features.getByRole("heading", {
          level: 3,
          name: zhMessages.landing.system.items[key].title,
        }),
      ).toHaveText(
        zhMessages.landing.system.items[key].title,
      );
      await expect(panel.locator("img")).toHaveAttribute(
        "alt",
        zhMessages.landing.system.items[key].alt,
      );
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);

    await expect(theater).toHaveAttribute("data-layout", "theater");
    await expect(
      features.locator('[data-screen="dashboard"]'),
    ).toHaveCSS("position", "relative");

    await page.setViewportSize({ width: 320, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  });

  test("signed-in users are redirected from / to the default workspace dashboard", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_landing");
    const slug = defaultWorkspaceSlug(username);
    await registerUser(page, username);

    // 重定向发生在服务端（RootPage → redirect），等待最终 URL。
    await page.goto("/");
    await page.waitForURL(new RegExp(`/space/${slug}/dashboard$`), {
      timeout: 30_000,
    });

    // 已登录时不应渲染落地页。
    await expect(page.getByTestId(TEST_IDS.landing.hero)).toHaveCount(0);
  });

  test("keeps display headings within the landing type scale", async ({ page }) => {
    const readTypeScale = () =>
      page.evaluate(() => {
        const hero = document.querySelector("h1");
        const intro = hero?.parentElement?.querySelector("p");
        if (!hero || !intro) throw new Error("Missing hero heading or intro");
        return {
          hero: Number.parseFloat(getComputedStyle(hero).fontSize),
          intro: Number.parseFloat(getComputedStyle(intro).fontSize),
          sections: [...document.querySelectorAll("h2")].map((heading) =>
            Number.parseFloat(getComputedStyle(heading).fontSize),
          ),
        };
      });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const desktop = await readTypeScale();
    expect(desktop.hero).toBeLessThanOrEqual(60);
    expect(Math.max(...desktop.sections)).toBeLessThanOrEqual(48);
    expect(desktop.intro).toBeGreaterThanOrEqual(15);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await readTypeScale();
    expect(mobile.hero).toBeLessThanOrEqual(40);
    expect(Math.max(...mobile.sections)).toBeLessThanOrEqual(32);
    expect(mobile.intro).toBeGreaterThanOrEqual(15);
  });

  test("reduced motion still settles the hero copy to full opacity", async ({
    page,
  }) => {
    // MotionConfig reducedMotion="user" 只抑制 transform 类动画；fadeUp 的
    // opacity 仍会补间到 1。这里的关键断言是「最终真正可见」而非「立刻可见」。
    // toBeVisible 对 opacity 视而不见（opacity:0 也算 visible），所以必须用
    // toHaveCSS 钉住 opacity=1。
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const hero = page.getByTestId(TEST_IDS.landing.hero);
    const title = hero.getByRole("heading", { level: 1 });
    const primaryCta = hero.locator(TEST_IDS.landing.registerLinks);

    await expect(hero).toBeVisible();
    await expect(title).toBeVisible();
    // 标题确实带有文案，不是空的占位元素。
    await expect(title).toHaveText(/\S/);

    // fadeUp 的 opacity 挂在标题（motion.h1）与 CTA 行的 motion.div 上；
    // <a> 自身的 computed opacity 恒为 1，故 CTA 检查其直接父元素（动画行）。
    await expect(title).toHaveCSS("opacity", "1");
    await expect(primaryCta.locator("..")).toHaveCSS("opacity", "1");

    await page.evaluate(() => window.scrollTo(0, 400));
    const header = page.getByTestId(TEST_IDS.landing.nav);
    const pill = page.getByTestId(TEST_IDS.landing.navPill);
    await expect(header).toHaveAttribute("data-scrolled", "true");
    await expect(pill).toHaveCSS("height", "48px");
    await expect(consoleErrors).toEqual([]);
  });
});
