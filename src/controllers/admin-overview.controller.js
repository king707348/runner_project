/**
 * 後台總覽（/admin/overview）的 controller。
 */
const { success } = require('../utils/response');
const { adminOverviewService } = require('../services/admin-overview.service');

/** GET /admin/overview：取得後台總覽統計與清單 */
async function getOverview(req, res) {
  const overview = await adminOverviewService.getOverview();
  return success(res, overview);
}

module.exports = { getOverview };
