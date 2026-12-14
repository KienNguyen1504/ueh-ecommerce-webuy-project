"""Run python tests/test_inbox.py from the repository root with Chrome and Playwright.
Three isolated sessions use a shared in-memory chat. No external requests.
"""

from playwright.sync_api import sync_playwright
import http.server
import threading


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with (
    sync_playwright() as pw,
    http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler) as server,
):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/"
    b = pw.chromium.launch(channel="chrome", headless=True)

    def offline(route):
        if route.request.url.startswith(base):
            route.continue_()
        else:
            route.abort()

    errors = []
    chatlog = []

    def setup(uid):
        p = b.new_page(viewport={"width": 390, "height": 844}, service_workers="block")
        p.route("**/*", offline)
        p.on("pageerror", lambda e: errors.append((e.stack or str(e))[:270]))
        p.set_default_timeout(6500)

        def push(msg):
            chatlog.append(dict(id=len(chatlog) + 1, who=uid, text=msg))
            return {"id": len(chatlog)}

        p.expose_function("sendToRoom", push)
        p.expose_function(
            "roomLog",
            lambda after: [
                dict(
                    id=m["id"],
                    createdAt="2026-12-14T10:32:00Z",
                    mine=m["who"] == uid,
                    name="Bạn" if m["who"] == uid else "H***g",
                    text=m["text"],
                )
                for m in chatlog
                if m["id"] > after
            ],
        )
        p.add_init_script(
            """sessionStorage.setItem('webuy_location_prompted','1');
     const uid='"""
            + uid
            + """', roomId='10000000-0000-4000-8000-000000000001';
     const group={id:roomId,isCreator:uid=='a',productId:'1',regionCode:'hcm',capacity:3,occupied:2,status:'OPEN',endsAt:'2027-01-01T10:00:00Z'};
     const ok=(data)=>({data,status:200})
     window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:uid,email:'qa@example.test'}}}}),onAuthStateChange(){}},rpc:async(n,a)=>{
     const prod={...window.WEBUY_PRODUCTS[0],status:'published',store:{name:'WeBuy',id:'1'},rating:{count:0}}
     if(n==='get_product')return ok(location.search.includes('measured')?{...prod,cartUserCount:4}:prod)
     if(n==='get_my_profile')return ok({name:'Kiểm thử',role:'buyer'})
     if(n==='get_cart')return ok({items:[],total:0,totalQuantity:0,count:0,itemCount:0})
     if(n==='list_categories')return ok([])
     if(n==='search_products')return ok({items:[],total:0,totalQuantity:0,count:0,itemCount:0})
     if(n==='list_product_reviews')return ok({items:[],count:0})
     if(n==='get_my_wallet')return ok({balance:0,gamesToday:{},ledger:[],checkin:{rewards:[10,20,30,40,50,60,70]}})
     if(n==='list_open_groups'||n==='list_buying_groups')return ok({items:uid==='c'?[]:[{group,product:prod,myReservation:{status:'HOLD'}}]})
     if(n==='list_group_messages'){
       if(uid==='c'||a.p_group_id!==roomId)throw new Error('unexpected group')
       return ok({items:await window.roomLog(a.p_after_id),canSend:true,members:2,status:'OPEN',capacity:3})
     }
     if(n==='send_group_message')return ok(await window.sendToRoom(a.p_body))
     if(n==='mark_notifications_read')window.readAll=true
     if(n==='mark_notifications_read'||n==='get_notifications')return ok({unread:window.readAll?0:1,items:[
     {id:'1',title:'Bạn nhận 30 Xu',body:'Thưởng mini game',read:!!window.readAll,createdAt:'2026-12-14T10:00:00Z'},
     {id:'2',title:'Nhóm đã đủ người thanh toán và được chốt',read:true,createdAt:'2026-12-13T03:55:00Z'},
     {id:'3',title:'Đơn WB2612 đã thanh toán',body:'Thanh toán mô phỏng',read:true,createdAt:'2026-12-13T02:15:00Z'}]})
     return ok([])
     }})}
     """
        )
        return p

    def view(p, addr):
        p.goto(base + addr, wait_until="domcontentloaded")
        p.wait_for_timeout(580)

    a = setup("a")
    c = setup("c")
    d = setup("b")
    try:
        preview = b.new_page(viewport={"width": 390, "height": 844})
        preview.route("**/*", offline)
        preview.add_init_script("""
            localStorage.setItem('webuy_api_mode', 'mock');
            localStorage.setItem('webuy_location_prompted', '1');
        """)
        view(preview, "product-detail.html?id=1")
        counter = preview.locator("#cart-popularity")
        assert counter.inner_text().strip() == "128 người đã thêm vào giỏ"
        for _ in range(2):
            preview.click("#detail-add-cart")
            assert counter.inner_text().strip() == "129 người đã thêm vào giỏ"
        view(preview, "product-detail.html?id=2")
        assert counter.inner_text().strip() == "86 người đã thêm vào giỏ"
        preview.close()
        print("PASS offline cart counts by unique shopper and product", flush=True)

        view(a, "product-detail.html?id=1")
        a.locator("#detail-add-cart").scroll_into_view_if_needed()
        a.evaluate(
            "document.querySelector('#cart-popularity').scrollIntoView({block:'center',behavior:'instant'})"
        )
        a.wait_for_timeout(500)
        assert not a.locator("#app-toast.show").count(), a.locator(
            "#app-toast"
        ).inner_text()
        assert "50.000đ" in a.locator("#cart-popularity").inner_text()
        view(a, "product-detail.html?id=1&measured=1")
        assert "4 người" in a.locator("#cart-popularity").inner_text()
        print("PASS cart savings + actual count", flush=True)
        a.evaluate(
            "()=>{WeBuyGroupCloud.openChat('10000000-0000-4000-8000-000000000001','1')}"
        )
        a.fill("#cloud-chat-text", "Bạn ơi, mình vừa tham gia nhóm nhé!")
        a.click(".cloud-chat form button")
        a.wait_for_timeout(550)
        print("sent", len(chatlog), flush=True)
        assert len(chatlog) == 1
        a.click("[data-chat-close]")
        a.click(".notice-bell")
        view(c, "products.html")
        c.evaluate(
            "()=>{WeBuyAPI.assistant.imageSearch=async()=>({matches:[{id:'1',score:90}]})}"
        )
        c.click("[data-image-search-open]")
        c.set_input_files("#image-search-file", "images/product-01.webp")
        c.click(".image-search-submit")
        c.wait_for_selector(".image-match-card")
        assert (
            c.locator(".image-search-result-heading").inner_text()
            == "1 sản phẩm phù hợp"
        )
        c.click(".image-search-close")
        print("PASS image search heading", flush=True)
        c.click(".notice-bell")
        view(d, "products.html")
        d.click(".notice-bell")
        sel = ".notice-list [data-kind=chat]"
        d.wait_for_selector(sel + ".unread")
        assert not a.locator(sel).count() and not c.locator(sel).count()
        d.click("[data-view=chat]")
        assert d.locator(".notice-list a").count() == 1
        d.click(sel)
        d.wait_for_selector(".cloud-chat .chat-bubble")
        assert "vừa tham gia" in d.locator(".chat-thread").inner_text()
        d.click("[data-chat-close]")
        d.click(".notice-bell")
        assert not d.locator(sel + ".unread").count()
        d.click("[data-notice-read]")
        d.wait_for_function("()=>!document.querySelector('.notice-list .unread')")
        view(d, "products.html")
        d.click(".notice-bell")
        assert not d.locator(sel + ".unread").count()
        chatlog.append(dict(id=2, who="a", text="Tin tiếp theo"))
        d.locator(".notice-panel header button").click()
        d.click(".notice-bell")
        d.wait_for_selector(sel + ".unread")
        assert "Tin tiếp theo" in d.locator(sel).inner_text()
        print("PASS sender, member, outsider, open, read, reload", flush=True)
        for w in [320, 390, 768, 1366]:
            d.set_viewport_size({"width": w, "height": 800})
            d.wait_for_timeout(340)
            print(
                w,
                d.evaluate(
                    """()=>[document.documentElement.scrollWidth, getComputedStyle(document.querySelector('.header-search')).border,document.querySelector('.notice-panel').scrollWidth-document.querySelector('.notice-panel').clientWidth]"""
                ),
                flush=True,
            )
            assert d.evaluate(
                "innerWidth>=document.documentElement.scrollWidth && document.querySelector('.notice-panel').scrollWidth<=document.querySelector('.notice-panel').clientWidth"
            )
    finally:
        print("errors", errors[:3], flush=True)
        b.close()
        server.shutdown()
    assert not errors
