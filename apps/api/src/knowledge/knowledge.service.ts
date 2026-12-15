import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";

type Article = {
  id: string; category_id: string | null; category_name: string | null; title: string; body: string;
  audience: "requester" | "staff"; status: "draft" | "published" | "archived";
  author_id: string; author_name: string; updated_at: string; published_at: string | null;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function id(value: string): string {
  if (!uuid.test(value)) throw new BadRequestException("Invalid article or category ID.");
  return value;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("Invalid article.");
  return value as Record<string, unknown>;
}
function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new BadRequestException(`${label} must be 1–${max} characters.`);
  return value.trim();
}

@Injectable()
export class KnowledgeService {
  constructor(private readonly db: DatabaseService) {}

  async categories(_user: AuthUser) {
    const rows = await this.db.query<{ id: string; name: string; sort_order: number }>(
      "SELECT id, name, sort_order FROM knowledge_categories ORDER BY sort_order, name",
    );
    return { categories: rows.rows };
  }

  async createCategory(user: AuthUser, value: unknown) {
    this.requirePublish(user);
    const body = record(value);
    const name = requiredText(body.name, "Category name", 100);
    const result = await this.db.query<{ id: string; name: string }>(
      "INSERT INTO knowledge_categories(name) VALUES($1) RETURNING id, name", [name],
    );
    return { category: result.rows[0] };
  }

  async list(user: AuthUser, search?: string, category?: string, offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException("Invalid article offset.");
    if (search !== undefined && search.length > 200) throw new BadRequestException("Search is too long.");
    const categoryId = category ? id(category) : null;
    const canDraft = hasPermission(user, "knowledge.draft") || hasPermission(user, "knowledge.publish");
    const canReadStaff = canDraft || hasPermission(user,"tickets.view_team") || hasPermission(user,"tickets.view_all");
    const result = await this.db.query<Article>(`
      SELECT a.*, c.name AS category_name, u.display_name AS author_name
      FROM knowledge_articles a
      LEFT JOIN knowledge_categories c ON c.id = a.category_id
      JOIN users u ON u.id = a.author_id
      WHERE ($1::uuid IS NULL OR a.category_id = $1::uuid)
        AND ($2::text IS NULL OR to_tsvector('english', a.title || ' ' || a.body) @@ plainto_tsquery('english', $2)
          OR a.title ILIKE '%' || $2 || '%')
        AND (a.status = 'published' AND (a.audience = 'requester' OR $5::boolean)
          OR $3::boolean AND a.status <> 'published')
      ORDER BY CASE WHEN $2::text IS NOT NULL THEN ts_rank(to_tsvector('english', a.title || ' ' || a.body), plainto_tsquery('english', $2)) ELSE 0 END DESC,
        a.updated_at DESC, a.id DESC LIMIT 101 OFFSET $4
    `, [categoryId, search?.trim() || null, canDraft, offset, canReadStaff]);
    return { articles: result.rows.slice(0,100), nextOffset: result.rows.length>100 ? offset+100 : null };
  }

  async get(user: AuthUser, articleId: string) {
    const result = await this.db.query<Article>(`
      SELECT a.*, c.name AS category_name, u.display_name AS author_name FROM knowledge_articles a
      LEFT JOIN knowledge_categories c ON c.id = a.category_id JOIN users u ON u.id = a.author_id
      WHERE a.id = $1
    `, [id(articleId)]);
    const article = result.rows[0];
    if (!article || !this.canRead(user, article)) throw new NotFoundException("Article unavailable.");
    return { article };
  }

  async revisions(user: AuthUser, articleId: string, offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new BadRequestException("Invalid revision offset.");
    const article = (await this.get(user, articleId)).article;
    if (!this.canEdit(user, article)) throw new ForbiddenException("You cannot view article revisions.");
    const result = await this.db.query(`
      SELECT r.id, r.title, r.body, r.audience, r.status, r.created_at, u.display_name AS editor_name
      FROM knowledge_article_revisions r JOIN users u ON u.id = r.editor_id
      WHERE r.article_id = $1 ORDER BY r.id DESC LIMIT 51 OFFSET $2
    `, [articleId,offset]);
    return { revisions: result.rows.slice(0,50), nextOffset: result.rows.length>50 ? offset+50 : null };
  }

  async feedback(user:AuthUser,articleId:string,value:unknown){
    const article=(await this.get(user,articleId)).article;
    if(article.status!=='published')throw new NotFoundException('Article unavailable.');
    const input=record(value);
    if(typeof input.helpful!=='boolean' || input.explanation!==undefined && (typeof input.explanation!=='string' || input.explanation.length>500))throw new BadRequestException('Invalid feedback.');
    await this.db.query(`INSERT INTO knowledge_article_feedback(article_id,user_id,helpful,explanation) VALUES($1,$2,$3,$4)
      ON CONFLICT(article_id,user_id) DO UPDATE SET helpful=EXCLUDED.helpful,explanation=EXCLUDED.explanation,updated_at=now()`,
      [articleId,user.id,input.helpful,input.helpful?null:(input.explanation as string|undefined)?.trim()||null]);
    return {ok:true};
  }
  async feedbackSummary(user:AuthUser){
    this.requirePublish(user);
    const result=await this.db.query(`SELECT a.id,a.title,count(*) FILTER(WHERE f.helpful)::int AS helpful,
      count(*) FILTER(WHERE NOT f.helpful)::int AS unhelpful FROM knowledge_article_feedback f
      JOIN knowledge_articles a ON a.id=f.article_id GROUP BY a.id,a.title ORDER BY unhelpful DESC,a.title LIMIT 100`);
    return {articles:result.rows};
  }

