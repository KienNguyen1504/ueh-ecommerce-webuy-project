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
  const next = o => o.status==='PAID_DEMO' && o.canManageShipment!==false ? (actions[state(o)] || []) : [];
  const canSync = o => o.status==='PAID_DEMO' && o.canManageShipment!==false && o.trackingCode && o.carrier==='GHN'
    && !['WAITING_GROUP','DELIVERED','RETURNED','CARRIER_CANCELLED','EXCEPTION'].includes(state(o));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date = v => new Date(v).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
  function summary(o) {
    const key = state(o);
    const operator = {ADMIN:'Admin',SELLER:'Shop'}[o.shipmentSource];
    const carrier = o.ghnStatus ? 'GHN · '+(ghn[o.ghnStatus] || o.ghnStatus) : '';
    const detail = operator ? operator+' cập nhật' :
      (o.ghnStatus && ghn[o.ghnStatus]===labels[key] ? 'GHN' : carrier);
    return `<div class="delivery-info" data-delivery-state="${esc(key)}">
      <strong class="delivery-tag">${esc(labels[key] || 'Chưa xử lý')}</strong>
      ${o.trackingCode ? `<span>Mã vận đơn <b>${esc(o.trackingCode)}</b></span>` :
        o.status==='PAID_DEMO' && key!=='WAITING_GROUP' ? '<span>Chưa có mã vận đơn</span>' : ''}
      ${detail ? `<small>${esc(detail)}${o.shipmentUpdatedAt?' · '+date(o.shipmentUpdatedAt):''}</small>` : ''}
      ${o.expectedDeliveryAt && ['WAITING_PICKUP','SHIPPING'].includes(key) ? `<small>Dự kiến giao ${date(o.expectedDeliveryAt)}</small>` : ''}
    </div>`;
  }
  const syncButton = o => canSync(o) ? `<button type="button" class="delivery-action" data-sync-ghn="${esc(o.id)}">Đồng bộ GHN</button>` : '';
  function controls(o,seller=false) {
    const attr = seller ? 'data-sc-ship' : 'data-ship';
    return `<div class="delivery-actions">${syncButton(o)}
      ${next(o).map(to=>`<button type="button" class="delivery-action ${to==='RETURNED'?'is-return':'is-next'}"
        ${attr}="${esc(o.id)}" data-next="${to}">${to==='SHIPPING'?'Bắt đầu giao':to==='DELIVERED'?'Xác nhận đã giao':'Xác nhận hoàn hàng'}</button>`).join('')}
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
  window.WeBuyShipping = {labels,state,next,summary,syncButton,controls,confirmation,watch};
})();
