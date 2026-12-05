/**
 * 後台總覽（/admin/overview，A16）的 controller。
 */
const { success } = require('../utils/response');
const { adminOverviewService } = require('../services/admin/adminOverview.service');

/** GET /admin/overview：後台總覽數據 */
async function getOverview(req, res) {
  return success(res, await adminOverviewService.getOverview());
}

module.exports = { getOverview };
