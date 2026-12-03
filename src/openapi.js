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
        '/auth/google': {
            post: {
                summary: 'Log in or register with Google OAuth',
                description: '以 Google OAuth authorization code 交換並驗證使用者資料。既有相同 Email 帳號不會自動綁定，需先登入後呼叫綁定 API。',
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
                                                user: {
                                                    type: 'object',
                                                    required: ['nickname', 'email', 'role', 'hasOauth'],
                                                    properties: {
                                                        nickname: { type: 'string', example: 'Runner' },
                                                        email: { type: 'string', format: 'email', example: 'runner@example.com' },
                                                        role: { type: 'string', enum: ['USER', 'ADMIN'], example: 'USER' },
                                                        hasOauth: { type: 'boolean', example: true }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: { description: 'Missing authorization code or redirect URI' },
                    401: { description: 'Google authorization failed or Google email is not verified' },
                    409: { description: 'Email is already registered and requires explicit account binding' },
                    503: { description: 'Google OAuth credentials are not configured' }
                }
            }
        },
        '/auth/google/bind': {
            post: {
                summary: 'Bind Google to the authenticated user account',
                description: '需攜帶有效 JWT。綁定過程不會變更既有密碼登入方式。',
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
                                                user: {
                                                    type: 'object',
                                                    required: ['nickname', 'email', 'role', 'hasOauth'],
                                                    properties: {
                                                        nickname: { type: 'string', example: 'Runner' },
                                                        email: { type: 'string', format: 'email', example: 'runner@example.com' },
                                                        role: { type: 'string', enum: ['USER', 'ADMIN'], example: 'USER' },
                                                        hasOauth: { type: 'boolean', example: true }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    400: { description: 'Missing authorization code or redirect URI' },
                    401: { description: 'Missing or invalid JWT, or Google authorization failed' },
                    409: { description: 'Google identity is already linked to another account' }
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
        }
    }
}
