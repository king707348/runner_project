const express = require('express');
const { getRecommendations } = require('../controllers/route.controller');

const router = express.Router();

/**
 * GET /recommendations (掛載於 /api/v1/routes 或 /routes)
 * 依據縣市行政區或經緯度，取得推薦跑步路線清單（即時運算/快取，不落 DB）
 */
router.get('/recommendations', getRecommendations);

module.exports = router;
