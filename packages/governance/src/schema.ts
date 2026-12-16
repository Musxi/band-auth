/**
 * 平台治理自定义表结构定义（cid_ 前缀）。
 */
const now = () => new Date();

/**
 * 自建表（cid_ 前缀）。Better Auth core 表与 oauthClient/twoFactor 等由官方插件生成，
 * 本插件只声明平台差异表。字段口径见 PRD §10.2。
 *
 * 注意：Better Auth 的字段默认 required=true，可选字段必须显式 required:false。
 */
export const governanceSchema = {
  /**
   * 机构层（ADR-004 / FR-C10）：租户 → 用户池 → 应用三层隔离架构。
   */
  cidTenant: {
    fields: {
      name: { type: "string", required: true },
      slug: { type: "string", unique: true, required: true },
      status: { type: "string", required: true, defaultValue: "active" },
      createdBy: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  /** 用户池表（ADR-004）：同一租户可建多个独立用户池，新建池默认关闭自主注册 */
  cidUserPool: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      slug: { type: "string", required: true },
      name: { type: "string", required: true },
      isDefault: { type: "boolean", required: true, defaultValue: false },
      signupEnabled: { type: "boolean", required: true, defaultValue: false },
      subScope: { type: "string", required: true, defaultValue: "pool" },
      loginMethodsJson: { type: "string", required: false },
      brandingJson: { type: "string", required: false },
      capabilitiesJson: { type: "string", required: false },
      smsGatewayJson: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId", "slug"], unique: true }, { fields: ["tenantId"] }],
  },
  /** 租户认证域名表（ADR-004）：自定义域名或平台子域名与唯一用户池绑定 */
  cidTenantDomain: {
    fields: {
      hostname: { type: "string", unique: true, required: true },
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      poolId: {
        type: "string",
        required: true,
        references: { model: "cidUserPool", field: "id" },
      },
      kind: { type: "string", required: true, defaultValue: "custom" },
      status: { type: "string", required: true, defaultValue: "pending" },
      cfHostnameId: { type: "string", required: false },
      sslStatus: { type: "string", required: false },
      verificationJson: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId"] }, { fields: ["poolId"] }, { fields: ["status"] }],
  },
  /** 平台全局开关配置表（如是否开放租户自助开户） */
  cidPlatformSettings: {
    fields: {
      key: { type: "string", unique: true, required: true },
      tenantSelfSignup: { type: "boolean", required: true, defaultValue: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidTenantSite: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      poolId: { type: "string", required: false },
      authDomainId: { type: "string", required: false },
      clientId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      displayName: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "active" },
      // 原 cidSiteRegistry 的 client 级配置已合并到此表（一个 site = 一个 client）：
      // sub 派生策略与回跳 host 白名单必须归属租户站点，不能留有第二来源。
      subStrategy: { type: "string", required: true, defaultValue: "pairwise" },
      allowlistedRedirectHosts: { type: "string", required: true },
      domain: { type: "string", required: false },
      logoUrl: { type: "string", required: false },
      contactEmail: { type: "string", required: false },
      loginUiMode: { type: "string", required: false, defaultValue: "hosted" },
      customLoginUrl: { type: "string", required: false },
      customAccountUrl: { type: "string", required: false },
      allowedCorsOriginsJson: { type: "string", required: false },
      m2mScopesJson: { type: "string", required: false },
      verified: { type: "boolean", required: true, defaultValue: false },
      requireRealEmail: { type: "boolean", required: true, defaultValue: false },
      allowedEmailDomainsJson: { type: "string", required: false },
      introspectionMode: { type: "string", required: true, defaultValue: "off" },
      secretOverlapExpiresAt: { type: "date", required: false },
      deletedAt: { type: "date", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
      accountUiMode: { type: "string", required: false, defaultValue: "hosted" },
      siteUrl: { type: "string", required: false },
    },
    indexes: [{ fields: ["tenantId"] }, { fields: ["poolId"] }],
  },
  /**
   * @deprecated 仅保留作 ADR-001 历史兼容只读视图；ADR-004 下不再自动跨租户补建成员关系。
   */
  cidTenantMembership: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      status: { type: "string", required: true, defaultValue: "pending" },
      joinedAt: { type: "date", required: false },
      removedAt: { type: "date", required: false },
    },
    // 不放租户业务 profile（ADR-001）
    indexes: [
      { fields: ["tenantId", "userId"], unique: true },
      { fields: ["userId"] },
    ],
  },
  cidSiteGrant: {
    fields: {
      siteId: {
        type: "string",
        required: true,
        references: { model: "cidTenantSite", field: "id" },
      },
      poolId: { type: "string", required: false },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      status: { type: "string", required: true, defaultValue: "active" },
      grantedAt: { type: "date", required: true, defaultValue: now },
      revokedAt: { type: "date", required: false },
    },
    // 降为 oauthConsent 的只读投影：不放 roles/claims（ADR-001）
    indexes: [{ fields: ["siteId", "userId"], unique: true }, { fields: ["poolId"] }],
  },
  cidPlatformPolicy: {
    fields: {
      policyKey: { type: "string", unique: true, required: true },
      loginMethodsJson: { type: "string", required: true },
      requireRealEmail: { type: "boolean", required: true, defaultValue: false },
      sessionTtl: { type: "number", required: true, defaultValue: 900 },
      silentSso: { type: "string", required: true, defaultValue: "off" },
      subScope: { type: "string", required: true, defaultValue: "tenant" },
      wechatAllowOpenidFallback: { type: "boolean", required: true, defaultValue: false },
      anonymousEnabled: { type: "boolean", required: true, defaultValue: false },
      securityConfigJson: { type: "string", required: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidTenantPolicy: {
    fields: {
      tenantId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      loginMethodsJson: { type: "string", required: false },
      requireRealEmail: { type: "boolean", required: true, defaultValue: false },
      sessionTtl: { type: "number", required: false },
      claimPolicyJson: { type: "string", required: false },
      silentSso: { type: "string", required: true, defaultValue: "off" },
      subScope: { type: "string", required: true, defaultValue: "tenant" },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidSitePolicy: {
    fields: {
      siteId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "cidTenantSite", field: "id" },
      },
      loginMethodsJson: { type: "string", required: false },
      redirectUris: { type: "string", required: false },
      brandingJson: { type: "string", required: false },
      requireRealEmail: { type: "boolean", required: false },
      sessionTtl: { type: "number", required: false },
      claimPolicyJson: { type: "string", required: false },
      // 可空 = 继承租户；非空 = 覆盖
      silentSso: { type: "string", required: false },
      subScope: { type: "string", required: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidTenantAdmin: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      siteId: {
        type: "string",
        required: false,
        references: { model: "cidTenantSite", field: "id" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      role: { type: "string", required: true },
      grantedBy: { type: "string", required: true },
      revokedAt: { type: "date", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId", "userId"] }, { fields: ["userId"] }],
  },
  /** 工作空间管理员邀请；与用户池内的 Better Auth organization invitation 分开存储。 */
  cidTenantAdminInvitation: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      email: { type: "string", required: true },
      role: { type: "string", required: true, defaultValue: "tenant_admin" },
      accountPoolId: { type: "string", required: true, defaultValue: "platform" },
      tokenHash: { type: "string", required: true, unique: true },
      activeKey: { type: "string", required: false, unique: true },
      lastMutationId: { type: "string", required: false },
      status: { type: "string", required: true, defaultValue: "pending" },
      expiresAt: { type: "date", required: true },
      inviterId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      invitedUserId: {
        type: "string",
        required: false,
        references: { model: "user", field: "id" },
      },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
      acceptedAt: { type: "date", required: false },
      revokedAt: { type: "date", required: false },
      acceptanceId: { type: "string", required: false },
    },
    indexes: [
      { fields: ["tenantId", "status"] },
      { fields: ["tenantId", "email"] },
      { fields: ["inviterId"] },
    ],
  },
  cidClientAdminGrant: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      grantedBy: { type: "string", required: true },
      visibleFieldsJson: { type: "string", required: false },
      revokedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["clientId", "userId"], unique: true }],
  },
  cidClientUserBlock: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      blockedBy: { type: "string", required: true },
      reason: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      revokedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["clientId", "userId"], unique: true }],
  },
  cidLoginMethod: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      method: { type: "string", required: true },
      enabled: { type: "boolean", required: true, defaultValue: false },
      configJson: { type: "string", required: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "method"], unique: true }],
  },
  cidPreviewTicket: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      siteId: {
        type: "string",
        required: true,
        references: { model: "cidTenantSite", field: "id" },
      },
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      issuer: { type: "string", required: true },
      redirectUri: { type: "string", required: true },
      requestedBy: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "pending" },
      verifiedAt: { type: "date", required: false },
      expiresAt: { type: "date", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["siteId"] }, { fields: ["clientId"] }],
  },
  cidClaimDefinition: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      claimName: { type: "string", required: true },
      valueType: { type: "string", required: true, defaultValue: "string" },
      maxLength: { type: "number", required: true, defaultValue: 1024 },
      tenantWritable: { type: "boolean", required: true, defaultValue: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "claimName"], unique: true }],
  },
  cidUserSiteClaim: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      claimName: { type: "string", required: true },
      valueJson: { type: "string", required: true },
      source: { type: "string", required: true, defaultValue: "platform" },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "userId", "claimName"], unique: true }],
  },
  cidAdminStepUp: {
    fields: {
      sessionId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "session", field: "id" },
      },
      poolId: { type: "string", required: false },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      verifiedAt: { type: "date", required: true, defaultValue: now },
      expiresAt: { type: "date", required: true },
    },
    indexes: [{ fields: ["userId"] }, { fields: ["poolId"] }],
  },
  cidBlindMatchQuota: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      dayKey: { type: "string", required: true },
      count: { type: "number", required: true, defaultValue: 0 },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "dayKey"], unique: true }],
  },
  /**
   * 审计日志（FR-B29）：只读追加，不设级联删除外键以确保租户/站点删除后审计完整留存。
   */
  cidAuditLog: {
    fields: {
      actorId: { type: "string", required: false },
      actorRole: { type: "string", required: false },
      action: { type: "string", required: true },
      tenantId: { type: "string", required: false },
      poolId: { type: "string", required: false },
      siteId: { type: "string", required: false },
      targetType: { type: "string", required: true },
      targetId: { type: "string", required: false },
      result: { type: "string", required: true },
      reason: { type: "string", required: false },
      targetSnapshotJson: { type: "string", required: false },
      ipHash: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [
      { fields: ["createdAt"] },
      { fields: ["tenantId", "createdAt"] },
      { fields: ["poolId", "createdAt"] },
      { fields: ["siteId", "createdAt"] },
      { fields: ["actorId", "createdAt"] },
    ],
  },
  /**
   * 安全事件 outbox：有意不对 clientId 声明 on delete cascade 外键，
   * 确保站点注销或删除后仍完整保留事件投递审计记录。
   */
  cidEventOutbox: {
    fields: {
      eventType: { type: "string", required: true },
      clientId: { type: "string", required: true },
      poolId: { type: "string", required: false },
      webhookId: { type: "string", required: false },
      payloadJson: { type: "string", required: true },
      attempts: { type: "number", required: true, defaultValue: 0 },
      nextAttemptAt: { type: "date", required: true, defaultValue: now },
      status: { type: "string", required: true, defaultValue: "pending" },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["status", "nextAttemptAt"] }, { fields: ["poolId"] }, { fields: ["webhookId"] }],
  },
  /** 租户级 Webhook 订阅配置表（ADR-005）：受 Standard Webhooks 签名与双密钥轮换保护 */
  cidTenantWebhook: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      poolId: {
        type: "string",
        required: true,
        references: { model: "cidUserPool", field: "id" },
      },
      siteId: {
        type: "string",
        required: false,
        references: { model: "cidTenantSite", field: "id" },
      },
      url: { type: "string", required: true },
      eventsJson: { type: "string", required: true },
      secretEnc: { type: "string", required: true },
      prevSecretEnc: { type: "string", required: false },
      prevSecretExpiresAt: { type: "date", required: false },
      status: { type: "string", required: true, defaultValue: "active" },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId"] }, { fields: ["poolId"] }, { fields: ["siteId"] }, { fields: ["status"] }],
  },
  cidEventReceipt: {
    fields: {
      outboxId: {
        type: "string",
        required: true,
        references: { model: "cidEventOutbox", field: "id" },
      },
      clientId: { type: "string", required: true },
      status: { type: "string", required: true },
      latencyMs: { type: "number", required: false },
      receivedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["outboxId"] }],
  },
  cidDeletedIdentityTombstone: {
    fields: {
      poolId: { type: "string", required: false },
      identifierType: { type: "string", required: true },
      identifierHmac: { type: "string", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      expiresAt: { type: "date", required: true },
    },
    indexes: [{ fields: ["identifierHmac"] }, { fields: ["poolId"] }],
  },
  /** 账号注销冷静期申请表（FR-B09）：默认 7 天冷静期，期内可撤销，到期由 Cron 删除并写墓碑 */
  cidAccountDeletionRequest: {
    fields: {
      userId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "user", field: "id" },
      },
      poolId: { type: "string", required: false },
      status: { type: "string", required: true, defaultValue: "cooling_down" },
      reason: { type: "string", required: false },
      requestedAt: { type: "date", required: true, defaultValue: now },
      scheduledDeleteAt: { type: "date", required: true },
      cancelledAt: { type: "date", required: false },
      completedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["status", "scheduledDeleteAt"] }, { fields: ["poolId"] }],
  },
  /** 更改邮箱确认与撞库合并申请表（FR-B37a / FR-B62）：撞库不静默覆盖，必须本人确认 */
  cidEmailChangeRequest: {
    fields: {
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      poolId: { type: "string", required: false },
      currentEmail: { type: "string", required: true },
      newEmail: { type: "string", required: true },
      conflictUserId: { type: "string", required: false },
      tokenHash: { type: "string", unique: true, required: true },
      status: { type: "string", required: true, defaultValue: "pending" },
      expiresAt: { type: "date", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      confirmedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["userId"] }, { fields: ["poolId"] }],
  },
  /** 短信 OTP 发送冷却与单日配额表（P4 / TC-P4-08） */
  cidSmsQuota: {
    fields: {
      poolId: { type: "string", required: false },
      phoneHash: { type: "string", required: true },
      dayKey: { type: "string", required: true },
      count: { type: "number", required: true, defaultValue: 0 },
      lastSentAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["phoneHash", "dayKey"] }, { fields: ["poolId", "phoneHash", "dayKey"] }, { fields: ["poolId"] }],
  },
  /** 跨 Provider 同邮箱防隐式合并认领记录表（P4 / TC-P4-04） */
  cidAccountClaim: {
    fields: {
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      poolId: { type: "string", required: false },
      providerId: { type: "string", required: true },
      email: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "pending" },
      expiresAt: { type: "date", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      resolvedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["userId"] }, { fields: ["poolId"] }],
  },
  /** 企业 SSO 租户授权绑定表（P5 / TC-P5-05） */
  cidSsoTenantBinding: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      poolId: { type: "string", required: false },
      providerId: { type: "string", required: true },
      organizationId: { type: "string", required: false },
      enabled: { type: "boolean", required: true, defaultValue: true },
      createdBy: { type: "string", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [
      { fields: ["poolId", "providerId"] },
      { fields: ["tenantId"] },
      { fields: ["poolId"] },
    ],
  },
  /** 企业 SCIM 2.0 租户级 Bearer 令牌与连接绑定表（P5 / TC-P5-06） */
  cidScimTenantToken: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      poolId: { type: "string", required: false },
      connectionId: { type: "string", required: true },
      tokenHash: { type: "string", required: true, unique: true },
      tokenPrefix: { type: "string", required: true },
      scopesJson: { type: "string", required: true },
      enabled: { type: "boolean", required: true, defaultValue: true },
      createdBy: { type: "string", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      revokedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["tenantId", "connectionId"] }, { fields: ["poolId"] }],
  },
  /** P6 管理后台一键升级与自动校验任务台账表 */
  cidUpgradeRun: {
    fields: {
      fromVersion: { type: "string", required: true },
      toVersion: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "queued" },
      branchName: { type: "string", required: true },
      prNumber: { type: "number", required: false },
      prUrl: { type: "string", required: false },
      reusedRenovatePr: { type: "boolean", required: true, defaultValue: false },
      workflowRunId: { type: "string", required: false },
      headSha: { type: "string", required: false },
      triggeredBy: { type: "string", required: true },
      triggeredReason: { type: "string", required: true },
      bypassCooldown: { type: "boolean", required: true, defaultValue: false },
      approvedBy: { type: "string", required: false },
      approvedAt: { type: "date", required: false },
      acknowledgedSchemaDiff: { type: "boolean", required: true, defaultValue: false },
      checksJson: { type: "string", required: true },
      schemaDiffSql: { type: "string", required: false },
      hasDestructiveDdl: { type: "boolean", required: true, defaultValue: false },
      oidcJtiUsed: { type: "string", required: false },
      errorMessage: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
      expiresAt: { type: "date", required: true },
    },
    indexes: [{ fields: ["status", "createdAt"] }, { fields: ["toVersion", "createdAt"] }],
  },
} as const;

