<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/logos/auth/horizontal-dark.svg">
    <img src="./docs/brand/logos/auth/horizontal-light.svg" alt="Band Auth" width="240">
  </picture>
</p>

# Band Auth

**English** · [简体中文](./README.zh-CN.md)

Let customers sign in once across your website and dashboard while keeping another brand’s accounts separate. Band Auth gives you one place to manage user pools, sign-in methods and the look of each app’s login page.

[Overview](https://api.band/auth/en/) · [Compare identity providers](https://api.band/auth/en/#compare) · [MIT license](./LICENSE)

## Decide which apps share accounts

| What you need | How to set it up |
| --- | --- |
| One sign-in for a website and its dashboard | Use the same user pool and authentication domain. Connect both apps through OpenID Connect. |
| Independent membership for each brand | Give each brand a separate user pool to isolate accounts and sessions. |
| Shared accounts with a different login page for each app | Set branding per app. Use the hosted page, embed React components or build your own form. |

## Connect an app

Start with the [integration guide](./docs/TENANT-INTEGRATION-GUIDE.md) and [examples](./examples/). Most technical guides are in Chinese.

- [Hosted sign-in](./examples/hosted-oidc/) redirects users to the sign-in page and back to your app.
- [Embedded React](./examples/react-embedded/) keeps the sign-in flow inside your app.
- [Custom forms](./examples/custom-headless-ui/) give you control over the interface.
- Explore the [SDKs](./sdks/), [server integration](./docs/SERVER-SDK.md), [admin widgets](./docs/ADMIN-WIDGETS.md) and [webhooks](./docs/WEBHOOKS.md).

## Self-hosting

You can deploy Band Auth using the [Cloudflare Workers and D1 example](./docs/DEPLOY-cloudflare.md). For other environments, check runtime APIs, database bindings and domain configuration first. You may need to adapt the deployment scripts and storage layer.

## Local development

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm verify
corepack pnpm test:idp
corepack pnpm test:e2e
```

See the [architecture overview](./docs/PRODUCT-OVERVIEW.md), [test matrix](./tests/FR-TEST-MATRIX.md) and [upgrade guide](./UPGRADING.md).

## License and acknowledgments

Band Auth uses the [MIT license](./LICENSE). Thank you to Bereket Engida and the [Better Auth](https://github.com/better-auth/better-auth) contributors for the authentication core. Band Auth adds tenant management, user pool isolation and per-app branding. We also thank the [better-auth-ui](https://github.com/daveycodez/better-auth-ui) maintainers and contributors for the components and interactions adapted in our SDKs.

[Third-party copyright and license notices](./THIRD_PARTY_NOTICES.md)