  async create(user: AuthUser, value: unknown) {
    this.requireDraft(user);
    const input = await this.parse(value);
    const result = await this.db.transaction(async () => {
      const created = await this.db.query<{ id: string }>(`
        INSERT INTO knowledge_articles(category_id,title,body,audience,author_id,updated_by)
        VALUES($1,$2,$3,$4,$5,$5) RETURNING id
      `, [input.categoryId, input.title, input.body, input.audience, user.id]);
      await this.db.query(`
        INSERT INTO knowledge_article_revisions(article_id,title,body,audience,status,editor_id)
        VALUES($1,$2,$3,$4,'draft',$5)
      `, [created.rows[0]!.id, input.title, input.body, input.audience, user.id]);
      return created.rows[0]!.id;
    });
    return this.get(user, result);
  }

  async update(user: AuthUser, articleId: string, value: unknown) {
    const input = record(value);
    return this.db.transaction(async () => {
      const current = await this.db.query<Article>("SELECT * FROM knowledge_articles WHERE id = $1 FOR UPDATE", [id(articleId)]);
      const article = current.rows[0];
      if (!article || !this.canRead(user, article)) throw new NotFoundException("Article unavailable.");
      if (!this.canEdit(user, article)) throw new ForbiddenException("You cannot edit this article.");
      const title = input.title === undefined ? article.title : requiredText(input.title, "Title", 180);
      const body = input.body === undefined ? article.body : this.body(input.body);
      const audience = input.audience === undefined ? article.audience : this.audience(input.audience);
      const categoryId = input.categoryId === undefined ? article.category_id : await this.category(input.categoryId);
      const status = input.status === undefined ? article.status : input.status;
      if (status !== "draft" && status !== "published" && status !== "archived") throw new BadRequestException("Invalid article status.");
      if ((status !== article.status || audience !== article.audience) && !hasPermission(user, "knowledge.publish")) {
        throw new ForbiddenException("Only a publisher can change article status or audience.");
      }
      if (status === "published" && !body.trim()) throw new BadRequestException("Add article content before publishing.");
      await this.db.query(`
        UPDATE knowledge_articles SET title=$2, body=$3, audience=$4, category_id=$5, status=$6,
          updated_by=$7, updated_at=now(), published_at=CASE WHEN $6='published' THEN COALESCE(published_at,now()) ELSE published_at END
        WHERE id=$1
      `, [articleId, title, body, audience, categoryId, status, user.id]);
      await this.db.query(`
        INSERT INTO knowledge_article_revisions(article_id,title,body,audience,status,editor_id)
        VALUES($1,$2,$3,$4,$5,$6)
      `, [articleId, title, body, audience, status, user.id]);
      return this.get(user, articleId);
    });
  }

  private async parse(value: unknown) {
    const input = record(value);
    return { title: requiredText(input.title, "Title", 180), body: this.body(input.body ?? ""),
      audience: this.audience(input.audience ?? "requester"), categoryId: await this.category(input.categoryId ?? null) };
  }
  private body(value: unknown): string {
    if (typeof value !== "string" || value.length > 50_000) throw new BadRequestException("Article content is too long.");
    return value;
  }
  private audience(value: unknown): "requester" | "staff" {
    if (value !== "requester" && value !== "staff") throw new BadRequestException("Invalid article audience.");
    return value;
  }
  private async category(value: unknown): Promise<string | null> {
    if (value === null || value === "") return null;
    if (typeof value !== "string") throw new BadRequestException("Invalid category.");
    const result = await this.db.query("SELECT id FROM knowledge_categories WHERE id=$1", [id(value)]);
    if (!result.rowCount) throw new BadRequestException("Category unavailable.");
    return value;
  }
  private canRead(user: AuthUser, article: Article): boolean {
    return article.status === "published" && article.audience === "requester"
      || article.status==="published" && (hasPermission(user,"tickets.view_team") || hasPermission(user,"tickets.view_all"))
      || hasPermission(user, "knowledge.publish") || hasPermission(user, "knowledge.draft");
  }
  private canEdit(user: AuthUser, article: Article): boolean {
    return hasPermission(user, "knowledge.publish") || article.status === "draft"
      && hasPermission(user, "knowledge.draft") && article.author_id === user.id;
  }
  private requireDraft(user: AuthUser): void {
    if (!hasPermission(user, "knowledge.draft") && !hasPermission(user, "knowledge.publish")) throw new ForbiddenException("You cannot write help articles.");
  }
  private requirePublish(user: AuthUser): void {
    if (!hasPermission(user, "knowledge.publish")) throw new ForbiddenException("You cannot publish help articles.");
  }
}
