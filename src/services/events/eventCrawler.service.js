const { eventRepository } = require('../../repositories/event.repository');
const { crawlJobRepository } = require('../../repositories/crawl_job.repository');
const { s3StorageService } = require('../storage/s3.service');
const logger = require('../../utils/logger');
const {
  parseCompetitionListHtml,
  parseCompetitionDetailHtml,
} = require('./bijiEventParser');

class EventCrawlerService {
  constructor({
    eventRepo = eventRepository,
    crawlJobRepo = crawlJobRepository,
    s3Service = s3StorageService,
    fetchFn = null,
  } = {}) {
    this.eventRepo = eventRepo;
    this.crawlJobRepo = crawlJobRepo;
    this.s3Service = s3Service;
    this._customFetch = fetchFn;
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
    const startedAt = new Date();
    let crawlJobRecord = null;

    try {
      if (this.crawlJobRepo && typeof this.crawlJobRepo.createCrawlJob === 'function') {
        crawlJobRecord = await this.crawlJobRepo.createCrawlJob({
          trigger: 'MANUAL',
          status: 'SUCCESS',
          sourceName: '運動筆記',
          fetchedCount: 0,
          submittedCount: 0,
          startedAt,
          finishedAt: startedAt,
          operator: operator?.id ? { id: operator.id } : null,
        });
      }
    } catch (err) {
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

      const targetItems = listItems.slice(0, maxItems);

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

          const parsedEvent = parseCompetitionDetailHtml(detailHtml, item);

          // 檢查指紋防重複 (Idempotency)
          let existing = null;
          if (this.eventRepo && typeof this.eventRepo.findEventByFingerprint === 'function') {
            existing = await this.eventRepo.findEventByFingerprint(parsedEvent.fingerprint);
          }

          if (existing) {
            skippedEvents.push({
              name: parsedEvent.name,
              reason: 'ALREADY_EXISTS',
              fingerprint: parsedEvent.fingerprint,
            });
            continue;
          }

          // 上傳賽事封面圖至 S3（若未設定或失敗則優雅降級保留原圖網址）
          if (this.s3Service && typeof this.s3Service.uploadImageFromUrl === 'function' && parsedEvent.coverUrl) {
            parsedEvent.coverUrl = await this.s3Service.uploadImageFromUrl(parsedEvent.coverUrl, 'events');
          }

          // 新匯入資料一律為未審核 (PENDING)
          parsedEvent.status = 'PENDING';
          parsedEvent.source = 'MANUAL_CRAWL';
          if (operator?.id) {
            parsedEvent.creator = { id: operator.id };
          }

          let saved = null;
          if (this.eventRepo && typeof this.eventRepo.createEvent === 'function') {
            saved = await this.eventRepo.createEvent(parsedEvent);
          } else {
            saved = { id: `mock_${Date.now()}_${submittedCount}`, ...parsedEvent };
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
};
