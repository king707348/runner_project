const express = require('express');
const { authenticate, requireAdmin } = require('../middlewares/auth.middleware');
const { triggerManualCrawl } = require('../controllers/admin-crawl.controller');

const router = express.Router();

// POST /admin/crawl-jobs：僅限 role 為 ADMIN 的已登入使用者觸發手動爬蟲
router.post('/crawl-jobs', authenticate, requireAdmin, triggerManualCrawl);

module.exports = router;
