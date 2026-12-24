# 餐厅预订管理系统 v3.0

技术栈：Node.js + Express + 原生前端 + Supabase（PostgreSQL）

v3.0 升级重点：**管理与权限安全 / 防重单 / 容量管控 / 操作审计**。

## 功能

### 顾客端（匿名可访问）
- 表单：顾客姓名、电话、预订日期、预订时段、就餐人数、备注
- 时段按钮实时显示「余 X 位 / Y 单」，满员时段自动置灰不可选
- 提交成功返回预订编号与「待确认」状态；重复预订、容量不足给出明确中文提示
- 「查询我的预订」：凭手机号 + 日期查询，姓名脱敏展示

### 管理端（仅管理员，Supabase Auth 登录 + 白名单）
- 登录 / 登出；未登录访问管理页面或管理接口一律 401
- 顶部统计：今日有效预订数、就餐人数、容量占比、待确认 / 已确认 / 已取消数量
- 预订列表：创建时间倒序，支持状态筛选、日期筛选、姓名 / 电话 / 备注搜索
- 操作：确认到店、标记完成、取消（可填原因）、删除；已取消行加删除线、颜色变淡
- 时段容量设置：编辑各时段最大人数、最大笔数、启用状态并保存
- 安全与审计：最近 80 条 audit_logs；可修改管理员密码
- 手机号默认中间四位打码，点击「显示」才明文并写入审计

## 目录结构

```
restaurant-booking/
├── server/
│   ├── index.js        # Express 接口、鉴权与业务代理
│   └── supabase.js     # Supabase 客户端（仅 Publishable key）
├── public/
│   ├── index.html      # 顾客端 + 管理端单页
│   ├── styles.css      # 样式
│   └── app.js          # 前端逻辑
├── sql/
│   ├── 001_upgrade.sql # v3.0 完整迁移（安全整改 / 防重单 / 容量 / 审计 / 受控函数）
│   ├── schema.sql       # v2.0 基线建表（参考）
│   └── rls.sql          # 已废弃的匿名策略说明
├── .env.example
├── .gitignore
├── vercel.json
└── package.json
```

## 一、准备 Supabase 数据库

1. 登录 https://supabase.com ，打开既有项目 `restaurant-booking`。
2. 打开 SQL Editor，执行 `sql/001_upgrade.sql`（幂等，可重复执行）。
3. 在 Authentication → Users 新建管理员邮箱与密码。
4. 在 SQL Editor 把该用户的 uid 加入白名单：
   ```sql
   INSERT INTO public.admin_users (uid, display_name)
   VALUES ('粘贴管理员UUID', '店长')
   ON CONFLICT DO NOTHING;
   ```
5. 在 Project Settings → API Keys 复制 Project URL 与 Publishable key（`sb_publishable_...`）。

## 二、本地运行

```bash
npm install
cp .env.example .env   # Windows 复制 .env.example 为 .env，填入上面两个凭据
npm start
```

浏览器打开 http://localhost:3000 。

## 三、环境变量

| 名称 | 说明 |
| --- | --- |
| `SUPABASE_URL` | Supabase 项目地址 |
| `SUPABASE_ANON_KEY` | Publishable key（`sb_publishable_` 开头），**禁止填 secret key** |
| `NODE_ENV` | 生产环境填 `production` |
| `CLIENT_BASE_PATH` | 前端根路径，默认 `/` |
| `PORT` | 本地端口，默认 3000 |

## 四、部署到 Vercel

1. 把代码推送到 GitHub 仓库。
2. 登录 https://vercel.com → Add New → Project，导入该仓库。
3. Environment Variables 只配置 `SUPABASE_URL`、`SUPABASE_ANON_KEY`、`NODE_ENV=production`、`CLIENT_BASE_PATH=/`，**不含任何 secret key**。
4. 点 Deploy，完成后访问分配的 `https://xxx.vercel.app`。

## 五、安全说明

- 匿名角色 `anon` 不能直接 SELECT / INSERT / UPDATE / DELETE `reservations` 表，
  只能调用 `get_slot_availability`、`lookup_my_reservations`、`create_reservation_safe` 三个受控函数。
- 所有增删改由数据库触发器强制写入 `audit_logs`；管理端主动操作（查看明文、调容量、改密码）单独留痕。
- `.env` 已在 `.gitignore` 中，不会提交到仓库。
