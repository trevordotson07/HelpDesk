import assert from "node:assert/strict";
import test from "node:test";
import { KnowledgeService } from "../src/knowledge/knowledge.service.js";
import type { DatabaseService } from "../src/database/database.service.js";

const articleId = "11111111-1111-4111-8111-111111111111";
const requester = { id: "requester", roles: ["requester"], permissions: ["tickets.view_own"] } as never;
const agent = { id: "agent", roles: ["agent"], permissions: ["knowledge.draft"] } as never;

function service(article: Record<string, unknown>) {
  const calls: string[] = [];
  const db = { query: async (sql: string) => {
    calls.push(sql);
    return { rows: sql.includes("FROM knowledge_articles") ? [{ ...article, category_name: null, author_name: "Agent" }] : [] };
  }, transaction: async (operation: () => Promise<unknown>) => operation() } as unknown as DatabaseService;
  return { knowledge: new KnowledgeService(db), calls };
}

test("requesters cannot read draft or staff-only articles", async () => {
  for (const article of [
    { status: "draft", audience: "requester" },
    { status: "published", audience: "staff" },
  ]) {
    const { knowledge } = service({ id: articleId, author_id: "agent", ...article });
    await assert.rejects(() => knowledge.get(requester, articleId), /unavailable/i);
  }
});

test("custom-role draft authors cannot publish or expose staff content", async () => {
  const { knowledge, calls } = service({ id: articleId, author_id: "agent", title: "Draft", body: "Content", audience: "requester", status: "draft", category_id: null });
  await assert.rejects(() => knowledge.update(agent, articleId, { status: "published" }), /publisher/i);
  await assert.rejects(() => knowledge.update(agent, articleId, { audience: "staff" }), /publisher/i);
  assert.equal(calls.some((sql) => sql.includes("UPDATE knowledge_articles")), false);
  await assert.rejects(() => knowledge.createCategory(agent, { name: "New" }), /publish/i);
});
