const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  RANGE_CONFIG,
  buildHealthAnalysisReport,
} = require('../../src/services/health/healthAnalytics.engine');

const FIXED_NOW = new Date('2026-06-10T04:00:00.000Z'); // 2026-06-10 12:00 UTC+8 (Wednesday)

test('supports all 5 ranges with exact week counts and CURRENT last week', () => {
  for (const [range, config] of Object.entries(RANGE_CONFIG)) {
    const report = buildHealthAnalysisReport(
      {
        syncedAt: FIXED_NOW.toISOString(),
        today: { steps: 0, distanceKm: 0, caloriesKcal: 0, activeMinutes: 0 },
        dailyBuckets: [],
        rawSessions: [],
      },
      range,
      FIXED_NOW,
    );

    assert.equal(report.range, range);
    assert.equal(report.weeklyMileage.weeks.length, config.weeks);
    assert.equal(report.weeklyMileage.weeks[config.weeks - 1].type, 'CURRENT');
    assert.equal(report.weeklyMileage.weeks[0].week, 1);
    assert.equal(report.weeklyMileage.weeks[config.weeks - 1].week, config.weeks);
  }
});

test('handles zero-data users gracefully without NaN or Infinity', () => {
  const report = buildHealthAnalysisReport(
    {
      syncedAt: FIXED_NOW.toISOString(),
      today: {},
      dailyBuckets: [],
      rawSessions: [],
    },
    '8W',
    FIXED_NOW,
  );

  assert.equal(report.summary.runnerType, '日常散步者');
  assert.equal(report.summary.dataQuality.days, 10);
  assert.equal(report.summary.dataQuality.validTrainings, 0);
  assert.deepEqual(report.today, { steps: 0, distanceKm: 0, caloriesKcal: 0, activeMinutes: 0 });
  assert.equal(report.weeklyMileage.growthPercent, 0);
  assert.equal(report.achievements.unlocked, 0);
  assert.equal(report.achievements.total, 5);
  assert.equal(report.achievements.items.length, 5);
  assert.equal(report.achievements.items.filter((item) => item.unlocked).length, 0);
  assert.deepEqual(report.trainings, []);
  assert.equal(Number.isFinite(report.weeklyMileage.growthPercent), true);
});

test('computes weekly growthPercent, DELOAD classification, achievements, and runnerType', () => {
  // Current week Monday = 2026-06-08
  // Week 1 (2026-05-18): 20 km
  // Week 2 (2026-05-25): 10 km (<= 75% of 20 -> DELOAD)
  // Week 3 (2026-06-01): 30 km (NORMAL)
  // Week 4 (2026-06-08): 30 km (CURRENT)
  // First half avg = 15, second half avg = 30 -> growthPercent = +100%
  const dailyBuckets = [
    { date: '2026-05-18', steps: 12000, distanceKm: 20, caloriesKcal: 900, activeMinutes: 90 },
    { date: '2026-05-25', steps: 8000, distanceKm: 10, caloriesKcal: 500, activeMinutes: 50 },
    { date: '2026-06-01', steps: 7000, distanceKm: 10, caloriesKcal: 450, activeMinutes: 45 },
    { date: '2026-06-02', steps: 7000, distanceKm: 5, caloriesKcal: 300, activeMinutes: 35 },
    { date: '2026-06-03', steps: 7000, distanceKm: 5, caloriesKcal: 300, activeMinutes: 35 },
    { date: '2026-06-04', steps: 7000, distanceKm: 5, caloriesKcal: 300, activeMinutes: 35 },
    { date: '2026-06-05', steps: 7000, distanceKm: 5, caloriesKcal: 300, activeMinutes: 35 },
    { date: '2026-06-06', steps: 7000, distanceKm: 0, caloriesKcal: 200, activeMinutes: 30 },
    { date: '2026-06-07', steps: 7000, distanceKm: 0, caloriesKcal: 200, activeMinutes: 30 },
    { date: '2026-06-08', steps: 11500, distanceKm: 15, caloriesKcal: 700, activeMinutes: 70 },
    { date: '2026-06-10', steps: 9200, distanceKm: 15, caloriesKcal: 700, activeMinutes: 70 },
  ];

  const report = buildHealthAnalysisReport(
    {
      syncedAt: FIXED_NOW.toISOString(),
      today: { steps: 9200, distanceKm: 15, caloriesKcal: 700, activeMinutes: 70 },
      dailyBuckets,
      rawSessions: [],
    },
    '4W',
    FIXED_NOW,
  );

  assert.deepEqual(report.weeklyMileage.weeks, [
    { week: 1, km: 20, type: 'NORMAL' },
    { week: 2, km: 10, type: 'DELOAD' },
    { week: 3, km: 30, type: 'NORMAL' },
    { week: 4, km: 30, type: 'CURRENT' },
  ]);
  assert.equal(report.weeklyMileage.growthPercent, 100);
  assert.equal(report.summary.runnerType, '規律慢跑者'); // 90 / 4 = 22.5 km/w
  assert.equal(report.summary.todaySuggestion, '已完成今日訓練，記得伸展放鬆');

  const byKey = Object.fromEntries(report.achievements.items.map((item) => [item.key, item]));
  assert.equal(byKey.MAX_DAILY_STEPS.unlocked, true);
  assert.equal(byKey.MAX_DAILY_STEPS.value, '12,000 步');
  assert.equal(byKey.STREAK_DAYS.unlocked, true);
  assert.equal(byKey.STREAK_DAYS.value, '連續 8 天達標');
  assert.equal(byKey.TOTAL_DISTANCE.unlocked, true);
  assert.equal(report.achievements.unlocked, 4); // 3 items + progressionUnlocked
  assert.equal(report.achievements.total, 5);
});

