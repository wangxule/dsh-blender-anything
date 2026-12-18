import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBaResult, parseLastJsonObject, slugifyTitle, tailText, formatDuration } from '../../src/util.js'

test('parseBaResult reads the last BA_RESULT line, not other stdout', () => {
  const stdout = ['noise', 'BA_RESULT {"ok":true,"n":1}', 'more noise', 'BA_RESULT {"ok":false,"error":"bad"}'].join('\n')
  assert.deepEqual(parseBaResult(stdout), { ok: false, error: 'bad' })
  assert.equal(parseBaResult('no marker'), null)
  assert.equal(parseBaResult('BA_RESULT not-json'), null)
})

test('parseLastJsonObject finds a trailing JSON document or final JSON line', () => {
  assert.deepEqual(parseLastJsonObject('{"ok":true}'), { ok: true })
  assert.deepEqual(parseLastJsonObject('log line\n{"ok":true,"n":2}\n'), { ok: true, n: 2 })
  assert.equal(parseLastJsonObject('not json'), null)
})

test('slugifyTitle makes a safe basename and falls back', () => {
  assert.equal(slugifyTitle('Green Enamel Desk Lamp!'), 'green-enamel-desk-lamp')
  assert.equal(slugifyTitle('   '), 'model')
  assert.equal(slugifyTitle('绿色台灯'), 'model')
})

test('small formatting helpers behave', () => {
  assert.equal(tailText('abcdef', 3), 'def')
  assert.equal(formatDuration(500), '500 ms')
  assert.equal(formatDuration(12500), '12.5 s')
})
