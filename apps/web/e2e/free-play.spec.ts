import { expect, test } from '@playwright/test';
import { deviceNotes, fakeKeyboard } from './fake-midi';

// Free play: the practice screen with no piece. Keys sound and are never judged, and what is
// played between Record and Stop is kept as a recording to listen back, rename and delete.

test('free play is the practice screen without a piece', async ({ page }) => {
  await fakeKeyboard(page);
  await page.goto('./#/free-play');
  await expect(page.locator('.session-bar')).toBeVisible();
  await expect(page.locator('.session-title')).toContainText('Free play');
  await expect(page.locator('canvas')).toBeVisible();
  // Nothing to follow: no score, no step counter, no modes.
  await expect(page.locator('.stats')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Mode' })).toHaveCount(0);
  // The on-screen and computer keys sound here, and nothing ends the run.
  await page.keyboard.down('KeyA');
  await page.keyboard.up('KeyA');
  await expect.poll(() => deviceNotes(page)).toBeGreaterThan(0);
  await expect(page.locator('.overlay')).toHaveCount(0);
});

test('a recording is kept, listened back, renamed and deleted', async ({ page }) => {
  await fakeKeyboard(page);
  await page.goto('./#/free-play');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Recording…' })).toBeVisible();
  for (const key of ['KeyA', 'KeyS', 'KeyD']) {
    await page.keyboard.down(key);
    await page.waitForTimeout(80);
    await page.keyboard.up(key);
  }
  await page.getByRole('button', { name: /^Stop/ }).click();

  await page.getByRole('button', { name: /Recordings/ }).click();
  const item = page.locator('.recordings__item');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('3 notes');

  // Listened back as a piece is in Listen: its notes fall onto the keys, and they sound here.
  const before = await deviceNotes(page);
  await item.getByRole('button', { name: 'Listen' }).click();
  await expect(item.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Recording of' })).toBeVisible();
  await expect.poll(() => deviceNotes(page)).toBeGreaterThanOrEqual(before + 3);
  await expect(item.getByRole('button', { name: 'Listen' })).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('status').filter({ hasText: 'Recording of' })).toHaveCount(0);

  const title = item.getByRole('textbox', { name: 'Name of the recording' });
  await title.fill('My tune');
  await title.press('Enter');
  await page.reload();
  await page.getByRole('button', { name: /Recordings/ }).click();
  await expect(page.getByRole('textbox', { name: 'Name of the recording' })).toHaveValue('My tune');

  page.once('dialog', (d) => void d.accept());
  await page.locator('.recordings__item').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.recordings__item')).toHaveCount(0);
});

test('a MIDI keyboard is recorded', async ({ page }) => {
  await fakeKeyboard(page);
  await page.goto('./#/free-play');
  await page.getByRole('button', { name: 'Connect MIDI keyboard' }).click();
  await expect(page.getByText('Test Keyboard').first()).toBeVisible();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.evaluate(() =>
    (window as unknown as { __midiPress: (p: number) => void }).__midiPress(64),
  );
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: /^Stop/ }).click();
  await page.getByRole('button', { name: /Recordings/ }).click();
  await expect(page.locator('.recordings__item')).toContainText('1 note');
});
