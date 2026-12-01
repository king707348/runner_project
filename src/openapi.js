/**
 * OpenAPI 3.0 規格定義，提供 Swagger UI（/api-docs）與 /api-docs.json 使用。
 * 新增 API 路由時，請同步在 paths 中補上對應說明。
 */
module.exports = {
    openapi: '3.0.3',
    info: {
        title: 'Runner Project API',
        version: '1.0.0'
    },
    components: {
        securitySchemes: {
            bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'JWT'
            }
        }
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
                                    nickname: { type: 'string', example: 'Runner' },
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
                                        data: {
                                            type: 'object',
                                            properties: {
                                                id: { type: 'string', example: '1' },
                                                email: { type: 'string', example: 'runner@example.com' },
                                                nickname: { type: 'string', example: 'Runner' }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: {
                        description: 'Missing required fields, invalid registration data, or Gmail address',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: 'email、nickname、password 為必填' },
                                        code: {
                                            type: 'string',
                                            enum: ['VALIDATION_ERROR', 'GOOGLE_ACCOUNT', 'INVALID_PASSWORD'],
                                            example: 'VALIDATION_ERROR'
                                        }
                                    }
                                },
                                examples: {
                                    googleAccount: {
                                        value: {
                                            success: false,
                                            message: '此為 Gmail 帳號，請使用 Google 登入',
                                            code: 'GOOGLE_ACCOUNT'
                                        }
                                    },
                                    invalidPassword: {
                                        value: {
                                            success: false,
                                            message: '密碼需為 8～72 字，且至少包含一個英文字母與一個數字',
                                            code: 'INVALID_PASSWORD'
                                        }
                                    }
                                }
                            }
                        }
                    },
                    409: {
                        description: 'Email is already registered',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '此 Email 已被註冊' },
                                        code: { type: 'string', example: 'EMAIL_EXISTS' }
                                    }
                                }
                            }
                        }
                    },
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
                                                user: {
                                                    type: 'object',
                                                    required: ['nickname', 'email', 'role', 'hasOauth', 'mustChangePassword', 'createdAt'],
                                                    properties: {
                                                        nickname: { type: 'string', example: 'Runner' },
                                                        email: { type: 'string', format: 'email', example: 'runner@example.com' },
                                                        role: { type: 'string', enum: ['USER', 'ADMIN'], example: 'USER' },
                                                        hasOauth: { type: 'boolean', example: false },
                                                        mustChangePassword: { type: 'boolean', example: false },
                                                        createdAt: { type: 'string', format: 'date-time', example: '2026-11-26T08:00:00.000Z' }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: {
                        description: 'Email or password is missing'
                    },
                    401: {
                        description: 'Invalid credentials or Google OAuth account',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '帳號或密碼錯誤' },
                                        code: {
                                            type: 'string',
                                            enum: ['INVALID_CREDENTIALS', 'GOOGLE_ACCOUNT'],
                                            example: 'INVALID_CREDENTIALS'
                                        }
                                    }
                                },
                                examples: {
                                    invalidCredentials: {
                                        value: {
                                            success: false,
                                            message: '帳號或密碼錯誤',
                                            code: 'INVALID_CREDENTIALS'
                                        }
                                    },
                                    googleAccount: {
                                        value: {
                                            success: false,
                                            message: '此為 Gmail 帳號，請使用 Google 登入',
                                            code: 'GOOGLE_ACCOUNT'
                                        }
                                    }
                                }
                            }
                        }
                    },
                    500: {
                        description: 'Internal server error'
                    }
                }
            }
        },
        // POST /admin/crawl-jobs：管理員手動觸發賽事爬蟲
        '/admin/crawl-jobs': {
            post: {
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
                    201: {
                        description: '爬蟲執行完成並匯入資料',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: {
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
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: {
                        description: '請求參數格式錯誤'
                    },
                    401: {
                        description: '未提供或無效的 JWT 認證權杖'
                    },
                    403: {
                        description: '無權限（非 ADMIN 角色）',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '權限不足，只有 admin 才可以執行此操作' },
                                        code: { type: 'string', example: 'FORBIDDEN' }
                                    }
                                }
                            }
                        }
                    },
                    409: {
                        description: '已有爬蟲任務正在執行中',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '已有爬蟲任務正在執行中，請稍後再試' },
                                        code: { type: 'string', example: 'CRAWL_JOB_ALREADY_RUNNING' }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        // GET /api/v1/routes/recommendations：前台路線推薦 API
        '/api/v1/routes/recommendations': {
            get: {
                summary: '取得推薦跑步路線清單',
                description: '依據縣市行政區（county）或 GPS 經緯度（lat 與 lng）即時推薦跑步路線，支援距離容差篩選與記憶體快取。',
                parameters: [
                    {
                        name: 'county',
                        in: 'query',
                        required: false,
                        schema: { type: 'string', example: '臺北市' },
                        description: '縣市名稱（未提供 lat 與 lng 時必填）'
                    },
                    {
                        name: 'district',
                        in: 'query',
                        required: false,
                        schema: { type: 'string', example: '中山區' },
                        description: '行政區名稱（同行政區路線將優先排序）'
                    },
                    {
                        name: 'lat',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: -90, maximum: 90, example: 25.0478 },
                        description: '使用者目前位置緯度（須與 lng 成對提供）'
                    },
                    {
                        name: 'lng',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: -180, maximum: 180, example: 121.517 },
                        description: '使用者目前位置經度（須與 lat 成對提供）'
                    },
                    {
                        name: 'targetDistance',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', exclusiveMinimum: 0, default: 5.0, example: 5.0 },
                        description: '目標跑步距離（公里，須大於 0）'
                    },
                    {
                        name: 'toleranceKm',
                        in: 'query',
                        required: false,
                        schema: { type: 'number', minimum: 0, default: 2.0, example: 2.0 },
                        description: '距離容差範圍（公里，須大於等於 0）'
                    },
                    {
                        name: 'limit',
                        in: 'query',
                        required: false,
                        schema: { type: 'integer', minimum: 1, maximum: 20, default: 4, example: 4 },
                        description: '最多回傳筆數（正整數，上限 20）'
                    }
                ],
                responses: {
                    200: {
                        description: '成功取得推薦路線清單',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: true },
                                        data: {
                                            type: 'object',
                                            properties: {
                                                origin: {
                                                    type: 'object',
                                                    properties: {
                                                        county: { type: 'string', example: '臺北市' },
                                                        district: { type: 'string', example: '中山區' }
                                                    }
                                                },
                                                cached: { type: 'boolean', example: false },
                                                routes: {
                                                    type: 'array',
                                                    items: {
                                                        type: 'object',
                                                        properties: {
                                                            id: { type: 'string', example: 'r_tp_001' },
                                                            name: { type: 'string', example: '大佳河濱—美堤河濱水岸大道' },
                                                            distanceKm: { type: 'number', example: 5.2 },
                                                            county: { type: 'string', example: '臺北市' },
                                                            district: { type: 'string', example: '中山區' },
                                                            surface: { type: 'array', items: { type: 'string' } },
                                                            start: { type: 'object' },
                                                            end: { type: 'object' },
                                                            loop: { type: 'boolean', example: false },
                                                            path: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
                                                            description: { type: 'string' },
                                                            coverUrl: { type: 'string' },
                                                            source: { type: 'object' }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: {
                        description: '查詢參數驗證失敗',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '請提供縣市（county）或提供經緯度座標（lat 與 lng）' },
                                        code: { type: 'string', example: 'VALIDATION_ERROR' }
                                    }
                                }
                            }
                        }
                    },
                    429: {
                        description: '查詢過於頻繁（每分鐘最多 5 次）',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '查詢過於頻繁，每分鐘最多 5 次' },
                                        code: { type: 'string', example: 'RATE_LIMITED' }
                                    }
                                }
                            }
                        }
                    },
                    504: {
                        description: '路線外部來源連線逾時（超過 10 秒）',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    properties: {
                                        success: { type: 'boolean', example: false },
                                        message: { type: 'string', example: '路線外部來源連線逾時 (超過 10 秒)' },
                                        code: { type: 'string', example: 'ROUTE_SOURCE_TIMEOUT' }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
