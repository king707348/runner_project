const assert = require('node:assert/strict')
const { test } = require('node:test')
const v = require('../../src/utils/validators')
const { success, paginated, fail } = require('../../src/utils/response')
const { toContainsPattern } = require('../../src/utils/sql')

// 模擬 express 的 res，只記錄狀態碼與 body
function mockRes() {
    return {
        status(code) { this.statusCode = code; return this },
        json(body) { this.body = body; return this }
    }
}

test('isNonEmptyString', () => {
    assert.equal(v.isNonEmptyString('abc'), true)
    for (const x of ['', '   ', null, undefined, 123]) assert.equal(v.isNonEmptyString(x), false)
})

test('isValidPassword', () => {
    assert.equal(v.isValidPassword('A1234567'), true)
    assert.equal(v.isValidPassword('A'.repeat(71) + '1'), true)
    for (const value of [
        'A123456',
        'A'.repeat(72) + '1',
        '12345678',
        'abcdefgh',
        '',
        null,
        12345678,
    ]) {
        assert.equal(v.isValidPassword(value), false)
    }
})

test('isPositiveInteger', () => {
    assert.equal(v.isPositiveInteger('3'), true)
    for (const x of ['0', '-1', '1.5', 'abc', '', null]) assert.equal(v.isPositiveInteger(x), false)
})

test('isValidDate / isUuid', () => {
    assert.equal(v.isValidDate('2026-11-10'), true)
    assert.equal(v.isValidDate('not-a-date'), false)
    assert.equal(v.isUuid('123e4567-e89b-12d3-a456-426614174000'), true)
    assert.equal(v.isUuid('123'), false)
})

test('parsePagination 預設值、上限與 offset', () => {
    assert.deepEqual(v.parsePagination({}), { page: 1, pageSize: 6, offset: 0 })
    assert.deepEqual(v.parsePagination({ page: '3', pageSize: '10' }), { page: 3, pageSize: 10, offset: 20 })
    assert.equal(v.parsePagination({ pageSize: '999' }).pageSize, 50)
    assert.equal(v.parsePagination({ page: '-2' }).page, 1)
})

test('response.success / paginated / fail 格式', () => {
    assert.deepEqual(success(mockRes(), { id: 1 }).body, { success: true, data: { id: 1 } })

    const res = paginated(mockRes(), [1, 2], { page: 1, pageSize: 6, total: 43 })
    assert.deepEqual(res.body.meta, { page: 1, pageSize: 6, total: 43, totalPages: 8 })

    const err = fail(mockRes(), '錯誤', 404, 'NOT_FOUND')
    assert.equal(err.statusCode, 404)
    assert.deepEqual(err.body, { success: false, message: '錯誤', code: 'NOT_FOUND' })

    // 未給 code 時預設為 ERROR；不再帶 fields
    assert.deepEqual(fail(mockRes(), 'x').body, { success: false, message: 'x' })
})

test('isValidDateOnly：只接受真實存在的 YYYY-MM-DD', () => {
    assert.equal(v.isValidDateOnly('2026-12-27'), true)
    assert.equal(v.isValidDateOnly('2028-02-29'), true)
    // V8 的 Date.parse 會把 2026-02-30 進位成 3/2，必須擋下
    for (const x of ['2026-02-30', '2026/12/27', '2026-12-27T00:00:00Z', '', null]) {
        assert.equal(v.isValidDateOnly(x), false)
    }
})

test('paginated：extraMeta 會合併進 meta，未提供時維持原格式', () => {
    const res = mockRes()
    paginated(res, [], { page: 1, pageSize: 8, total: 9 }, { statusCounts: { ALL: 9 } })
    assert.deepEqual(res.body.meta, { page: 1, pageSize: 8, total: 9, totalPages: 2, statusCounts: { ALL: 9 } })
    paginated(res, [], { page: 1, pageSize: 8, total: 0 })
    assert.deepEqual(res.body.meta, { page: 1, pageSize: 8, total: 0, totalPages: 0 })
})

test('user.mapper 匯出 toIsoString', () => {
    const { toIsoString } = require('../../src/mappers/user.mapper')
    assert.equal(toIsoString(new Date('2026-10-09T03:02:00Z')), '2026-10-09T03:02:00.000Z')
    assert.equal(toIsoString(null), null)
})

test('toContainsPattern：跳脫 \\、%、_ 後前後加上 %', () => {
  assert.equal(toContainsPattern('馬拉松'), '%馬拉松%')
  assert.equal(toContainsPattern('100%'), '%100\\%%')
  assert.equal(toContainsPattern('a_b'), '%a\\_b%')
  assert.equal(toContainsPattern('c:\\'), '%c:\\\\%')
})
