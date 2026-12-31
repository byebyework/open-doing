const WORKSPACE_PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,4}$/;
const TASK_IDENTIFIER_PATTERN = /^([A-Z][A-Z0-9]{1,4})-([1-9]\d*)$/;

/** 空间前缀：2–5 位大写字母/数字，首字符必须是字母。 */
export function isValidWorkspacePrefix(prefix: string): boolean {
  return WORKSPACE_PREFIX_PATTERN.test(prefix);
}

/**
 * 按名称建议空间前缀：大写字母数字截 5 位；数字开头补 W 前缀；
 * 不足 2 位以 WS 填充；无字母数字回退 `WS`（与默认工作空间派生同口径）。
 */
export function suggestWorkspacePrefix(name: string): string {
  let base = name.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5);
  if (!base) return "WS";
  if (!/^[A-Z]/.test(base)) base = `W${base.slice(0, 4)}`;
  if (base.length < 2) base = `${base}WS`;
  return base;
}

/**
 * 在 `takenPrefixes`（同一 owner 已占用的前缀）之外给出建议前缀：
 * 基础建议空闲时原样返回，冲突时追加计数后缀并截回 5 位以内。
 */
export function suggestFreeWorkspacePrefix(
  name: string,
  takenPrefixes: string[],
): string {
  const base = suggestWorkspacePrefix(name);
  const taken = new Set(takenPrefixes);
  if (!taken.has(base)) return base;

  for (let suffix = 2; suffix <= 99; suffix += 1) {
    const suffixText = String(suffix);
    const candidate = `${base.slice(0, Math.max(1, 5 - suffixText.length))}${suffixText}`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

/** 任务展示编号：`${prefix}-${number}`（现算，不落快照）。 */
export function formatTaskIdentifier(prefix: string, number: number): string {
  return `${prefix}-${number}`;
}

/** 解析 `PREFIX-NUMBER`；不合法（小写、0、前缀长度越界等）返回 null。 */
export function parseTaskIdentifier(
  ref: string,
): { prefix: string; number: number } | null {
  const match = TASK_IDENTIFIER_PATTERN.exec(ref);
  if (!match) return null;
  return { prefix: match[1]!, number: Number(match[2]!) };
}
