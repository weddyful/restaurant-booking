-- 打开 RLS 并放行匿名读写（教学演示用）
-- 正式项目请改为“登录用户才能操作自己的数据”

alter table reservations enable row level security;

create policy "Allow anon read" on reservations for select using (true);
create policy "Allow anon insert" on reservations for insert with check (true);
create policy "Allow anon update" on reservations for update using (true) with check (true);
create policy "Allow anon delete" on reservations for delete using (true);

-- 若提示 policy already exists 不影响，说明之前已建过。
