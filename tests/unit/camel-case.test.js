const assert = require('node:assert/strict')
const { test } = require('node:test')
const { toCamelCase, camelizeKeys } = require('../../src/utils/camel-case')
const { success, paginated } = require('../../src/utils/response')

// 模擬 express 的 res，只記錄狀態碼與 body
function mockRes() {
    return {
        status(code) { this.statusCode = code; return this },
        json(body) { this.body = body; return this }
    }
}

test('toCamelCase：snake_case / kebab-case 轉 camelCase，已是 camelCase 不變', () => {
    assert.equal(toCamelCase('created_at'), 'createdAt')
    assert.equal(toCamelCase('has_oauth'), 'hasOauth')
    assert.equal(toCamelCase('PASSWORD_HASH'), 'passwordHash')
    assert.equal(toCamelCase('token-version'), 'tokenVersion')
    assert.equal(toCamelCase('_private_'), 'private')
    assert.equal(toCamelCase('mustChangePassword'), 'mustChangePassword')
    assert.equal(toCamelCase('id'), 'id')
})

test('camelizeKeys：遞迴轉換巢狀物件與陣列，保留 Date 與基本型別', () => {
    const date = new Date('2026-11-26T08:00:00.000Z')
    const input = { user_id: 1, created_at: date, google: { needs_reauth: true }, events: [{ start_date: 'x' }], note: null }
    assert.deepEqual(camelizeKeys(input), {
        userId: 1,
        createdAt: date,
        google: { needsReauth: true },
        events: [{ startDate: 'x' }],
        note: null
    })
    assert.equal(camelizeKeys(input).createdAt, date)
    // 不修改原資料
    assert.ok('user_id' in input)
    assert.equal(camelizeKeys(null), null)
    assert.equal(camelizeKeys('a_b'), 'a_b')
})

test('success / paginated 回傳的 data 欄位一律為 camelCase', () => {
    assert.deepEqual(success(mockRes(), { auth_provider: 'PASSWORD' }).body, { success: true, data: { authProvider: 'PASSWORD' } })
    assert.deepEqual(paginated(mockRes(), [{ event_name: 'A' }], { page: 1, pageSize: 6, total: 1 }).body.data, [{ eventName: 'A' }])
})
