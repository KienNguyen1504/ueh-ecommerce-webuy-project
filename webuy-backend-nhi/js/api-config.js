/* WeBuy | Cấu hình kết nối backend (dùng chung cho mọi trang).
 *
 * mode:
 *   'mock'     -> chạy giả lập ngay trên trình duyệt (localStorage), không cần internet. Dùng khi chưa có Supabase.
 *   'supabase' -> gọi backend thật. Cần điền supabaseUrl và supabaseKey bên dưới.
 *
 * supabaseKey là khóa "publishable" (anon key) — được phép để trong code frontend.
 * TUYỆT ĐỐI KHÔNG dán "secret key" / "service_role key" vào file này.
 *
 * Muốn thử nhanh chế độ khác mà không sửa file: mở Console và gõ
 *   localStorage.setItem('webuy_api_mode', 'supabase'); location.reload();
 *   localStorage.removeItem('webuy_api_mode'); location.reload();   // quay về theo file này
 */
window.WEBUY_API_CONFIG = {
  mode: 'supabase',
  supabaseUrl: 'https://exctqbouxwywidgeufaq.supabase.co',
  supabaseKey: 'sb_publishable_UVPgQky67mZtdSTYGa4VEw_2l3oyw6i',
  storageBucket: 'store-assets',
  supabaseJsUrl: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
};
