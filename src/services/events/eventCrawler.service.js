const { eventRepository } = require('../../repositories/event.repository');
const { crawlJobRepository } = require('../../repositories/crawl_job.repository');
const { s3StorageService } = require('../storage/s3.service');
const AppError = require('../../utils/app-error');
const logger = require('../../utils/logger');
const {
  parseCompetitionListHtml,
  parseCompetitionDetailHtml,
} = require('./bijiEventParser');

// 超過 30 分鐘仍停在 RUNNING，視為中途中斷（例如 server 重啟），自動標記為 FAILED 避免永久鎖死
const STALE_RUNNING_JOB_MS = 30 * 60 * 1000;

/**
 * 以台灣時區取得今天的 YYYY-MM-DD（sv-SE 語系格式為 ISO YYYY-MM-DD）。
 */
function getTodayInTaipei() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' });
}

class EventCrawlerService {
  constructor({
    eventRepo = eventRepository,
    crawlJobRepo = crawlJobRepository,
    s3Service = s3StorageService,
    fetchFn = null,
    todayFn = getTodayInTaipei,
  } = {}) {
    this.eventRepo = eventRepo;
    this.crawlJobRepo = crawlJobRepo;
    this.s3Service = s3Service;
    this._customFetch = fetchFn;
    this.todayFn = todayFn;
  }

  /**
   * 執行運動筆記賽事手動爬蟲，上傳封面圖片至 S3，並將資料匯入 events table
   * @param {Object} options
   * @param {Object} [options.operator] - 執行管理員 (User payload)
   * @param {number} [options.maxItems=10] - 本次最多抓取的賽事詳細筆數
   * @returns {Promise<Object>} 爬蟲執行統計與匯入結果
   */
  async runManualCrawl({ operator = null, maxItems = 10 } = {}) {
    const fetchFn = this._customFetch || globalThis.fetch;
    const today = this.todayFn();
    const startedAt = new Date();
    let crawlJobRecord = null;

    // 檢查執行中的爬蟲任務：未逾時回 409，已逾時則自動標記為 FAILED 以免永久鎖死
    if (this.crawlJobRepo && typeof this.crawlJobRepo.findRunningCrawlJobs === 'function') {
      let runningJobs = [];
      try {
        runningJobs = await this.crawlJobRepo.findRunningCrawlJobs();
      } catch (err) {
        logger.warn({ err }, '無法查詢執行中的 crawl_job（略過或為非 DB 測試環境）');
      }

      for (const job of runningJobs) {
        const elapsedMs = Date.now() - new Date(job.startedAt).getTime();

        if (elapsedMs < STALE_RUNNING_JOB_MS) {
          throw new AppError('已有爬蟲任務正在執行中，請稍後再試', 409, 'CRAWL_JOB_ALREADY_RUNNING');
        }

        if (typeof this.crawlJobRepo.updateCrawlJob === 'function') {
          await this.crawlJobRepo.updateCrawlJob(job.id, {
            status: 'FAILED',
            failureReason: '任務逾時未完成（可能因伺服器重啟而中斷），系統自動標記為失敗',
            finishedAt: new Date(),
          });
          logger.warn({ jobId: job.id }, '發現逾時的 RUNNING crawl_job，已自動標記為 FAILED');
        }
      }
    }

    try {
      if (this.crawlJobRepo && typeof this.crawlJobRepo.createCrawlJob === 'function') {
        crawlJobRecord = await this.crawlJobRepo.createCrawlJob({
          trigger: 'MANUAL',
          status: 'RUNNING',
          sourceName: '運動筆記',
          fetchedCount: 0,
          submittedCount: 0,
          startedAt,
          finishedAt: startedAt,
          operator: operator?.id ? { id: operator.id } : null,
        });
      }
    } catch (err) {
      // 23505 = PostgreSQL unique violation：由 partial unique index 擋下極短時間內的並發觸發
      const pgCode = err.driverError?.code ?? err.code;
      if (pgCode === '23505') {
        throw new AppError('已有爬蟲任務正在執行中，請稍後再試', 409, 'CRAWL_JOB_ALREADY_RUNNING');
      }
      logger.warn({ err }, '無法建立初始 crawl_job 記錄（略過或為非 DB 測試環境）');
    }

    let fetchedCount = 0;
    let submittedCount = 0;
    const insertedEvents = [];
    const skippedEvents = [];

    try {
      const listUrl = 'https://running.biji.co/index.php?q=competition';
      const listResp = await fetchFn(listUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!listResp.ok) {
        throw new Error(`無法取得運動筆記賽事列表 (HTTP ${listResp.status})`);
      }

      const listHtml = await listResp.text();
      const listItems = parseCompetitionListHtml(listHtml);
      fetchedCount = listItems.length;

      // 在 slice 前先過濾列表頁已過期的賽事，保留未過期與列表頁缺日期的項目（留待詳細頁二次確認）
      const upcomingItems = listItems.filter((item) => !item.eventDate || item.eventDate >= today);
      const targetItems = upcomingItems.slice(0, maxItems);

      for (const item of targetItems) {
        try {
          let detailHtml = '';
          try {
            const detailResp = await fetchFn(item.url, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              },
              signal: AbortSignal.timeout(10000),
            });
            if (detailResp.ok) {
              detailHtml = await detailResp.text();
            }
          } catch (e) {
            logger.warn({ err: e, url: item.url }, '抓取賽事詳細頁失敗，改用列表基本資訊');
          }

          const { guessedFields, ...eventData } = parseCompetitionDetailHtml(detailHtml, item);

          // 關鍵欄位 eventDate 缺失時不匯入
          if (!eventData.eventDate) {
            skippedEvents.push({
              name: eventData.name,
              reason: 'MISSING_EVENT_DATE',
              fingerprint: eventData.fingerprint,
            });
            continue;
          }

          // 詳細頁二次確認賽事是否已結束
          if (eventData.eventDate < today) {
            skippedEvents.push({
              name: eventData.name,
              reason: 'EVENT_ENDED',
              fingerprint: eventData.fingerprint,
            });
            continue;
          }

          // 檢查指紋防重複 (Idempotency)
          let existing = null;
          if (this.eventRepo && typeof this.eventRepo.findEventByFingerprint === 'function') {
            existing = await this.eventRepo.findEventByFingerprint(eventData.fingerprint);
          }

          if (existing) {
            skippedEvents.push({
              name: eventData.name,
              reason: 'ALREADY_EXISTS',
              fingerprint: eventData.fingerprint,
            });
            continue;
          }

          // 上傳賽事封面圖至 S3（若未設定或失敗則優雅降級保留原圖網址）
          if (this.s3Service && typeof this.s3Service.uploadImageFromUrl === 'function' && eventData.coverUrl) {
            eventData.coverUrl = await this.s3Service.uploadImageFromUrl(eventData.coverUrl, 'events');
          }

          // 新匯入資料一律為未審核 (PENDING)
          eventData.status = 'PENDING';
          eventData.source = 'MANUAL_CRAWL';
          if (operator?.id) {
            eventData.creator = { id: operator.id };
          }

          let saved = null;
          if (this.eventRepo && typeof this.eventRepo.createEvent === 'function') {
            saved = await this.eventRepo.createEvent(eventData);
          } else {
            saved = { id: `mock_${Date.now()}_${submittedCount}`, ...eventData };
          }

          submittedCount += 1;
          insertedEvents.push({
            id: saved.id,
            name: saved.name,
            eventDate: saved.eventDate,
            county: saved.county,
            status: saved.status,
            distanceKm: saved.distanceKm,
            coverUrl: saved.coverUrl,
            guessedFields,
          });
        } catch (itemErr) {
          logger.warn({ err: itemErr, eventName: item.name }, '解析或匯入單筆賽事失敗');
        }
      }

