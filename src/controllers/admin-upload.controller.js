/**
 * 後台檔案上傳（/admin/uploads，A23）的 controller。
 */
const { success } = require('../utils/response');
const { adminEventService } = require('../services/events/adminEvent.service');

/** POST /admin/uploads/event-cover：取得封面圖 S3 預簽名上傳網址 */
async function createEventCoverUploadUrl(req, res) {
  return success(res, await adminEventService.createCoverUploadUrl(req.body ?? {}), 201);
}

module.exports = { createEventCoverUploadUrl };
