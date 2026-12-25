// Drives the real app with throwaway data and saves screenshots.
const { _electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const out = process.argv[2];
  const env = { ...process.env, TRACKER_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'trk-ui-')) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: [path.join(__dirname, '..')], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const fill = (name, v) => page.locator(`dialog [name="${name}"]`).fill(v);
  const closed = () => page.locator('dialog').waitFor({ state: 'hidden', timeout: 5000 }).catch(async e => { await page.screenshot({ path: path.join(out, 'fail.png') }); console.log('dialog text:', await page.locator('dialog').innerText(), errors); throw e; });

  await click('+ New'); await page.locator('dialog button.close').click(); await closed();
  await click('+ New'); await fill('name', 'Robotics Stall'); await click('Create'); await closed();
  await click('Kits'); await click('+ Add kit');
  await fill('name', 'Line follower'); await fill('cost', '200'); await fill('price', '350'); await fill('built', '10'); await click('Save'); await closed();
  await click('Expenses');
  for (const [item, amount, category, activity] of [['Motors and boards', '2000', 'Kit parts', 'Kits'], ['Torch parts', '600', 'Raw materials', 'Torch competition'], ['Stall booking', '1500', 'Stall booking', 'General']]) {
    await click('+ Add expense');
    await fill('item', item); await fill('amount', amount); await fill('category', category); await fill('activity', activity); await click('Save'); await closed();
  }
  await click('Your own fields'); await fill('label', 'Vendor'); await click('Add field'); await closed();
  await page.screenshot({ path: path.join(out, 'expenses.png') });
  await click('Income'); await click('+ Add income');
  await fill('source', 'Kit sale'); await page.locator('dialog [name="kitId"]').selectOption({ label: 'Line follower' });
  await fill('quantity', '6'); await fill('activity', 'Kits'); await click('Save'); await closed();
  await click('Dashboard');
  await page.screenshot({ path: path.join(out, 'dashboard.png') });
  await click('Overview');
  await page.screenshot({ path: path.join(out, 'overview.png') });
  await click('Settings');
  await page.screenshot({ path: path.join(out, 'settings.png') });
  const picked = fs.mkdtempSync(path.join(os.tmpdir(), 'trk-pick-'));
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ filePaths: [dir] }); }, picked);
  await click('Change folder…');
  await page.getByText('Data is now stored in').waitFor({ timeout: 5000 });
  await page.screenshot({ path: path.join(out, 'folder.png') });
  console.log('moved:', fs.existsSync(path.join(picked, 'expense-tracker-data', 'data.json')));
  console.log('errors:', errors);
  await app.close();
})().catch(e => { console.error(e); process.exit(1); });
