import { expect, test, type Page } from '@playwright/test'
import { statSync } from 'node:fs'

const screen = (page: Page) => page.getByLabel('Screen of the device')
const title = (page: Page) => page.getByRole('heading', { level: 1 })
const running = (page: Page) => expect(page.getByText('Running', { exact: true })).toBeVisible()

/** Taps the screen at a place given in shares of its width and height. */
async function tap(page: Page, x: number, y: number) {
  const box = (await screen(page).boundingBox())!
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y)
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await running(page)
})

test('starts the device and lists the included apps', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Apps' })).toBeVisible()
  await expect(page.getByRole('button', { name: /OpenCalc/ })).toBeVisible()
  await expect(title(page)).toHaveText('Home screen')
})

test('opens an app from the list and goes back with the Back key', async ({ page }) => {
  await page.getByRole('button', { name: /Notally/ }).click()
  await expect(title(page)).toHaveText('Notally')
  await running(page)
  await expect(page.getByRole('button', { name: /Notally/ })).toHaveAttribute('aria-current', 'true')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(title(page)).toHaveText('Home screen')
})

test('sends taps and typed text to the device', async ({ page }) => {
  await page.getByRole('button', { name: /OpenCalc/ }).click()
  await running(page)
  await page.getByRole('button', { name: 'Log', exact: true }).click()
  await tap(page, 0.5, 0.3)
  await screen(page).press('a')
  await expect(page.getByRole('log')).toContainText('InputReader: key 29')
})

test('installs an APK that is chosen as a file', async ({ page }) => {
  await page.getByLabel('App or file').setInputFiles({ name: 'my game.apk', mimeType: 'application/vnd.android.package-archive', buffer: Buffer.from('PK') })
  await expect(page.getByRole('button', { name: /my game/ })).toBeVisible()
})

test('takes a package with an app in several parts', async ({ page }) => {
  await page.getByLabel('App or file').setInputFiles({ name: 'bundle.xapk', mimeType: 'application/octet-stream', buffer: Buffer.from('PK') })
  await expect(page.getByRole('button', { name: /bundle/ })).toBeVisible()
})

test('puts other files into the downloads and leaves the app in front', async ({ page }) => {
  await page.getByRole('button', { name: /Notally/ }).click()
  await running(page)
  await page.getByLabel('App or file').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await expect(page.getByText('The file is in the downloads of the device')).toBeVisible()
  await expect(title(page)).toHaveText('Notally')
})

test('shows notifications only if the browser allows it', async ({ page }) => {
  await page.evaluate(() => { window.Notification.requestPermission = async () => 'denied' })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const notify = page.getByRole('switch', { name: 'Show them on this computer' })
  await notify.click()
  await expect(page.getByText('The browser does not let this page notify you')).toBeVisible()
  await expect(notify).not.toBeChecked()
  await page.evaluate(() => { window.Notification.requestPermission = async () => 'granted' })
  await notify.click()
  await expect(notify).toBeChecked()
})

test('saves a picture of the screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Take a picture of the screen' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Save as a PNG file' }).click()])
  expect(file.suggestedFilename()).toMatch(/^phonetab-.*\.png$/)
  expect(statSync(await file.path()).size).toBeGreaterThan(2000)
})

test('records the screen as a video', async ({ page }) => {
  await page.getByRole('button', { name: 'Record the screen as a video' }).click()
  await page.waitForTimeout(1500)
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Stop recording' }).click()])
  expect(file.suggestedFilename()).toMatch(/^phonetab-.*\.(webm|mp4)$/)
})

test('filters the log', async ({ page }) => {
  await page.getByRole('button', { name: 'Log', exact: true }).click()
  const log = page.getByRole('log')
  await expect(log).toContainText('ActivityManager')
  await page.getByLabel('Filter the log').fill('no such line')
  await expect(log).toContainText('No line matches the filter.')
})

test('shows figures of the device', async ({ page }) => {
  await page.getByRole('button', { name: 'Performance' }).click()
  await expect(page.getByRole('heading', { name: 'Memory', exact: true })).toBeVisible()
  await expect(page.getByText('Classes loaded')).toBeVisible()
})

test('keeps the theme and restarts the device for another screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('radio', { name: 'dark' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('combobox', { name: 'Screen' }).click()
  await page.getByRole('option', { name: /Tablet/ }).click()
  await running(page)
  await expect(screen(page)).toHaveAttribute('width', '1200')
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)
})

test('a second tab waits for the first', async ({ page, context }) => {
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByText('PhoneTab is open in another tab')).toBeVisible()
  await page.close()
  await expect(second.getByText('Running', { exact: true })).toBeVisible()
})

test('starts with the app that the address names', async ({ page }) => {
  await page.goto('/?app=paint')
  await expect(title(page)).toHaveText('Pocket Paint')
})

test('opens panels as a sheet on a phone @phone', async ({ page }) => {
  await expect(screen(page)).toBeVisible()
  await page.getByRole('button', { name: 'Apps', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: /OpenCalc/ })).toBeVisible()
})

test('microG comes and goes with its switch', async ({ page }) => {
  await page.route('**/runtime/microg/*', route => route.fulfill({ body: 'PK' }))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const microg = page.getByRole('switch', { name: /microG/ })
  await microg.click()
  await expect(microg).toBeEnabled()
  await expect(microg).toBeChecked()
  await microg.click()
  await expect(microg).not.toBeChecked()
})

test('says so when microG is not there', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('switch', { name: /microG/ }).click()
  await expect(page.getByText('microG could not be loaded')).toBeVisible()
  await expect(page.getByRole('switch', { name: /microG/ })).not.toBeChecked()
})

test('takes a place for apps, and says when it is none', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('combobox', { name: 'Location' }).click()
  await page.getByRole('option', { name: 'A place you type' }).click()
  const place = page.getByRole('textbox', { name: 'Place' })
  await place.fill('somewhere')
  await expect(page.getByText('This is no latitude and longitude')).toBeVisible()
  await place.fill('48.8584, 2.2945')
  await expect(page.getByText('This is no latitude and longitude')).toBeHidden()
})
