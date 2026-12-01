/**
 * crawl_status 列舉新增 RUNNING，表示爬蟲任務執行中。
 */
module.exports = class AddCrawlStatusRunning1764576000000 {
  name = 'AddCrawlStatusRunning1764576000000';

  async up(queryRunner) {
    await queryRunner.query(`ALTER TYPE crawl_status ADD VALUE IF NOT EXISTS 'RUNNING'`);
  }

  async down() {
    // PostgreSQL 不支援從 enum 移除值，這裡不處理
  }
};
