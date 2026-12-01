-- Accounting integrity fixes for Malak Beauty Salon.
-- Apply this script in Supabase SQL Editor only after reviewing the target project.
-- This is intentionally additive and does not modify or delete existing business rows.

-- Preserve the invoice cutover time so old bookings are not backfilled.
create table if not exists private.accounting_settings (
  setting_key text primary key,
  setting_value timestamptz not null
);
revoke all on table private.accounting_settings from public, anon, authenticated;
insert into private.accounting_settings (setting_key, setting_value)
values ('invoice_revenue_cutover_at', transaction_timestamp())
on conflict (setting_key) do nothing;

-- Legacy bookings keep the completed-only rule; invoices created after cutover
-- become revenue immediately, regardless of appointment status.
create or replace function private.sync_booking_revenue(p_booking_id bigint)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_booking public.bookings%rowtype;
  v_service_total numeric(12,2);
  v_service_count bigint;
  v_revenue numeric(12,2);
  v_revenue_date date;
  v_cutover timestamptz;
begin
  select * into v_booking from public.bookings where id = p_booking_id;
  if not found then
    delete from public.booking_revenues where booking_id = p_booking_id;
    return;
  end if;
  select s.setting_value into v_cutover
  from private.accounting_settings s
  where s.setting_key = 'invoice_revenue_cutover_at';
  if v_cutover is null then
    raise exception 'تاريخ بدء تسجيل الإيراد غير مضبوط.';
  end if;
  if v_booking.created_at is null or v_booking.created_at < v_cutover then
    if v_booking.status <> 'completed' then
      delete from public.booking_revenues where booking_id = p_booking_id;
      return;
    end if;
  end if;
  select count(*), coalesce(sum(bs.price), 0)
    into v_service_count, v_service_total
  from public.booking_services bs where bs.booking_id = p_booking_id;
  if v_service_count = 0 then
    select coalesce(s.price, 0) into v_service_total
    from public.services s where s.id = v_booking.service_id;
    v_service_total := coalesce(v_service_total, 0);
  end if;
  v_revenue := greatest(0, v_service_total - coalesce(v_booking.discount_amount, 0));
  select br.revenue_date into v_revenue_date
  from public.booking_revenues br where br.booking_id = p_booking_id;
  if v_revenue_date is null then
    if v_booking.created_at >= v_cutover then
      v_revenue_date := (v_booking.created_at at time zone 'Africa/Cairo')::date;
    else
      v_revenue_date := (timezone('Africa/Cairo', now()))::date;
    end if;
  end if;
  insert into public.booking_revenues (booking_id, amount, revenue_date)
  values (p_booking_id, v_revenue, v_revenue_date)
  on conflict (booking_id) do update set amount = excluded.amount;
end;
$function$;


