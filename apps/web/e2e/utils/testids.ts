/**
 * e2e 专用 data-testid 常量表。
 *
 * 约定：spec 中定位一律 `getByTestId(TEST_IDS.xxx)`，禁止裸字符串 testid；
 * 组件侧硬编码同名字面量（不 import 本文件，保持产品代码与测试代码解耦）。
 * 命名 kebab-case 语义化，与界面文案无关——文案改了定位不坏。
 */
export const TEST_IDS = {
  auth: {
    usernameInput: "auth-username-input",
    emailInput: "auth-email-input",
    nicknameInput: "auth-nickname-input",
    passwordInput: "auth-password-input",
    passwordConfirmInput: "auth-password-confirm-input",
    registrationCodeInput: "auth-registration-code-input",
    submitButton: "auth-submit-button",
    agreeCheckbox: "auth-agree-checkbox",
  },
  loading: {
    skeleton: "route-loading-skeleton",
  },
  projects: {
    workspaceProjectNameInput: "workspace-project-name-input",
    workspaceProjectSubmitButton: "workspace-project-submit-button",
    projectsListPage: "projects-list-page",
    projectsNewWorkspaceButton: "projects-new-workspace-button",
    projectsListRow: "project-row",
    projectsCreateDialog: "workspace-project-create-dialog",
    /** 工作空间项目表单依赖菜单：触发器与「被阻塞…」二级子菜单。 */
    workspaceProjectDependenciesTrigger: "workspace-project-dependencies-trigger",
    workspaceProjectDependenciesBlockedBySub:
      "workspace-project-dependencies-blockedby-sub",
    /** 项目详情属性卡的「被阻塞」依赖行。 */
    propertiesDependenciesBlockedByRow: "properties-dependencies-blockedBy-row",
  },
  tasks: {
    newTaskButton: "new-task-button",
    titleInput: "task-title-input",
    dueDateInput: "task-due-date-input",
    createSubmitButton: "task-create-submit-button",
    statusToggle: "task-status-toggle",
    editOpenButton: "task-edit-open",
    /** 编辑弹窗标题输入。 */
    editTaskTitleInput: "task-edit-title",
    subtaskHeading: "subtask-heading",
    subtaskInput: "subtask-input",
    subtaskAddButton: "subtask-add-button",
    /** 新建 / 编辑弹窗里的优先级 Select 触发器。 */
    prioritySelect: "task-priority-select",
    /** 新建 / 编辑弹窗里的项目 pill 触发器（选项为 `task-project-option-<id>`）。 */
    editTaskProjectSelect: "task-project-select",
    /** 列表页优先级 chip（含 data-priority 档位）。 */
    priorityChip: "priority-chip",
    /** 看板卡优先级色点（含 data-priority 档位）。 */
    priorityDot: "priority-dot",
    /** 任务详情页优先级 MetaRow 的 Select 触发器（可编辑时渲染）。 */
    detailPrioritySelect: "detail-priority-select",
    /** 列表行状态 pill（SpaceTaskTable 单 pill 触发器）。 */
    taskStatusPill: "task-status-pill",
    cardStatusButton: (status: "todo" | "in_progress" | "done") =>
      `task-status-button-${status}`,
  },
  kanban: {
    spaceColumnTodo: "space-kanban-column-todo",
    spaceColumnInProgress: "space-kanban-column-in-progress",
    spaceColumnDone: "space-kanban-column-done",
    assigneeFilter: "kanban-assignee-filter",
    /** 列表视图右侧本地筛选（TaskListFilters）触发器。 */
    taskFilterStatus: "task-filter-status",
    taskFilterPriority: "task-filter-priority",
    /** 项目筛选（TaskProjectFilter，URL 驱动、两视图常驻）触发器。 */
    taskFilterProject: "task-filter-project",
    /** 三视图壳根节点：data-hydrated=true 表示客户端事件已就绪。 */
    viewTabs: "tasks-view-tabs",
    /** 看板 / 列表 / 甘特三视图切换 tab（TasksViewTabs）。 */
    viewTabBoard: "tasks-view-tab-board",
    viewTabList: "tasks-view-tab-list",
    viewTabGantt: "tasks-view-tab-gantt",
    /** 三视图面板（面板常驻，非激活面板 inert）。 */
    viewPanelBoard: "tasks-view-panel-board",
    viewPanelList: "tasks-view-panel-list",
    viewPanelGantt: "tasks-view-panel-gantt",
    /** 甘特图根容器与档位切换按钮（SpaceGantt）。 */
    ganttPanel: "space-gantt",
    ganttScale: (scale: "week" | "month" | "quarter" | "year") =>
      `gantt-scale-${scale}`,
    /** 任务页列表视图表格（SpaceTaskTable）。 */
    taskTable: "space-task-table",
    /** 列表分页行（页码 / 每页条数 / 上下一页）。 */
    taskPageInfo: "task-list-page-info",
    taskPagePrev: "task-list-page-prev",
    taskPageNext: "task-list-page-next",
    taskPageSize: "task-list-page-size",
  },
  calendar: {
    prevMonth: "calendar-prev-month",
    nextMonth: "calendar-next-month",
    jumpDate: "calendar-jump-date",
    today: "calendar-today",
    weekCard: "calendar-week-card",
    gridScroll: "calendar-grid-scroll",
    scrollShadow: "calendar-scroll-shadow",
  },
  moments: {
    createButton: "moments-create-button",
    formTitle: "moment-form-title",
    formModeUp: "moment-form-mode-up",
    formModeDown: "moment-form-mode-down",
    formModePeriodic: "moment-form-mode-periodic",
    formCycleDaily: "moment-form-cycle-daily",
    formCycleWeekly: "moment-form-cycle-weekly",
    formCycleMonthly: "moment-form-cycle-monthly",
    formCycleYearly: "moment-form-cycle-yearly",
    /** 正计时 / 倒计时共用的日期输入。 */
    formDate: "moment-form-date",
    /** 每年周期独立的日期输入（避免与非周期日期共用同一 id）。 */
    formYearlyDate: "moment-form-yearly-date",
    formWeekday: "moment-form-weekday",
    formMonthDay: "moment-form-monthday",
    formSubmit: "moment-form-submit",
    deleteConfirm: "moment-delete-confirm",
    /** 卡片 testid 前缀（组件侧硬编码 `moment-card-<id>`）。 */
    cardPrefix: "moment-card-",
  },
  analysis: {
    range: (value: 7 | 30 | 90) => `analysis-range-${value}`,
  },
  settings: {
    oldPasswordInput: "settings-old-password-input",
    newPasswordInput: "settings-new-password-input",
    confirmPasswordInput: "settings-confirm-password-input",
    updatePasswordButton: "settings-update-password-button",
    languageSelect: "language-select",
    dueSoonSwitch: "settings-due-soon-switch",
    overdueSwitch: "settings-overdue-switch",
    avatarChangeButton: "settings-avatar-change",
    avatarResetButton: "settings-avatar-reset",
    avatarFileInput: "settings-avatar-file-input",
    avatarPreviewImg: "settings-avatar-preview-img",
  },
  workspaces: {
    createWorkspaceHeading: "create-workspace-heading",
    workspaceNameInput: "workspace-name-input",
    workspacePrefixInput: "workspace-prefix-input",
    createWorkspaceButton: "create-workspace-button",
    inviteUidInput: "invite-uid-input",
    /** 邀请表单的角色 Select 触发器（选项 admin / member / guest）。 */
    inviteRoleSelect: "invite-role-select",
    inviteSendButton: "invite-send-button",
    invitePendingHeading: "invite-pending-heading",
    inviteAcceptButton: "invite-accept-button",
    inviteDeclineButton: "invite-decline-button",
    accountUid: "account-uid",
    memberRemoveButton: "member-remove-button",
    memberRemoveConfirmButton: "member-remove-confirm-button",
    joinCodeValue: "join-code-value",
    joinCodeSwitch: "join-code-switch",
    joinCodeInput: "join-code-input",
    joinSubmitButton: "join-submit-button",
  },
  workspaceDanger: {
    dissolveWorkspaceButton: "dissolve-workspace-button",
    dissolveConfirmInput: "dissolve-confirm-input",
    dissolveConfirmButton: "dissolve-confirm-button",
  },
  mcp: {
    enabledSwitch: "mcp-enabled-switch",
    generateTrigger: "mcp-generate-trigger",
    generateTokenDialog: "generate-token-dialog",
    generateTokenNameInput: "generate-token-name-input",
    /** 生成弹窗的工作空间 Select 触发器。 */
    generateWorkspaceSelect: "generate-workspace-select",
    /** 无可绑定工作空间时的提示。 */
    noWorkspacesHint: "mcp-no-workspaces-hint",
    generatePresetCollab: "generate-preset-collab",
    generateSubmit: "generate-submit",
    generateTool: (name: string) => `generate-tool-${name}`,
    keyReveal: "mcp-key-reveal",
    keyRevealClose: "mcp-key-reveal-close",
    configBlock: "mcp-config-block",
  },
  admin: {
    /** 用户列表搜索框（停止输入后写回 `?q=`）。 */
    usersSearch: "admin-users-search",
    /** 用户列表状态分段按钮（all / active / disabled）。 */
    usersStatus: (status: "all" | "active" | "disabled") =>
      `admin-users-status-${status}`,
    /** 注册码页「新增注册码」按钮与弹窗字段。 */
    createCodeTrigger: "create-code-trigger",
    codeMaxUsesInput: "code-max-uses-input",
    createCodeSubmit: "create-code-submit",
    /** 注册码行「使用者」展开按钮（按码值命名）。 */
    codeUsersToggle: (code: string) => `code-users-toggle-${code}`,
    /** 用户详情页的禁用 / 解禁按钮与确认弹窗确认钮。 */
    userDisable: "user-disable",
    userEnable: "user-enable",
    userActionConfirm: "user-action-confirm",
  },
  shell: {
    spaceSwitcherTrigger: "space-switcher-trigger",
    notificationBellButton: "notification-bell-button",
    userMenuButton: "user-menu-button",
    userMenuSettings: "user-menu-settings",
    userMenuUid: "user-menu-uid",
    userMenuUidValue: "user-menu-uid-value",
    userMenuUidCopy: "user-menu-uid-copy",
    userMenuLogout: "user-menu-logout",
  },
  landing: {
    hero: "landing-hero",
    workflow: "landing-workflow",
    features: "landing-features",
    documents: "landing-documents",
    mcp: "landing-mcp",
    virtualTeams: "landing-virtual-teams",
    faq: "landing-faq",
    cta: "landing-cta",
    nav: "landing-nav",
    navPill: "landing-nav-pill",
    mcpCommand: "mcp-command",
    virtualTeamStatus: "virtual-team-status",
    langEn: "language-switch-en",
    langZh: "language-switch-zh",
    /**
     * 三个注册入口 CTA（导航 / 首屏 / 底部）的 data-testid，产品组件侧
     * 硬编码同名字面量。spec 既有定位是 **CSS 选择器** `a[href="/register"]`
     * （见 registerLinks）——它依然有效，新定位可改用这些 testid。
     */
    registerNav: "landing-register-nav",
    registerHero: "landing-register-hero",
    registerCta: "landing-register-cta",
    /** 旧定位：区块作用域内的注册链接 CSS 选择器（避免依赖界面文案）。 */
    registerLinks: 'a[href="/register"]',
  },
  documents: {
    newButton: "docs-new-button",
    pinEmpty: "docs-pin-empty",
    pinChoose: "docs-pin-choose",
    tab: (tab: "recent" | "mine" | "shared") => `docs-tab-${tab}`,
    search: "docs-search",
    filterTrigger: "docs-filter-trigger",
    filterOptionPrivate: "docs-filter-option-private",
    filterOptionWorkspace: "docs-filter-option-workspace",
    settingsTrigger: "docs-settings-trigger",
    groupMode: (mode: "time" | "location" | "none") => `docs-group-${mode}`,
    groupRow: "docs-group-row",
    empty: "docs-empty",
    /** 索引页文档行（组件侧硬编码 `docs-row-<id>`）。 */
    rowPrefix: "docs-row-",
    /** 编辑器标题输入（无标题占位「无标题文档」）。 */
    titleInput: "doc-title-input",
    saveChip: "doc-save-chip",
    addChild: "doc-add-child",
    /** 父编辑页子文档行（`doc-child-row-<id>`）。 */
    childRowPrefix: "doc-child-row-",
    more: "doc-more",
    menuDelete: "doc-menu-delete",
    deleteConfirm: "doc-delete-confirm",
    imageInput: "doc-image-input",
    /** 详情页文档卡片：挂靠入口 / 选取弹窗 / 升级确认。 */
    linkOpen: "documents-link-open",
    linkSearch: "link-doc-search",
    linkOptionPrefix: "link-doc-option-",
    linkConfirm: "link-doc-confirm",
    upgradeConfirm: "link-upgrade-confirm",
    /** 卡片已挂文档行 / 锁图标 / 解除按钮（`…-<id>`）。 */
    cardRowPrefix: "documents-row-",
    cardLockPrefix: "documents-row-lock-",
    cardUnlinkPrefix: "documents-unlink-",
  },
  misc: {
    notFoundMessage: "not-found-message",
  },
} as const;
