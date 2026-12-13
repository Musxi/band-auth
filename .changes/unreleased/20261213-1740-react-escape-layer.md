---
type: fixed
---
修复 React 登录弹窗与组织切换菜单的 Escape 事件处理，避免关闭非顶层弹层。下游影响：使用相关 React SDK 组件时，嵌套对话框按预期逐层关闭。
