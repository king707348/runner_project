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
                { value: { success: false, error: { code, message } } }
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
                    400: errorResponse('Missing required fields, invalid registration data, or Gmail address', {
                        validationError: ['VALIDATION_ERROR', 'email、nickname、password 為必填'],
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
                    200: okResponse('成功', {
                        type: 'object',
                        properties: { id: { type: 'integer', example: 1 }, nickname: { type: 'string', example: '新暱稱' } }
                    }),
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
                    200: okResponse('成功（同時以 Set-Cookie 覆寫前端的 pacer_token）', {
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

        // ===== 後台賽事爬蟲 =====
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
                    400: errorResponse('Google 會員沒有密碼（NO_PASSWORD_ACCOUNT）'),
                    401: errorResponse('未登入（UNAUTHORIZED）'),
                    403: errorResponse('非管理員（FORBIDDEN）'),
                    404: errorResponse('找不到此會員（NOT_FOUND）')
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
            ErrorBody: {
                type: 'object',
                properties: {
                    success: { type: 'boolean', example: false },
                    error: {
                        type: 'object',
                        properties: {
                            code: { type: 'string', example: 'VALIDATION_ERROR' },
                            message: { type: 'string', example: '暱稱需為 2～20 字' }
                        }
                    }
                }
            }
        }
    }
}
