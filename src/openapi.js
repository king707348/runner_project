/**
 * OpenAPI 3.0 規格定義，提供 Swagger UI（/api-docs）與 /api-docs.json 使用。
 * 新增 API 路由時，請同步在 paths 中補上對應說明。
 */
/**
 * 產生 JSON request body 定義。
 * @param {object} schema
 */
function jsonBody(schema) {
    return { required: true, content: { 'application/json': { schema } } }
}

/**
 * 產生成功回應定義（外層包 { success: true, data }）。
 * @param {string} description
 * @param {object} dataSchema data 欄位的 schema
 */
function okResponse(description, dataSchema) {
    return {
        description,
        content: {
            'application/json': {
                schema: {
                    type: 'object',
                    properties: { success: { type: 'boolean', example: true }, data: dataSchema }
                }
            }
        }
    }
}

/**
 * 產生失敗回應定義（統一 ErrorBody 格式）。
 * @param {string} description
 * @param {Record<string, [string, string]>} [examples] 範例名稱對應 [code, message]，供 Swagger UI 切換顯示
 */
function errorResponse(description, examples) {
    const media = { schema: { $ref: '#/components/schemas/ErrorBody' } }
    if (examples) {
        media.examples = Object.fromEntries(
            Object.entries(examples).map(([name, [code, message]]) => [
                name,
                { value: { success: false, message, code } }
            ])
        )
    }
    return { description, content: { 'application/json': media } }
}

