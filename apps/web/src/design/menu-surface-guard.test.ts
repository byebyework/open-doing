import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..");
const DROPDOWN = readFileSync(
  join(SRC, "components", "ui", "shadcn", "dropdown-menu.tsx"),
  "utf8",
);
const SELECT = readFileSync(
  join(SRC, "components", "ui", "shadcn", "select.tsx"),
  "utf8",
);
const POPOVER = readFileSync(
  join(SRC, "components", "ui", "shadcn", "popover.tsx"),
  "utf8",
);
const USER_MENU = readFileSync(
  join(SRC, "components", "layout", "UserMenu.tsx"),
  "utf8",
);
const DOCS_INDEX = readFileSync(
  join(SRC, "features", "documents", "components", "DocsIndex.tsx"),
  "utf8",
);
const SHARE_DIALOG = readFileSync(
  join(SRC, "features", "documents", "components", "ShareDialog.tsx"),
  "utf8",
);
const NOTIFICATION_BELL = readFileSync(
  join(SRC, "features", "notifications", "components", "NotificationBell.tsx"),
  "utf8",
);

describe("menu surface guard", () => {
  it("dropdown menu content and sub content suppress the browser focus outline", () => {
    const contentBlocks = [
      ...DROPDOWN.matchAll(
        /data-slot="dropdown-menu-(?:sub-)?content"[\s\S]*?className=\{cn\(\s*"([^"]+)"/g,
      ),
    ].map((m) => m[1]);
    expect(contentBlocks.length).toBe(2);
    for (const block of contentBlocks) {
      expect(block).toContain("outline-hidden");
      expect(block).toContain("rounded-[var(--radius-12)]");
      expect(block).toContain("border-[var(--border-subtle)]");
      expect(block).toContain("p-1.5");
    }
  });

  it("select content suppresses the browser focus outline and uses the soft surface", () => {
    const block = SELECT.match(
      /data-slot="select-content"[\s\S]*?className=\{cn\(\s*"([^"]+)"/,
    )?.[1];
    expect(block).toBeDefined();
    expect(block).toContain("outline-hidden");
    expect(block).toContain("rounded-[var(--radius-12)]");
    expect(block).toContain("border-[var(--border-subtle)]");
  });

  it("menu items use the compact 13px rows and soft hover without purple text", () => {
    for (const src of [DROPDOWN, SELECT]) {
      expect(src).toContain("text-[13px]");
      expect(src).toContain("rounded-[var(--radius-8)]");
      expect(src).toContain("min-h-[34px]");
      expect(src).not.toContain("focus:text-accent-foreground");
    }
  });

  it("dropdown labels and separators use muted 12px labels and subtle dividers", () => {
    expect(DROPDOWN).toContain(
      "text-[12px] font-medium text-[color:var(--color-text-muted)]",
    );
    expect(DROPDOWN).toContain("bg-[var(--border-subtle)] mx-2 my-1.5 h-px");
    expect(SELECT).toContain(
      "bg-[var(--border-subtle)] pointer-events-none mx-2 my-1.5 h-px",
    );
  });

  it("popover content uses the soft surface and suppresses the browser focus outline", () => {
    const block = POPOVER.match(
      /data-slot="popover-content"[\s\S]*?className=\{cn\(\s*"([^"]+)"/,
    )?.[1];
    expect(block).toBeDefined();
    expect(block).toContain("outline-hidden");
    expect(block).toContain("rounded-[var(--radius-12)]");
    expect(block).toContain("border-[var(--border-subtle)]");
    expect(block).not.toContain("rounded-[var(--radius-8)]");
  });

  it("docs filter rows use menu row metrics and the pressed selected state", () => {
    const block = DOCS_INDEX.match(/const DOCS_FILTER_OPTION =\s*"([^"]+)"/)?.[1];
    expect(block).toBeDefined();
    expect(block).toContain("min-h-[34px]");
    expect(block).toContain("rounded-[var(--radius-8)]");
    expect(block).toContain("px-2.5 py-1.5");
    expect(block).toContain("text-[13px]");
    expect(block).toContain("hover:bg-accent");
    expect(block).toContain("focus-visible:outline-none");
    expect(block).toContain("focus-visible:ring-[3px]");
    expect(block).toContain("focus-visible:ring-ring/40");
    expect(block).toContain("aria-[pressed=true]:bg-[var(--primary-bg)]");
    expect(block).toContain("aria-[pressed=true]:text-[var(--primary)]");
    expect(block).not.toContain("surface-subtle");
  });

  it("share option rows use menu row metrics and the checked selected state", () => {
    const block = SHARE_DIALOG.match(/const SHARE_OPTION =\s*"([^"]+)"/)?.[1];
    expect(block).toBeDefined();
    expect(block).toContain("min-h-[34px]");
    expect(block).toContain("rounded-[var(--radius-8)]");
    expect(block).toContain("px-2.5 py-1.5");
    expect(block).toContain("text-[13px]");
    expect(block).toContain("hover:bg-accent");
    expect(block).toContain("focus-visible:outline-none");
    expect(block).toContain("focus-visible:ring-[3px]");
    expect(block).toContain("focus-visible:ring-ring/40");
    expect(block).toContain("aria-[checked=true]:bg-[var(--primary-bg)]");
    expect(block).toContain("aria-[checked=true]:text-[var(--primary)]");
    expect(block).not.toContain("border");
  });

  it("account card rows use menu row metrics and logout keeps its error hover", () => {
    expect(USER_MENU.match(/min-h-\[34px\]/g)?.length).toBe(2);
    expect(USER_MENU).toContain("hover:bg-accent");
    expect(USER_MENU).toContain("hover:bg-[var(--error-bg)]");
    expect(USER_MENU).not.toContain("hover:bg-[var(--surface-subtle)]");
    for (const line of USER_MENU.split("\n")) {
      expect(
        line.includes("hover:bg-accent") &&
          line.includes("hover:bg-[var(--error-bg)]"),
      ).toBe(false);
    }
  });

  it("notification popover clips its full-bleed rows to the panel radius", () => {
    const block = NOTIFICATION_BELL.match(
      /<PopoverContent[\s\S]*?className="([^"]+)"/,
    )?.[1];
    expect(block).toBeDefined();
    expect(block).toContain("p-0");
    expect(block).toContain("overflow-hidden");
  });

  it("dropdown items expose a selected state", () => {
    expect(DROPDOWN).toContain("data-[selected]:bg-[var(--primary-bg)]");
    expect(DROPDOWN).toContain("data-[selected]:text-[var(--primary)]");
  });
});
