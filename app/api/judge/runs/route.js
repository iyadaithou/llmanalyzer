import { judgeDb } from "@/lib/judge-db";
import { normalizeScores } from "@/lib/judge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const db = judgeDb();
  if (db.error) return Response.json({ error: db.error }, { status: db.status });

  const { data, error } = await db.sb
    .from("judge_runs")
    .select("id, name, judge_model, status, sample_size, created_at, updated_at")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ runs: data || [] });
}

export async function POST(req) {
  const db = judgeDb();
  if (db.error) return Response.json({ error: db.error }, { status: db.status });

  const body = await req.json().catch(() => ({}));
  const judgeModel = String(body.judge_model || "").trim();
  const prompt = String(body.prompt_template || "").trim();
  if (!judgeModel) return Response.json({ error: "Pick a judge model." }, { status: 400 });
  if (!prompt.includes("{{answer}}") || !prompt.includes("{{reference}}")) {
    return Response.json(
      { error: "The judge prompt must include {{answer}} and {{reference}}." },
      { status: 400 },
    );
  }

  const sampleSize = clampInt(body.sample_size, 1, 200, 10);
  const { data, error } = await db.sb
    .from("judge_runs")
    .insert({
      name: String(body.name || "").trim() || "Untitled judge run",
      judge_model: judgeModel,
      prompt_template: prompt,
      rubric_text: body.rubric_text ? String(body.rubric_text).slice(0, 20000) : null,
      sample_size: sampleSize,
      status: "ready",
      answer_filename: body.answer_filename || null,
      reference_filename: body.reference_filename || null,
      key_columns: Array.isArray(body.key_columns) ? body.key_columns : [],
      answer_column: body.answer_column || null,
      reference_column: body.reference_column || null,
      category_column: body.category_column || null,
      score_labels: normalizeScores(body.score_labels),
    })
    .select()
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ run: data });
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
