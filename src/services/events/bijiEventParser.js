const crypto = require('crypto');

function computeFingerprint(sourceName, sourceUrl) {
  return crypto.createHash('sha256').update(`${sourceName}:${sourceUrl}`).digest('hex').slice(0, 64);
}

function normalizeCounty(raw) {
  if (!raw) return '未知';
  const trimmed = raw.trim();
  const counties = [
    '臺北市', '台北市', '新北市', '桃園市', '臺中市', '台中市', '臺南市', '台南市', '高雄市',
    '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣',
    '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '台東縣', '澎湖縣', '金門縣', '連江縣'
  ];
  for (const c of counties) {
    if (trimmed.includes(c)) {
      return c.replace('台', '臺');
    }
  }
  return trimmed.slice(0, 30);
}

function parseDistanceKm(rawStr) {
  if (!rawStr) return null;
  const match = rawStr.match(/(\d+(?:\.\d+)?)\s*(?:k|km|公里)?/i);
  if (match) {
    return parseFloat(match[1]);
  }
  return null;
}

function determineCategory(name = '', divisions = []) {
  const combined = (name + ' ' + divisions.join(' ')).toUpperCase();
  if (combined.includes('接力') || combined.includes('RELAY')) return 'RELAY';
  if (combined.includes('越野') || combined.includes('TRAIL')) return 'TRAIL';
  if (combined.includes('馬拉松') || combined.includes('MARATHON') || combined.includes('全馬') || combined.includes('半馬')) {
    return 'MARATHON';
  }
  return 'ROAD_RUN';
}

