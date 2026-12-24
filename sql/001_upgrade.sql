-- =============================================================================
-- 餐厅预订管理系统 v3.0 升级迁移（适用于原手册 Supabase 技术栈）
-- 升级重点：管理与权限安全 / 防重单 / 容量管控 / 操作审计
-- 执行方式：Supabase 控制台 → SQL Editor → New query → 粘贴全文 → Run
-- 建议先备份 v2.0 数据；本脚本可重复执行（幂等）。
-- =============================================================================

-- 0. 撤销 v2.0 手册中「任何人可读写」的危险 RLS 策略（关键！）
DROP POLICY IF EXISTS "Allow anon read"   ON public.reservations;
DROP POLICY IF EXISTS "Allow anon insert" ON public.reservations;
DROP POLICY IF EXISTS "Allow anon update" ON public.reservations;
DROP POLICY IF EXISTS "Allow anon delete" ON public.reservations;

REVOKE ALL ON TABLE public.reservations FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reservations TO authenticated;

-- 1. 扩展 reservations 表字段
ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS phone_normalized text,
  ADD COLUMN IF NOT EXISTS cancel_reason    text,
  ADD COLUMN IF NOT EXISTS updated_at       timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_by       uuid,
  ADD COLUMN IF NOT EXISTS updated_by       uuid;

-- 回填历史数据的归一化手机号
UPDATE public.reservations
SET phone_normalized = regexp_replace(phone, '[\s\-()＋+]', '', 'g')
WHERE phone_normalized IS NULL;

ALTER TABLE public.reservations
  ALTER COLUMN phone_normalized SET NOT NULL;

-- 部分唯一索引：同一手机号 + 日期 + 时段，未取消的预订只能存在一条
CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_active_dedup
  ON public.reservations (phone_normalized, booking_date, booking_time)
  WHERE status <> '已取消';

CREATE INDEX IF NOT EXISTS idx_reservations_date_slot
  ON public.reservations (booking_date, booking_time);

