import { allJudgeItems, judgeDb } from "@/lib/judge-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req, { params }) {
  const db = judgeDb();
  if (db.error) return Response.json({ error: db.error }, { status: db.status });
  const { id } = await params;
  const format = new URL(req.url).searchParams.get("format") || "csv";

  const { data: run, error } = await db.sb.from("judge_runs").select("*").eq("id", id).single();
  if (error || !run) return Response.json({ error: "Judge run not found." }, { status: 404 });
  const loaded = await allJudgeItems(db.sb, id);
  if (loaded.error) return Response.json({ error: loaded.error.message }, { status: 500 });

  const filename = safeName(run.name);
  if (format === "json") {
    const body = JSON.stringify({ run, items: loaded.items }, null, 2);
    return new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}.json"`,
      },
    });
  }

  const header = [
    "run_name",
    "judge_model",
    "row_index",
    "in_sample",
    "keys",
    "category",
    "model_answer",
    "reference_answer",
    "score",
    "label",
    "reason",
    "error",
  ];
  const rows = [header];
  for (const item of loaded.items) {
    rows.push([
      run.name,
      run.judge_model,
      item.row_index,
      item.in_sample ? "yes" : "no",
      JSON.stringify(item.keys || {}),
      item.category || "",
      item.model_answer || "",
      item.reference_answer || "",
      item.score ?? "",
      item.label || "",
      item.reason || "",
      item.error || "",
    ]);
  }
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
    },
  });
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function safeName(value) {
  return (value || "judge").replace(/[^a-z0-9-_]+/gi, "_").slice(0, 60);
}
