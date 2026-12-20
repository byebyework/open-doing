import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { AVATAR_PRESETS } from "@open-doing/core/features/users/avatar";

describe("预置头像资源与 AVATAR_PRESETS 对齐", () => {
  for (const id of AVATAR_PRESETS) {
    it(`${id}.svg 存在、自包含且 viewBox 64×64`, () => {
      const path = join(
        import.meta.dirname,
        "../../../public/avatars/presets",
        `${id}.svg`,
      );
      expect(existsSync(path)).toBe(true);
      const svg = readFileSync(path, "utf8");
      expect(svg).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg).toContain('viewBox="0 0 64 64"');
    });
  }
});
