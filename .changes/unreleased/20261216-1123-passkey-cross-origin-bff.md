---
type: fixed
---
修复 Passkey 在跨源 Web Component + BFF 场景下因校验来源仅包含认证域而拒绝业务域 origin 的问题；现在仅放行与 rpID 同域的受信任 origin
