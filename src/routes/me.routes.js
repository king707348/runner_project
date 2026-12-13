/**
 * 目前登入者相關 API（/me）。
 */
const express = require('express');
const { requireUser } = require('../middlewares/auth.middleware');
const meController = require('../controllers/me.controller');

const router = express.Router();

// 以下所有 /me 路由都需要登入
router.use(requireUser);

router.get('/', meController.getMe);
router.patch('/', meController.updateMe);
router.put('/password', meController.changeMyPassword);
router.delete('/', meController.deleteMe);
router.get('/health-analysis', meController.getHealthAnalysis);
router.get('/race-recommendation', meController.getRaceRecommendation);

module.exports = router;