create table if not exists public.booking_invoice_requests (
  request_id uuid primary key,
  booking_id bigint not null unique references public.bookings(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.booking_invoice_requests enable row level security;
revoke all on table public.booking_invoice_requests from public, anon, authenticated;

-- Financial rows are writable only through the checked, transactional RPCs below.
-- Keep existing SELECT grants/policies intact.
revoke insert, update, delete on table
  public.bookings,
  public.booking_services,
  public.booking_payments,
  public.booking_revenues
from public, anon, authenticated;

create or replace function public.create_booking_invoice(
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_booking_date date,
  p_booking_time time without time zone,
  p_notes text,
  p_expected_subtotal numeric,
  p_discount_amount numeric,
  p_payment_method text,
  p_service_ids jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_existing_booking_id bigint;
  v_customer_id bigint;
  v_booking_id bigint;
  v_service_count integer;
  v_requested_count integer;
  v_subtotal numeric(12,2);
  v_discount numeric(12,2) := coalesce(p_discount_amount, 0);
  v_net_total numeric(12,2);
  v_phone text := nullif(btrim(p_customer_phone), '');
begin
  if v_user_id is null or private.current_profile_role() is null then
    raise exception 'الحساب غير مفعل أو لا يملك صلاحية إنشاء الفواتير.';
  end if;
  if p_request_id is null then
    raise exception 'معرّف عملية الحفظ مطلوب.';
  end if;

  select r.booking_id into v_existing_booking_id
  from public.booking_invoice_requests r
  where r.request_id = p_request_id and r.created_by = v_user_id;
  if found then
    return (
      select jsonb_build_object(
        'booking_id', b.id,
        'net_total', greatest(0, coalesce((select sum(bs.price) from public.booking_services bs where bs.booking_id = b.id), 0) - coalesce(b.discount_amount,0))
      )
      from public.bookings b where b.id = v_existing_booking_id
    );
  end if;
  if exists (
    select 1 from public.booking_invoice_requests r
    where r.request_id = p_request_id
  ) then
    raise exception 'معرّف عملية الحفظ مستخدم بالفعل.';
  end if;

  if nullif(btrim(p_customer_name), '') is null then
    raise exception 'اسم العميلة مطلوب.';
  end if;
  if v_phone is not null and v_phone !~ '^[0-9]{11}$' then
    raise exception 'رقم الهاتف يجب أن يتكون من 11 رقمًا.';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'instapay', 'vodafone_cash') then
    raise exception 'طريقة الدفع غير معتمدة.';
  end if;
  if v_discount < 0 then
    raise exception 'قيمة الخصم لا يمكن أن تكون سالبة.';
  end if;
  if p_expected_subtotal is null or p_expected_subtotal < 0 then
    raise exception 'إجمالي الخدمات المعروض غير صحيح.';
  end if;
  if p_service_ids is null or jsonb_typeof(p_service_ids) is distinct from 'array' then
    raise exception 'قائمة الخدمات غير صحيحة.';
  end if;
  if jsonb_array_length(p_service_ids) = 0 then
    raise exception 'يجب اختيار خدمة واحدة على الأقل.';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_service_ids) x(value)
    where x.value !~ '^[0-9]+$'
  ) then
    raise exception 'قائمة الخدمات تحتوي على رقم غير صحيح.';
  end if;

  select count(*), coalesce(sum(s.price), 0)
    into v_service_count, v_subtotal
  from public.services s
  where s.active = true
    and s.id in (select x.value::bigint from jsonb_array_elements_text(p_service_ids) x(value));

  select count(*) into v_requested_count
  from jsonb_array_elements_text(p_service_ids);

  if v_service_count <> v_requested_count then
    raise exception 'بعض الخدمات المختارة غير موجودة أو غير مفعلة.';
  end if;
  if (select count(distinct x.value) from jsonb_array_elements_text(p_service_ids) x(value)) <> v_requested_count then
    raise exception 'لا يمكن إضافة الخدمة نفسها أكثر من مرة في الفاتورة.';
  end if;
  if p_expected_subtotal <> v_subtotal then
    raise exception 'تغير سعر إحدى الخدمات بعد فتح الفاتورة. حدّثي الصفحة وراجعي الأسعار قبل الحفظ.';
  end if;
  if v_discount > v_subtotal then
    raise exception 'قيمة الخصم أكبر من إجمالي الخدمات.';
  end if;
  v_net_total := v_subtotal - v_discount;

  if v_phone is not null then
    insert into public.customers (full_name, phone)
    values (btrim(p_customer_name), v_phone)
    on conflict (phone) do update
      set full_name = case
        when nullif(btrim(public.customers.full_name), '') is null
          then excluded.full_name
        else public.customers.full_name
      end
    returning id into v_customer_id;
  else
    select c.id into v_customer_id
    from public.customers c
    where c.phone is null and lower(btrim(c.full_name)) = lower(btrim(p_customer_name))
    order by c.id
    limit 1;
    if v_customer_id is null then
      insert into public.customers (full_name, phone)
      values (btrim(p_customer_name), null)
      returning id into v_customer_id;
    end if;
  end if;

  insert into public.bookings (
    customer_id, service_id, booking_date, booking_time, status, notes, discount_amount
  )
  select
    v_customer_id,
    (select x.value::bigint from jsonb_array_elements_text(p_service_ids) with ordinality x(value, ord) order by x.ord limit 1),
    coalesce(p_booking_date, (timezone('Africa/Cairo', now()))::date),
    coalesce(p_booking_time, (timezone('Africa/Cairo', now()))::time),
    'pending',
    coalesce(p_notes, ''),
    v_discount
  returning id into v_booking_id;

  insert into public.booking_services (booking_id, service_id, price)
  select v_booking_id, s.id, s.price
  from public.services s
  where s.active = true
    and s.id in (select x.value::bigint from jsonb_array_elements_text(p_service_ids) x(value));

  if v_net_total > 0 then
    insert into public.booking_payments (
      booking_id, amount, payment_method, payment_date, notes
    ) values (
      v_booking_id, v_net_total, p_payment_method, (timezone('Africa/Cairo', now()))::date, 'تحصيل الفاتورة عند إنشائها'
    );
  end if;

  -- Recognize revenue immediately when the invoice is created, independent of appointment status.
  insert into public.booking_revenues (booking_id, amount, revenue_date)
  values (v_booking_id, v_net_total, (timezone('Africa/Cairo', now()))::date)
  on conflict (booking_id) do update
    set amount = excluded.amount;

  insert into public.booking_invoice_requests (request_id, booking_id, created_by)
  values (p_request_id, v_booking_id, v_user_id);

  return jsonb_build_object(
    'booking_id', v_booking_id,
    'net_total', v_net_total,
    'payment_method', p_payment_method
  );
