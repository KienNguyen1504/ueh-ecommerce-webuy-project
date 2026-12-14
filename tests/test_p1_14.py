"""P1-14. From repository root: python tests/test_p1_14.py [evidence-dir].
Requires Python Playwright, Chrome, Node and the PGlite test dependencies.
Only localhost is allowed. Data comes from the seeded in-memory database.
"""
import http.server
import json
import subprocess
import sys
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]

class Static(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(root),**kwargs)
    def log_message(self,*args):
        pass
    def copyfile(self,*args):
        try:
            super().copyfile(*args)
        except ConnectionError:
            pass

def main():
    dest = Path(sys.argv[1] if len(sys.argv)>1 else "evidence-p1-14").resolve()
    dest.mkdir(exist_ok=True,parents=True)
    seed = """
    import {boot,rpc} from './webuy-backend-nhi/supabase/tests/pglite/run.mjs';
    const db=await boot();
    const data={};
    for(const name of ['search_products','list_categories','list_shipping_zones']){
      const result=await rpc(db,null,name,name==='search_products'?{p_page_size:48}:{});
      if(result.status!==200) throw new Error(name);
      data[name]=result.body;
    }
    console.log(JSON.stringify(data));
    await db.close();
    """
    pub=json.loads(subprocess.check_output(['node','--input-type=module','-e',seed],cwd=root))
    assert len(pub['search_products']['items'])==24

    def offline(route):
        if route.request.url.startswith(base):
            route.continue_()
        else:
            route.abort()

    class LocalServer(http.server.ThreadingHTTPServer):
        request_queue_size = 96

    with LocalServer(('127.0.0.1',0),Static) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        base=f'http://127.0.0.1:{server.server_port}/'
        browser=pw.chromium.launch(channel='chrome',headless=True)
        page=browser.new_page(service_workers='block')
        page.route('**/*',offline)
        page.set_default_timeout(11500)
        page.add_init_script("""sessionStorage.setItem('webuy_location_prompted','1');
        window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange(){}},rpc:async(name,args)=>{
         const products=window.qaData.search_products.items;
         if(name==='get_product')return {data:products.find(p=>String(p.id)===args.p_id),status:200};
         if(name==='list_product_reviews')return {data:{items:[],count:0,average:0},status:200};
         if(name==='list_buying_groups')return {data:{items:[]},status:200};
         if(name==='list_open_groups'){
            const product=products.find(p=>String(p.id)==='1');
            const group={id:'g',status:'OPEN',regionCode:'hcm',capacity:3,occupied:window.occupied??0,
              endsAt:new Date(Date.now()+600000).toISOString()};
            return {data:{items:group.occupied===3?[]:[{group,product}]},status:200};
         }
         if(name==='search_products'){
                await new Promise(r=>setTimeout(r,location.search.includes('slow')&&!window.failed?1900:80));
                if(location.search.includes('slow')&&!window.retried){window.failed=true;return {error:{message:'Unavailable'},status:503}}
                if(location.search.includes('empty'))return {data:{items:[],total:0},status:200}
            }
            return {data:window.qaData[name]||[],status:200}
        }})};window.qaData="""+json.dumps(pub)+';')
        res=[]
        errors=[]
        page.on('pageerror',lambda e: errors.append((e.stack or str(e))[:490]))
        def snap(n):
            page.screenshot(path=str(dest/(str(w)+'-'+n+'.png')),animations='disabled',timeout=8000)
        sizes = [(320,720),(360,800),(390,844),(768,1024),(1366,768)]
        cases = ['index','products','cart','policy','groups','checkout','products?empty','products?slow']
        for w,h in sizes:
            page.set_viewport_size(dict(width=w,height=h))
            for name in cases:
                try:
                    page.goto(base+name.replace('?','.html?')+('' if '?' in name else '.html'),wait_until='domcontentloaded')
                    page.wait_for_timeout(400)
                    if name=='index':
                        page.wait_for_function("""() => document.querySelector('.mini-avatars span').textContent.startsWith('0/3')
                            && document.querySelector('.mini-track span').style.width==='0%'""")
                        page.evaluate("window.occupied=1; document.dispatchEvent(new Event('webuy:location'))")
                        page.wait_for_function("""() => document.querySelector('.mini-avatars span').textContent.startsWith('1/3')
                            && document.querySelector('.near-ring b').textContent==='1/3'
                            && Math.abs(parseFloat(document.querySelector('.mini-track span').style.width)-100/3)<.01""")
                        page.evaluate("window.occupied=3; document.dispatchEvent(new Event('webuy:location'))")
                        page.locator('.near-empty').wait_for(state='attached')
                        assert not page.locator('[data-live-offer]:visible').count()
                    if name=='products?slow':
                        g=page.locator('.product-grid')
                        g.evaluate("e=>e.scrollIntoView({block:'start',behavior:'instant'})")
                        assert page.locator('.catalog-skeleton').count()==6 and g.get_attribute('aria-busy')=='true','loading'
                        snap('loading')
                        retry=page.locator('[data-catalog-retry]')
                        retry.wait_for()
                        retry.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
                        page.wait_for_timeout(360)
                        assert retry.evaluate("e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}"),'retry obscured'
                        snap('error')
                        page.evaluate('window.retried=true')
                        retry.click()
                        page.locator('.product-grid .product-card').first.wait_for()
                    if name=='products?empty':
                        page.locator('#empty-search').wait_for()
                        page.locator('#empty-search').scroll_into_view_if_needed()
                        assert not page.locator('.product-grid .product-card').count()
                    if name.startswith('products') and 'empty' not in name:
                        assert page.locator('.product-grid .product-card').count()==24,'count'
                        page.locator('.product-grid .product-card').first.scroll_into_view_if_needed()
                    page.wait_for_timeout(540)
                    if name=='products':
                        assert page.locator('.fp-btn-main').first.inner_text()=='Mua chung'
                        assert page.locator('.product-card').evaluate_all('''cards => cards.every(card =>
                            card.querySelector('a.fp-media > img') &&
                            card.querySelector('a.fp-media').href === card.querySelector('.fp-link').href &&
                            card.querySelector('.fp-details').href === card.querySelector('.fp-link').href &&
                            card.querySelector('.fp-btn-main').href === card.querySelector('.fp-link').href + '#mua-chung' &&
                            !card.querySelector('a.fp-media [data-add-cart]'))''')
                        assert page.locator('.product-grid .product-card').evaluate_all('''cards => cards.every(card => {
                            const p = window.qaData.search_products.items.find(item => String(item.id) === card.dataset.productId);
                            const meter = card.querySelector('.fp-members progress');
                            if (p.openGroupMissing === null)
                                return !meter && card.querySelector('.fp-members').textContent.includes('Chưa có nhóm mở');
                            return meter && meter.max === p.minMembers && meter.value === p.minMembers - p.openGroupMissing;
                        })'''), 'group progress'
                        assert page.locator('.fp-actions [data-add-cart]').count()==24
                        page.locator('.primary-nav a[aria-controls="policy-links"]').hover()
                        assert page.locator('#policy-links a:visible').count()==9, 'policy hover'
                        page.locator('#policy-links a').nth(4).click(trial=True,timeout=3000)
                        page.keyboard.press('Escape')
                        assert not page.locator('#policy-links').is_visible(), 'policy Escape'
                    width=page.evaluate('document.documentElement.scrollWidth')
                    snap(name.replace('?','-'))
                    if w <= 900:
                        assert not page.locator('.wbr-fab:visible').count(), 'Floating check-in'
                        assert not page.locator('#weby-assistant:visible').evaluate_all(
                            "els => els.some(el => ['fixed','sticky'].includes(getComputedStyle(el).position))"
                        ), 'Floating assistant'
                    assert width<=w+1,'width '+str(width)
                    assert not errors,str(errors[:2])
                    res.append([w,name,'PASS',width])
                except Exception as e:
                    print(w,name,str(e)[:135],flush=True)
                    res.append([w,name,'FAIL',str(e)[:135]])
                errors.clear()
        # Older deployments still return the headset under appliances.
        page.goto(base+'product-detail.html?id=7')
        page.locator('#related-products-grid .fp-card').first.wait_for()
        assert page.locator('#related-products-grid .fp-card').count()==4
        assert not page.locator('#related-products-grid [data-product-id="7"]').count()
        assert all(cat=='Thiết bị điện tử' for cat in page.locator('#related-products-grid .fp-cat').all_text_contents())
        for legacy in [False, True]:
            assert page.evaluate("""async legacy=>{
                const p=window.qaData.search_products.items.find(p=>String(p.id)==='7');
                if(legacy){p.categoryId='thiet-bi-gia-dung';p.category='Thiết bị gia dụng'}
                const api=window.WeBuyAPI.products;
                const [a,b,c]=await Promise.all([api.search({category:'Thiết bị gia dụng'}),
                    api.search({category:'Thiết bị điện tử'}),api.get('7')]);
                return a.total===3 && b.total===5 && c.category==='Thiết bị điện tử' &&
                    b.items.some(x=>x.id===p.id) && !a.items.some(x=>x.id===p.id);
            }""",legacy), 'headset category'
        assert not errors,errors
        (dest/'views.json').write_text(json.dumps(res,indent=2),encoding='utf8')
        print(sum(row[2]=='PASS' for row in res),'/',len(res),'PASS')
        page.close()
        page=browser.new_page(service_workers='block')
        page.route('**/*',offline)
        page.add_init_script("localStorage.setItem('webuy_api_mode','mock');localStorage.setItem('webuy_location_prompted','1')")
        page.goto(base+'index.html')
        # A fresh demo session opens check-in automatically. Dismiss it before testing hover.
        page.locator('.wbr-overlay [data-wbr="close"]').first.click(timeout=10000)
        page.locator('.wbr-overlay').wait_for(state='hidden')
        a=page.locator('.btn-hero-primary.fx-press.fx-icon').first
        a.hover()
        page.wait_for_function("""button => button.matches(':hover') &&
            getComputedStyle(button.querySelector('svg')).translate === '4px'""",
            arg=a.element_handle(), timeout=4000)
        fx=[a.locator("svg").first.evaluate('e=>getComputedStyle(e).translate')]
        # Recheck the hit target after the hero finishes shifting during load.
        a.hover()
        page.mouse.down()
        try:
            page.wait_for_function("""button => button.matches(':active') &&
                getComputedStyle(button).scale === '0.95'""",
                arg=a.element_handle(), timeout=4000)
            fx.append(a.evaluate('e=>getComputedStyle(e).scale'))
        finally:
            page.mouse.move(0,0)
            page.mouse.up()
        page.wait_for_function("""() => {
            const imgs = [...document.querySelectorAll('.fx-skeleton img')]
                .filter(e=>e.complete && e.naturalWidth > 0).slice(0,4);
            return imgs.length > 0 && imgs.every(e=>e.parentNode.classList.contains('is-loaded')
                && getComputedStyle(e).opacity === '1');
        }""", timeout=5000)
        fx.append(page.evaluate("Array.from(document.querySelectorAll('.fx-skeleton img')).filter(e=>e.complete&&e.naturalWidth>0).map(e=>[e.parentNode.className,getComputedStyle(e).opacity]).slice(0,4)"))
        (dest/'fx.json').write_text(json.dumps(fx,indent=2),encoding='utf8')
        browser.close()
        server.shutdown()
        assert fx[:2]==['4px','0.95'] and fx[2] and all('is-loaded' in c and o=='1' for c,o in fx[2]),fx
        assert len(res)==len(sizes)*len(cases) and all(row[2]=='PASS' for row in res)


if __name__ == "__main__":
    main()
