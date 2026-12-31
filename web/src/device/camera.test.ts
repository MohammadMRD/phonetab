import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watch, type Lens } from './camera.ts'

/** A camera that is not there: how many of its tracks run, and the pictures that it has handed out */
function fake(refuse = false) {
  const state = { running: 0, grabbed: 0, closed: 0, answer: () => { } }
  const track = { stop: () => { state.running-- }, addEventListener: () => { } }
  const lens: Lens = {
    open: () => new Promise((yes, no) => { state.answer = () => { if (refuse) return no(new Error('NotAllowedError')); state.running++; yes({ getTracks: () => [track] } as unknown as MediaStream) } }),
    film: async () => async () => { state.grabbed++; return { close: () => { state.closed++ } } as unknown as ImageBitmap },
  }
  return { state, lens }
}
const soon = (ms = 5) => new Promise(done => setTimeout(done, ms))

test('one picture comes by itself, and then one for each that was taken', async () => {
  const { state, lens } = fake(), got: (ImageBitmap | null)[] = []
  const eye = watch(true, picture => got.push(picture), lens)
  await soon()
  assert.equal(got.length, 0, 'nothing before the browser has answered')
  state.answer()
  await soon()
  assert.equal(got.length, 1)
  await soon(60)
  assert.equal(got.length, 1, 'no second picture before the first one was taken')
  eye.next()
  await soon(60)
  assert.equal(got.length, 2)
  eye.stop()
  assert.equal(state.running, 0, 'the camera is let go of')
  eye.next()
  await soon(60)
  assert.equal(state.grabbed, 2)
})

test('a camera that was allowed too late is let go of at once', async () => {
  const { state, lens } = fake(), got: unknown[] = []
  watch(false, picture => got.push(picture), lens).stop()
  state.answer()
  await soon()
  assert.equal(state.running, 0)
  assert.deepEqual(got, [])
})

test('a refusal is told once', async () => {
  const { state, lens } = fake(true), got: unknown[] = []
  watch(true, (picture, why) => got.push(picture, String(why)), lens)
  state.answer()
  await soon()
  assert.deepEqual(got, [null, 'Error: NotAllowedError'])
})
