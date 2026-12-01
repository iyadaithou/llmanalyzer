import { judgeDb } from "@/lib/judge-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHUNK = 200;

export async function POST(req, { params }) {
  const db = judgeDb();
  if (db.error) return Response.json({ error: db.error }, { status: db.status });
  const { id } = await params;

  const { data: run, error: runErr } = await db.sb
    .from("judge_runs")
    .select("id, sample_size")
    .eq("id", id)
    .single();
  if (runErr || !run) return Response.json({ error: "Judge run not found." }, { status: 404 });

  const body = await req.json().catch(() => ({}));
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) return Response.json({ error: "No rows to save." }, { status: 400 });
  if (items.length > CHUNK) {
    return Response.json({ error: `Send at most ${CHUNK} rows at a time.` }, { status: 400 });
  }

  const rows = items.map((item, i) => {
    const rowIndex = Number.isFinite(Number(item.row_index)) ? Number(item.row_index) : i;
    return {
      run_id: id,
      row_index: rowIndex,
      in_sample: typeof item.in_sample === "boolean" ? item.in_sample : rowIndex < run.sample_size,
      keys: item.keys && typeof item.keys === "object" ? item.keys : {},
      model_answer: item.model_answer ?? "",
      reference_answer: item.reference_answer ?? "",
      category: item.category || null,
    };
  });

  const { error } = await db.sb
    .from("judge_items")
    .upsert(rows, { onConflict: "run_id,row_index" });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ inserted: rows.length });
}
