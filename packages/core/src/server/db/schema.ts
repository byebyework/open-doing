/**
 * Open Doing v1 全量数据库 schema（Drizzle / PostgreSQL）
 *
 * 设计决策（对应 ARCHITECTURE §6 与 F-3 brief）：
 * 1. 全部主键使用原生 `uuid` + `defaultRandom()`（PostgreSQL 内置
 *    `gen_random_uuid()`，无需应用层生成）；外键列使用同一 `uuid` 类型。
 * 2. `workspaces.slug` 采用**全局唯一**（单列 unique），不按空间内唯一。
 * 3. 任务指派约束（如个人任务须指派本人）由**应用层 service 断言**保证，
 *    不建数据库触发器；数据库只保留可空外键。
 * 4. 级联删除路径全部落在外键 `onDelete` 上，作为应用层二次确认后的兜底。
 * 5. 通知幂等索引 `(user_id, task_id, type) WHERE task_id IS NOT NULL`
 *    是 N-3 幂等投递的数据库依据；`task_id IS NULL` 的行不占用该部分唯一索引。
 * 6. 认证由 better-auth 负责：`users` 即其 user 模型（`name` / `email`
 *    / `emailVerified` / `image` / `displayUsername`），另有 `sessions`
 *    / `accounts` / `verifications` 三表；密码存于 `accounts.password`，
 *    不再有 `users.password_hash` / `users.nickname`。
 * 7. 工作空间入群码 `workspaces.join_code` 由应用层生成（8 位、31 字符集），全局唯一；
 *    唯一性落为独立的表级唯一索引。
 *    `join_code_enabled` 控制该工作空间是否接受凭码加入申请。
 * 8. `workspace_invites` / `workspace_join_requests` 使用 `WHERE status = 'pending'`
 *    的部分唯一索引：同一 (workspace, invitee) / (workspace, user) 同时只允许一条
 *    pending 记录。终态各自独立：`workspace_invites` 为
 *    accepted/declined/rescinded，`workspace_join_requests` 为
 *    approved/declined/cancelled；终态不占用唯一索引。两者均携带目标角色
 *    `role` 与游客项目白名单 `project_ids`（仅 guest 使用）。
 * 9. 标识/枚举列直接使用 `text`——PostgreSQL 的 text 等值/唯一比较默认
 *    大小写敏感，天然保持精确匹配语义；内容列同样使用 `text`。
 *    时间戳使用 `timestamptz`（存绝对时刻，不依赖会话时区），默认 `now()`；
 *    日期列使用 `date`（按天粒度，字符串模式）。
 */
import { isNotNull, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  Gender,
  NotificationType,
  ProjectActivityType,
  ProjectDependencyDirection,
  ProjectStatus,
  TagColor,
  TagType,
  TaskPriority,
  TaskStatus,
  TeamJoinStatus,
} from "@open-doing/types";
import type { MomentCycle, MomentMode } from "../../lib/moment-occurrence";

/** UUID 主键：原生 `uuid` + 数据库端 `gen_random_uuid()`。 */
const uuidPk = () => uuid("id").primaryKey().defaultRandom();

/** UUID 外键列（可空性由调用方 `.notNull()` 决定）。 */
const uuidRef = (name: string) => uuid(name);

/**
 * 用户：同时充当 better-auth 的 `user` 模型。
 *
 * - 字段名与 better-auth 的 user 模型一一对应（TS 属性名），列名保持 snake_case；
 * - `username` / `displayUsername` 由 username 插件使用（大小写敏感，
 *   `usernameNormalization: false`）；
 * - 旧自研密码列已移除，密码存于 `accounts.password`；
 * - `name` 承载展示名（原 nickname 语义），`email` 必填且全库唯一。
 */
