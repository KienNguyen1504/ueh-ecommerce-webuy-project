-- Hạn nhóm do người mua chọn, tính theo số giờ nguyên từ 12 giờ.
-- Chỉ sửa điều kiện kiểm tra, giữ nguyên quyền và phần xử lý giao dịch hiện có.
do $migration$
declare
  fn regprocedure := 'public.run_buying_group_request(text,uuid,jsonb)'::regprocedure;
  definition text := pg_get_functiondef(fn);
  previous_rule constant text := $old$(p_payload -> 'durationHours') not in ('1','6','12','24','48','72','168')$old$;
  new_rule constant text := $new$not (
           (p_payload ->> 'durationHours') ~ '^[0-9]+$'
           and case when jsonb_typeof(p_payload -> 'durationHours') = 'number'
             then (p_payload -> 'durationHours')::numeric between 12 and 2147483647
             else false end
         )$new$;
begin
  if strpos(definition,new_rule) > 0 then return; end if;
  if strpos(definition,previous_rule) = 0 then
    raise exception 'Hàm tạo nhóm đã thay đổi. Cần đối chiếu trước khi cập nhật.';
  end if;
  -- Giới hạn trên là kiểu integer của make_interval(hours), không phải hạn nghiệp vụ.
  execute replace(definition,previous_rule,new_rule);
  if strpos(pg_get_functiondef(fn),new_rule) = 0 then
    raise exception 'Không xác nhận được quy tắc hạn nhóm mới.';
  end if;
end;
$migration$;