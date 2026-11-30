const {test,expect}=require('@playwright/test');
const {createDemo}=require('../../scripts/demo.cjs');

test('Agenda primeiro, compromissos persistentes e rotinas independentes',async({page})=>{
  const demo=await createDemo({port:0}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.goto(demo.base);await page.locator('#nav-agenda').click();
    await expect(page.locator('#page-agenda')).toBeVisible();
    await expect(page.locator('.main-nav button').first()).toHaveAttribute('id','nav-agenda');
    const ids=await page.locator('.main-nav button').evaluateAll(buttons=>buttons.map(button=>button.id));
    if(ids.includes('nav-documents')) expect(ids.indexOf('nav-documents')).toBeGreaterThan(ids.length/2);
    await expect(page.locator('#agenda-summary-enabled')).toBeChecked();await expect(page.locator('#agenda-summary-hour')).toHaveValue('21');await expect(page.locator('#agenda-mode')).toHaveValue('robot');
    await page.locator('#agenda-summary-hour').selectOption('22');await expect(page.locator('#agenda-settings-status')).toContainText('22h');
    await page.locator('#agenda-routine-kind').selectOption('weekday');
    await page.locator('#agenda-routine-text').fill('08:00 — Academia\n09:00 — Trabalho');
    await page.locator('#agenda-routine-save').click();await expect(page.locator('#agenda-routine-status')).toContainText('salva');
    await page.locator('#agenda-routine-kind').selectOption('weekend');await expect(page.locator('#agenda-routine-text')).toHaveValue('');
    await page.locator('#agenda-routine-text').fill('09:00 — Caminhada');await page.locator('#agenda-routine-save').click();await expect(page.locator('#agenda-routine-status')).toContainText('salva');
    const day=new Date(Date.now()+3*86400000).toISOString().slice(0,10),future=day+'T14:00';
    await page.locator('#agenda-event-title').fill('Dentista');await page.locator('#agenda-event-start').fill(future);
    await expect(page.locator('#agenda-event-duration')).toHaveValue('60');await page.locator('#agenda-event-priority').selectOption('urgent');await page.locator('#agenda-event-save').click();
    await expect(page.locator('.agenda-event')).toContainText('Dentista');await expect(page.locator('.agenda-event')).toContainText('14:00 – 15:00');await expect(page.locator('.agenda-event')).toContainText('Urgente');
    await expect(page.locator('#agenda-upcoming .agenda-event')).toHaveCount(0);await expect(page.locator('#agenda-calendar [data-day="'+day+'"] .priority-dot.urgent')).toHaveCount(1);
    await page.reload();await page.locator('#nav-agenda').click();await expect(page.locator('#agenda-calendar .agenda-cell')).toHaveCount(42);
    if(!await page.locator('#agenda-calendar [data-day="'+day+'"]').count()) await page.locator('#agenda-next-month').click();
    await page.locator('#agenda-calendar [data-day="'+day+'"]').click();await expect(page.locator('.agenda-event')).toHaveCount(1);
    await page.locator('#agenda-routine-kind').selectOption('weekday');await expect(page.locator('#agenda-routine-text')).toHaveValue('08:00 — Academia\n09:00 — Trabalho');
    await page.locator('#agenda-routine-kind').selectOption('weekend');await expect(page.locator('#agenda-routine-text')).toHaveValue('09:00 — Caminhada');
    // A poll started before saving must not overwrite the newly saved routine when it arrives late.
    let release,entered;const gate=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>entered=resolve);
    await page.route('**/api/agenda',async route=>{const response=await route.fetch(),body=await response.text();entered();await gate;await route.fulfill({response,body});},{times:1});
    await page.locator('#agenda-refresh').click();await waiting;
    await page.locator('#agenda-routine-text').fill('10:00 — Passeio');await page.locator('#agenda-routine-save').click();await expect(page.locator('#agenda-routine-status')).toContainText('salva');
    const response=page.waitForResponse(url=>url.url().endsWith('/api/agenda'));release();await response;
    await expect(page.locator('#agenda-routine-text')).toHaveValue('10:00 — Passeio');
    await page.locator('#agenda-routine-text').fill('Rascunho ainda não salvo');await page.locator('#agenda-refresh').click();await expect(page.locator('#agenda-routine-text')).toHaveValue('Rascunho ainda não salvo');
    await page.screenshot({path:test.info().outputPath('agenda-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});await expect(page.locator('#agenda-routine-title')).toBeAttached();
    expect(await page.locator('#page-agenda').evaluate(node=>node.scrollWidth<=node.clientWidth+2)).toBe(true);
    await page.screenshot({path:test.info().outputPath('agenda-mobile.png'),fullPage:true});
    page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Cancelar Dentista'}).click();await expect(page.locator('.agenda-event')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {await demo.close();}
});
