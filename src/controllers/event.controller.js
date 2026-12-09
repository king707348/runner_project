/**
 * 前台賽事（/events，A11、A12）的 controller。
 * Express 5 會自動把 async 函式拋出的錯誤交給全域錯誤處理，因此不另包 try/catch。
 */
const { success, paginated } = require('../utils/response');
const { eventService } = require('../services/events/event.service');

/** GET /events：前台賽事列表（含各分類筆數） */
async function listEvents(req, res) {
  const { rows, pagination, categoryCounts } = await eventService.listEvents(req.query);
  return paginated(res, rows, pagination, { categoryCounts });
}

/** GET /events/:id：前台賽事詳情 */
async function getEvent(req, res) {
  return success(res, await eventService.getEvent(req.params.id));
}

module.exports = { listEvents, getEvent };
