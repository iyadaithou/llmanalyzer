import { canonicalizeVerdict, fillJudgePrompt, parseJudgeVerdict } from "@/lib/judge";
import { judgeDb } from "@/lib/judge-db";
import { openRouterComplete } from "@/lib/openrouter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req, { params }) {
  const db = judgeDb();
  if (db.error) return Response.json({ error: db.error }, { status: db.status });
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const scope = body.scope === "all" || body.scope === "failed" ? body.scope : "sample";
  const limit = clampInt(body.limit, 1, 3, 2);

  const { data: run, error: runErr } = await db.sb.from("judge_runs").select("*").eq("id", id).single();
  if (runErr || !run) return Response.json({ error: "Judge run not found." }, { status: 404 });

  await db.sb.from("judge_runs").update({ status: "running" }).eq("id", id);

  let query = db.sb.from("judge_items").select("*").eq("run_id", id).order("row_index", { ascending: true });
  if (scope === "failed") query = query.not("error", "is", null);
  else if (scope === "sample") query = query.eq("in_sample", true).is("judged_at", null);
  else query = query.is("judged_at", null);

  const { data: pending, error: pendingErr } = await query.limit(limit);
  if (pendingErr) return Response.json({ error: pendingErr.message }, { status: 500 });

  const graded = [];
  await Promise.all((pending || []).map(async (item) => {
    const patch = await gradeItem(run, item);
    const { error } = await db.sb.from("judge_items").update(patch).eq("id", item.id);
    graded.push({ id: item.id, row_index: item.row_index, ...patch, update_error: error?.message || null });
  }));

  const summary = await summarize(db.sb, id);
  return Response.json({ graded, ...summary });
}

async function gradeItem(run, item) {
  const prompt = fillJudgePrompt(run.prompt_template, {
    keys: item.keys,
    category: item.category,
    reference_answer: item.reference_answer,
    model_answer: item.model_answer,
    rubric: run.rubric_text || "",
    scores: run.score_labels,
  });
  const result = await openRouterComplete({
    model: run.judge_model,
    messages: [{ role: "user", content: prompt }],
  });
  const judgedAt = new Date().toISOString();
  if (!result.ok) {
    return { score: null, label: null, reason: null, raw_response: null, error: result.error, judged_at: judgedAt };
  }
  const parsed = canonicalizeVerdict(parseJudgeVerdict(result.content), run.score_labels);
  if (parsed.error) {
    return {
      score: null,
      label: null,
      reason: null,
      raw_response: result.content,
      error: parsed.error,
      judged_at: judgedAt,
    };
  }
  return {
    score: parsed.score,
    label: parsed.label,
    reason: parsed.reason,
    raw_response: result.content,
    error: null,
    judged_at: judgedAt,
  };
}

async function summarize(sb, runId) {
  const { count: total } = await sb
    .from("judge_items")
    .select("id", { count: "exact", head: true })
    .eq("run_id", runId);
  const { count: remaining } = await sb
    .from("judge_items")
    .select("id", { count: "exact", head: true })
    .eq("run_id", runId)
    .is("judged_at", null);
  const { count: sampleRemaining } = await sb
    .from("judge_items")
    .select("id", { count: "exact", head: true })
    .eq("run_id", runId)
    .eq("in_sample", true)
    .is("judged_at", null);
  const { count: failed } = await sb
    .from("judge_items")
    .select("id", { count: "exact", head: true })
    .eq("run_id", runId)
    .not("error", "is", null);

  let status = "ready";
  if ((total || 0) > 0 && (remaining || 0) === 0) status = (failed || 0) > 0 ? "needs retry" : "complete";
  else if ((sampleRemaining || 0) === 0 && (total || 0) > (remaining || 0)) status = "sampled";
  else if ((total || 0) > (remaining || 0)) status = "running";

  await sb.from("judge_runs").update({ status }).eq("id", runId);
  return {
    total: total || 0,
    remaining: remaining || 0,
    sampleRemaining: sampleRemaining || 0,
    failed: failed || 0,
    status,
  };
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
