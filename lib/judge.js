export const DEFAULT_JUDGE_PROMPT = `You are grading one model answer against a reference answer.
The reference is the source of truth. The category describes which kind of question this row is.
Use the rubric when it is present. Ignore writing style. Judge only whether the model answer matches the reference on the facts that matter for this category.

Keys: {{keys}}
Category: {{category}}

Reference answer:
{{reference}}

Model answer:
{{answer}}

Rubric:
{{rubric}}

Return JSON only, with no markdown:
{"score": 0, "label": "incorrect", "reason": "one or two sentences"}

Score:
- 2 and label "correct" when the model answer matches the reference on the required facts
- 1 and label "partial" when it has some of the required facts but misses or softens something important
- 0 and label "incorrect" when it is wrong, empty, or contradicts the reference`;

const PLACEHOLDERS = ["keys", "category", "reference", "answer", "rubric"];

export function asJudgeModel(id) {
  return String(id || "").replace(/:online$/, "");
}

export function fillJudgePrompt(template, item) {
  const keys = item?.keys && typeof item.keys === "object"
    ? JSON.stringify(item.keys)
    : String(item?.keys || "");
  const map = {
    keys,
    category: item?.category || "",
    reference: item?.reference_answer || "",
    answer: item?.model_answer || "",
    rubric: item?.rubric || "",
  };
  return String(template || "").replace(
    /\{\{\s*(keys|category|reference|answer|rubric)\s*\}\}/g,
    (_, key) => (PLACEHOLDERS.includes(key) ? map[key] : ""),
  );
}

export function parseJudgeVerdict(text) {
  if (!text || !String(text).trim()) return { error: "empty response" };
  const trimmed = String(text).trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end < start) return { error: "judge did not return JSON", raw: text };
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    const score = Number(parsed.score);
    return {
      score: Number.isFinite(score) ? score : null,
      label: typeof parsed.label === "string" ? parsed.label.trim() : null,
      reason: typeof parsed.reason === "string" ? parsed.reason.trim() : null,
      raw: text,
    };
  } catch {
    return { error: "judge returned invalid JSON", raw: text };
  }
}

function norm(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function cell(value) {
  return String(value ?? "").trim();
}

export function rowsToRubric(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  const cols = Object.keys(rows[0] || {});
  return rows
    .map((row) => cols.map((col) => `${col}: ${cell(row[col])}`).join(" | "))
    .join("\n")
    .slice(0, 20000);
}

const KEY_RE = /(day|date|prompt|emergency|id|question|type|variant|categor|name)/i;

export function suggestKeys(answerCols, referenceCols) {
  const shared = answerCols.filter((col) => referenceCols.includes(col));
  const keyed = shared.filter((col) => KEY_RE.test(col));
  const picked = (keyed.length ? keyed : shared).slice(0, 4);
  if (!picked.length) {
    return [{
      answer: answerCols[0] || "",
      reference: referenceCols[0] || "",
    }];
  }
  return picked.map((col) => ({ answer: col, reference: col }));
}

export function suggestColumn(cols, pattern, fallback = "") {
  return cols.find((col) => pattern.test(col)) || fallback || cols[0] || "";
}

/**
 * Inner-join answer rows to reference rows on the chosen key pairs.
 * Unmatched counts are the signal that the column mapping is wrong.
 */
export function joinSheets({
  answers,
  reference,
  keys,
  answerColumn,
  referenceColumn,
  categoryColumn,
}) {
  const pairs = (keys || []).filter((pair) => pair?.answer && pair?.reference);
  const refIndex = new Map();
  for (const row of reference || []) {
    const key = pairs.map((pair) => norm(row[pair.reference])).join("\u001f");
    if (!key || pairs.some((pair) => norm(row[pair.reference]) === "")) continue;
    if (!refIndex.has(key)) refIndex.set(key, row);
  }

  const items = [];
  const seen = new Set();
  let unmatchedAnswers = 0;
  for (const row of answers || []) {
    const key = pairs.map((pair) => norm(row[pair.answer])).join("\u001f");
    const gold = refIndex.get(key);
    if (!gold) {
      unmatchedAnswers += 1;
      continue;
    }
    seen.add(key);
    const keyObj = {};
    for (const pair of pairs) keyObj[pair.answer] = cell(row[pair.answer]);
    items.push({
      row_index: items.length,
      keys: keyObj,
      model_answer: cell(row[answerColumn]),
      reference_answer: cell(gold[referenceColumn]),
      category: categoryColumn ? cell(gold[categoryColumn]) : "",
    });
  }

  return {
    items,
    unmatchedAnswers,
    unmatchedReference: [...refIndex.keys()].filter((key) => !seen.has(key)).length,
  };
}
