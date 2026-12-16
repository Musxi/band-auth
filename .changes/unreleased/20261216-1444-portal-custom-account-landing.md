---
type: fixed
---
修复托管门户登录落地与直接访问 /account 未按 accountUiMode=custom/customAccountUrl 分流：登录成功、自动登录与直接访问托管账号页均安全跳转自定义账号中心并透传 client_id/return_to/redirect/oauth_query，同时服务端 custom-ui-redirect 仅在 accountUiMode=custom 时改写默认 /account（embedded/hosted 保持托管页）。
