/**
 * 後台賽事管理（/admin/events，A17～A22）的 controller。
 * Express 5 會自動把 async 函式拋出的錯誤交給全域錯誤處理，因此不另包 try/catch。
 */
const { success, paginated } = require('../utils/response');
const { adminEventService } = require('../services/events/adminEvent.service');

/** GET /admin/events：後台賽事列表（含各狀態筆數） */
async function listEvents(req, res) {
  const { rows, pagination, statusCounts } = await adminEventService.listEvents(req.query);
  return paginated(res, rows, pagination, { statusCounts });
}

/** GET /admin/events/:id：後台賽事單筆 */
async function getEvent(req, res) {
  return success(res, await adminEventService.getEvent(req.params.id));
}

/** POST /admin/events：手動新增賽事（直接發布） */
async function createEvent(req, res) {
  return success(res, await adminEventService.createEvent(req.body ?? {}, req.user), 201);
}

/** PUT /admin/events/:id：編輯賽事內容 */
async function updateEvent(req, res) {
  return success(res, await adminEventService.updateEvent(req.params.id, req.body ?? {}, req.user));
}

/** PATCH /admin/events/:id/status：變更賽事狀態（發布 / 棄用 / 下架） */
async function changeEventStatus(req, res) {
  return success(res, await adminEventService.changeStatus(req.params.id, req.body?.status, req.user));
}

/** DELETE /admin/events/:id：刪除賽事（改為 CANCELLED，資料保留） */
async function deleteEvent(req, res) {
  return success(res, await adminEventService.cancelEvent(req.params.id, req.user));
}

module.exports = {
  listEvents,
  getEvent,
  createEvent,
  updateEvent,
  changeEventStatus,
  deleteEvent,
};
