import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyCode, pair, textDiff, wheelDrag } from './protocol.ts'

test('named keys are keys while a text is written, letters are not', () => {
  assert.equal(keyCode({ key: 'Enter', code: 'Enter' }, true), 66)
  assert.equal(keyCode({ key: 'a', code: 'KeyA' }, true), undefined)
})

test('letters and digits are keys when no text is written', () => {
  assert.equal(keyCode({ key: 'a', code: 'KeyA' }, false), 29)
  assert.equal(keyCode({ key: 'Z', code: 'KeyZ' }, false), 54)
  assert.equal(keyCode({ key: '7', code: 'Digit7' }, false), 14)
  assert.equal(keyCode({ key: ' ', code: 'Space' }, false), 62)
})

test('a letter of another script is the key at its place', () => {
  assert.equal(keyCode({ key: 'ش', code: 'KeyA' }, false), 29)
})

test('a wheel drags against its direction and is bounded', () => {
  assert.deepEqual(wheelDrag({ deltaX: 0, deltaY: 100, deltaMode: 0 }), { dx: -0, dy: -140, notch: 1 })
  assert.equal(wheelDrag({ deltaX: 0, deltaY: 3, deltaMode: 1 }).dy, -99 * 1.4)
  assert.equal(wheelDrag({ deltaX: 0, deltaY: 9999, deltaMode: 0 }).dy, -168)
  assert.equal(wheelDrag({ deltaX: 0, deltaY: 4, deltaMode: 0 }).notch, 0)
})

test('two fingers stay on the screen', () => {
  assert.deepEqual(pair(300, 50, 100, 720), [{ x: 200, y: 50 }, { x: 400, y: 50 }])
  assert.deepEqual(pair(700, 50, 100, 720), [{ x: 600, y: 50 }, { x: 719, y: 50 }])
})

test('a changed field erases from the first difference and writes the rest', () => {
  assert.deepEqual(textDiff('hello', 'help'), { erase: 2, insert: 'p' })
  assert.deepEqual(textDiff('', 'a'), { erase: 0, insert: 'a' })
  assert.deepEqual(textDiff('abc', 'ab'), { erase: 1, insert: '' })
})
