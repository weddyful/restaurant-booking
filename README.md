# 餐厅预订管理系统

技术栈：Node.js + Express + 原生前端 + Supabase（PostgreSQL）

## 功能

- 表单填写顾客姓名、电话、预订日期、预订时段、就餐人数、备注并提交预订
- 预订列表按创建时间倒序显示，展示姓名、电话、日期、时段、人数、状态
- 状态流转：待确认 → 已确认 → 已完成；可取消预订；可删除记录
- 按状态筛选：全部 / 待确认 / 已确认 / 已完成 / 已取消
- 已取消的预订文字加删除线、颜色变淡
- 顶部统计面板：总订单、总人数及各状态数量
- 数据存放在 Supabase 云端数据库，刷新页面不丢失

## 目录结构

```
restaurant-booking/
├── server/
│   ├── index.js        # Express 接口与静态资源
│   └── supabase.js     # Supabase 客户端
├── public/
│   ├── index.html      # 前端页面
│   ├── styles.css      # 样式
│   └── app.js          # 前端逻辑
├── sql/
│   ├── schema.sql      # 建表 SQL
│   └── rls.sql         # RLS 访问策略 SQL
├── .env.example        # 环境变量示例
├── .gitignore
└── package.json
```

## 一、准备 Supabase 数据库

1. 登录 https://supabase.com ，新建项目 `restaurant-booking`，区域选 Singapore。
2. 打开 SQL Editor，依次执行 `sql/schema.sql` 与 `sql/rls.sql`。
3. 在 Project Settings → API Keys 中复制：
   - Project URL（`https://xxxxxxxx.supabase.co`）
   - Publishable key（`sb_publishable_xxxxxxxx`）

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
| `SUPABASE_ANON_KEY` | Publishable key（`sb_publishable_` 开头） |
| `NODE_ENV` | 生产环境填 `production` |
| `CLIENT_BASE_PATH` | 前端根路径，默认 `/` |
| `PORT` | 本地端口，默认 3000 |

## 四、部署到 Vercel

1. 把代码推送到 GitHub 仓库（公开）。
2. 登录 https://vercel.com → Add New → Project，导入该仓库。
3. 在 Environment Variables 中填写 `SUPABASE_URL`、`SUPABASE_ANON_KEY`、`NODE_ENV=production`、`CLIENT_BASE_PATH=/`。
4. 点 Deploy，完成后访问分配的 `https://xxx.vercel.app`。

## 五、验证清单

- [ ] 能添加、确认到店、取消、筛选预订
- [ ] Supabase Table Editor 中能看到 `reservations` 表与数据
- [ ] GitHub 仓库中没有 `.env` 文件
- [ ] Vercel 网址可正常打开，新增数据能在 Supabase 中查到
- [ ] 关掉浏览器再打开，数据仍然存在
