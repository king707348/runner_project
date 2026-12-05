const assert = require('node:assert/strict')
const { test } = require('node:test')
const { parseAllowedOrigins, buildCorsOptions } = require('../../src/config/cors')

test('parseAllowedOrigins：* 或未設定時允許任何來源', () => {
    assert.equal(parseAllowedOrigins('*'), true)
    assert.equal(parseAllowedOrigins(undefined), true)
    assert.equal(parseAllowedOrigins(''), true)
})

test('parseAllowedOrigins：逗號分隔、去空白與結尾斜線', () => {
    assert.deepEqual(
        parseAllowedOrigins(' http://localhost:8080/ , https://pacer.example.com ,'),
        ['http://localhost:8080', 'https://pacer.example.com']
    )
})

test('buildCorsOptions 一律開啟 credentials', () => {
    assert.equal(buildCorsOptions('*').credentials, true)
})
