import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appId, megabytes, parseSpot, seconds, size } from './format.ts'

test('formats', () => {
  assert.equal(appId('/data/app/My_Game.apk'), 'My_Game')
  assert.equal(megabytes(42.06 * 1048576), '42.1')
  assert.equal(megabytes(312.4 * 1048576), '312')
  assert.equal(size(900), '900 B')
  assert.equal(size(3 * 1048576), '3 MB')
  assert.equal(seconds(480), '0.5 s')
  assert.equal(seconds(31000), '31 s')
})

test('reads a place as maps give it to copy', () => {
  assert.deepEqual(parseSpot('35.6892, 51.3890'), [35.6892, 51.389])
  assert.deepEqual(parseSpot(' -33.86 151.21 '), [-33.86, 151.21])
  for (const s of ['', 'Paris', '35', '91, 0', '0, 181', '1, 2, 3']) assert.equal(parseSpot(s), null)
})
