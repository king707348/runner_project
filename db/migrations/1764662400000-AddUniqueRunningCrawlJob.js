/**
 * 限制 crawl_jobs 同一時間最多只能有一筆 RUNNING，避免同時觸發多個爬蟲。
 */
module.exports = class AddUniqueRunningCrawlJob1764662400000 {
  name = 'AddUniqueRunningCrawlJob1764662400000';

  async up(queryRunner) {
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_crawl_jobs_single_running
      ON crawl_jobs ((status))
      WHERE status = 'RUNNING'
    `);
  }

  async down(queryRunner) {
    await queryRunner.query('DROP INDEX IF EXISTS uq_crawl_jobs_single_running');
  }
};