module.exports = {
    openapi: '3.0.3',
    info: {
        title: 'Runner Project API',
        // 與 package.json 同步，避免 semantic-release 升版後文件版本落後
        version: require('../package.json').version
    },
    paths: {
        // GET /：API 存活檢查
        '/': {
            get: {
                summary: 'Check that the API is responding',
                responses: {
                    200: {
                        description: 'API is responding',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        status: { type: 'string', example: 'success' },
                                        statusCode: { type: 'integer', example: 200 },
                                        message: { type: 'string', example: 'ok' }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        // GET /health：服務與資料庫健康檢查
        '/health': {
            get: {
                summary: 'Check the health of the service',
                responses: {
                    200: {
                        description: 'Service is healthy',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        status: { type: 'string', example: 'success' },
                                        statusCode: { type: 'integer', example: 200 },
                                        message: { type: 'string', example: 'success get health' },
                                        data: { type: 'object', example: {} }
                                    }
                                }
                            }
                        }
                    },
                    500: {
                        description: 'Database connection check failed',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        status: { type: 'string', example: 'error' },
                                        statusCode: { type: 'integer', example: 500 },
                                        message: { type: 'string', example: 'database connection check failed' }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        '/auth/register': {
            post: {
                summary: 'Register a user account',
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['email', 'nickname', 'password'],
                                properties: {
                                    email: { type: 'string', format: 'email', example: 'runner@example.com' },
                                    nickname: { type: 'string', example: 'Runner', description: '去除前後空白後 2～20 字' },
                                    password: {
                                        type: 'string',
                                        format: 'password',
                                        description: 'Must be 8-72 characters and contain at least one English letter and one number.',
                                        minLength: 8,
                                        maxLength: 72,
                                        example: 'password123'
                                    }
                                }
                            }
                        }
                    }
                },
                responses: {
                    201: {
                        description: 'User registered successfully',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: { $ref: '#/components/schemas/User' }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('Missing required fields, invalid registration data, or Gmail address', {
                        validationError: ['VALIDATION_ERROR', 'email、nickname、password 為必填'],
                        invalidNickname: ['VALIDATION_ERROR', '暱稱需為 2～20 字'],
                        googleAccount: ['GOOGLE_ACCOUNT', '此為 Gmail 帳號，請使用 Google 登入'],
                        invalidPassword: ['INVALID_PASSWORD', '密碼需為 8～72 字，且至少包含一個英文字母與一個數字']
                    }),
                    409: errorResponse('Email is already registered', {
                        emailExists: ['EMAIL_EXISTS', '此 Email 已被註冊']
                    }),
                    500: {
                        description: 'Internal server error'
                    }
                }
            }
        },
        '/auth/login': {
            post: {
                summary: 'Log in with email and password',
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['email', 'password'],
                                properties: {
                                    email: { type: 'string', format: 'email', example: 'runner@example.com' },
                                    password: { type: 'string', format: 'password', example: 'password123' }
                                }
                            }
                        }
                    }
                },
                responses: {
                    200: {
                        description: 'Login successful',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: {
                                            type: 'object',
                                            properties: {
                                                message: { type: 'string', example: 'Login successful' },
                                                token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
                                                user: { $ref: '#/components/schemas/User' }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('Email or password is missing', {
                        validationError: ['VALIDATION_ERROR', 'email、password 為必填']
                    }),
                    401: errorResponse('Invalid credentials or Google OAuth account', {
                        invalidCredentials: ['INVALID_CREDENTIALS', '帳號或密碼錯誤'],
                        googleAccount: ['GOOGLE_ACCOUNT', '此為 Gmail 帳號，請使用 Google 登入']
                    }),
                    500: {
                        description: 'Internal server error'
                    }
                }
            }
        },
        '/auth/google': {
            post: {
                summary: 'Log in or register with Google OAuth',
                description: '前端導向 Google OAuth 同意畫面時必須帶入參數：access_type=offline、prompt=consent，以及 scopes：openid email profile https://www.googleapis.com/auth/fitness.activity.read https://www.googleapis.com/auth/fitness.location.read https://www.googleapis.com/auth/fitness.heart_rate.read。以 authorization code 交換並驗證使用者資料；若未取得必備 Fitness scope 會標記 needsReauth=true；既有相同 Email 帳號不會自動綁定，需先登入後呼叫綁定 API。',
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['code', 'redirectUri'],
                                properties: {
                                    code: { type: 'string', description: 'Google OAuth authorization code' },
                                    redirectUri: { type: 'string', format: 'uri', description: '必須與 Google OAuth 授權時使用的 redirect URI 相同' }
                                }
                            }
                        }
                    }
                },
                responses: {
                    200: {
                        description: 'Google login successful',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: {
                                            type: 'object',
                                            required: ['token', 'user'],
                                            properties: {
                                                message: { type: 'string', example: 'Login successful' },
                                                token: { type: 'string', example: '******' },
                                                user: { $ref: '#/components/schemas/User' }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('Missing authorization code or redirect URI', {
                        validationError: ['VALIDATION_ERROR', 'code、redirectUri 為必填']
                    }),
                    401: errorResponse('Google authorization failed or Google email is not verified', {
                        authFailed: ['GOOGLE_AUTH_FAILED', 'Google 授權碼無效或已過期'],
                        emailNotVerified: ['GOOGLE_EMAIL_NOT_VERIFIED', 'Google 帳號未提供已驗證的 Email'],
                        invalidProfile: ['GOOGLE_PROFILE_INVALID', 'Google 帳號 Email 格式不正確']
                    }),
                    409: errorResponse('Email is already registered and requires explicit account binding', {
                        bindRequired: ['GOOGLE_BIND_REQUIRED', '此 Email 已註冊，請先登入後綁定 Google 帳號']
                    }),
                    502: errorResponse('Google authorization service is unavailable or returned an invalid response', {
                        unavailable: ['GOOGLE_AUTH_UNAVAILABLE', '無法連線至 Google，請稍後再試'],
                        invalidResponse: ['GOOGLE_AUTH_INVALID_RESPONSE', 'Google 使用者資料回應無效']
                    }),
                    503: errorResponse('Google OAuth credentials are not configured', {
                        notConfigured: ['GOOGLE_AUTH_NOT_CONFIGURED', 'Google 登入尚未設定']
                    })
                }
            }
        },
        '/auth/google/bind': {
            post: {
                summary: 'Bind Google to the authenticated user account',
                description: '需攜帶有效 JWT。前端導向 Google OAuth 同意畫面時必須帶入參數：access_type=offline、prompt=consent，以及 scopes：openid email profile https://www.googleapis.com/auth/fitness.activity.read https://www.googleapis.com/auth/fitness.location.read https://www.googleapis.com/auth/fitness.heart_rate.read。綁定成功僅回傳 { user }，不會簽發或回傳新的 JWT，且不會變更既有密碼登入方式。',
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['code', 'redirectUri'],
                                properties: {
                                    code: { type: 'string', description: 'Google OAuth authorization code' },
                                    redirectUri: { type: 'string', format: 'uri', description: '必須與 Google OAuth 授權時使用的 redirect URI 相同' }
                                }
                            }
                        }
                    }
                },
                responses: {
                    200: {
                        description: 'Google account linked successfully',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: {
                                            type: 'object',
                                            properties: {
                                                user: { $ref: '#/components/schemas/User' }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('Missing authorization code, redirect URI, or invalid Google authorization', {
                        validationError: ['VALIDATION_ERROR', 'code、redirectUri 為必填'],
                        authFailed: ['GOOGLE_AUTH_FAILED', 'Google 授權碼無效或已過期'],
                        emailNotVerified: ['GOOGLE_EMAIL_NOT_VERIFIED', 'Google 帳號未提供已驗證的 Email'],
                        invalidProfile: ['GOOGLE_PROFILE_INVALID', 'Google 帳號 Email 格式不正確']
                    }),
                    401: errorResponse('Missing, invalid, or revoked JWT', {
                        unauthorized: ['UNAUTHORIZED', '未提供認證權杖，請先登入'],
                        invalidToken: ['INVALID_TOKEN', '無效或已過期的認證權杖'],
                        tokenRevoked: ['TOKEN_REVOKED', '認證權杖已失效，請重新登入']
                    }),
                    409: errorResponse('Google identity is already linked or this account has another OAuth provider', {
                        googleAccountExists: ['GOOGLE_ACCOUNT_EXISTS', '此 Google 帳號已綁定其他使用者'],
                        oauthAccountExists: ['OAUTH_ACCOUNT_EXISTS', '此帳號已綁定其他第三方登入帳號']
                    }),
                    502: errorResponse('Google authorization service is unavailable or returned an invalid response', {
                        unavailable: ['GOOGLE_AUTH_UNAVAILABLE', '無法連線至 Google，請稍後再試'],
                        invalidResponse: ['GOOGLE_AUTH_INVALID_RESPONSE', 'Google 使用者資料回應無效']
                    }),
                    503: errorResponse('Google OAuth credentials are not configured', {
                        notConfigured: ['GOOGLE_AUTH_NOT_CONFIGURED', 'Google 登入尚未設定']
                    })
                }
            }
        },
        '/auth/logout': {
            post: {
                summary: '登出：遞增 tokenVersion，讓此會員所有已發出的 token 立即失效（前端另外清除自己存的 token）',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('登出成功', { type: 'object', nullable: true, example: null }),
                    401: errorResponse('未登入或 token 已失效', {
                        unauthorized: ['UNAUTHORIZED', '未提供認證權杖，請先登入'],
                        tokenRevoked: ['TOKEN_REVOKED', '認證權杖已失效，請重新登入']
                    })
                }
            }
        },
        // ===== 目前登入者（A07–A10）=====
        '/me': {
            get: {
                tags: ['Me'],
                summary: '取得目前登入者資料',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('成功', { $ref: '#/components/schemas/User' }),
                    401: errorResponse('未登入或 token 失效（UNAUTHORIZED）')
                }
            },
            patch: {
                tags: ['Me'],
                summary: '修改暱稱',
                security: [{ bearerAuth: [] }],
                requestBody: jsonBody({
                    type: 'object',
                    required: ['nickname'],
                    properties: { nickname: { type: 'string', example: '新暱稱', description: '去除前後空白後 2～20 字' } }
                }),
                responses: {
                    200: okResponse('成功，回傳更新後的完整 User', { $ref: '#/components/schemas/User' }),
                    400: errorResponse('暱稱長度不符（VALIDATION_ERROR）'),
                    401: errorResponse('未登入（UNAUTHORIZED）')
                }
            },
            delete: {
                tags: ['Me'],
                summary: '刪除自己的帳號（管理員不可刪除自己）',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('刪除成功', { type: 'object', nullable: true, example: null }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('管理員不可刪除自己（ADMIN_CANNOT_DELETE_SELF）')
                }
            }
        },
        '/me/password': {
            put: {
                tags: ['Me'],
                summary: '修改密碼；成功後舊 token 全部失效，請把回應的新 token 重新填入 Authorize',
                security: [{ bearerAuth: [] }],
                requestBody: jsonBody({
                    type: 'object',
                    required: ['currentPassword', 'newPassword'],
                    properties: {
                        currentPassword: { type: 'string', example: 'Abcd1234', description: '臨時密碼登入時填臨時密碼' },
                        newPassword: { type: 'string', example: 'Newpass99', description: '至少 8 碼，需含英文與數字，且不可與目前密碼相同' }
                    }
                }),
                responses: {
                    200: okResponse('成功；新 token 只在 data.token 回傳（與登入相同），請以 Authorization: Bearer 帶入', {
                        type: 'object',
                        properties: {
                            mustChangePassword: { type: 'boolean', example: false },
                            token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIs...' }
                        }
                    }),
                    400: errorResponse('WRONG_PASSWORD / VALIDATION_ERROR / NO_PASSWORD_ACCOUNT'),
                    401: errorResponse('未登入（UNAUTHORIZED）')
                }
            }
        },
        '/me/health-analysis': {
            get: {
                tags: ['Me'],
                summary: '取得目前登入者的個人健康分析（A15，資料來源為 Google Fitness REST API）',
                description: '需攜帶有效 JWT 且帳號已綁定 Google 並授權以下 Google Fitness OAuth scopes：https://www.googleapis.com/auth/fitness.activity.read、https://www.googleapis.com/auth/fitness.location.read、https://www.googleapis.com/auth/fitness.heart_rate.read。回傳結果依 userId + range 快取 5 分鐘。注意：weeklyMileage 加總 Google Fit 每日總移動距離（包含跑步與日常步行）。',
                security: [{ bearerAuth: [] }],
                parameters: [
                    {
                        name: 'range',
                        in: 'query',
                        required: false,
                        schema: { type: 'string', enum: ['4W', '8W', '12W', '6M', '1Y'], default: '8W' },
                        description: '週跑量分析區間（預設 8W）'
                    }
                ],
                responses: {
                    200: okResponse('成功取得健康分析資料', { $ref: '#/components/schemas/HealthAnalysis' }),
                    400: errorResponse('查詢區間參數無效', {
                        validationError: ['VALIDATION_ERROR', 'range 參數無效，僅支援 4W、8W、12W、6M、1Y']
                    }),
                    401: errorResponse('未登入或 JWT 無效', {
                        unauthorized: ['UNAUTHORIZED', '未提供認證權杖，請先登入']
                    }),
                    403: errorResponse('尚未綁定 Google 帳號、授權已失效或缺少健康資料讀取權限', {
                        googleNotLinked: ['GOOGLE_NOT_LINKED', '尚未綁定 Google 帳號，請先綁定後再使用此功能'],
                        googleReauthRequired: ['GOOGLE_REAUTH_REQUIRED', 'Google 授權已失效，請重新綁定 Google 帳號'],
                        googleScopeRequired: ['GOOGLE_SCOPE_REQUIRED', '尚未授權讀取 Google 健康資料，請重新綁定 Google 帳號']
                    }),
                    502: errorResponse('無法連線至 Google 或取得 Google Fitness 資料失敗（暫時性故障，不應視為未綁定）', {
                        upstreamFitnessUnavailable: ['UPSTREAM_FITNESS_UNAVAILABLE', '無法取得 Google 健康資料，請稍後再試']
                    }),
                    503: errorResponse('Google OAuth 憑證尚未設定或 Google Cloud 專案未啟用 Fitness API（不應視為未綁定）', {
                        notConfigured: ['FITNESS_AUTH_NOT_CONFIGURED', 'Google 登入尚未設定'],
                        fitnessApiUnavailable: ['FITNESS_API_UNAVAILABLE', 'Google Fitness 服務目前無法使用，請聯絡管理員']
                    })
                }
            }
        },
        '/me/race-recommendation': {
            get: {
                tags: ['Me'],
                summary: '依近 8 個完整週純跑步訓練紀錄推薦賽事距離級距（A13）',
                description: '需攜帶有效 JWT 且已綁定 Google。僅統計已結束的近 8 個完整週（台灣時區週一至週日，不含進行中的本週）之純跑步紀錄（Google Fit activityType 8、56、57、58，且距離 ≥ 1 km、時長 ≥ 10 分鐘）。推薦規則（平均週跑量與最長單次距離皆須達標，回傳相鄰 1～2 個級距）：平均 ≥ 60 km 且最長 ≥ 30 km → K22_42、ULTRA；平均 ≥ 35 km 且最長 ≥ 20 km → K11_21、K22_42；平均 ≥ 18 km 且最長 ≥ 10 km → K6_10、K11_21；平均 ≥ 8 km 且最長 ≥ 5 km → LE_5K、K6_10；其餘已達 3 筆有效跑步者 → LE_5K；少於 3 筆時回傳 200 與空陣列 distanceBuckets: []。結果以 userId 快取 5 分鐘。',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('成功取得賽事距離推薦（資料不足時亦回傳 200 且 distanceBuckets 為空陣列）', { $ref: '#/components/schemas/RaceRecommendation' }),
                    401: errorResponse('未登入或 JWT 無效', {
                        unauthorized: ['UNAUTHORIZED', '未提供認證權杖，請先登入']
                    }),
                    403: errorResponse('尚未綁定 Google 帳號、授權已失效或缺少健康資料讀取權限', {
                        googleNotLinked: ['GOOGLE_NOT_LINKED', '尚未綁定 Google 帳號，請先綁定後再使用此功能'],
                        googleReauthRequired: ['GOOGLE_REAUTH_REQUIRED', 'Google 授權已失效，請重新綁定 Google 帳號'],
                        googleScopeRequired: ['GOOGLE_SCOPE_REQUIRED', '尚未授權讀取 Google 健康資料，請重新綁定 Google 帳號']
                    }),
                    502: errorResponse('無法連線至 Google 或取得 Google Fitness 資料失敗', {
                        upstreamFitnessUnavailable: ['UPSTREAM_FITNESS_UNAVAILABLE', '無法取得 Google 健康資料，請稍後再試']
                    }),
                    503: errorResponse('Google OAuth 憑證尚未設定或 Google Cloud 專案未啟用 Fitness API', {
                        notConfigured: ['FITNESS_AUTH_NOT_CONFIGURED', 'Google 登入尚未設定'],
                        fitnessApiUnavailable: ['FITNESS_API_UNAVAILABLE', 'Google Fitness 服務目前無法使用，請聯絡管理員']
                    })
                }
            }
        },

        // ===== 前台賽事（A11–A12）=====
        '/events': {
            get: {
                tags: ['Events'],
                summary: '前台賽事列表：只回傳 PUBLISHED 且報名截止日（台灣時區今天）未過的賽事',
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: 'keyword', in: 'query', schema: { type: 'string' }, description: '模糊比對賽事名稱、縣市、鄉鎮區' },
                    { name: 'categories', in: 'query', schema: { type: 'string' }, example: 'MARATHON,ROAD_RUN', description: '逗號分隔，可複選：MARATHON、ROAD_RUN、TRAIL、RELAY' },
                    { name: 'county', in: 'query', schema: { type: 'string' }, example: '南投縣' },
                    {
                        name: 'distance',
                        in: 'query',
                        schema: { type: 'string' },
                        example: 'K6_10,K11_21',
                        description: '逗號分隔的距離級距，比對 distanceKm（左開右閉）：LE_5K ≤ 5、K6_10 5～10、K11_21 10～21.1、K22_42 21.1～42.2、ULTRA > 42.2'
                    },
                    { name: 'dateFrom', in: 'query', schema: { type: 'string', format: 'date' }, description: '活動日期起（含）' },
                    { name: 'dateTo', in: 'query', schema: { type: 'string', format: 'date' }, description: '活動日期迄（含）' },
                    { name: 'sort', in: 'query', schema: { type: 'string', enum: ['eventDate', '-eventDate'], default: 'eventDate' }, description: '依活動日期近→遠（eventDate）或遠→近（-eventDate）' },
                    { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
                    { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 6, maximum: 50 } }
                ],
                responses: {
                    200: {
                        description: '成功；meta.categoryCounts 為套用同一組篩選（不含 categories）後的各分類筆數',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: { type: 'array', items: { $ref: '#/components/schemas/EventSummary' } },
                                        meta: {
                                            type: 'object',
                                            properties: {
                                                page: { type: 'integer', example: 1 },
                                                pageSize: { type: 'integer', example: 6 },
                                                total: { type: 'integer', example: 43 },
                                                totalPages: { type: 'integer', example: 8 },
                                                categoryCounts: {
                                                    type: 'object',
                                                    example: { MARATHON: 18, ROAD_RUN: 16, TRAIL: 9, RELAY: 5 }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('查詢參數不合法（VALIDATION_ERROR）', {
                        invalidCategory: ['VALIDATION_ERROR', '賽事分類篩選值無效'],
                        invalidDistance: ['VALIDATION_ERROR', '距離級距篩選值無效'],
                        invalidDate: ['VALIDATION_ERROR', '活動日期起須為 YYYY-MM-DD'],
                        dateOrder: ['VALIDATION_ERROR', '活動日期起不可晚於活動日期迄'],
                        invalidSort: ['VALIDATION_ERROR', '排序方式無效']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）')
                }
            }
        },
        '/events/{id}': {
            get: {
                tags: ['Events'],
                summary: '前台賽事詳情；非 PUBLISHED（含 CANCELLED）或報名截止日已過一律回 404',
                security: [{ bearerAuth: [] }],
                parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' }, example: 128 }],
                responses: {
                    200: okResponse('成功', { $ref: '#/components/schemas/EventDetail' }),
                    400: errorResponse('賽事編號格式錯誤（VALIDATION_ERROR）'),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    404: errorResponse('找不到這場賽事（NOT_FOUND）', {
                        notFound: ['NOT_FOUND', '找不到這場賽事']
                    })
                }
            }
        },

        // ===== 後台賽事管理（A16–A23）=====
        '/admin/overview': {
            get: {
                tags: ['Admin Overview'],
                summary: '後台總覽：待審核數、已發布數、會員數、最新待審核與最近爬蟲紀錄',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('成功', {
                        type: 'object',
                        properties: {
                            pendingEvents: { type: 'object', properties: { total: { type: 'integer', example: 7 }, fromScheduled: { type: 'integer', example: 4 } } },
                            publishedEvents: { type: 'object', properties: { total: { type: 'integer', example: 48 }, addedThisMonth: { type: 'integer', example: 6, description: '本月（台灣時區）發布過的賽事數，只看 publishedAt，之後下架或刪除仍計入' } } },
                            members: { type: 'object', properties: { total: { type: 'integer', example: 1284 }, admins: { type: 'integer', example: 3 } } },
                            pendingList: {
                                type: 'array',
                                description: '最新 4 筆待審核，依送審時間新到舊',
                                items: {
                                    type: 'object',
                                    properties: {
                                        id: { type: 'integer', example: 201 },
                                        name: { type: 'string', example: '2026 宜蘭冬山河路跑' },
                                        eventDate: { type: 'string', format: 'date', example: '2026-12-27' },
                                        county: { type: 'string', example: '宜蘭縣' },
                                        source: { type: 'string', enum: ['MANUAL', 'MANUAL_CRAWL', 'SCHEDULED_CRAWL'] },
                                        submittedAt: { type: 'string', format: 'date-time' }
                                    }
                                }
                            },
                            crawlLogs: {
                                type: 'array',
                                description: '最近 6 筆爬蟲紀錄',
                                items: {
                                    type: 'object',
                                    properties: {
                                        id: { type: 'integer', example: 55 },
                                        startedAt: { type: 'string', format: 'date-time' },
                                        trigger: { type: 'string', enum: ['MANUAL', 'SCHEDULED'] },
                                        operator: { type: 'string', nullable: true, example: '林管理' },
                                        status: { type: 'string', enum: ['RUNNING', 'SUCCESS', 'NO_NEW', 'FAILED'] },
                                        fetchedCount: { type: 'integer', example: 0 },
                                        submittedCount: { type: 'integer', example: 0 },
                                        failureReason: { type: 'string', nullable: true, example: '連線逾時，未抓取任何活動' }
                                    }
                                }
                            }
                        }
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）')
                }
            }
        },
        '/admin/events': {
            get: {
                tags: ['Admin Events'],
                summary: '後台賽事列表（不含已取消），依更新時間新到舊',
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'PUBLISHED', 'REJECTED', 'CLOSED'] }, description: '不帶 = 全部' },
                    { name: 'keyword', in: 'query', schema: { type: 'string' }, description: '搜尋賽事名稱' },
                    { name: 'category', in: 'query', schema: { type: 'string', enum: ['MARATHON', 'ROAD_RUN', 'TRAIL', 'RELAY'] } },
                    { name: 'county', in: 'query', schema: { type: 'string' } },
                    { name: 'source', in: 'query', schema: { type: 'string', enum: ['MANUAL', 'MANUAL_CRAWL', 'SCHEDULED_CRAWL'] } },
                    { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
                    { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 8, maximum: 50 } }
                ],
                responses: {
                    200: {
                        description: '成功；meta.statusCounts 為套用同一組篩選（不含 status）後的各狀態筆數',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: { type: 'array', items: { $ref: '#/components/schemas/AdminEventRow' } },
                                        meta: {
                                            type: 'object',
                                            properties: {
                                                page: { type: 'integer', example: 1 },
                                                pageSize: { type: 'integer', example: 8 },
                                                total: { type: 'integer', example: 62 },
                                                totalPages: { type: 'integer', example: 8 },
                                                statusCounts: {
                                                    type: 'object',
                                                    example: { ALL: 62, PENDING: 7, PUBLISHED: 48, REJECTED: 4, CLOSED: 3 }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('篩選值不合法（VALIDATION_ERROR）', {
                        invalidStatus: ['VALIDATION_ERROR', '賽事狀態篩選值無效']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）')
                }
            },
            post: {
                tags: ['Admin Events'],
                summary: '手動新增賽事（送出即發布，來源 MANUAL）',
                security: [{ bearerAuth: [] }],
                requestBody: jsonBody({ $ref: '#/components/schemas/AdminEventInput' }),
                responses: {
                    201: okResponse('新增成功', { $ref: '#/components/schemas/AdminEventDetail' }),
                    400: errorResponse('欄位驗證失敗，message 指出第一個錯誤欄位（VALIDATION_ERROR）', {
                        missingName: ['VALIDATION_ERROR', '請輸入活動名稱'],
                        invalidUrl: ['VALIDATION_ERROR', '請輸入以 https:// 開頭的有效網址'],
                        dateOrder: ['VALIDATION_ERROR', '報名截止日期不可晚於活動日期']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）')
                }
            }
        },
        '/admin/events/{id}': {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' }, example: 201 }],
            get: {
                tags: ['Admin Events'],
                summary: '後台賽事單筆（含狀態、來源）',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('成功', { $ref: '#/components/schemas/AdminEventDetail' }),
                    400: errorResponse('賽事編號格式錯誤（VALIDATION_ERROR）'),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    404: errorResponse('找不到此賽事或已取消（NOT_FOUND）')
                }
            },
            put: {
                tags: ['Admin Events'],
                summary: '編輯賽事內容（整筆送出，不改變狀態；僅待審核 / 已發布可編輯）',
                security: [{ bearerAuth: [] }],
                requestBody: jsonBody({ $ref: '#/components/schemas/AdminEventInput' }),
                responses: {
                    200: okResponse('更新成功', { $ref: '#/components/schemas/AdminEventDetail' }),
                    400: errorResponse('欄位驗證失敗（VALIDATION_ERROR）'),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    404: errorResponse('找不到此賽事或已取消（NOT_FOUND）'),
                    409: errorResponse('此狀態的賽事無法編輯', {
                        notEditable: ['EVENT_NOT_EDITABLE', '此狀態的賽事無法編輯']
                    })
                }
            },
            delete: {
                tags: ['Admin Events'],
                summary: '刪除賽事：改為 CANCELLED 並保留資料，之後後台與前台皆查不到',
                security: [{ bearerAuth: [] }],
                responses: {
                    200: okResponse('刪除成功', { type: 'object', nullable: true, example: null }),
                    400: errorResponse('賽事編號格式錯誤（VALIDATION_ERROR）'),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    404: errorResponse('找不到此賽事或已取消（NOT_FOUND）')
                }
            }
        },
        '/admin/events/{id}/status': {
            patch: {
                tags: ['Admin Events'],
                summary: '變更賽事狀態：PENDING→PUBLISHED（通過並發布）、PENDING→REJECTED（棄用）、PUBLISHED→CLOSED（下架）',
                security: [{ bearerAuth: [] }],
                parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' }, example: 201 }],
                requestBody: jsonBody({
                    type: 'object',
                    required: ['status'],
                    properties: { status: { type: 'string', enum: ['PUBLISHED', 'REJECTED', 'CLOSED'] } }
                }),
                responses: {
                    200: okResponse('變更成功', {
                        type: 'object',
                        properties: {
                            id: { type: 'integer', example: 201 },
                            status: { type: 'string', example: 'PUBLISHED' },
                            publishedAt: { type: 'string', format: 'date-time', nullable: true }
                        }
                    }),
                    400: errorResponse('目標狀態不合法（VALIDATION_ERROR）', {
                        invalidStatus: ['VALIDATION_ERROR', '請提供有效的賽事狀態']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    404: errorResponse('找不到此賽事或已取消（NOT_FOUND）'),
                    409: errorResponse('目前狀態不允許此操作（含已被其他管理員搶先變更）', {
                        invalidTransition: ['INVALID_STATUS_TRANSITION', '目前狀態不允許此操作']
                    })
                }
            }
        },
        '/admin/uploads/event-cover': {
            post: {
                tags: ['Admin Uploads'],
                summary: '取得封面圖 S3 預簽名上傳網址；前端直接 PUT 檔案，再把 fileUrl 填進 coverUrl',
                security: [{ bearerAuth: [] }],
                requestBody: jsonBody({
                    type: 'object',
                    required: ['fileName', 'contentType', 'fileSize'],
                    properties: {
                        fileName: { type: 'string', example: 'cover.jpg' },
                        contentType: { type: 'string', enum: ['image/jpeg', 'image/png'] },
                        fileSize: { type: 'integer', example: 204800, description: 'bytes，上限 5MB' }
                    }
                }),
                responses: {
                    201: okResponse('成功；uploadUrl 300 秒後失效，上傳時 Content-Type 與檔案大小須與送出的一致', {
                        type: 'object',
                        properties: {
                            uploadUrl: { type: 'string', example: 'https://pacer-covers.s3.ap-northeast-1.amazonaws.com/covers/2026/12/uuid.jpg?X-Amz-Signature=...' },
                            fileUrl: { type: 'string', example: 'https://pacer-covers.s3.ap-northeast-1.amazonaws.com/covers/2026/12/uuid.jpg' },
                            expiresIn: { type: 'integer', example: 300 }
                        }
                    }),
                    400: errorResponse('檔案不符規定（VALIDATION_ERROR）', {
                        invalidType: ['VALIDATION_ERROR', '僅支援 JPG 或 PNG 圖片'],
                        tooLarge: ['VALIDATION_ERROR', '圖片大小不可超過 5MB']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    500: errorResponse('S3 尚未設定（INTERNAL_ERROR）')
                }
            }
        },

        // ===== 後台賽事爬蟲 =====
        // POST /admin/crawl-jobs：管理員手動觸發賽事爬蟲
        '/admin/crawl-jobs': {
            post: {
                tags: ['Admin Crawl'],
                summary: '手動觸發賽事爬蟲並匯入 events table（僅管理者）',
                description: '需攜帶有效的 ADMIN 角色 JWT。執行爬蟲抓取賽事並將封面圖存至 S3，新匯入賽事狀態一律為未審核 (PENDING)。',
                security: [{ bearerAuth: [] }],
                requestBody: {
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                properties: {
                                    maxItems: {
                                        type: 'integer',
                                        default: 10,
                                        minimum: 1,
                                        maximum: 50,
                                        description: '本次最多抓取並解析的詳細賽事筆數'
                                    }
                                }
                            }
                        }
                    }
                },
                responses: {
                    201: okResponse('爬蟲執行完成並匯入資料', {
                        type: 'object',
                        properties: {
                            jobId: { type: 'string', nullable: true, example: '1' },
                            status: { type: 'string', enum: ['RUNNING', 'SUCCESS', 'NO_NEW', 'FAILED'], example: 'SUCCESS' },
                            summary: {
                                type: 'object',
                                properties: {
                                    fetchedCount: { type: 'integer', example: 10 },
                                    submittedCount: { type: 'integer', example: 8 },
                                    skippedCount: { type: 'integer', example: 2 }
                                }
                            },
                            insertedEvents: { type: 'array', items: { type: 'object' } },
                            skippedEvents: { type: 'array', items: { type: 'object' } }
                        }
                    }),
                    400: errorResponse('請求參數格式錯誤', {
                        validationError: ['VALIDATION_ERROR', 'maxItems 必須為正整數']
                    }),
                    401: errorResponse('未提供或無效的 JWT 認證權杖', {
                        unauthorized: ['UNAUTHORIZED', '未提供認證權杖，請先登入'],
                        invalidToken: ['INVALID_TOKEN', '無效或已過期的認證權杖'],
                        tokenRevoked: ['TOKEN_REVOKED', '認證權杖已失效，請重新登入']
                    }),
                    403: errorResponse('無權限（非 ADMIN 角色）', {
                        forbidden: ['FORBIDDEN', '權限不足，只有 admin 才可以執行此操作']
                    }),
                    409: errorResponse('已有爬蟲任務正在執行中', {
                        alreadyRunning: ['CRAWL_JOB_ALREADY_RUNNING', '已有爬蟲任務正在執行中，請稍後再試']
                    })
                }
            }
        },

        // ===== 後台會員管理（A25–A27）=====
        '/admin/users': {
            get: {
                tags: ['Admin Users'],
                summary: '後台會員列表，依建立時間新到舊',
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: 'keyword', in: 'query', schema: { type: 'string' }, description: '搜尋暱稱或 Email' },
                    { name: 'role', in: 'query', schema: { type: 'string', enum: ['USER', 'ADMIN'] }, description: '不帶 = 全部' },
                    { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
                    { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 8, maximum: 50 } }
                ],
                responses: {
                    200: {
                        description: '成功；meta.roleCounts 只套用 keyword（不含 role 篩選）後的各角色筆數',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: {
                                            type: 'array',
                                            items: {
                                                type: 'object',
                                                properties: {
                                                    id: { type: 'integer', example: 1 },
                                                    nickname: { type: 'string', example: '林管理' },
                                                    email: { type: 'string', example: 'admin@pacer.tw' },
                                                    role: { type: 'string', enum: ['USER', 'ADMIN'] },
                                                    authProvider: { type: 'string', enum: ['PASSWORD', 'GOOGLE'] },
                                                    createdAt: { type: 'string', format: 'date-time' },
                                                    isSelf: { type: 'boolean', example: true }
                                                }
                                            }
                                        },
                                        meta: {
                                            type: 'object',
                                            properties: {
                                                page: { type: 'integer', example: 1 },
                                                pageSize: { type: 'integer', example: 8 },
                                                total: { type: 'integer', example: 1284 },
                                                totalPages: { type: 'integer', example: 161 },
                                                roleCounts: {
                                                    type: 'object',
                                                    properties: {
                                                        ALL: { type: 'integer' },
                                                        USER: { type: 'integer' },
                                                        ADMIN: { type: 'integer' }
                                                    },
                                                    example: { ALL: 1284, USER: 1281, ADMIN: 3 }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: errorResponse('角色篩選值不合法（VALIDATION_ERROR）', {
                        invalidRole: ['VALIDATION_ERROR', '角色值無效']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）')
                }
            }
        },
        '/admin/users/{id}/role': {
            patch: {
                tags: ['Admin Users'],
                summary: '變更會員角色（USER ↔ ADMIN）；不可改自己、至少保留 1 位管理員',
                security: [{ bearerAuth: [] }],
                parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' }, example: 1 }],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['role'],
                                properties: { role: { type: 'string', enum: ['USER', 'ADMIN'] } }
                            }
                        }
                    }
                },
                responses: {
                    200: okResponse('變更成功（角色沒變時也回 200）', {
                        type: 'object',
                        properties: {
                            id: { type: 'integer', example: 1024 },
                            role: { type: 'string', enum: ['USER', 'ADMIN'], example: 'ADMIN' }
                        }
                    }),
                    400: errorResponse('會員編號或角色值不合法（VALIDATION_ERROR）', {
                        invalidId: ['VALIDATION_ERROR', '會員編號格式錯誤'],
                        invalidRole: ['VALIDATION_ERROR', '角色值無效']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員或修改自己', {
                        forbidden: ['FORBIDDEN', '權限不足，只有 admin 才可以執行此操作'],
                        cannotModifySelf: ['CANNOT_MODIFY_SELF', '不能修改自己的角色']
                    }),
                    404: errorResponse('找不到此會員（NOT_FOUND）'),
                    409: errorResponse('會造成沒有管理員', {
                        lastAdmin: ['LAST_ADMIN', '至少需保留 1 位管理員']
                    })
                }
            }
        },
        '/admin/users/{id}/temp-password': {
            post: {
                tags: ['Admin Users'],
                summary: '為會員產生臨時密碼（重設密碼）；會員下次登入需立即改密碼',
                security: [{ bearerAuth: [] }],
                parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' }, example: 1 }],
                responses: {
                    201: okResponse('產生成功；臨時密碼只會出現這一次', {
                        type: 'object',
                        properties: {
                            userId: { type: 'integer', example: 1 },
                            nickname: { type: 'string', example: '阿明愛慢跑' },
                            tempPassword: { type: 'string', example: 'Pcr-7K2q-9Xm' }
                        }
                    }),
                    400: errorResponse('會員編號格式錯誤或 Google 會員沒有密碼', {
                        invalidId: ['VALIDATION_ERROR', '會員編號格式錯誤'],
                        noPassword: ['NO_PASSWORD_ACCOUNT', 'Google 會員沒有密碼，無法產生臨時密碼']
                    }),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    404: errorResponse('找不到此會員（NOT_FOUND）')
                }
            }
        },

        // ===== 前台路線推薦 =====
        '/routes/recommendations': {
            get: {
                tags: ['Routes'],
                summary: '取得推薦跑步路線清單',
                description: '依據縣市行政區（county）或 GPS 經緯度（lat 與 lng，搜尋半徑 30 公里內）推薦跑步路線，支援距離容差篩選與記憶體快取。',
                parameters: [
                    {
                        name: 'county',
                        in: 'query',
                        required: false,
                        schema: { type: 'string', example: '臺北市' },
                        description: '縣市名稱（未提供 lat 與 lng 時必填；會自動將「台」正規化為「臺」並採完全比對）'
                    },
                    {
                        name: 'district',
                        in: 'query',
                        required: false,
                        schema: { type: 'string', example: '文山區' },
                        description: '行政區名稱（同行政區路線將優先排序）'
                    },
                    {
                        name: 'lat',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: -90, maximum: 90, example: 25.0478 },
                        description: '使用者目前位置緯度（須與 lng 成對提供，僅篩選起點 30 公里內之路線）'
                    },
                    {
                        name: 'lng',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: -180, maximum: 180, example: 121.517 },
                        description: '使用者目前位置經度（須與 lat 成對提供，僅篩選起點 30 公里內之路線）'
                    },
                    {
                        name: 'targetDistance',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: 0, exclusiveMinimum: true, example: 5.0 },
                        description: '目標跑步距離（公里，須為大於 0 之十進位數字；未提供時不依距離篩選）'
                    },
                    {
                        name: 'toleranceKm',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: 0, default: 2.0, example: 2.0 },
                        description: '距離容差範圍（公里，須為大於等於 0 之十進位數字；搭配 targetDistance 使用，範圍內無符合路線時回傳空陣列）'
                    },
                    {
                        name: 'limit',
                        in: 'query',
                        required: false,
                        schema: { type: 'integer', minimum: 1, maximum: 20, default: 4, example: 4 },
                        description: '最多回傳筆數（1～20 之正整數，超過 20 回傳 400）'
                    }
                ],
                responses: {
                    200: okResponse('成功取得推薦路線清單', {
                        type: 'object',
                        properties: {
                            origin: {
                                type: 'object',
                                description: '查詢起點條件。未提供的欄位固定回傳 null。',
                                properties: {
                                    county: { type: 'string', nullable: true, example: '臺北市', description: '正規化後的縣市名稱（未提供時為 null）' },
                                    district: { type: 'string', nullable: true, example: '文山區', description: '正規化後的行政區名稱（未提供時為 null）' },
                                    lat: { type: 'number', nullable: true, example: null, description: '查詢緯度（未提供經緯度查詢時為 null）' },
                                    lng: { type: 'number', nullable: true, example: null, description: '查詢經度（未提供經緯度查詢時為 null）' }
                                }
                            },
                            cached: { type: 'boolean', example: false },
                            routes: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        id: { type: 'string', example: 'biji_B0500874_B580_423B_B6AF_FAB1A82F3213' },
                                        name: { type: 'string', example: '【選手路線】公館景美河濱' },
                                        distanceKm: { type: 'number', example: 5.01 },
                                        county: { type: 'string', example: '臺北市' },
                                        district: { type: 'string', example: '文山區' },
                                        surface: { type: 'array', items: { type: 'string' } },
                                        start: {
                                            type: 'object',
                                            properties: {
                                                name: { type: 'string', example: '【選手路線】公館景美河濱 起點' },
                                                note: { type: 'string', example: '' },
                                                lat: { type: 'number', nullable: true, example: 25.004459274932742 },
                                                lng: { type: 'number', nullable: true, example: 121.53491537086666 }
                                            }
                                        },
                                        end: {
                                            type: 'object',
                                            properties: {
                                                name: { type: 'string', example: '【選手路線】公館景美河濱 終點' },
                                                note: { type: 'string', example: '' },
                                                lat: { type: 'number', nullable: true, example: 25.010363906621933 },
                                                lng: { type: 'number', nullable: true, example: 121.53002738021314 }
                                            }
                                        },
                                        loop: { type: 'boolean', example: false },
                                        path: {
                                            type: 'array',
                                            description: '路線軌跡座標陣列，每個節點為 [lat, lng]',
                                            items: {
                                                type: 'array',
                                                minItems: 2,
                                                maxItems: 2,
                                                items: { type: 'number' }
                                            },
                                            example: [[25.004459, 121.534915], [25.010364, 121.530027]]
                                        },
                                        description: { type: 'string' },
                                        coverUrl: {
                                            type: 'string',
                                            example: '/images/cover-meadow.jpg',
                                            description: '前端靜態封面圖相對路徑'
                                        },
                                        source: {
                                            type: 'object',
                                            properties: {
                                                name: { type: 'string', example: '運動筆記跑步路線專區' },
                                                url: { type: 'string', example: 'https://running.biji.co/index.php?q=route' }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }),
                    400: errorResponse('查詢參數驗證失敗', {
                        validationError: ['VALIDATION_ERROR', '請提供縣市（county）或提供經緯度座標（lat 與 lng）']
                    }),
                    429: errorResponse('查詢過於頻繁（每分鐘最多 60 次）', {
                        rateLimited: ['RATE_LIMITED', '查詢過於頻繁，每分鐘最多 60 次']
                    })
                }
            }
        }
    },
    components: {
        securitySchemes: {
            // 右上角 Authorize 只需貼上 token 本身，不用加 Bearer 前綴
            bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
        },
        schemas: {
            User: {
                type: 'object',
                properties: {
                    id: { type: 'integer', example: 1 },
                    nickname: { type: 'string', example: '測試管理員' },
                    email: { type: 'string', example: 'admin-dev@pacer.com' },
                    role: { type: 'string', enum: ['USER', 'ADMIN'] },
                    authProvider: { type: 'string', enum: ['PASSWORD', 'GOOGLE'] },
                    google: {
                        type: 'object',
                        properties: {
                            linked: { type: 'boolean' },
                            email: { type: 'string', nullable: true },
                            needsReauth: { type: 'boolean' }
                        }
                    },
                    mustChangePassword: { type: 'boolean' },
                    createdAt: { type: 'string', format: 'date-time' }
                }
            },
            AdminEventInput: {
                type: 'object',
                required: ['name', 'category', 'county', 'district', 'venue', 'organizer', 'eventDate', 'registrationEnd', 'registrationUrl', 'distanceKm'],
                properties: {
                    name: { type: 'string', maxLength: 150, example: '2027 花蓮太平洋路跑' },
                    category: { type: 'string', enum: ['MARATHON', 'ROAD_RUN', 'TRAIL', 'RELAY'] },
                    county: { type: 'string', maxLength: 30, example: '花蓮縣' },
                    district: { type: 'string', maxLength: 30, example: '花蓮市' },
                    venue: { type: 'string', maxLength: 150, example: '花蓮港' },
                    organizer: { type: 'string', maxLength: 150, example: '花蓮縣政府' },
                    eventDate: { type: 'string', format: 'date', example: '2027-03-01' },
                    registrationStart: { type: 'string', format: 'date', nullable: true, description: '須 ≤ 報名截止' },
                    registrationEnd: { type: 'string', format: 'date', example: '2027-01-31', description: '須 ≤ 活動日期' },
                    registrationUrl: { type: 'string', maxLength: 500, example: 'https://hualien-run.tw', description: '須以 https:// 開頭' },
                    description: { type: 'string', nullable: true },
                    coverUrl: { type: 'string', nullable: true, maxLength: 500, description: 'A23 回傳的 fileUrl；須以 https:// 或 /images/ 開頭，未填使用預設圖' },
                    divisionName: { type: 'string', nullable: true, maxLength: 100, example: '挑戰組' },
                    distanceKm: { type: 'number', exclusiveMinimum: true, minimum: 0, example: 10 },
                    feeNtd: { type: 'integer', nullable: true, minimum: 0, example: 800 },
                    startTime: { type: 'string', nullable: true, example: '06:30', description: 'HH:mm' }
                }
            },
            AdminEventRow: {
                type: 'object',
                properties: {
                    id: { type: 'integer', example: 201 },
                    name: { type: 'string', example: '2026 宜蘭冬山河路跑' },
                    category: { type: 'string', example: 'ROAD_RUN' },
                    eventDate: { type: 'string', format: 'date' },
                    county: { type: 'string', example: '宜蘭縣' },
                    source: { type: 'string', example: 'MANUAL_CRAWL' },
                    status: { type: 'string', example: 'PENDING' },
                    updatedAt: { type: 'string', format: 'date-time' },
                    coverUrl: { type: 'string' }
                }
            },
            AdminEventDetail: {
                allOf: [
                    { $ref: '#/components/schemas/AdminEventInput' },
                    {
                        type: 'object',
                        properties: {
                            id: { type: 'integer', example: 201 },
                            status: { type: 'string', enum: ['PENDING', 'PUBLISHED', 'REJECTED', 'CLOSED'] },
                            source: { type: 'string', enum: ['MANUAL', 'MANUAL_CRAWL', 'SCHEDULED_CRAWL'] },
                            sourceName: { type: 'string', nullable: true, example: '運動筆記' },
                            sourceUrl: { type: 'string', nullable: true },
                            submittedAt: { type: 'string', format: 'date-time', nullable: true },
                            publishedAt: { type: 'string', format: 'date-time', nullable: true },
                            updatedAt: { type: 'string', format: 'date-time' },
                            updatedBy: { type: 'string', nullable: true, example: '林管理' }
                        }
                    }
                ]
            },
            EventSummary: {
                type: 'object',
                properties: {
                    id: { type: 'integer', example: 128 },
                    name: { type: 'string', example: '日月潭環湖半程馬拉松' },
                    category: { type: 'string', enum: ['MARATHON', 'ROAD_RUN', 'TRAIL', 'RELAY'] },
                    county: { type: 'string', example: '南投縣' },
                    district: { type: 'string', nullable: true, example: '魚池鄉' },
                    eventDate: { type: 'string', format: 'date', example: '2026-11-16' },
                    registrationEnd: { type: 'string', format: 'date', example: '2026-10-31' },
                    distanceKm: { type: 'number', example: 21.1, description: '賽事維持單一組別' },
                    badge: { type: 'string', enum: ['OPEN', 'CLOSING_SOON'], description: '報名截止前 7 天內（含截止當天，台灣時區）為 CLOSING_SOON' },
                    coverUrl: { type: 'string', example: '/images/cover-meadow.jpg' }
                }
            },
            EventDetail: {
                type: 'object',
                properties: {
                    id: { type: 'integer', example: 128 },
                    name: { type: 'string', example: '日月潭環湖半程馬拉松' },
                    category: { type: 'string', enum: ['MARATHON', 'ROAD_RUN', 'TRAIL', 'RELAY'] },
                    county: { type: 'string', example: '南投縣' },
                    district: { type: 'string', nullable: true, example: '魚池鄉' },
                    venue: { type: 'string', example: '向山遊客中心廣場' },
                    organizer: { type: 'string', example: '南投縣政府' },
                    eventDate: { type: 'string', format: 'date', example: '2026-11-16' },
                    registrationStart: { type: 'string', format: 'date', nullable: true },
                    registrationEnd: { type: 'string', format: 'date', example: '2026-10-31' },
                    daysUntilDeadline: { type: 'integer', example: 14, description: '距報名截止天數（台灣時區），截止當天為 0' },
                    badge: { type: 'string', enum: ['OPEN', 'CLOSING_SOON'] },
                    registrationUrl: { type: 'string', example: 'https://www.sunmoonlake-marathon.tw/signup' },
                    description: { type: 'string', nullable: true },
                    coverUrl: { type: 'string' },
                    divisionName: { type: 'string', nullable: true, example: '半程馬拉松' },
                    distanceKm: { type: 'number', example: 21.1 },
                    feeNtd: { type: 'integer', nullable: true, example: 1200 },
                    startTime: { type: 'string', nullable: true, example: '06:00', description: 'HH:mm' }
                }
            },
            HealthAnalysis: {
                type: 'object',
                properties: {
                    range: { type: 'string', enum: ['4W', '8W', '12W', '6M', '1Y'], example: '8W' },
                    syncedAt: { type: 'string', format: 'date-time', example: '2026-06-10T04:00:00.000Z' },
                    headline: { type: 'string', example: '近 8 週週跑量成長 18%，狀態穩定提升' },
                    summary: {
                        type: 'object',
                        properties: {
                            runnerType: { type: 'string', example: '規律慢跑者' },
                            todaySuggestion: { type: 'string', example: '輕鬆跑 6 km' },
                            dataQuality: {
                                type: 'object',
                                properties: {
                                    days: { type: 'integer', example: 10 },
                                    validTrainings: { type: 'integer', example: 4 },
                                    note: { type: 'string', example: '已套用步頻與運動強度篩選' }
                                }
                            }
                        }
                    },
                    today: {
                        type: 'object',
                        properties: {
                            steps: { type: 'integer', example: 8420 },
                            distanceKm: { type: 'number', example: 6.5 },
                            caloriesKcal: { type: 'integer', example: 481 },
                            activeMinutes: { type: 'integer', example: 45 }
                        }
                    },
                    weeklyMileage: {
                        type: 'object',
                        description: '依 Google Fit 每日總移動距離（含跑步與日常步行）按週加總',
                        properties: {
                            growthPercent: { type: 'integer', example: 18 },
                            weeks: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        week: { type: 'integer', example: 1 },
                                        km: { type: 'number', example: 22.5 },
                                        type: { type: 'string', enum: ['NORMAL', 'DELOAD', 'CURRENT'] }
                                    }
                                }
                            }
                        }
                    },
                    achievements: {
                        type: 'object',
                        properties: {
                            unlocked: { type: 'integer', example: 3 },
                            total: { type: 'integer', example: 5 },
                            items: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        key: { type: 'string', enum: ['MAX_DAILY_STEPS', 'STREAK_DAYS', 'TOTAL_DISTANCE', 'TRAINING_CONSISTENCY', 'WEEKLY_PROGRESSION'] },
                                        title: { type: 'string', example: '單日最高步數' },
                                        value: { type: 'string', example: '12,000 步' },
                                        unlocked: { type: 'boolean', example: true }
                                    }
                                }
                            }
                        }
                    },
                    trainings: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string', example: '河濱晨跑' },
                                startedAt: { type: 'string', format: 'date-time' },
                                distanceKm: { type: 'number', example: 6.25 },
                                durationMin: { type: 'integer', example: 35 },
                                paceSecPerKm: { type: 'integer', nullable: true, example: 336 },
                                avgHeartRate: { type: 'integer', nullable: true, example: 152 },
                                caloriesKcal: { type: 'integer', example: 410 },
                                quality: { type: 'string', enum: ['VALID'], example: 'VALID' }
                            }
                        }
                    }
                }
            },
            RaceRecommendation: {
                type: 'object',
                properties: {
                    distanceBuckets: {
                        type: 'array',
                        items: { type: 'string', enum: ['LE_5K', 'K6_10', 'K11_21', 'K22_42', 'ULTRA'] },
                        example: ['K6_10', 'K11_21']
                    },
                    basis: {
                        type: 'object',
                        properties: {
                            weeks: { type: 'integer', example: 8 },
                            avgWeeklyKm: { type: 'number', example: 22.5 },
                            longestRunKm: { type: 'number', example: 12.3 }
                        }
                    },
                    message: { type: 'string', example: '近 8 週平均週跑量 22.5 km、最長單次 12.3 km，建議 10K～半馬' }
                }
            },
            ErrorBody: {
                type: 'object',
                properties: {
                    success: { type: 'boolean', example: false },
                    message: { type: 'string', example: '暱稱需為 2～20 字' },
                    code: { type: 'string', example: 'VALIDATION_ERROR' }
                }
            }
        }
    }
}