export const users = pgTable("users", {
  id: uuidPk(),
  // 业务 UID（doing_xxxx），仅用于邀请；与 better-auth 字段无关。
  uid: text("uid").notNull().unique(),
  username: text("username").notNull().unique(),
  // 展示名（可重复，不唯一），对应原 nickname。
  name: text("name").notNull(),
  // 邮箱必填、全库唯一；大小写不敏感语义，写入前由应用层 lowercase 归一化。
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  // username 插件的展示用户名（大小写敏感，不归一化）。
  displayUsername: text("display_username").notNull(),
  // 可选资料：NULL 表示未填写。
  gender: text("gender").$type<Gender>(),
  phone: text("phone").unique(),
  // 个人设置：临期 / 逾期提醒开关，默认开启；存量用户由 DEFAULT 回填。
  dueSoonReminderEnabled: boolean("due_soon_reminder_enabled").notNull().default(true),
  overdueReminderEnabled: boolean("overdue_reminder_enabled").notNull().default(true),
  // 个人设置：界面语言（'zh' | 'en'），默认中文；账号级偏好，登录后每请求生效。
  language: text("language").notNull().default("zh"),
  mcpEnabled: boolean("mcp_enabled").notNull().default(true),
  // 管理员工作台（2026-11-14）：is_admin 权限标记；is_disabled 禁用标记（登录被拒 + 会话清除）；
  // registration_code_id 记录注册时消费的码，支撑管理台「使用者列表」，存量用户为 NULL。
  isAdmin: boolean("is_admin").notNull().default(false),
  isDisabled: boolean("is_disabled").notNull().default(false),
  registrationCodeId: uuidRef("registration_code_id").references(
    () => registrationCodes.id,
    { onDelete: "set null" },
  ),
  // 注册同意留痕（2026-11-16）：勾选《隐私政策》《用户协议》的时间与条款版本，
  // 由 better-auth user.create.before 钩子写入；存量用户为 NULL。
  agreedTosAt: timestamp("agreed_tos_at", { withTimezone: true }),
  agreedTosVersion: text("agreed_tos_version"),
  // 默认工作空间（迁移/注册时创建）：落地页入口，不可解散、不可转让。
  defaultWorkspaceId: uuidRef("default_workspace_id").references(
    (): AnyPgColumn => workspaces.id,
    { onDelete: "set null" },
  ),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** better-auth 会话：token 唯一，userId 级联删除。 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuidPk(),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

/** better-auth 账号：密码凭据（providerId = "credential"）存于 password。 */
export const accounts = pgTable(
  "accounts",
  {
    id: uuidPk(),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    idToken: text("id_token"),
    // 仅 email/password 凭据账号有值；NULL 表示 OAuth 等无密码账号。
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("accounts_user_id_idx").on(t.userId)],
);

/** better-auth 验证码 / 一次性令牌。 */
export const verifications = pgTable(
  "verifications",
  {
    id: uuidPk(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/**
 * 注册码（封测）：凭码注册，一码多用、固定次数上限。
 *
 * 与团队入群码同族（见文件头决策 7）：码由应用层生成（8 位、31 字符集），
 * 唯一性落为独立的表级唯一索引。`used_count` 由原子条件更新扣减
 * （`WHERE used_count < max_uses`），并发下不会超发；无过期时间。
 */
export const registrationCodes = pgTable(
  "registration_codes",
  {
    id: uuidPk(),
    code: text("code").notNull(),
    maxUses: integer("max_uses").notNull().default(10),
    usedCount: integer("used_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("registration_codes_code_unique").on(t.code)],
);

/** 工作空间：slug 全局唯一；join_code 由应用层生成（见文件头决策 7）。 */
export const workspaces = pgTable(
  "workspaces",
  {
    id: uuidPk(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    /** 空间前缀（2–5 位大写字母/数字，首字符字母），同 owner 下唯一；任务编号的展示前缀。 */
    prefix: text("prefix").notNull(),
    /** 下一个任务编号（原子取号计数器，只增不减；删除任务不回收编号）。 */
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    joinCode: text("join_code").notNull(),
    joinCodeEnabled: boolean("join_code_enabled").notNull().default(true),
    ownerId: uuidRef("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 独立唯一索引（非列级 .unique()），与迁移中的表级索引名一致。
    uniqueIndex("workspaces_join_code_unique").on(t.joinCode),
    uniqueIndex("workspaces_owner_id_prefix_unique").on(t.ownerId, t.prefix),
    check("workspaces_prefix_format", sql`${t.prefix} ~ '^[A-Z][A-Z0-9]{1,4}$'`),
  ],
);

/** 工作空间成员关系：同一用户在同一工作空间只允许一条。 */
export const workspaceMemberships = pgTable(
  "workspace_memberships",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "admin" | "member" | "guest">().notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_memberships_workspace_id_user_id_unique").on(t.workspaceId, t.userId),
    // 查询索引：按用户查其全部工作空间。
    index("workspace_memberships_user_id_idx").on(t.userId),
  ],
);

/** 工作空间邀请：pending 状态对同一 (workspace, invitee) 只允许一条（部分唯一索引）。 */
export const workspaceInvites = pgTable(
  "workspace_invites",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    inviteeId: uuidRef("invitee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    invitedById: uuidRef("invited_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status")
      .$type<"pending" | "accepted" | "declined" | "rescinded">()
      .notNull()
      .default("pending"),
    role: text("role").$type<"owner" | "admin" | "member" | "guest">().notNull().default("member"),
    // 游客项目白名单：仅 role = 'guest' 的邀请使用，服务层校验项目属于本工作空间。
    projectIds: uuid("project_ids").array().notNull().default(sql`'{}'`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
  },
  (t) => [
    // 谓词必须用原始 sql 字符串：drizzle-kit 0.31.11 会把 `.where(eq(...))`
    // 渲染成 DDL 里的 `$1` 绑定参数，导致 `db:migrate` 失败；不要改回 eq()。
    uniqueIndex("workspace_invites_pending_workspace_invitee_unique")
      .on(t.workspaceId, t.inviteeId)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/** 凭码加入申请：pending 状态对同一 (workspace, user) 只允许一条（部分唯一索引）。 */
export const workspaceJoinRequests = pgTable(
  "workspace_join_requests",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").$type<TeamJoinStatus>().notNull().default("pending"),
    role: text("role").$type<"owner" | "admin" | "member" | "guest">().notNull().default("member"),
    projectIds: uuid("project_ids").array().notNull().default(sql`'{}'`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    respondedById: uuidRef("responded_by_id").references(() => users.id, {
      onDelete: "cascade",
    }),
  },
  (t) => [
    // 同 workspace_invites：谓词必须用原始 sql 字符串，不能用 eq()，否则
    // drizzle-kit 0.31.11 会渲染出 `$1` 绑定参数使 `db:migrate` 失败。
    uniqueIndex("workspace_join_requests_pending_workspace_user_unique")
      .on(t.workspaceId, t.userId)
      .where(sql`${t.status} = 'pending'`),
    // 「我的申请」查询：按用户列出其加入申请。
    index("workspace_join_requests_user_id_idx").on(t.userId),
  ],
);

/** 游客项目白名单：guest 仅可访问被授权的项目。 */
export const workspaceGuestProjects = pgTable(
  "workspace_guest_projects",
  {
    membershipId: uuidRef("membership_id").notNull(),
    projectId: uuidRef("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({
      name: "workspace_guest_projects_membership_id_project_id_pk",
      columns: [t.membershipId, t.projectId],
    }),
    // 显式短名：drizzle 自动名超过 PostgreSQL 63 字节标识符上限会被截断。
    foreignKey({
      name: "workspace_guest_projects_membership_id_fk",
      columns: [t.membershipId],
      foreignColumns: [workspaceMemberships.id],
    }).onDelete("cascade"),
    index("workspace_guest_projects_project_id_idx").on(t.projectId),
  ],
);

/** 项目：归属唯一工作空间。 */
export const projects = pgTable(
  "projects",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    // 一句话简述（标题下一行，Linear 式）；≤100 字符由服务层校验。
    summary: text("summary"),
    description: text("description"),
    // 起止时间（可选，按天粒度，与 due_date 同口径）：end >= start 由服务层校验。
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    // 项目优先级三档（与 tasks.priority 同口径）；存量行由 DEFAULT 回填为 medium。
    priority: text("priority").$type<TaskPriority>().notNull().default("medium"),
    // Linear 五态项目状态（存储口径，2026-11-21 起）；存量行由迁移回填。
    status: text("status").$type<ProjectStatus>().notNull().default("backlog"),
    // 工作空间项目负责人；成员被移除/退出时置空。
    leadId: uuidRef("lead_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("projects_workspace_id_slug_unique").on(t.workspaceId, t.slug)],
);

/**
 * 项目依赖有向边：blocker 阻塞 blocked（blocked_by 为反向读法）。
 * 同一对有向边唯一、禁止自环；删除任一项目级联清边，
 * 与 tasks/project_tags 的级联兜底口径一致。
 */
export const projectDependencies = pgTable(
  "project_dependencies",
  {
    id: uuidPk(),
    blockerId: uuidRef("blocker_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    blockedId: uuidRef("blocked_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("project_dependencies_no_self", sql`${t.blockerId} <> ${t.blockedId}`),
    uniqueIndex("project_dependencies_pair_unique").on(t.blockerId, t.blockedId),
    index("project_dependencies_blocked_id_idx").on(t.blockedId),
  ],
);

/**
 * 标签池：工作空间级，非项目级。工作空间旗下所有项目共用；颜色为预设色板 key
 * （`TagColor`，运行时映射 tokens.css 同名变量）。工作空间内同名唯一。
 */
export const tags = pgTable(
  "tags",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").$type<TagColor>().notNull(),
    // 标签类型：project（打在项目上）/ task（打在任务上）；创建时定型不可兼任。
    // 存量标签由 DEFAULT 回填为 'task'。
    type: text("type").$type<TagType>().notNull().default("task"),
    description: text("description"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tags_workspace_id_name_unique").on(t.workspaceId, t.name)],
);

/**
 * 项目↔标签多对多（语义同 task_tags）：复合主键去重；项目 / 标签删除均级联
 * 清关联。仅打标不触碰 projects 行。项目打标只接受 type='project' 的标签
 * （服务层校验）。
 */
export const projectTags = pgTable(
  "project_tags",
  {
    projectId: uuidRef("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    tagId: uuidRef("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ name: "project_tags_project_id_tag_id_pk", columns: [t.projectId, t.tagId] }),
    index("project_tags_tag_id_idx").on(t.tagId),
  ],
);

/** 项目里程碑：名称 + 描述（可空）+ 时间节点（date，可空）；项目删除级联。 */
export const projectMilestones = pgTable(
  "project_milestones",
  {
    id: uuidPk(),
    projectId: uuidRef("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    dueDate: date("due_date", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("project_milestones_project_id_idx").on(t.projectId)],
);

/** 项目成员（团队空间）：复合主键去重；项目/用户删除均级联清关联。 */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuidRef("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ name: "project_members_project_id_user_id_pk", columns: [t.projectId, t.userId] }),
    index("project_members_user_id_idx").on(t.userId),
  ],
);

/** 任务：project_id 可空（工作空间内零散任务）；assignee_id 可空（成员退出后未指派）。 */
export const tasks = pgTable(
  "tasks",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuidRef("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** 工作空间内单调递增的任务编号（从 1 起，删除不回收）。 */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").$type<TaskStatus>().notNull().default("todo"),
    // 优先级三档，存量任务由默认值自动归入「中」。
    priority: text("priority").$type<TaskPriority>().notNull().default("medium"),
    // 成员被移除/退出时置空，不删除任务。
    assigneeId: uuidRef("assignee_id").references(() => users.id, { onDelete: "set null" }),
    // 所属里程碑（项目内节点）；里程碑删除时任务脱钩保留。
    milestoneId: uuidRef("milestone_id").references(() => projectMilestones.id, { onDelete: "set null" }),
    dueDate: date("due_date", { mode: "string" }),
    // 开始日期（按天，与 due_date 同粒度）；可空，晚于 due_date 在服务层校验拦截。
    startDate: date("start_date", { mode: "string" }),
    createdById: uuidRef("created_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // WHY: 状态翻 done 的事实完成时刻（spec §8 不变量）
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tasks_assignee_id_idx").on(t.assigneeId),
    index("tasks_status_due_date_idx").on(t.status, t.dueDate),
    index("tasks_milestone_id_idx").on(t.milestoneId),
    uniqueIndex("tasks_workspace_id_number_unique").on(t.workspaceId, t.number),
  ],
);

/** 子任务：仅完成/未完成，无责任人、无截止日期。 */
export const subtasks = pgTable("subtasks", {
  id: uuidPk(),
  taskId: uuidRef("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  completed: boolean("completed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

/**
 * 任务↔标签多对多：复合主键天然去重；任务 / 标签删除均级联清关联，
 * 应用层无需清理。仅标签变更不触碰 tasks 行（不推进 updated_at；
 * updated_at 表示内容编辑，完成日由 completed_at 维护）。
 */
export const taskTags = pgTable(
  "task_tags",
  {
    taskId: uuidRef("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    tagId: uuidRef("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ name: "task_tags_task_id_tag_id_pk", columns: [t.taskId, t.tagId] }),
    // 查询索引：按标签聚合（分析模块标签维度统计）。
    index("task_tags_tag_id_idx").on(t.tagId),
  ],
);

/** 任务评论：个人任务下即自我备注。 */
export const comments = pgTable("comments", {
  id: uuidPk(),
  taskId: uuidRef("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  authorId: uuidRef("author_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 项目活动 payload（`project_activities.payload` 的 jsonb 形状）：
 * - scalar：字段新旧值字符串（日期 `YYYY-MM-DD`；status/priority 为存储 key；
 *   lead 用显示名，null 表示清空）。
 * - refs：成员 / 标签 / 依赖的 {id, name} 快照列表（事件发生时的名字）；
 *   依赖事件带 direction 标明本项目的朝向，成员/标签不设。
 * - milestone_*：里程碑事件；updated 按变化字段一行一条。
 * - attachment_*：项目附件上传 / 删除事件，name 为上传时的文件名。
 */
export type ProjectActivityPayload =
  | { kind: "scalar"; from: string | null; to: string | null }
  | {
      kind: "refs";
      direction?: ProjectDependencyDirection;
      from: Array<{ id: string; name: string }>;
      to: Array<{ id: string; name: string }>;
    }
  | { kind: "milestone_added"; name: string; dueDate: string | null }
  | { kind: "milestone_removed"; name: string }
  | {
      kind: "milestone_updated";
      name: string;
      field: "name" | "dueDate" | "description";
      from: string | null;
      to: string | null;
    }
  | { kind: "attachment_added"; name: string }
  | { kind: "attachment_removed"; name: string }
  | { kind: "document_linked"; name: string }
  | { kind: "document_unlinked"; name: string };

/** 项目活动（append-only 审计流；不可删、不可改）。 */
export const projectActivities = pgTable(
  "project_activities",
  {
    id: uuidPk(),
    projectId: uuidRef("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    actorId: uuidRef("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<ProjectActivityType>().notNull(),
    payload: jsonb("payload").$type<ProjectActivityPayload | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("project_activities_project_id_created_at_idx").on(
      t.projectId,
      t.createdAt,
    ),
  ],
);

/** 项目评论（与任务 comments 表平行、互不相干）。 */
export const projectComments = pgTable(
  "project_comments",
  {
    id: uuidPk(),
    projectId: uuidRef("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    authorId: uuidRef("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 回复目标（单层楼中楼：服务层把回复的回复归并到根）；null = 根评论。 */
    parentId: uuidRef("parent_id").references(
      (): AnyPgColumn => projectComments.id,
      { onDelete: "cascade" },
    ),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("project_comments_project_id_created_at_idx").on(
      t.projectId,
      t.createdAt,
    ),
    index("project_comments_parent_id_idx").on(t.parentId),
  ],
);

/**
 * 文档：location 表达归属（private / workspace / project），私有文档的 owner_id
 * 即作者本人，工作空间/项目文档归属工作空间（owner_id 为 NULL）。子文档经
 * parent_id 挂在根文档下（层级不限），可见性与归属沿父链继承——location
 * 只落在根文档上。`title` 允许空串（无标题文档，展示占位「无标题文档」）。
 */
export const documents = pgTable(
  "documents",
  {
    id: uuidPk(),
    workspaceId: uuidRef("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    ownerId: uuidRef("owner_id").references(() => users.id, { onDelete: "cascade" }),
    locationType: text("location_type")
      .$type<"private" | "workspace" | "project">()
      .notNull()
      .default("private"),
    locationProjectId: uuidRef("location_project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    parentId: uuidRef("parent_id").references((): AnyPgColumn => documents.id, {
      onDelete: "cascade",
    }),
    title: text("title").notNull(),
    content: text("content").notNull(),
    createdById: uuidRef("created_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "documents_location_check",
      sql`(
        (${t.locationType} = 'private' AND ${t.ownerId} IS NOT NULL AND ${t.workspaceId} IS NULL)
        OR (${t.locationType} = 'workspace' AND ${t.workspaceId} IS NOT NULL AND ${t.ownerId} IS NULL)
        OR (${t.locationType} = 'project' AND ${t.locationProjectId} IS NOT NULL AND ${t.workspaceId} IS NOT NULL)
      )`,
    ),
    check(
      "documents_location_project_check",
      sql`(${t.locationType} = 'project') = (${t.locationProjectId} IS NOT NULL)`,
    ),
    index("documents_workspace_id_idx").on(t.workspaceId),
    index("documents_owner_id_idx").on(t.ownerId),
    index("documents_updated_at_idx").on(t.updatedAt),
    index("documents_location_project_id_idx").on(t.locationProjectId),
    index("documents_parent_id_idx").on(t.parentId),
  ],
);

/** 用户手动置顶的文档：每用户一份，索引页卡片区数据源。 */
export const documentPins = pgTable(
  "document_pins",
  {
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    documentId: uuidRef("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
  },
  (t) => [unique("document_pins_user_id_document_id_unique").on(t.userId, t.documentId)],
);

/**
 * 文档对项目 / 任务的挂靠（纯引用语义，不授予可见性）：恰好挂一端
 * （二选一 CHECK），同一文档对同一对象只挂一次（部分唯一索引，NULL 行
 * 不占用）。
 */
export const documentLinks = pgTable(
  "document_links",
  {
    id: uuidPk(),
    documentId: uuidRef("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    projectId: uuidRef("project_id").references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuidRef("task_id").references(() => tasks.id, { onDelete: "cascade" }),
  },
  (t) => [
    check(
      "document_links_target_check",
      sql`(${t.projectId} IS NOT NULL) <> (${t.taskId} IS NOT NULL)`,
    ),
    uniqueIndex("document_links_document_project_unique")
      .on(t.documentId, t.projectId)
      .where(isNotNull(t.projectId)),
    uniqueIndex("document_links_document_task_unique")
      .on(t.documentId, t.taskId)
      .where(isNotNull(t.taskId)),
  ],
);

/**
 * 任务附件：仅任务维度的二进制文件元数据。
 *
 * 与 `document_links` 不同，本表对应经 Web 代理上传到 S3/MinIO 的实体文件；
 * 任务删除时级联删除元数据，对象存储中的残留对象由运维清理策略处理。
 */
export const taskAttachments = pgTable(
  "task_attachments",
  {
    id: uuidPk(),
    taskId: uuidRef("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    // 沿用历史附件策略：上传者记录不随用户硬删除级联，避免审计元数据意外消失。
    uploaderId: uuidRef("uploader_id")
      .notNull()
      .references(() => users.id),
    fileName: text("file_name").notNull(),
    objectKey: text("object_key").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("task_attachments_task_id_idx").on(t.taskId),
    index("task_attachments_uploader_id_idx").on(t.uploaderId),
  ],
);

/** 系统内通知：task_id 非空时同一 (user, task, type) 幂等。 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuidPk(),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<NotificationType>().notNull(),
    read: boolean("read").notNull().default(false),
    workspaceId: uuidRef("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuidRef("project_id").references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuidRef("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    actorId: uuidRef("actor_id").references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // N-3 幂等投递依赖：同一用户、同一任务、同一类型只保留一条；
    // task_id 为 NULL 的行不占用该部分唯一索引。
    uniqueIndex("notifications_user_task_type_unique")
      .on(t.userId, t.taskId, t.type)
      .where(isNotNull(t.taskId)),
    // 通知中心未读角标查询。
    index("notifications_user_id_read_idx").on(t.userId, t.read),
  ],
);

/** 时刻:三种计时模式(正计时/倒计时/周期)的个人日子;个人数据,owner-only。 */
export const moments = pgTable(
  "moments",
  {
    id: uuidPk(),
    ownerId: uuidRef("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    mode: text("mode").$type<MomentMode>().notNull(),
    // 锚点日:count_up=起始日;countdown=目标日;yearly 周期的月日来源。恒非空。
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    cycle: text("cycle").$type<MomentCycle>(),
    weekday: integer("weekday"), // weekly: 0-6(0=周日,对齐 WEEKDAY_KEYS)
    dayOfMonth: integer("day_of_month"), // monthly: 1-31
    pinned: boolean("pinned").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("moments_owner_id_idx").on(t.ownerId),
    check(
      "moments_shape",
      sql`((mode IN ('count_up','countdown') AND cycle IS NULL AND weekday IS NULL AND day_of_month IS NULL)
        OR (mode = 'periodic' AND cycle IS NOT NULL
            AND ((cycle = 'daily' AND weekday IS NULL AND day_of_month IS NULL)
              OR (cycle = 'weekly' AND weekday IS NOT NULL AND weekday BETWEEN 0 AND 6 AND day_of_month IS NULL)
              OR (cycle = 'monthly' AND day_of_month IS NOT NULL AND day_of_month BETWEEN 1 AND 31 AND weekday IS NULL)
              OR (cycle = 'yearly' AND weekday IS NULL AND day_of_month IS NULL))))`,
    ),
  ],
);

/** MCP API Key（spec §7.1）：HMAC-SHA256 哈希入库，明文仅在生成响应出现一次；用户删除即级联清除。 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuidPk(),
    userId: uuidRef("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuidRef("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name"),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    tools: text("tools").array().notNull().default(sql`'{}'`),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    projectIds: uuid("project_ids").array(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    // resolve 每请求按 key_hash 等值查找，必须走索引。
    index("api_keys_key_hash_idx").on(t.keyHash),
    index("api_keys_user_id_idx").on(t.userId),
  ],
);