end;
$function$;

revoke all on function public.create_booking_invoice(uuid,text,text,date,time without time zone,text,numeric,numeric,text,jsonb) from public, anon, authenticated;
grant execute on function public.create_booking_invoice(uuid,text,text,date,time without time zone,text,numeric,numeric,text,jsonb) to authenticated;

create or replace function public.manager_update_booking(
  p_booking_id bigint, p_customer_id bigint, p_booking_date date,
  p_booking_time time without time zone, p_status text, p_notes text,
  p_discount_amount numeric, p_service_lines jsonb
) returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_first_service_id bigint;
  v_subtotal numeric(12,2);
  v_old_subtotal numeric(12,2);
  v_old_discount numeric(12,2);
  v_net_total numeric(12,2);
  v_old_net numeric(12,2);
  v_paid_total numeric(12,2);
  v_revenue_date date;
  v_service_count integer;
begin
  if not private.is_manager() then
    raise exception 'هذه العملية متاحة للمدير فقط.';
  end if;
  if p_status is null or p_status not in ('pending','cancelled') then
    raise exception 'حالة الحجز غير صحيحة.';
  end if;
  if coalesce(p_discount_amount, 0) < 0 then
    raise exception 'قيمة الخصم لا يمكن أن تكون سالبة.';
  end if;
  if p_service_lines is null or jsonb_typeof(p_service_lines) is distinct from 'array' then
    raise exception 'قائمة الخدمات أو الأسعار غير صحيحة.';
  end if;
  if jsonb_array_length(p_service_lines) = 0 then
    raise exception 'يجب اختيار خدمة واحدة على الأقل.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_service_lines) x(item)
    where coalesce(item->>'service_id','') !~ '^[0-9]+$'
       or coalesce(item->>'price','') !~ '^[0-9]+([.][0-9]{1,2})?$'
  ) then
    raise exception 'بيانات الخدمات أو الأسعار غير صحيحة.';
  end if;
  if (select count(*) from jsonb_array_elements(p_service_lines)) <>
     (select count(distinct item->>'service_id') from jsonb_array_elements(p_service_lines) x(item)) then
    raise exception 'لا يمكن تكرار الخدمة نفسها في الحجز.';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id) then
    raise exception 'العميلة المحددة غير موجودة.';
  end if;

  select coalesce(b.discount_amount,0)
    into v_old_discount
  from public.bookings b
  where b.id = p_booking_id
  for update;
  if not found then
    raise exception 'الحجز غير موجود.';
  end if;
  -- Preserve the original invoice-recognition date, even when appointment details are edited.
  select br.revenue_date into v_revenue_date
  from public.booking_revenues br
  where br.booking_id = p_booking_id;
  v_revenue_date := coalesce(v_revenue_date, (timezone('Africa/Cairo', now()))::date);

  select (item->>'service_id')::bigint into v_first_service_id
  from jsonb_array_elements(p_service_lines) with ordinality x(item, ord)
  order by ord limit 1;

  select count(*), coalesce(sum((item->>'price')::numeric), 0)
    into v_service_count, v_subtotal
  from jsonb_array_elements(p_service_lines) x(item)
  where exists (
    select 1 from public.services s where s.id = (item->>'service_id')::bigint
  );
  if v_service_count <> jsonb_array_length(p_service_lines) then
    raise exception 'إحدى الخدمات المحددة لم تعد موجودة.';
  end if;

  select coalesce(sum(bs.price),0) into v_old_subtotal
  from public.booking_services bs where bs.booking_id = p_booking_id;
  if not exists (select 1 from public.booking_services bs where bs.booking_id = p_booking_id) then
    select coalesce(s.price,0) into v_old_subtotal
    from public.bookings b
    left join public.services s on s.id = b.service_id
    where b.id = p_booking_id;
  end if;

  v_old_net := greatest(0, v_old_subtotal - v_old_discount);
  v_net_total := v_subtotal - coalesce(p_discount_amount,0);

  select coalesce(sum(bp.amount),0) into v_paid_total
  from public.booking_payments bp where bp.booking_id = p_booking_id;

  if p_status = 'cancelled' and (
    v_paid_total > 0
    or exists (select 1 from public.booking_revenues where booking_id = p_booking_id)
  ) then
    raise exception 'لا يمكن إلغاء فاتورة مسجلة ماليًا قبل تسجيل رد المبلغ أو إشعار دائن معتمد.';
  end if;

  if v_net_total is distinct from v_old_net
     and (v_paid_total > 0 or exists (select 1 from public.booking_revenues where booking_id = p_booking_id))
     and v_paid_total <> v_net_total then
    raise exception 'لا يمكن تغيير صافي الفاتورة لأن ذلك سيجعلها غير متطابقة مع التحصيل المسجل. يلزم تسجيل تسوية مالية أولاً.';
  end if;

  update public.bookings
  set customer_id = p_customer_id,
      service_id = v_first_service_id,
      booking_date = p_booking_date,
      booking_time = p_booking_time,
      status = p_status,
      notes = coalesce(p_notes,''),
      discount_amount = coalesce(p_discount_amount,0)
  where id = p_booking_id;

  delete from public.booking_services where booking_id = p_booking_id;
  insert into public.booking_services (booking_id, service_id, price)
  select p_booking_id, (item->>'service_id')::bigint, (item->>'price')::numeric
  from jsonb_array_elements(p_service_lines) x(item);

  if p_status <> 'cancelled' then
    -- Every invoice is already revenue; edits update the same row, never create a second one.
    insert into public.booking_revenues (booking_id, amount, revenue_date)
    values (p_booking_id, v_net_total, v_revenue_date)
    on conflict (booking_id) do update
      set amount = excluded.amount,
          revenue_date = excluded.revenue_date;
  end if;
end;
$function$;

revoke all on function public.manager_update_booking(bigint,bigint,date,time without time zone,text,text,numeric,jsonb) from public, anon, authenticated;
grant execute on function public.manager_update_booking(bigint,bigint,date,time without time zone,text,text,numeric,jsonb) to authenticated;

create or replace function public.manager_delete_booking(p_booking_id bigint)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not private.is_manager() then
    raise exception 'حذف الحجوزات متاح للمدير فقط.';
  end if;
  if not exists (select 1 from public.bookings where id = p_booking_id) then
    raise exception 'الحجز غير موجود.';
  end if;
  if exists (select 1 from public.booking_payments where booking_id = p_booking_id)
     or exists (select 1 from public.booking_revenues where booking_id = p_booking_id) then
    raise exception 'لا يمكن حذف حجز له تحصيل أو إيراد مسجل. احتفظ بالسجل المالي واستخدم إجراء تسوية معتمد.';
  end if;
  delete from public.booking_services where booking_id = p_booking_id;
  delete from public.bookings where id = p_booking_id;
end;
$function$;

revoke all on function public.manager_delete_booking(bigint) from public, anon, authenticated;
grant execute on function public.manager_delete_booking(bigint) to authenticated;
