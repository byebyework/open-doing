import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/migration-backfill.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

const MIGRATIONS_DIR = fileURLToPath(new URL("../../../drizzle", import.meta.url));

type Sql = ReturnType<typeof postgres>;

async function applySqlFile(sql: Sql, path: string): Promise<void> {
  const statements = readFileSync(path, "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await sql.unsafe(statement);
  }
}

const ids = {
  alice: crypto.randomUUID(),
  bob: crypto.randomUUID(),
  aliceBang: crypto.randomUUID(),
  suxiao: crypto.randomUUID(),
  teamA: crypto.randomUUID(),
  teamB: crypto.randomUUID(),
  membershipAOwner: crypto.randomUUID(),
  membershipAMember: crypto.randomUUID(),
  membershipBOwner: crypto.randomUUID(),
  membershipBAdmin: crypto.randomUUID(),
  invite: crypto.randomUUID(),
  joinRequest: crypto.randomUUID(),
  projectTeam: crypto.randomUUID(),
  projectPersonalAlice: crypto.randomUUID(),
  projectPersonalBob: crypto.randomUUID(),
  tagTeam: crypto.randomUUID(),
  tagPersonalAlice: crypto.randomUUID(),
  tagPersonalBob: crypto.randomUUID(),
  taskTeamProject: crypto.randomUUID(),
  taskPersonalProject: crypto.randomUUID(),
  taskPersonalLooseAlice: crypto.randomUUID(),
  taskPersonalLooseBob: crypto.randomUUID(),
  docPrivateAlice: crypto.randomUUID(),
  docPrivateBob: crypto.randomUUID(),
  docTeam: crypto.randomUUID(),
  docProject: crypto.randomUUID(),
  notificationTeam: crypto.randomUUID(),
  notificationPersonal: crypto.randomUUID(),
  apiKey: crypto.randomUUID(),
};