-- 2. 时段容量配置表（人数 + 笔数双上限）
CREATE TABLE IF NOT EXISTS public.slot_capacity (
  booking_time  text PRIMARY KEY,
  max_guests    integer NOT NULL CHECK (max_guests BETWEEN 1 AND 500),
  max_bookings  integer NOT NULL CHECK (max_bookings BETWEEN 1 AND 200),
  enabled       boolean NOT NULL DEFAULT true,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.slot_capacity (booking_time, max_guests, max_bookings) VALUES
  ('11:00-13:00', 40, 10),
  ('13:00-15:00', 30,  8),
  ('17:00-19:00', 40, 10),
  ('19:00-21:00', 40, 10),
  ('21:00-22:30', 20,  5)
ON CONFLICT (booking_time) DO NOTHING;

-- 3. 管理员白名单与审计日志
CREATE TABLE IF NOT EXISTS public.admin_users (
  uid         uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '管理员',
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id          bigint generated always as identity PRIMARY KEY,
  actor       uuid,
  actor_label text NOT NULL,
  action      text NOT NULL,
  target      text,
  detail      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs (created_at DESC);

-- 4. 行级安全：开启并收紧
ALTER TABLE public.reservations   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slot_capacity  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs     ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.slot_capacity, public.admin_users, public.audit_logs FROM anon;
GRANT SELECT ON TABLE public.slot_capacity TO authenticated;
GRANT ALL ON TABLE public.slot_capacity TO authenticated;
GRANT SELECT ON TABLE public.admin_users TO authenticated;
GRANT SELECT ON TABLE public.audit_logs TO authenticated;

-- 判断当前登录用户是否为管理员（SECURITY DEFINER 避免递归 RLS）
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE uid = auth.uid() AND active = true
  );
$$;

DROP POLICY IF EXISTS "Admin full access reservations" ON public.reservations;
CREATE POLICY "Admin full access reservations" ON public.reservations
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin full access slot_capacity" ON public.slot_capacity;
CREATE POLICY "Admin full access slot_capacity" ON public.slot_capacity
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin read admin_users" ON public.admin_users;
CREATE POLICY "Admin read admin_users" ON public.admin_users
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "Admin read audit_logs" ON public.audit_logs;
CREATE POLICY "Admin read audit_logs" ON public.audit_logs
  FOR SELECT TO authenticated USING (public.is_admin());

-- 5. 审计触发器：任何对预订的增删改都强制留痕
CREATE OR REPLACE FUNCTION public.log_reservation_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor_label text;
BEGIN
  SELECT COALESCE(display_name, '访客') INTO v_actor_label
  FROM public.admin_users WHERE uid = auth.uid();
  IF v_actor_label IS NULL THEN v_actor_label := '访客'; END IF;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.audit_logs (actor, actor_label, action, target, detail)
    VALUES (auth.uid(), v_actor_label, '提交预订', '#' || NEW.id::text,
            NEW.booking_date || ' ' || NEW.booking_time || ' ' || NEW.guests || '人');
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    INSERT INTO public.audit_logs (actor, actor_label, action, target, detail)
    VALUES (auth.uid(), v_actor_label, '变更预订状态', '#' || NEW.id::text,
            OLD.status || ' → ' || NEW.status ||
            CASE WHEN NEW.cancel_reason IS NOT NULL AND NEW.cancel_reason <> ''
                 THEN '（' || NEW.cancel_reason || '）' ELSE '' END);
    RETURN NEW;
  ELSE
    INSERT INTO public.audit_logs (actor, actor_label, action, target, detail)
    VALUES (auth.uid(), v_actor_label, '删除预订', '#' || OLD.id::text,
            OLD.booking_date || ' ' || OLD.booking_time || ' ' || OLD.customer_name);
    RETURN OLD;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_reservation_change ON public.reservations;
CREATE TRIGGER trg_log_reservation_change
  AFTER INSERT OR UPDATE OR DELETE ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.log_reservation_change();

-- 6. 公开只读函数：时段余量（不暴露任何客户信息）
CREATE OR REPLACE FUNCTION public.get_slot_availability(p_date date)
RETURNS TABLE (
  booking_time      text,
  enabled           boolean,
  max_guests        integer,
  max_bookings      integer,
  used_guests       bigint,
  used_bookings     bigint,
  remaining_guests  integer,
  remaining_bookings integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT s.booking_time, s.enabled, s.max_guests, s.max_bookings,
         COALESCE(u.used_guests, 0)::bigint,
         COALESCE(u.used_bookings, 0)::bigint,
         GREATEST(0, s.max_guests - COALESCE(u.used_guests, 0)::integer) AS remaining_guests,
         GREATEST(0, s.max_bookings - COALESCE(u.used_bookings, 0)::integer) AS remaining_bookings
  FROM public.slot_capacity s
  LEFT JOIN (
    SELECT booking_time, SUM(guests) AS used_guests, COUNT(*) AS used_bookings
    FROM public.reservations
    WHERE booking_date = p_date AND status <> '已取消'
    GROUP BY booking_time
  ) u ON u.booking_time = s.booking_time
  ORDER BY s.booking_time;
$$;

-- 7. 公开只读函数：凭手机号 + 日期查询本人订单（姓名脱敏）
CREATE OR REPLACE FUNCTION public.lookup_my_reservations(p_phone text, p_date date)
RETURNS TABLE (
  id bigint, customer_name_masked text, booking_date date,
  booking_time text, guests integer, status text, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.id,
         left(r.customer_name, 1) || repeat('*', greatest(0, char_length(r.customer_name) - 1)),
         r.booking_date, r.booking_time, r.guests, r.status, r.created_at
  FROM public.reservations r
  WHERE r.phone_normalized = regexp_replace(p_phone, '[\s\-()＋+]', '', 'g')
    AND r.booking_date = p_date
  ORDER BY r.created_at DESC;
$$;

-- 8. 公开写入唯一入口：原子校验「防重单 + 容量上限」后写入
CREATE OR REPLACE FUNCTION public.create_reservation_safe(
  p_customer_name text,
  p_phone         text,
  p_booking_date  date,
  p_booking_time  text,
  p_guests        integer,
  p_note          text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_slot       public.slot_capacity%ROWTYPE;
  v_norm_phone text;
  v_used_g     bigint := 0;
  v_used_b     bigint := 0;
  v_dup        bigint;
  v_id         bigint;
BEGIN
  -- 输入校验
  v_norm_phone := regexp_replace(coalesce(p_phone, ''), '[\s\-()＋+]', '', 'g');
  IF char_length(trim(coalesce(p_customer_name, ''))) NOT BETWEEN 2 AND 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', '请填写 2～30 字的顾客姓名');
  END IF;
  IF v_norm_phone !~ '^(1[3-9][0-9]{9}|0[0-9]{2,3}[0-9]{7,8})$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', '请填写有效的手机号或固定电话');
  END IF;
  IF p_booking_date < current_date OR p_booking_date > current_date + 60 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_DATE', 'message', '只能预订今天起 60 天内的日期');
  END IF;
  IF p_guests IS NULL OR p_guests NOT BETWEEN 1 AND 20 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_INPUT', 'message', '就餐人数须为 1～20 人');
  END IF;

  -- 行锁保证同一时段并发提交不会超卖
  SELECT * INTO v_slot FROM public.slot_capacity
  WHERE booking_time = p_booking_time AND enabled = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_SLOT', 'message', '所选时段不存在或已暂停');
  END IF;

  -- 防重单
  SELECT id INTO v_dup FROM public.reservations
  WHERE phone_normalized = v_norm_phone
    AND booking_date = p_booking_date
    AND booking_time = p_booking_time
    AND status <> '已取消'
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE_BOOKING',
      'message', '该手机号在此日期和时段已有有效预订，请勿重复提交');
  END IF;

  -- 容量校验
  SELECT COALESCE(SUM(guests), 0), COUNT(*)
    INTO v_used_g, v_used_b
  FROM public.reservations
  WHERE booking_date = p_booking_date AND booking_time = p_booking_time AND status <> '已取消';

  IF v_used_b >= v_slot.max_bookings OR v_used_g + p_guests > v_slot.max_guests THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SLOT_FULL',
      'message', format('该时段名额不足（剩余 %s 单 / %s 位），请换一个时段',
        greatest(0, v_slot.max_bookings - v_used_b), greatest(0, v_slot.max_guests - v_used_g)));
  END IF;

  INSERT INTO public.reservations
    (customer_name, phone, phone_normalized, booking_date, booking_time,
     guests, status, note, created_by)
  VALUES
    (trim(p_customer_name), v_norm_phone, v_norm_phone, p_booking_date, p_booking_time,
     p_guests, '待确认', nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', '待确认',
    'message', '预订提交成功，请等待店员确认');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE_BOOKING',
    'message', '该手机号在此日期和时段已有有效预订，请勿重复提交');
END;
$$;

-- 9. 授权给匿名访客的仅是两个只读函数 + 一个受控写入函数
GRANT EXECUTE ON FUNCTION public.get_slot_availability(date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_my_reservations(text, date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_reservation_safe(text, text, date, text, integer, text) TO anon, authenticated;

-- 10. 将指定管理员加入白名单（把 UUID 换成 Supabase Authentication → Users 里的真实 uid）
-- 先在 Supabase Authentication → Users 新建管理员邮箱密码，再执行：
-- INSERT INTO public.admin_users (uid, display_name) VALUES ('粘贴管理员UUID', '店长') ON CONFLICT DO NOTHING;

-- 完成提示
SELECT 'v3.0 升级完成：匿名读写已关闭，预订须经 create_reservation_safe 提交' AS result;
