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
 */
function errorResponse(description) {
    return {
        description,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } }
    }
}

module.exports = {
    openapi: '3.0.3',
    info: {
        title: 'Runner Project API',
        version: '1.0.0'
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

        // ===== 目前登入者（A07–A10）=====
        '/api/v1/me': {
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
                    400: errorResponse('暱稱長度不符（VALIDATION_ERROR，fields.nickname）'),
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
        '/api/v1/me/password': {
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

        // ===== 後台會員管理（A25–A27）=====
        '/api/v1/admin/users/{id}/temp-password': {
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
                            message: { type: 'string', example: '欄位格式錯誤' },
                            fields: {
                                type: 'object',
                                additionalProperties: { type: 'string' },
                                example: { nickname: '暱稱需為 2～20 字' }
                            }
                        }
                    }
                }
            }
        }
    }
}