      const finishedAt = new Date();
      const finalStatus = submittedCount > 0 ? 'SUCCESS' : (fetchedCount > 0 ? 'NO_NEW' : 'FAILED');

      if (crawlJobRecord?.id && this.crawlJobRepo && typeof this.crawlJobRepo.updateCrawlJob === 'function') {
        await this.crawlJobRepo.updateCrawlJob(crawlJobRecord.id, {
          status: finalStatus,
          fetchedCount,
          submittedCount,
          finishedAt,
        });
      }

      return {
        jobId: crawlJobRecord ? crawlJobRecord.id : null,
        status: finalStatus,
        summary: {
          fetchedCount,
          submittedCount,
          skippedCount: skippedEvents.length,
        },
        insertedEvents,
        skippedEvents,
      };
    } catch (err) {
      const finishedAt = new Date();
      if (crawlJobRecord?.id && this.crawlJobRepo && typeof this.crawlJobRepo.updateCrawlJob === 'function') {
        await this.crawlJobRepo.updateCrawlJob(crawlJobRecord.id, {
          status: 'FAILED',
          failureReason: err.message,
          fetchedCount,
          submittedCount,
          finishedAt,
        });
      }
      throw err;
    }
  }
}

module.exports = {
  EventCrawlerService,
  eventCrawlerService: new EventCrawlerService(),
  getTodayInTaipei,
};