test('filters low-quality sessions, sorts descending by startedAt, and handles null avgHeartRate', () => {
  const report = buildHealthAnalysisReport(
    {
      syncedAt: FIXED_NOW.toISOString(),
      today: { steps: 3000, distanceKm: 2, caloriesKcal: 150, activeMinutes: 20 },
      dailyBuckets: [],
      rawSessions: [
        {
          name: '較早的慢跑',
          startedAt: '2026-06-08T22:00:00.000Z',
          durationMin: 30,
          distanceKm: 5,
          caloriesKcal: 320,
          avgHeartRate: null,
          steps: 4500, // cadence 150 >= 100 -> VALID
        },
        {
          name: '距離太短的散步',
          startedAt: '2026-06-09T22:00:00.000Z',
          durationMin: 15,
          distanceKm: 0.8, // < 1.0 -> FILTERED
          caloriesKcal: 60,
          avgHeartRate: 105,
          steps: 1800,
        },
        {
          name: '步頻過低的移動',
          startedAt: '2026-06-09T23:00:00.000Z',
          durationMin: 30,
          distanceKm: 2.5,
          caloriesKcal: 120,
          avgHeartRate: 110,
          steps: 2400, // cadence 80 < 100 -> FILTERED
        },
        {
          name: '最新的間歇跑',
          startedAt: '2026-06-10T01:00:00.000Z',
          durationMin: 40,
          distanceKm: 8,
          caloriesKcal: 540,
          avgHeartRate: 162.4,
          steps: 0, // no step sensor data -> allowed
        },
      ],
    },
    '8W',
    FIXED_NOW,
  );

  assert.equal(report.summary.dataQuality.validTrainings, 2);
  assert.equal(report.trainings.length, 2);
  assert.equal(report.trainings[0].name, '最新的間歇跑');
  assert.equal(report.trainings[0].paceSecPerKm, 300);
  assert.equal(report.trainings[0].avgHeartRate, 162);
  assert.equal(report.trainings[0].quality, 'VALID');

  assert.equal(report.trainings[1].name, '較早的慢跑');
  assert.equal(report.trainings[1].paceSecPerKm, 360);
  assert.equal(report.trainings[1].avgHeartRate, null);
  assert.equal(report.trainings[1].quality, 'VALID');
});

test('unlocks marathon achievement at exact 42.195 km, does not mark 0 km week as DELOAD, and uses durationSec for pace', () => {
  const report = buildHealthAnalysisReport(
    {
      syncedAt: FIXED_NOW.toISOString(),
      today: { steps: 5000, distanceKm: 0, caloriesKcal: 100, activeMinutes: 0 },
      dailyBuckets: [
        { date: '2026-05-18', steps: 5000, distanceKm: 42.195, caloriesKcal: 2500, activeMinutes: 240 },
        // Week 2 (2026-05-25) has 0 km -> should be NORMAL, not DELOAD
      ],
      rawSessions: [
        {
          name: '精準配速測試',
          startedAt: '2026-06-10T01:00:00.000Z',
          durationMin: 25,
          durationSec: 1529, // 25m29s for 5km -> 305.8 -> 306 sec/km
          distanceKm: 5,
          caloriesKcal: 310,
          avgHeartRate: 150,
          steps: 4500,
        },
      ],
    },
    '4W',
    FIXED_NOW,
  );

  assert.equal(report.weeklyMileage.weeks[1].km, 0);
  assert.equal(report.weeklyMileage.weeks[1].type, 'NORMAL');
  const totalDist = report.achievements.items.find((item) => item.key === 'TOTAL_DISTANCE');
  assert.equal(totalDist.unlocked, true);
  assert.equal(report.trainings[0].paceSecPerKm, 306);
});
