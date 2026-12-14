// SH07. All three roles use the same order projection. GHN is contacted only
// on an explicit sync. Background checks read small, access-scoped DB versions.
(() => {
  'use strict';
  const api = window.WeBuyAPI;
  const labels = {
    UNFULFILLED:'Chưa xử lý', WAITING_GROUP:'Chờ đủ người thanh toán', WAITING_PICKUP:'Chờ lấy hàng',
    SHIPPING:'Đang giao', DELIVERY_FAILED:'Giao chưa thành công', DELIVERED:'Đã giao',
    RETURNING:'Đang chuyển hoàn', RETURNED:'Đã hoàn trả', CARRIER_CANCELLED:'Vận đơn đã hủy',
    EXCEPTION:'Cần kiểm tra', STOPPED:'Đã dừng'
  };
  const ghn = {
    ready_to_pick:'Chờ lấy hàng', picking:'Đang đến lấy hàng', money_collect_picking:'Thu tiền khi lấy hàng',
    picked:'Đã lấy hàng', storing:'Đang ở kho', sorting:'Đang phân loại', transporting:'Đang luân chuyển',
    delivering:'Đang giao đến người nhận', money_collect_delivering:'Thu tiền khi giao',
    delivery_fail:'Giao chưa thành công', delivered:'Đã giao', waiting_to_return:'Chờ chuyển hoàn',
    return:'Đã yêu cầu hoàn', return_transporting:'Đang vận chuyển về', return_sorting:'Đang phân loại hàng hoàn',
    returning:'Đang trả hàng', return_fail:'Trả hàng chưa thành công', returned:'Đã hoàn trả',
    cancel:'Vận đơn đã hủy', exception:'Cần xử lý', lost:'Thất lạc', damage:'Hư hỏng', scrap:'Đã tiêu hủy'
  };
  const actions = {WAITING_PICKUP:['SHIPPING'], SHIPPING:['DELIVERED','RETURNED'],
    DELIVERY_FAILED:['DELIVERED','RETURNED'], RETURNING:['RETURNED']};
  const state = o => o.deliveryState || (['CANCELLED','REFUNDED_DEMO'].includes(o.status) ? 'STOPPED' : o.fulfillmentStatus);
  const needsWaybill = o => o.status==='PAID_DEMO' && state(o)==='WAITING_PICKUP'
    && !o.trackingCode && (o.carrier==='GHN' || Boolean(o.shipping?.wardCode));
  const next = o => o.status==='PAID_DEMO' && o.canManageShipment!==false && (!needsWaybill(o) || o.status==='PAID_DEMO') ? (actions[state(o)] || []) : [];
  const canSync = o => o.status==='PAID_DEMO' && o.canManageShipment!==false && o.trackingCode && !String(o.trackingCode).startsWith('DEMO-WB-') && o.carrier==='GHN'
    && !['WAITING_GROUP','DELIVERED','RETURNED','CARRIER_CANCELLED','EXCEPTION'].includes(state(o));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date = v => new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
  const icons = {
    check:'M5 12l4 4L19 6',
    placed:'M6 6h12v15H6z M9 6V3h6v3 M9 11h6 M9 15h4',
    paid:'M2 5h20v14H2z M2 10h20 M6 15h3',
    group:'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M5 21v-2a7 6 0 0 1 14 0v2 M2 16q0-4 4-5 M22 16q0-4-4-5',
    parcel:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 4l9 5',
    truck:'M3 17H2V5h12v12H8 M14 9h5l3 4v4h-2 M4 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M16 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    delivered:'M5 21V3 M5 4q4-3 8 0t7 0v10q-3 3-7 0t-8 0',
    problem:'M12 6v7 M12 17v.1 M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0',
    back:'M8 4l-6 6 6 6 M2 10h12a7 7 0 0 1 7 7v2'
  };
  // Derive the visible route from the server snapshot. A paid seat is not a completed group.
  function progress(o,variant='compact') {
    const key = state(o) || 'UNFULFILLED';
    const grouped = key==='WAITING_GROUP' || o.items?.some(item=>item.kind==='group');
    const stopped = ['CANCELLED','REFUNDED_DEMO'].includes(o.status) || key==='STOPPED';
    const pending = o.status==='PENDING';
    const steps=[['placed','Đã đặt đơn',o.createdAt]];
    let phase=key, alert=false;
    if (stopped) {
      if (o.paidAt) steps.push(['paid','Đã thanh toán',o.paidAt]);
      if (o.deliveredAt) steps.push(['delivered','Đã giao hàng',o.deliveredAt]);
      if (o.status==='CANCELLED') steps.push(['problem','Đã hủy',o.cancelledAt]);
      if (o.refundedAt || o.status==='REFUNDED_DEMO') steps.push(['back','Đã hoàn tiền',o.refundedAt]);
      if (key==='STOPPED' && !['CANCELLED','REFUNDED_DEMO'].includes(o.status)) steps.push(['problem','Đã dừng']);
      phase=o.refundedAt ? 'REFUNDED_DEMO' : key;
      alert=true;
    } else if (o.status==='DRAFT' || !labels[key] || (!pending && !['PAID_DEMO','demo'].includes(o.status))) {
      steps[0]=['placed',o.status==='DRAFT'?'Đơn nháp':'Chờ cập nhật'];
      phase=o.status==='DRAFT'?'DRAFT':'UNKNOWN';
    } else {
      steps.push(['paid',pending?'Chờ thanh toán':'Đã thanh toán',o.paidAt]);
      if (grouped) steps.push(['group',pending || key==='WAITING_GROUP' ? 'Chờ đủ nhóm':'Đã đủ nhóm']);
      if (['CARRIER_CANCELLED','EXCEPTION'].includes(key)) {
        if (o.shippedAt) steps.push(['truck','Đã gửi hàng',o.shippedAt]);
        steps.push(['problem',labels[key],o.shipmentUpdatedAt]);
        alert=true;
      } else {
        const sent=['SHIPPING','DELIVERED','DELIVERY_FAILED','RETURNING','RETURNED'].includes(key);
        steps.push(['parcel',sent?'Đã lấy hàng':key==='UNFULFILLED' && !pending?'Chờ xử lý':'Chờ lấy hàng']);
        steps.push(['truck','Đang vận chuyển',o.shippedAt]);
        if (['DELIVERY_FAILED','RETURNING','RETURNED'].includes(key)) {
          steps.push([key==='DELIVERY_FAILED'?'problem':'back',labels[key],o.shipmentUpdatedAt]);
          alert=true;
        } else steps.push(['delivered','Đã giao hàng',o.deliveredAt]);
      }
      if (pending) phase='PENDING';
    }
    const active = {PENDING:'paid',WAITING_GROUP:'group',WAITING_PICKUP:'parcel',UNFULFILLED:'parcel',SHIPPING:'truck'}[phase];
    const current = alert || !active ? steps.length-1 : steps.findIndex(([icon])=>icon===active);
    const title = steps[current][1];
    const items=steps.map(([icon,label,at],index)=>{
      const here=index===current;
      const done=index<current || (here && phase==='DELIVERED');
      const glyph=done?'check':icon;
      return `<div role="listitem" class="route-step ${done?'is-done':here?'is-now':'is-next'}"${here?' aria-current="step"':''}>
        <span class="route-dot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[glyph]}"/></svg></span>
        <span class="route-label">${label}</span>
        ${variant==='full' && at && index<=current ? `<time datetime="${esc(at)}">${date(at)}</time>` : ''}
      </div>`;
    }).join('');
    return `<div class="order-route route-${variant}${alert?' route-alert':''}" data-route-state="${esc(phase)}" data-route-order="${esc(o.id)}">
      ${variant==='full' ? `<div class="route-heading"><h2>Trạng thái đơn hàng</h2><strong>${title}</strong></div>` : ''}
      <div class="route-track" role="list" aria-label="Tiến trình đơn ${esc(o.id)}">${items}</div>
      ${variant==='full' && phase==='WAITING_GROUP' ? '<p>Suất của bạn đã được thanh toán. Đơn sẽ chuyển sang chờ lấy hàng khi nhóm đủ người thanh toán.</p>' : ''}
    </div>`;
  }
  function summary(o) {
    const key = state(o);
    const operator = {ADMIN:'Admin',SELLER:'Shop'}[o.shipmentSource];
    const carrier = String(o.trackingCode||'').startsWith('DEMO-WB-') ? 'Vận chuyển mô phỏng' : o.ghnStatus ? 'GHN · '+(ghn[o.ghnStatus] || o.ghnStatus) : '';
    const detail = operator ? operator+' cập nhật' :
      (o.ghnStatus && ghn[o.ghnStatus]===labels[key] ? 'GHN' : carrier);
    return `<div class="delivery-info" data-delivery-state="${esc(key)}">
      <strong class="delivery-tag">${esc(labels[key] || 'Chưa xử lý')}</strong>
      ${o.trackingCode ? `<span>Mã vận đơn <b>${esc(o.trackingCode)}</b></span>` :
        needsWaybill(o) ? '<span>Giao hàng mô phỏng · không cần mã GHN.</span>' :
        o.status==='PAID_DEMO' && key==='WAITING_GROUP' ? '<span>Nhóm đủ người thanh toán thì WeBuy mới xử lý giao hàng.</span>' :
        o.status==='PAID_DEMO' && o.carrier==='WEBUY_FALLBACK' && !o.shipping?.wardCode ? '<span>Giao theo khu vực</span>' : ''}
      ${detail ? `<small>${esc(detail)}${o.shipmentUpdatedAt?' · '+date(o.shipmentUpdatedAt):''}</small>` : ''}
      ${o.expectedDeliveryAt && ['WAITING_PICKUP','SHIPPING'].includes(key) ? `<small>Dự kiến giao ${date(o.expectedDeliveryAt)}</small>` : ''}
    </div>`;
  }
  const syncButton = o => canSync(o) ? `<button type="button" class="delivery-action" data-sync-ghn="${esc(o.id)}">Đồng bộ GHN</button>` : '';
  function controls(o,seller=false) {
    const attr = seller ? 'data-sc-ship' : 'data-ship';
    return `<div class="delivery-actions">${syncButton(o)}
      ${next(o).map(to=>`<button type="button" class="delivery-action ${to==='RETURNED'?'is-return':'is-next'}"
        ${attr}="${esc(o.id)}" data-next="${to}">${to==='SHIPPING'?'Chuyển sang đang vận chuyển':to==='DELIVERED'?'Xác nhận đã giao hàng':'Xác nhận hoàn hàng'}</button>`).join('')}
    </div>`;
  }
  function confirmation(id,to) {
    return `Cập nhật đơn ${id} thành “${labels[to]}” trên WeBuy?`+
      (to==='RETURNED'?' Thao tác này chỉ xác nhận đã nhận lại hàng. Hoàn tiền được xử lý riêng.':'');
  }
  let check = null, running = false;
  function watch(element,orders,refresh,active=()=>true) {
    check=null;
    if (api.mode!=='supabase' || !element) return;
    const list=orders.filter(o=>o.shippingVersion);
    if (!list.length) return;
    const probe=async()=>{
      if (document.hidden || !element.isConnected || !active() || element.querySelector('[aria-busy="true"]')) return;
      const versions=await api.shipping.versions(list.map(o=>o.id));
      if (check===probe && active() && list.some(o=>versions[o.id]!==o.shippingVersion)) await refresh();
    };
    check=probe;
  }
  async function poll() {
    if (!check || running || document.hidden) return;
    running=true;
    try { await check(); } catch { /* Keep the last successful snapshot until the next check. */ }
    finally { running=false; }
  }
  if (api.mode==='supabase') {
    setInterval(poll,15000);
    document.addEventListener('visibilitychange',poll);
    window.addEventListener('pageshow',e=>{if (e.persisted) void poll();});
  }
  window.WeBuyShipping = {labels,state,next,needsWaybill,summary,progress,syncButton,controls,confirmation,watch};
})();
