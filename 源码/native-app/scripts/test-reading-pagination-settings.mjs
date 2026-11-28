// Three production reading surfaces, isolated sample library, no AI calls.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const origin = process.env.TRANSIGHT_PREVIEW_ORIGIN || 'http://127.0.0.1:1439';
const out = path.resolve(import.meta.dirname, '../test-results/reading-pagination-settings');
mkdirSync(out, {recursive: true});
const browser = await chromium.launch({channel: 'msedge', headless: true});
try {
  for (const layout of ['desktop','phone']) {
    const phone = layout === 'phone';
    const context = await browser.newContext({viewport: phone ? {width:390,height:844} : {width:1366,height:900}, isMobile:phone, hasTouch:phone});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return /^https?:$/.test(url.protocol) && url.origin !== origin ? route.abort() : route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const button = name => page.getByRole('button', {name, exact:true});
    const selector = page.getByRole('radiogroup', {name:'翻页方式'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    async function settings() {
      if (phone) await button('更多阅读操作').click();
      await button('阅读设置').click();
      await page.getByRole('heading',{name:'阅读设置',exact:true}).waitFor();
      const bounds = await page.locator('.reading-settings-sheet')
        .locator('.reading-choice-segments, .reading-choice-trigger, input[type="range"]')
        .evaluateAll(controls => controls.map(control => {
          const {left, right} = control.getBoundingClientRect();
          return [left, right];
        }));
      assert.ok(bounds.length > 1 && bounds.every(([left, right]) =>
        Math.abs(left - bounds[0][0]) <= 1 && Math.abs(right - bounds[0][1]) <= 1
      ), 'Layout and audio controls share both column edges');
    }
    async function choose(value) {
      await settings();
      await selector.getByRole('radio',{name:value==='paged'?'固定分页':'上下滚动'}).check();
      await button('关闭阅读设置').click();
      await selector.waitFor({state:'hidden'});
    }
    await page.goto(origin+'/?layout='+layout+'&design=4&reader=research');
    const viewport = page.locator('.rpv-original-viewport');
    const pageNumber = page.getByRole('spinbutton', {name:'论文页码', exact:true});
    const painted = number => page.locator('.rpv-page[aria-busy="false"] canvas[data-rendered-page="'+number+'"]').waitFor();
    await painted(1);
    const touch = await context.newCDPSession(page);
    async function pushBoundary(forward, pane = viewport) {
      await pane.evaluate((v,forward)=>{v.scrollTop = forward ? v.scrollHeight : 0;}, forward);
      const r = await pane.boundingBox();
      const x = Math.round(r.x+r.width*.49), y = Math.round(r.y+r.height*.5);
      if (phone) {
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        for(let i=1;i<=4;i++) {
          await page.waitForTimeout(22);
          await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+(forward?-1:1)*i*20}]});
        }
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      } else {
        await page.mouse.move(x,y);
        await page.mouse.wheel(0,forward?160:-160);
      }
    }
    await pushBoundary(true);
    await page.waitForTimeout(300);
    assert.equal(await pageNumber.inputValue(),'1');
    await settings();
    assert.equal(await page.getByText('翻页方式',{exact:true}).count(),0);
    await page.getByRole('radiogroup',{name:'PDF 默认显示'}).getByRole('radio',{name:'适合整页'}).check();
    await page.screenshot({path:path.join(out,layout+'-settings.png'), animations:'disabled'});
    // A previously saved PDF preference still allows scrolling across pages.
    await page.evaluate(phone=>localStorage.setItem('transight.'+(phone?'mobile':'desktop')+'.pdf-reading-mode','scroll'),phone);
    await button('关闭阅读设置').click();
    await page.reload();
    await painted(1);
    await pushBoundary(true);
    await painted(2);
    await page.waitForTimeout(300);
    await pushBoundary(false);
    await painted(1);
    await page.waitForFunction(()=>{const v=document.querySelector('.rpv-original-viewport');return v.scrollTop >= v.scrollHeight-v.clientHeight-3;});
    const translated = page.locator('.rpv-comparison-viewport');
    if (await translated.isVisible()) {
      await pushBoundary(true, translated);
      await page.locator('.rpv-translated-page[aria-busy="false"] canvas[data-rendered-page="2"]').waitFor();
      assert.equal(await pageNumber.inputValue(),'1');
    }
    await page.reload();
    await painted(1);
    await settings();
    assert.equal(await page.getByText('翻页方式',{exact:true}).count(),0);
    assert.ok(await page.getByRole('radio',{name:'适合整页'}).isChecked());
    await button('关闭阅读设置').click();
    console.log('PASS '+layout+' PDF settings omit paging, persist display fit, and preserve existing edge-scroll navigation');
    for (const [mode, route] of [['english','/?book=leafread-original'],['chinese','/chinese?book=chinese-original-draft']]) {
      await page.goto(origin+route);
      await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
      assert.equal(await page.getByRole('button',{name:/切换为(?:固定分页|上下滚动|左右滑页)/}).count(),0);
      if (mode==='english') {
        await settings();
        const spacing=page.getByRole('combobox',{name:'英文行距'});
        await spacing.click();
        await page.getByRole('option',{name:'宽松 · 2.2'}).waitFor();
        await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='option');
        await page.keyboard.press('End');
        await page.waitForFunction(()=>document.activeElement?.getAttribute('data-choice')==='2.2');
        await page.keyboard.press('Enter');
        await page.getByRole('listbox').waitFor({state:'hidden'});
        assert.equal(await spacing.innerText(),'宽松 · 2.2');
        await spacing.click();
        if (phone) assert.equal(await page.evaluate(()=>window.transightHandleAndroidBack()),true);
        else await page.keyboard.press('Escape');
        await page.getByRole('listbox').waitFor({state:'hidden'});
        await page.getByRole('tab',{name:'外观',exact:true}).click();
        const selected=page.locator('.reading-theme-choices [aria-pressed=true]');
        await selected.focus();
        const bounds=await selected.evaluate(el=>{
          const ring=getComputedStyle(el);
          const a=el.getBoundingClientRect(), viewport=el.closest('.reading-settings-scroll').getBoundingClientRect();
          return {offset:parseFloat(ring.outlineOffset),left:a.left-viewport.left,right:viewport.right-a.right};
        });
        assert.ok(bounds.offset<=0 && bounds.left>=0 && bounds.right>=0,'Theme focus ring stays inside the visible control');
        await button('关闭阅读设置').click();
      }
      await choose('scroll');
      await page.getByLabel('连续阅读区域',{exact:true}).waitFor();
      await page.reload();
      await page.getByLabel('连续阅读区域',{exact:true}).waitFor();
      await choose('paged');
      await page.locator('.paged-reader-stack [data-reader-page]').waitFor();
      console.log('PASS '+layout+' '+mode+' layout changes in settings and survives reload');
    }
    assert.deepEqual(errors,[]);
    await context.close();
  }
} finally { await browser.close(); }
