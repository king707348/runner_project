const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

const RANGE_CONFIG = Object.freeze({
  '4W': { weeks: 4, label: '4 週' },
  '8W': { weeks: 8, label: '8 週' },
  '12W': { weeks: 12, label: '12 週' },
  '6M': { weeks: 26, label: '6 個月' },
  '1Y': { weeks: 52, label: '1 年' },
});

const RUNNER_PROFILES = Object.freeze([
  { minWeeklyKm: 45, runnerType: '賽事備戰跑者', todaySuggestion: '節奏跑 10 km' },
  { minWeeklyKm: 25, runnerType: '進階耐力跑者', todaySuggestion: '穩定有氧跑 8 km' },
  { minWeeklyKm: 12, runnerType: '規律慢跑者', todaySuggestion: '輕鬆跑 6 km' },
  { minWeeklyKm: 4, runnerType: '入門慢跑者', todaySuggestion: '慢跑 4 km' },
  { minWeeklyKm: 0, runnerType: '日常散步者', todaySuggestion: '快走或輕鬆慢跑 3 km' },
]);

const ACHIEVEMENT_TOTAL = 5;
const DATA_QUALITY_DAYS = 10;
const DATA_QUALITY_NOTE = '已套用步頻與運動強度篩選';
const MARATHON_KM = 42.195;

