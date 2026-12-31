const WORKSPACE_PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,4}$/;
const TASK_IDENTIFIER_PATTERN = /^([A-Z][A-Z0-9]{1,4})-([1-9]\d*)$/;

/** 空间前缀：2–5 位大写字母/数字，首字符必须是字母。 */
export function isValidWorkspacePrefix(prefix: string): boolean {
  return WORKSPACE_PREFIX_PATTERN.test(prefix);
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
