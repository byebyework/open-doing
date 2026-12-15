/** 吞吐节奏洞察指标：从逐日吞吐点派生的摘要值。 */
export interface ThroughputPace {
  /** 日均交付：总量 / 窗口天数，四舍五入保留 1 位小数。 */
  averagePerDay: number;
  /** 最高产单日：并列取最早日期；窗口全 0 时为 null。 */
  peakDay: { date: string; count: number } | null;
  /** count ≥ 1 的最长连续天数。 */
  longestStreakDays: number;
}

/**
 * 逐日吞吐点 → 节奏指标。单次遍历：累加总量、记首个最大值（并列取最早）、
 * 滚动计数当前连续交付段。
 */
export function computeThroughputPace(
  points: { label: string; count: number }[],
): ThroughputPace {
  let total = 0;
  let peakIndex = -1;
  let peakCount = 0;
  let longestStreak = 0;
  let currentStreak = 0;

  for (let index = 0; index < points.length; index++) {
    const point = points[index]!;
    const count = point.count;

    total += count;

    if (count > peakCount) {
      peakCount = count;
      peakIndex = index;
    }

    if (count >= 1) {
      currentStreak += 1;
      longestStreak = Math.max(longestStreak, currentStreak);
    } else {
      currentStreak = 0;
    }
  }

  return {
    averagePerDay:
      points.length === 0
        ? 0
        : Math.round((total / points.length) * 10) / 10,
    peakDay:
      peakIndex < 0
        ? null
        : { date: points[peakIndex]!.label, count: peakCount },
    longestStreakDays: longestStreak,
  };
}