function round1(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function round2(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function safeNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function parseTaipeiDateToStartMs(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return Date.UTC(year, month, day) - TAIPEI_OFFSET_MS;
}

function getTaipeiWeekMondayMs(now) {
  const shifted = new Date(now.getTime() + TAIPEI_OFFSET_MS);
  const todayStartMs = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  ) - TAIPEI_OFFSET_MS;
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  return todayStartMs - daysSinceMonday * DAY_MS;
}

function buildWeeklyMileage(dailyBuckets, rangeWeeks, now) {
  const currentWeekMondayMs = getTaipeiWeekMondayMs(now);
  const firstWeekMondayMs = currentWeekMondayMs - (rangeWeeks - 1) * WEEK_MS;
  const totals = new Array(rangeWeeks).fill(0);

  for (const bucket of dailyBuckets) {
    const dayStartMs = parseTaipeiDateToStartMs(bucket?.date);
    if (dayStartMs === null) continue;
    const weekIndex = Math.floor((dayStartMs - firstWeekMondayMs) / WEEK_MS);
    if (weekIndex >= 0 && weekIndex < rangeWeeks) {
      totals[weekIndex] += safeNonNegative(bucket.distanceKm);
    }
  }

  const weeks = totals.map((rawKm, idx) => {
    const km = round1(rawKm);
    let type = 'NORMAL';
    if (idx === rangeWeeks - 1) {
      type = 'CURRENT';
    } else if (idx > 0 && rawKm > 0 && totals[idx - 1] > 0 && rawKm <= totals[idx - 1] * 0.75) {
      type = 'DELOAD';
    }
    return { week: idx + 1, km, type };
  });

  const splitIndex = Math.floor(rangeWeeks / 2);
  const firstHalf = totals.slice(0, splitIndex);
  const secondHalf = totals.slice(splitIndex);
  const firstAvg = firstHalf.length > 0
    ? firstHalf.reduce((sum, v) => sum + v, 0) / firstHalf.length
    : 0;
  const secondAvg = secondHalf.length > 0
    ? secondHalf.reduce((sum, v) => sum + v, 0) / secondHalf.length
    : 0;

  let growthPercent;
  if (firstAvg <= 0) {
    growthPercent = secondAvg > 0 ? 100 : 0;
  } else {
    growthPercent = Math.round(((secondAvg - firstAvg) / firstAvg) * 100);
  }

  const totalDistanceKm = totals.reduce((sum, v) => sum + v, 0);
  const avgWeeklyKm = rangeWeeks > 0 ? totalDistanceKm / rangeWeeks : 0;

  return {
    weeklyMileage: { growthPercent, weeks },
    totalDistanceKm,
    avgWeeklyKm,
  };
}

function calculateLongestStreakDays(dailyBuckets) {
  const qualifiedDays = [];
  for (const bucket of dailyBuckets) {
    const dayStartMs = parseTaipeiDateToStartMs(bucket?.date);
    if (dayStartMs === null) continue;
    const qualified = safeNonNegative(bucket.steps) >= 6000
      || safeNonNegative(bucket.activeMinutes) >= 30
      || safeNonNegative(bucket.distanceKm) >= 3;
    if (qualified) {
      qualifiedDays.push(dayStartMs);
    }
  }

  if (qualifiedDays.length === 0) return 0;

  const uniqueSorted = Array.from(new Set(qualifiedDays)).sort((a, b) => a - b);
  let longest = 1;
  let current = 1;
  for (let i = 1; i < uniqueSorted.length; i += 1) {
    if (uniqueSorted[i] - uniqueSorted[i - 1] === DAY_MS) {
      current += 1;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
  }
  return longest;
}

function buildAchievements(dailyBuckets, totalDistanceKm, validTrainingsCount, avgWeeklyKm, growthPercent) {
  let maxDailySteps = 0;
  for (const bucket of dailyBuckets) {
    const steps = Math.round(safeNonNegative(bucket?.steps));
    if (steps > maxDailySteps) maxDailySteps = steps;
  }

  const streakDays = calculateLongestStreakDays(dailyBuckets);
  const roundedTotalKm = round1(totalDistanceKm);

  const maxStepsUnlocked = maxDailySteps >= 10000;
  const streakUnlocked = streakDays >= 7;
  const distanceUnlocked = totalDistanceKm >= MARATHON_KM;
  const consistencyUnlocked = validTrainingsCount >= 3;
  const progressionUnlocked = growthPercent > 0 && avgWeeklyKm >= 10;

  const totalDistanceValue = roundedTotalKm > 0
    ? `約 ${(totalDistanceKm / MARATHON_KM).toFixed(1)} 場全馬（${roundedTotalKm} km）`
    : '0 km';

  const items = [
    {
      key: 'MAX_DAILY_STEPS',
      title: '單日最高步數',
      value: `${maxDailySteps.toLocaleString('en-US')} 步`,
      unlocked: maxStepsUnlocked,
    },
    {
      key: 'STREAK_DAYS',
      title: '運動達標連續天數',
      value: `連續 ${streakDays} 天達標`,
      unlocked: streakUnlocked,
    },
    {
      key: 'TOTAL_DISTANCE',
      title: '累積距離換算',
      value: totalDistanceValue,
      unlocked: distanceUnlocked,
    },
    {
      key: 'TRAINING_CONSISTENCY',
      title: '規律訓練達成',
      value: consistencyUnlocked
        ? `近 ${DATA_QUALITY_DAYS} 天完成 ${validTrainingsCount} 筆有效訓練`
        : `近 ${DATA_QUALITY_DAYS} 天完成 ${validTrainingsCount} / 3 筆有效訓練`,
      unlocked: consistencyUnlocked,
    },
    {
      key: 'WEEKLY_PROGRESSION',
      title: '週跑量穩定成長',
      value: progressionUnlocked
        ? `週跑量成長 +${growthPercent}%（均 ${round1(avgWeeklyKm)} km/週）`
        : `均 ${round1(avgWeeklyKm)} km/週（目標 ≥10 km 且正成長）`,
      unlocked: progressionUnlocked,
    },
  ];

  const unlocked = items.filter((item) => item.unlocked).length;

  return {
    unlocked,
    total: ACHIEVEMENT_TOTAL,
    items,
  };
}

function classifyAndFormatTrainings(rawSessions) {
  const formatted = [];

  for (const session of rawSessions) {
    if (!session || typeof session !== 'object') continue;
    const distanceKm = round2(safeNonNegative(session.distanceKm));
    const durationMin = Math.round(safeNonNegative(session.durationMin));
    const durationSec = safeNonNegative(session.durationSec) > 0
      ? Math.round(session.durationSec)
      : durationMin * 60;
    const caloriesKcal = Math.round(safeNonNegative(session.caloriesKcal));
    const steps = safeNonNegative(session.steps);
    const avgHeartRate = typeof session.avgHeartRate === 'number'
      && Number.isFinite(session.avgHeartRate)
      && session.avgHeartRate > 0
      ? Math.round(session.avgHeartRate)
      : null;

    const paceSecPerKm = distanceKm > 0 && durationSec > 0
      ? Math.round(durationSec / distanceKm)
      : null;

    const cadenceOk = steps <= 0 || (durationMin > 0 && steps / durationMin >= 100);
    const isValid = distanceKm >= 1.0 && durationMin >= 10 && cadenceOk;

    if (isValid) {
      formatted.push({
        name: typeof session.name === 'string' && session.name.trim() ? session.name.trim() : '跑步訓練',
        startedAt: session.startedAt,
        distanceKm,
        durationMin,
        paceSecPerKm,
        avgHeartRate,
        caloriesKcal,
        quality: 'VALID',
      });
    }
  }

  return formatted.sort((a, b) => Date.parse(b.startedAt || 0) - Date.parse(a.startedAt || 0));
}

function selectRunnerProfile(avgWeeklyKm, todayDistanceKm) {
  const profile = RUNNER_PROFILES.find((p) => avgWeeklyKm >= p.minWeeklyKm)
    || RUNNER_PROFILES[RUNNER_PROFILES.length - 1];
  const todaySuggestion = todayDistanceKm >= 5
    ? '已完成今日訓練，記得伸展放鬆'
    : profile.todaySuggestion;
  return {
    runnerType: profile.runnerType,
    todaySuggestion,
  };
}

function buildHeadline(label, totalDistanceKm, avgWeeklyKm, growthPercent) {
  if (totalDistanceKm <= 0) {
    return '目前尚無運動紀錄，開始你的第一步吧';
  }
  if (growthPercent > 0) {
    return `近 ${label} 週跑量成長 ${growthPercent}%，狀態穩定提升`;
  }
  if (growthPercent < 0) {
    return `近 ${label} 週跑量較前期略降 ${Math.abs(growthPercent)}%，可適度調整節奏`;
  }
  return `近 ${label} 週跑量維持穩定，平均每週 ${round1(avgWeeklyKm)} km`;
}

function buildHealthAnalysisReport(rawData, range = '8W', now = new Date()) {
  const config = RANGE_CONFIG[range];
  if (!config) {
    throw new Error(`Unsupported health analysis range: ${range}`);
  }

  const dailyBuckets = Array.isArray(rawData?.dailyBuckets) ? rawData.dailyBuckets : [];
  const rawSessions = Array.isArray(rawData?.rawSessions) ? rawData.rawSessions : [];
  const todayRaw = rawData?.today || {};

  const today = {
    steps: Math.round(safeNonNegative(todayRaw.steps)),
    distanceKm: round2(safeNonNegative(todayRaw.distanceKm)),
    caloriesKcal: Math.round(safeNonNegative(todayRaw.caloriesKcal)),
    activeMinutes: Math.round(safeNonNegative(todayRaw.activeMinutes)),
  };

  const { weeklyMileage, totalDistanceKm, avgWeeklyKm } = buildWeeklyMileage(
    dailyBuckets,
    config.weeks,
    now,
  );
  const trainings = classifyAndFormatTrainings(rawSessions);
  const { runnerType, todaySuggestion } = selectRunnerProfile(avgWeeklyKm, today.distanceKm);
  const headline = buildHeadline(config.label, totalDistanceKm, avgWeeklyKm, weeklyMileage.growthPercent);
  const achievements = buildAchievements(
    dailyBuckets,
    totalDistanceKm,
    trainings.length,
    avgWeeklyKm,
    weeklyMileage.growthPercent,
  );

  return {
    range,
    syncedAt: typeof rawData?.syncedAt === 'string' ? rawData.syncedAt : now.toISOString(),
    headline,
    summary: {
      runnerType,
      todaySuggestion,
      dataQuality: {
        days: DATA_QUALITY_DAYS,
        validTrainings: trainings.length,
        note: DATA_QUALITY_NOTE,
      },
    },
    today,
    weeklyMileage,
    achievements,
    trainings,
  };
}

module.exports = {
  RANGE_CONFIG,
  buildHealthAnalysisReport,
};
