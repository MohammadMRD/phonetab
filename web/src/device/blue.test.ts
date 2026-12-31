import assert from 'node:assert/strict'
import { test } from 'node:test'
import { address, filters, services } from './blue.ts'

test('the browser is asked for what the app looks for', () => {
  assert.equal(filters([]), null)
  assert.equal(filters([{ service: 'x' }, { a: '00:11:22:33:44:55' }]), null)
  assert.deepEqual(filters([{ service: 'x', name: 'Lamp' }, { maker: 0 }]), [{ services: ['x'], name: 'Lamp' }, { manufacturerData: [{ companyIdentifier: 0 }] }])
})

test('services are named once, and those of the app are among them', () => {
  const all = services(['0000180d-0000-1000-8000-00805f9b34fb', 'own'], [{ service: 'wanted' }])
  assert.equal(new Set(all).size, all.length)
  assert.ok(all.includes('own') && all.includes('wanted') && all.includes('0000180f-0000-1000-8000-00805f9b34fb'))
})

test('a device keeps its address', () => {
  assert.match(address('a+b/c=='), /^C2(:[0-9A-F]{2}){5}$/)
  assert.equal(address('one'), address('one'))
  assert.notEqual(address('one'), address('two'))
})
