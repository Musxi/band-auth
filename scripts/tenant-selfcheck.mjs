#!/usr/bin/env node
/**
 * 仓库源码内薄入口：直接转发至 `@band-auth/server` 随包交付的 `band-auth-selfcheck` CLI。
 * 外部租户项目可直接运行：`npx band-auth-selfcheck --issuer https://auth.example.com`
 */
import "../sdks/server/bin/band-auth-selfcheck.mjs";
