-- Correct only the original WeBuy demo item. Do not overwrite a seller's later edits.
update public.products
   set category_id = 'thiet-bi-dien-tu'
 where id = '7'
   and store_id = '00000000-0000-4000-8000-000000000001'
   and slug = 'tai-nghe-chup-tai-cozy-sound-7'
   and name = 'Tai nghe chụp tai Cozy Sound'
   and category_id = 'thiet-bi-gia-dung'
   and exists (select 1 from public.categories where id = 'thiet-bi-dien-tu');
