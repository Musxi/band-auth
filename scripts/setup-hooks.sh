#!/bin/sh
# 每台机器克隆后执行一次：启用仓库内的 Git 钩子（与使用哪个 AI 应用无关）。
cd "$(dirname "$0")/.." || exit 1
chmod +x .githooks/* 2>/dev/null
git config core.hooksPath .githooks
echo "已启用 .githooks/（pre-commit / pre-push / post-checkout）"
