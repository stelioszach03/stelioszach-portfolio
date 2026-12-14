// Start the DeID adapter locally and pass its loopback URL as the first argument.
// The only request body is the built-in fictional review challenge.
import {strict as assert} from 'node:assert';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const {chromium,webkit}=await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const base=new URL(process.argv[2]||'http://127.0.0.1:8000/');
assert.equal(base.hostname,'127.0.0.1');
assert.equal(base.protocol,'http:');
const logo=await readFile(new URL('../../public/assets/personal-logo.png',import.meta.url));
const fixture=JSON.parse(await readFile(new URL('../deid/data/examples.json',import.meta.url))).examples.find(e=>e.id==='challenge');

for(const [name,engine] of Object.entries({chromium,webkit})){
  test(name+' paired local challenge, undo, reset and privacy',async()=>{
    assert.ok(fixture?.challenge);
    const browser=await engine.launch({headless:true,...(name==='chromium'&&process.env.CHROME_EXECUTABLE?{executablePath:process.env.CHROME_EXECUTABLE}:{})});
    try{
      for(const width of [1440,375,768,320]){
        const context=await browser.newContext({viewport:{width,height:width<=768?812:900},isMobile:width<600,hasTouch:width<600,reducedMotion:'reduce'});
        const page=await context.newPage(),posts=[],errors=[];
        page.setDefaultTimeout(5000);
        await page.route('**/*',r=>new URL(r.request().url()).origin===base.origin?r.continue():r.abort());
        await page.route('**/assets/personal-logo.png*',r=>r.fulfill({body:logo,contentType:'image/png'}));
        page.on('pageerror',e=>errors.push(e.message));
        page.on('request',r=>{if(r.method()==='POST')posts.push(r.postDataJSON());});
        await page.goto(base.href);
        const byId=id=>page.locator('#'+id);
        await byId('challenge').waitFor();
        assert.ok((await byId('challenge').boundingBox()).height>=44);
        assert.equal(await byId('mode').evaluate(e=>getComputedStyle(e).color),'rgb(204, 214, 246)');
        await byId('challenge').focus();
        await page.keyboard.press('Enter');
        await byId('challengePanel').waitFor();
        assert.match(await byId('challengeBefore').innerText(),/4 of 5/);
        assert.match(await byId('challengeNow').innerText(),/4 of 5/);
        assert.match(await byId('result').textContent(),/qzvxreview/);
        assert.doesNotMatch(await byId('result').textContent(),/90210/);
        await byId('detector').selectOption('field');
        assert.equal(await page.locator('#entities tr').count(),3);
        await byId('detector').selectOption('all');
        if(process.env.AXE_PATH){
          await page.addScriptTag({path:resolve(process.env.AXE_PATH)});
          // WebKit can expose default foreground colours during the initial style pass.
          await page.evaluate(async()=>{
            await document.fonts.ready;
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          });
          const violations=await page.evaluate(async()=>(await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]));
          assert.deepEqual(violations,[]);
        }
        if(process.env.UI_SCREENSHOTS_DIR)await page.screenshot({path:resolve(process.env.UI_SCREENSHOTS_DIR,name+'-'+width+'.png'),fullPage:true});
        await byId('fixMiss').click();
        assert.match(await byId('challengeNow').innerText(),/5 of 5/);
        await byId('fixKeep').click();
        assert.match(await byId('challengeNow').innerText(),/code kept/i);
        await byId('undo').click();
        assert.doesNotMatch(await byId('challengeNow').innerText(),/code kept/i);
        await byId('fixKeep').click();
        await byId('challengePreview').click();
        const output=await byId('result').innerText();
        assert.match(output,/90210/);
        assert.doesNotMatch(output,/qzvxreview|Δείγμα|Calle Prueba|example\.invalid/);
        assert.match(await byId('previewStatus').innerText(),/Unreviewed draft/);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
        await page.locator('#exportMenu summary').click();
        const pending=page.waitForEvent('download');
        await byId('downloadReview').click();
        const meta=JSON.parse(await readFile(await (await pending).path(),'utf8'));
        assert.deepEqual(meta.challenge,{total:5,before:{targeted:4,public_kept:false},now:{targeted:5,public_kept:true}});
        assert.equal(meta.remaining_unreviewed,4);
        assert.doesNotMatch(JSON.stringify(meta.challenge),/90210|qzvxreview/);
        if(await byId('tab-review').isVisible())await byId('tab-review').click();
        await byId('resetReview').click();
        assert.match(await byId('challengeNow').innerText(),/4 of 5/);
        await byId('mode').selectOption('mask');
        assert.equal(await byId('challengePanel').isVisible(),false);
        await byId('clear').click();
        assert.equal(await byId('text').inputValue(),'');
        assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
        assert.deepEqual(posts,[{text:fixture.text,mode:'redact'}]);
        assert.deepEqual(errors,[]);
        await context.close();
      }
    }finally{await browser.close();}
  });
}
