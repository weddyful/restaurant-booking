const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('缺少环境变量 SUPABASE_URL 或 SUPABASE_ANON_KEY，请参考 .env.example 配置 .env');
}

// 仅使用 Publishable key（sb_publishable_...），服务端严禁使用 service_role / secret key
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

// 基于登录用户的访问令牌构造带 Authorization 的客户端（管理端鉴权用）
function authedClient(accessToken) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } }
  });
}

module.exports = { supabase, authedClient };
