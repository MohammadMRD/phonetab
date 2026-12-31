import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lift, spin, turn } from './motion.ts'
import { padName, pressed, sticks } from './pad.ts'

const near = (a: number[], b: number[]) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.01, `${a} is not ${b}`))
const at = (alpha: number, beta: number, gamma: number) => turn({ alpha, beta, gamma })

test('gravity is felt where a phone feels it', () => {
  near(lift(at(0, 0, 0)), [0, 0, 9.807])
  near(lift(at(30, 90, 0)), [0, 9.807, 0])
  near(lift(at(0, 0, 90)), [-9.807, 0, 0])
})

test('turning is counted around the axes of the device', () => {
  near(spin(at(0, 0, 0), at(0, 1, 0), 0.02), [0.8727, 0, 0])
  near(spin(at(0, 90, 0), at(0, 90, 1), 0.02), [0, 0.8727, 0])
  near(spin(at(359, 0, 0), at(0, 0, 0), 0.02), [0, 0, 0.8727])
})

test('a controller is told as Android knows it', () => {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: [0, 7, 12, 15].includes(i), touched: false, value: i === 7 ? 0.5 : 0 }))
  assert.equal(sticks({ axes: [0.01, -1, 0.25, 0], buttons }), '0 -1 0.25 0 0 0.5 1 -1')
  assert.deepEqual(pressed({ axes: [], buttons }), [96, 105])
  assert.equal(padName('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'Wireless Controller')
})
