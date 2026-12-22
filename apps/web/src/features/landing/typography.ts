/**
 * 中文营销文案的排版节奏。
 *
 * 中文全角字形在过大的负字距与 1.07 行高下容易挤在一起；英文保留更紧的
 * 展示型排版。完整类名字符串集中在这里，确保 Tailwind 能静态扫描到。
 */
export function landingHeadingRhythm(
  locale: string,
  englishClassName: string,
): string {
  return locale === "zh"
    ? "leading-[1.18] tracking-[-0.02em]"
    : englishClassName;
}

export function landingIntroRhythm(
  locale: string,
  englishClassName = "mt-5 leading-[1.72]",
): string {
  return locale === "zh"
    ? "mt-6 leading-[1.82] tracking-[0.01em]"
    : englishClassName;
}
