import { getSupabaseServerClient } from "@/lib/supabase/server";

export function judgeDb() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { error: "Supabase is not configured on this server.", status: 500 };
  }
  return { sb: getSupabaseServerClient() };
}

export async function allJudgeItems(sb, runId) {
  const pageSize = 1000;
  const all = [];
  let from = 0;
  while (true) {
    const { data, error } = await sb
      .from("judge_items")
      .select("*")
      .eq("run_id", runId)
      .order("row_index", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return { error };
    all.push(...(data || []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return { items: all };
}