function parseCompetitionListHtml(html) {
  const results = [];
  // 透過 cp_part_ 分割每個賽事卡片區塊，避免貪婪匹配或提前中斷
  const parts = html.split(/id=["']cp_part_(\d+)["']/i);
  for (let i = 1; i < parts.length; i += 2) {
    const cid = parts[i];
    const block = parts[i + 1] || '';

    // Place
    const placeMatch = block.match(/<div class=["']competition-place["']><span>([^<]+)<\/span>/i);
    const place = placeMatch ? placeMatch[1].trim() : '';

    // Name & Link
    const nameMatch = block.match(/<a[^>]*href=['"]([^'"]*cid=\d+[^'"]*)['"][^>]*>([^<]+)<\/a>/i);
    const relativeUrl = nameMatch ? nameMatch[1].trim() : `/index.php?q=competition&act=info&cid=${cid}`;
    const fullUrl = relativeUrl.startsWith('http') ? relativeUrl : `https://running.biji.co${relativeUrl}`;
    const name = nameMatch ? nameMatch[2].trim() : `賽事 ${cid}`;

    // Date
    const dateMatch = block.match(/dates=(\d{8})\//i) || block.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    let eventDate = null;
    if (dateMatch) {
      if (dateMatch[1] && dateMatch[1].length === 8) {
        eventDate = `${dateMatch[1].slice(0, 4)}-${dateMatch[1].slice(4, 6)}-${dateMatch[1].slice(6, 8)}`;
      } else if (dateMatch[1] && dateMatch[2] && dateMatch[3]) {
        eventDate = `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`;
      }
    }

    // Event items (distances/divisions)
    const divisionMatches = [...block.matchAll(/<div class=["']event-item[^"']*["'][^>]*>([^<]+)<\/div>/gi)];
    const divisions = divisionMatches.map((d) => d[1].trim()).filter(Boolean);

    results.push({
      cid,
      name,
      county: normalizeCounty(place),
      place,
      url: fullUrl,
      eventDate,
      divisions,
    });
  }

  return results;
}

function parseCompetitionDetailHtml(html, basicInfo = {}) {
  const fields = {};
  const titles = [...html.matchAll(/<div class=["']data-title["']>([^<]+)<\/div>\s*<div class=["']data-content[^"']*["']>(.*?)<\/div>/gis)];
  for (const t of titles) {
    const key = t[1].trim();
    const val = t[2].replace(/<[^>]+>/g, '').trim();
    fields[key] = val;
  }

  // Cover image
  const ogImgMatch = html.match(/<meta property=["']og:image["'] content=["']([^"']+)["']/i);
  const coverUrl = ogImgMatch ? ogImgMatch[1].trim() : 'https://running.biji.co/static/default_jpg/competition_470x246.jpg';

  // Registration URL
  const regLinkMatch = html.match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["']comma-item["'][^>]*>([^<]*)<\/a>/i);
  const registrationUrl = regLinkMatch ? regLinkMatch[1].trim() : (basicInfo.url || 'https://running.biji.co');

  // Dates
  const eventDate = fields['活動日期'] ? fields['活動日期'].replace(/\//g, '-') : (basicInfo.eventDate || new Date().toISOString().slice(0, 10));

  // Registration start and end
  let registrationStart = null;
  let registrationEnd;
  const regDateMatch = (fields['其他時程'] || '').match(/(\d{4}\/\d{2}\/\d{2})[^\d]*~[^\d]*(\d{4}\/\d{2}\/\d{2})/);
  if (regDateMatch) {
    registrationStart = regDateMatch[1].replace(/\//g, '-');
    registrationEnd = regDateMatch[2].replace(/\//g, '-');
  } else {
    // fallback registration end to eventDate
    registrationEnd = eventDate;
  }

  // Fee & Start time
  let feeNtd = null;
  if (fields['費用']) {
    const feeMatch = fields['費用'].match(/(\d+)\s*元/);
    if (feeMatch) feeNtd = parseInt(feeMatch[1], 10);
  }

  let startTime = null;
  if (fields['起跑']) {
    const timeMatch = fields['起跑'].match(/(\d{1,2}:\d{2})/);
    if (timeMatch) startTime = `${timeMatch[1]}:00`;
  }

  // Category & Distance
  const category = determineCategory(basicInfo.name, basicInfo.divisions);
  let distanceKm = 0;
  if (basicInfo.divisions && basicInfo.divisions.length > 0) {
    for (const div of basicInfo.divisions) {
      const parsed = parseDistanceKm(div);
      if (parsed && parsed > distanceKm) {
        distanceKm = parsed;
      }
    }
  }
  if (!distanceKm) {
    if (category === 'MARATHON') distanceKm = 42.195;
    else distanceKm = 10.0;
  }

  return {
    name: basicInfo.name || fields['賽事名稱'] || '運動筆記精選賽事',
    category,
    county: basicInfo.county || normalizeCounty(fields['地點']),
    district: null,
    venue: fields['地點'] ? fields['地點'].replace(/查看地圖/g, '').trim().slice(0, 150) : (basicInfo.place || '台灣各地'),
    organizer: fields['主辦單位'] ? fields['主辦單位'].slice(0, 150) : '主辦單位公告',
    eventDate,
    registrationStart,
    registrationEnd,
    registrationUrl: registrationUrl.slice(0, 500),
    coverUrl: coverUrl.slice(0, 500),
    description: fields['簡介'] || null,
    distanceKm,
    divisionName: (basicInfo.divisions && basicInfo.divisions.length > 0) ? basicInfo.divisions.join(', ').slice(0, 100) : null,
    feeNtd,
    startTime,
    status: 'PENDING', // 嚴格規定：新匯入資料一律未審核 (PENDING)
    source: 'MANUAL_CRAWL',
    sourceName: '運動筆記',
    sourceUrl: basicInfo.url || 'https://running.biji.co',
    fingerprint: computeFingerprint('運動筆記', basicInfo.url || basicInfo.name),
  };
}

module.exports = {
  computeFingerprint,
  normalizeCounty,
  parseDistanceKm,
  determineCategory,
  parseCompetitionListHtml,
  parseCompetitionDetailHtml,
};
