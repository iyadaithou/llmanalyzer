import { allJudgeItems, judgeDb } from "@/lib/judge-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req, { params }) {
  const db = judgeDb();
  if (db.error) return Response.json({ error: db.error }, { status: db.status });
  const { id } = await params;

  const { data: run, error } = await db.sb.from("judge_runs").select("*").eq("id", id).single();
  if (error || !run) return Response.json({ error: "Judge run not found." }, { status: 404 });

  const items = await allJudgeItems(db.sb, id);
  if (items.error) return Response.json({ error: items.error.message }, { status: 500 });
  return Response.json({ run, items: items.items });
}