describe.skipIf(!hasTestDatabase)("0023 workspace_unification 数据回填", () => {
  let admin: Sql;
  let sql: Sql;
  let dbName: string;
  let defaultWorkspaceByUser: Record<string, string> = {};

  beforeAll(async () => {
    const baseUrl = process.env.TEST_DATABASE_URL!;
    dbName = `open_doing_mig_${crypto.randomUUID().slice(0, 8)}`;
    const adminUrl = new URL(baseUrl);
    adminUrl.pathname = "/postgres";
    admin = postgres(adminUrl.toString(), { max: 1 });
    await admin.unsafe(`CREATE DATABASE "${dbName}"`);

    const scratchUrl = new URL(baseUrl);
    scratchUrl.pathname = `/${dbName}`;
    sql = postgres(scratchUrl.toString(), { max: 1 });

    const migrationFiles = readdirSync(MIGRATIONS_DIR)
      .filter((file) => /^\d{4}_.*\.sql$/.test(file))
      .sort();
    const targetIndex = migrationFiles.findIndex((file) => file.startsWith("0023_"));
    expect(targetIndex).toBeGreaterThan(0);

    for (const file of migrationFiles.slice(0, targetIndex)) {
      await applySqlFile(sql, join(MIGRATIONS_DIR, file));
    }

    await sql`
      INSERT INTO users (id, uid, username, name, email, display_username, created_at) VALUES
        (${ids.alice}, 'doing_alice', 'alice', 'Alice', 'alice@test.local', 'alice', '2026-01-01T00:00:01Z'),
        (${ids.bob}, 'doing_bob', 'bob', 'Bob', 'bob@test.local', 'bob', '2026-01-01T00:00:02Z'),
        (${ids.aliceBang}, 'doing_alice_bang', 'alice!', 'Alice Bang', 'alicebang@test.local', 'alice!', '2026-01-01T00:00:03Z'),
        (${ids.suxiao}, 'doing_suxiao', '苏晓', '苏晓', 'suxiao@test.local', '苏晓', '2026-01-01T00:00:04Z')
    `;
    await sql`
      INSERT INTO teams (id, name, slug, join_code, join_code_enabled, owner_id) VALUES
        (${ids.teamA}, 'Team A', 'team', 'JOIN0001', true, ${ids.alice}),
        (${ids.teamB}, 'Team B', 'alice', 'JOIN0002', true, ${ids.bob})
    `;
    await sql`
      INSERT INTO team_memberships (id, team_id, user_id, role) VALUES
        (${ids.membershipAOwner}, ${ids.teamA}, ${ids.alice}, 'owner'),
        (${ids.membershipAMember}, ${ids.teamA}, ${ids.bob}, 'member'),
        (${ids.membershipBOwner}, ${ids.teamB}, ${ids.bob}, 'owner'),
        (${ids.membershipBAdmin}, ${ids.teamB}, ${ids.alice}, 'admin')
    `;
    await sql`
      INSERT INTO team_invites (id, team_id, invitee_id, invited_by_id, status) VALUES
        (${ids.invite}, ${ids.teamA}, ${ids.suxiao}, ${ids.alice}, 'pending')
    `;
    await sql`
      INSERT INTO team_join_requests (id, team_id, user_id, status) VALUES
        (${ids.joinRequest}, ${ids.teamB}, ${ids.suxiao}, 'pending')
    `;
    await sql`
      INSERT INTO projects (id, team_id, owner_id, name, slug) VALUES
        (${ids.projectTeam}, ${ids.teamA}, NULL, 'Team Project', 'proj'),
        (${ids.projectPersonalAlice}, NULL, ${ids.alice}, 'Alice Personal', 'proj'),
        (${ids.projectPersonalBob}, NULL, ${ids.bob}, 'Bob Personal', 'mine')
    `;
    await sql`
      INSERT INTO tags (id, team_id, owner_id, name, color, type) VALUES
        (${ids.tagTeam}, ${ids.teamA}, NULL, 'bug', 'purple', 'task'),
        (${ids.tagPersonalAlice}, NULL, ${ids.alice}, 'bug', 'coral', 'task'),
        (${ids.tagPersonalBob}, NULL, ${ids.bob}, 'bug', 'tangerine', 'task')
    `;
    await sql`
      INSERT INTO tasks (id, project_id, space_type, title, created_by_id, assignee_id) VALUES
        (${ids.taskTeamProject}, ${ids.projectTeam}, 'team', 'Team project task', ${ids.bob}, ${ids.alice}),
        (${ids.taskPersonalProject}, ${ids.projectPersonalAlice}, 'personal', 'Personal project task', ${ids.alice}, ${ids.alice}),
        (${ids.taskPersonalLooseAlice}, NULL, 'personal', 'Loose alice task', ${ids.alice}, ${ids.alice}),
        (${ids.taskPersonalLooseBob}, NULL, 'personal', 'Loose bob task', ${ids.bob}, ${ids.bob})
    `;
    await sql`
      INSERT INTO documents (id, team_id, owner_id, location_type, location_project_id, title, content, created_by_id) VALUES
        (${ids.docPrivateAlice}, NULL, ${ids.alice}, 'private', NULL, 'Private Alice', '', ${ids.alice}),
        (${ids.docPrivateBob}, NULL, ${ids.bob}, 'private', NULL, 'Private Bob', '', ${ids.bob}),
        (${ids.docTeam}, ${ids.teamA}, NULL, 'team', NULL, 'Team doc', '', ${ids.alice}),
        (${ids.docProject}, ${ids.teamA}, NULL, 'project', ${ids.projectTeam}, 'Project doc', '', ${ids.bob})
    `;
    await sql`
      INSERT INTO notifications (id, user_id, type, team_id, project_id, task_id, actor_id) VALUES
        (${ids.notificationTeam}, ${ids.alice}, 'task_due_soon', ${ids.teamA}, ${ids.projectTeam}, ${ids.taskTeamProject}, ${ids.bob}),
        (${ids.notificationPersonal}, ${ids.bob}, 'task_due_soon', NULL, NULL, ${ids.taskPersonalLooseBob}, ${ids.alice})
    `;
    await sql`
      INSERT INTO api_keys (id, user_id, team_id, name, key_prefix, key_hash) VALUES
        (${ids.apiKey}, ${ids.alice}, ${ids.teamA}, 'team key', 'od_prefix', 'hash_value')
    `;

    await applySqlFile(sql, join(MIGRATIONS_DIR, migrationFiles[targetIndex]!));

    const defaults = await sql<{ id: string; default_workspace_id: string }[]>`
      SELECT id, default_workspace_id FROM users
    `;
    defaultWorkspaceByUser = Object.fromEntries(
      defaults.map((row) => [row.id, row.default_workspace_id]),
    );
  });

  afterAll(async () => {
    try {
      if (sql) await sql.end({ timeout: 5 });
    } finally {
      if (admin) {
        try {
          await admin.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
        } finally {
          await admin.end({ timeout: 5 });
        }
      }
    }
  });

  it("表改名完成，存量团队角色保留，workspace_guest_projects FK 使用短名", async () => {
    const [tables] = await sql<{ workspaces: string | null; teams: string | null }[]>`
      SELECT to_regclass('public.workspaces')::text AS workspaces,
             to_regclass('public.teams')::text AS teams
    `;
    expect(tables?.workspaces).toBe("workspaces");
    expect(tables?.teams).toBeNull();

    const workspaces = await sql`
      SELECT id, slug, owner_id, join_code_enabled FROM workspaces
      WHERE id IN (${ids.teamA}, ${ids.teamB})
      ORDER BY slug
    `;
    expect(workspaces.map((row) => row.slug)).toEqual(["alice", "team"]);
    expect(workspaces.find((row) => row.id === ids.teamA)).toMatchObject({
      owner_id: ids.alice,
      join_code_enabled: true,
    });
    expect(workspaces.find((row) => row.id === ids.teamB)).toMatchObject({
      owner_id: ids.bob,
      join_code_enabled: true,
    });

    const memberships = await sql`
      SELECT w.slug, wm.user_id, wm.role
      FROM workspace_memberships wm
      JOIN workspaces w ON w.id = wm.workspace_id
      WHERE w.id IN (${ids.teamA}, ${ids.teamB})
      ORDER BY w.slug, wm.role
    `;
    expect(memberships).toEqual([
      { slug: "alice", user_id: ids.alice, role: "admin" },
      { slug: "alice", user_id: ids.bob, role: "owner" },
      { slug: "team", user_id: ids.bob, role: "member" },
      { slug: "team", user_id: ids.alice, role: "owner" },
    ]);

    const fks = await sql<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.workspace_guest_projects'::regclass AND contype = 'f'
      ORDER BY conname
    `;
    expect(fks.map((row) => row.conname)).toEqual([
      "workspace_guest_projects_membership_id_fk",
      "workspace_guest_projects_project_id_projects_id_fk",
    ]);
    expect(fks.every((row) => row.conname.length <= 63)).toBe(true);
  });

  it("每个用户恰好一个默认 workspace + owner membership，slug/join_code 唯一", async () => {
    const defaults = await sql`
      SELECT u.id AS user_id, u.default_workspace_id, w.slug, w.name, w.owner_id,
             w.join_code, w.join_code_enabled
      FROM users u
      JOIN workspaces w ON w.id = u.default_workspace_id
      ORDER BY u.created_at
    `;
    expect(defaults).toHaveLength(4);
    const byUser = Object.fromEntries(defaults.map((row) => [row.user_id, row]));

    expect(byUser[ids.alice]).toMatchObject({
      slug: "alice-2",
      name: "Alice的工作空间",
      owner_id: ids.alice,
      join_code_enabled: false,
    });
    expect(byUser[ids.bob]).toMatchObject({
      slug: "bob",
      name: "Bob的工作空间",
      owner_id: ids.bob,
      join_code_enabled: false,
    });
    expect(byUser[ids.aliceBang]).toMatchObject({
      slug: "alice-3",
      name: "Alice Bang的工作空间",
      owner_id: ids.aliceBang,
      join_code_enabled: false,
    });
    expect(byUser[ids.suxiao]).toMatchObject({
      slug: "ws",
      name: "苏晓的工作空间",
      owner_id: ids.suxiao,
      join_code_enabled: false,
    });
    for (const row of defaults) {
      expect(row.join_code).toMatch(/^[0-9A-F]{8}$/);
    }

    const totals = await sql`
      SELECT count(*)::int AS ws_count,
             count(DISTINCT slug)::int AS slug_count,
             count(DISTINCT join_code)::int AS code_count
      FROM workspaces
    `;
    expect(totals[0]).toEqual({ ws_count: 6, slug_count: 6, code_count: 6 });

    const ownerMemberships = await sql`
      SELECT u.id AS user_id, wm.role
      FROM users u
      JOIN workspace_memberships wm
        ON wm.user_id = u.id AND wm.workspace_id = u.default_workspace_id
    `;
    expect(ownerMemberships).toHaveLength(4);
    expect(ownerMemberships.every((row) => row.role === "owner")).toBe(true);

    const defaultMembershipCounts = await sql`
      SELECT w.id, count(wm.id)::int AS members
      FROM workspaces w
      JOIN users u ON u.default_workspace_id = w.id
      LEFT JOIN workspace_memberships wm ON wm.workspace_id = w.id
      GROUP BY w.id
    `;
    expect(defaultMembershipCounts).toHaveLength(4);
    expect(defaultMembershipCounts.every((row) => row.members === 1)).toBe(true);
  });

  it("邀请与加入申请回填 role 默认值 'member' 与空 project_ids", async () => {
    const [invite] = await sql`
      SELECT workspace_id, role, project_ids FROM workspace_invites WHERE id = ${ids.invite}
    `;
    expect(invite).toMatchObject({ workspace_id: ids.teamA, role: "member" });
    expect(invite?.project_ids).toEqual([]);

    const [joinRequest] = await sql`
      SELECT workspace_id, role, project_ids FROM workspace_join_requests WHERE id = ${ids.joinRequest}
    `;
    expect(joinRequest).toMatchObject({ workspace_id: ids.teamB, role: "member" });
    expect(joinRequest?.project_ids).toEqual([]);
  });

  it("项目 / 标签 / 任务全部回填 workspace_id 且无任务丢失归属", async () => {
    const projects = await sql`SELECT id, workspace_id, slug FROM projects`;
    const projectMap = Object.fromEntries(projects.map((row) => [row.id, row]));
    expect(projects).toHaveLength(3);
    expect(projectMap[ids.projectTeam]?.workspace_id).toBe(ids.teamA);
    expect(projectMap[ids.projectPersonalAlice]?.workspace_id).toBe(
      defaultWorkspaceByUser[ids.alice],
    );
    expect(projectMap[ids.projectPersonalBob]?.workspace_id).toBe(
      defaultWorkspaceByUser[ids.bob],
    );
    expect(
      projects
        .filter((row) => row.slug === "proj")
        .map((row) => row.workspace_id)
        .sort(),
    ).toEqual([ids.teamA, defaultWorkspaceByUser[ids.alice]].sort());

    const tags = await sql`SELECT id, workspace_id FROM tags`;
    const tagMap = Object.fromEntries(tags.map((row) => [row.id, row.workspace_id]));
    expect(tags).toHaveLength(3);
    expect(tagMap[ids.tagTeam]).toBe(ids.teamA);
    expect(tagMap[ids.tagPersonalAlice]).toBe(defaultWorkspaceByUser[ids.alice]);
    expect(tagMap[ids.tagPersonalBob]).toBe(defaultWorkspaceByUser[ids.bob]);

    const tasks = await sql`SELECT id, workspace_id FROM tasks`;
    const taskMap = Object.fromEntries(tasks.map((row) => [row.id, row.workspace_id]));
    expect(tasks).toHaveLength(4);
    expect(taskMap[ids.taskTeamProject]).toBe(ids.teamA);
    expect(taskMap[ids.taskPersonalProject]).toBe(defaultWorkspaceByUser[ids.alice]);
    expect(taskMap[ids.taskPersonalLooseAlice]).toBe(defaultWorkspaceByUser[ids.alice]);
    expect(taskMap[ids.taskPersonalLooseBob]).toBe(defaultWorkspaceByUser[ids.bob]);
    expect(tasks.every((row) => row.workspace_id !== null)).toBe(true);

    const legacyColumns = await sql`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name IN ('team_id', 'space_type')
    `;
    expect(legacyColumns).toEqual([]);
  });

  it("文档位置迁移满足新 CHECK，通知与 API key 回填 workspace_id", async () => {
    const documents = await sql`
      SELECT id, location_type, workspace_id, owner_id, location_project_id FROM documents
    `;
    const docMap = Object.fromEntries(documents.map((row) => [row.id, row]));
    expect(documents).toHaveLength(4);
    expect(docMap[ids.docPrivateAlice]).toMatchObject({
      location_type: "private",
      owner_id: ids.alice,
      workspace_id: null,
    });
    expect(docMap[ids.docPrivateBob]).toMatchObject({
      location_type: "private",
      owner_id: ids.bob,
      workspace_id: null,
    });
    expect(docMap[ids.docTeam]).toMatchObject({
      location_type: "workspace",
      workspace_id: ids.teamA,
      owner_id: null,
    });
    expect(docMap[ids.docProject]).toMatchObject({
      location_type: "project",
      workspace_id: ids.teamA,
      owner_id: null,
      location_project_id: ids.projectTeam,
    });

    await expect(sql`
      INSERT INTO documents (id, workspace_id, owner_id, location_type, title, content, created_by_id)
      VALUES (${crypto.randomUUID()}, ${ids.teamA}, ${ids.alice}, 'workspace', '', '', ${ids.alice})
    `).rejects.toThrow();

    const notifications = await sql`SELECT id, workspace_id FROM notifications`;
    const notificationMap = Object.fromEntries(
      notifications.map((row) => [row.id, row.workspace_id]),
    );
    expect(notifications).toHaveLength(2);
    expect(notificationMap[ids.notificationTeam]).toBe(ids.teamA);
    expect(notificationMap[ids.notificationPersonal]).toBe(defaultWorkspaceByUser[ids.bob]);

    const [apiKey] = await sql`SELECT workspace_id FROM api_keys WHERE id = ${ids.apiKey}`;
    expect(apiKey?.workspace_id).toBe(ids.teamA);
  });
});
