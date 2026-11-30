const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { test } = require('node:test')

test('server exits at startup when JWT_SECRET is missing', () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../../bin/www.js')], {
        encoding: 'utf8',
        env: { ...process.env, JWT_SECRET: '' },
        timeout: 5000,
    })

    assert.equal(result.status, 1)
    assert.match(result.stderr, /缺少環境變數 JWT_SECRET/)
})
