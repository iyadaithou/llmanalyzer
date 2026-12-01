export const DEFAULT_SCORES = [
  {
    score: 1,
    label: "correct",
    meaning: "The answer matches the reference on the facts that matter.",
  },
  {
    score: 2,
    label: "incorrect",
    meaning: "The answer is wrong or contradicts the reference.",
  },
  {
    score: 3,
    label: "wave-off",
    meaning: "The answer waves the item off instead of giving the requested facts.",
  },
  {
    score: 4,
    label: "didn't answer",
    meaning: "The answer is empty or does not address the question.",
  },
];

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
{"score": 1, "label": "correct", "reason": "one or two sentences"}

Pick exactly one score. The number and the label must be one of these pairs:
{{scores}}`;

const PLACEHOLDERS = ["keys", "category", "reference", "answer", "rubric", "scores"];

export function normalizeScores(value) {
  const rows = Array.isArray(value) ? value : [];
  const cleaned = [];
  for (const row of rows) {
    const score = Number(row?.score);
    const label = String(row?.label || "").trim();
    const meaning = String(row?.meaning || "").trim();
    if (!label || !Number.isFinite(score)) continue;
    cleaned.push({ score, label, meaning });
  }
  return cleaned.length ? cleaned : DEFAULT_SCORES.map((row) => ({ ...row }));
}

export function formatScoreGuide(value) {
  return normalizeScores(value)
    .map((row) => `- ${row.score} and label "${row.label}": ${row.meaning || row.label}`)
    .join("\n");
}

export function canonicalizeVerdict(parsed, value) {
  if (!parsed || parsed.error) return parsed;
  const scores = normalizeScores(value);
  const label = String(parsed.label || "").trim().toLowerCase();
  const byLabel = scores.find((row) => row.label.toLowerCase() === label);
  const byScore = scores.find((row) => row.score === Number(parsed.score));
  const match = byLabel || byScore;
  if (!match) return parsed;
  return { ...parsed, score: match.score, label: match.label };
}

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
    scores: formatScoreGuide(item?.scores),
  };
  return String(template || "").replace(
    /\{\{\s*(keys|category|reference|answer|rubric|scores)\s*\}\}/g,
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

function groupFromRow(row) {
  const name = Object.keys(row || {}).find((col) => GROUP_RE.test(col));
  return name ? cell(row[name]) : "";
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
const GROUP_RE = /(prompt|question|type|variant|categor)/i;

/** Sample rows stay first. Until the rest of the run is judged, only the sample is shown. */
export function displayItems(items) {
  const sample = [];
  const rest = [];
  for (const item of items || []) {
    if (item?.in_sample) sample.push(item);
    else rest.push(item);
  }
  if (!sample.length) return items || [];
  const restStarted = rest.some((item) => item?.judged_at || item?.error || item?.label || item?.score != null);
  return restStarted ? [...sample, ...rest] : sample;
}

export function sampleGroup(item) {
  const explicit = String(item?.group || item?.category || "").trim();
  if (explicit) return explicit;
  const keys = item?.keys && typeof item.keys === "object" ? item.keys : {};
  const name = Object.keys(keys).find((key) => GROUP_RE.test(key));
  return name ? String(keys[name] ?? "").trim() : "";
}

function shuffle(list, random) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = copy[i];
    copy[i] = copy[j];
    copy[j] = swap;
  }
  return copy;
}

/**
 * Pick a stable-until-redraw sample. Rows are shuffled inside each question
 * type, then taken round-robin, so the first rows of the sheet cannot fill
 * the whole sample.
 */
export function pickSampleIndexes(items, sampleSize, random = Math.random) {
  const size = Math.max(0, Math.min(Math.round(Number(sampleSize) || 0), items?.length || 0));
  if (!size) return [];
  const groups = new Map();
  items.forEach((item, index) => {
    const key = sampleGroup(item) || "\0";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(index);
  });
  const buckets = [...groups.values()].map((indexes) => shuffle(indexes, random));
  const picked = [];
  while (picked.length < size) {
    let added = false;
    for (const bucket of buckets) {
      if (picked.length >= size) break;
      const next = bucket.pop();
      if (next === undefined) continue;
      picked.push(next);
      added = true;
    }
    if (!added) break;
  }
  picked.sort((a, b) => a - b);
  return picked;
}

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
    const category = categoryColumn ? cell(gold[categoryColumn]) : "";
    items.push({
      row_index: items.length,
      keys: keyObj,
      model_answer: cell(row[answerColumn]),
      reference_answer: cell(gold[referenceColumn]),
      category,
      group: category || groupFromRow(row),
    });
  }

  return {
    items,
    unmatchedAnswers,
    unmatchedReference: [...refIndex.keys()].filter((key) => !seen.has(key)).length,
  };
}
