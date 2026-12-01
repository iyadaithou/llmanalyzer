"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, Play, Scale, Square } from "lucide-react";
import {
  DEFAULT_JUDGE_PROMPT,
  DEFAULT_SCORES,
  asJudgeModel,
  displayItems,
  joinSheets,
  normalizeScores,
  pickSampleIndexes,
  rowsToRubric,
  sampleGroup,
  suggestColumn,
  suggestKeys,
} from "@/lib/judge";

const fieldClass =
  "w-full text-sm bg-[color:var(--color-panel-2)] border border-[color:var(--color-border)] rounded-md px-2.5 py-1.5 outline-none focus:border-[color:var(--color-accent)]";

export default function JudgeApp() {
  const [models, setModels] = useState([]);
  const [runs, setRuns] = useState([]);
  const [name, setName] = useState("");
  const [judgeModel, setJudgeModel] = useState("");
  const [prompt, setPrompt] = useState(DEFAULT_JUDGE_PROMPT);
  const [scores, setScores] = useState(() => DEFAULT_SCORES.map((row) => ({ ...row })));
  const [sampleSize, setSampleSize] = useState(10);
  const [sampleDraw, setSampleDraw] = useState(0);
  const [sampleIndexes, setSampleIndexes] = useState([]);
  const [answerBook, setAnswerBook] = useState(null);
  const [referenceBook, setReferenceBook] = useState(null);
  const [answerSheet, setAnswerSheet] = useState("");
  const [referenceSheet, setReferenceSheet] = useState("");
  const [rubricSheet, setRubricSheet] = useState("");
  const [rubric, setRubric] = useState("");
  const [rubricTouched, setRubricTouched] = useState(false);
  const [keyPairs, setKeyPairs] = useState([{ answer: "", reference: "" }]);
  const [answerColumn, setAnswerColumn] = useState("");
  const [referenceColumn, setReferenceColumn] = useState("");
  const [categoryColumn, setCategoryColumn] = useState("");
  const [mappingTouched, setMappingTouched] = useState(false);
  const [differentNames, setDifferentNames] = useState(false);
  const [runId, setRunId] = useState(null);
  const [lockedConfig, setLockedConfig] = useState("");
  const [savedItems, setSavedItems] = useState(null);
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const stopRef = useRef(false);

  useEffect(() => {
    fetch("/api/models")
      .then((r) => r.json())
      .then((body) => {
        const options = [];
        const seen = new Set();
        for (const model of body.models || []) {
          const id = asJudgeModel(model.id);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          options.push({ id, label: model.label });
        }
        setModels(options);
        setJudgeModel((current) => current || options.find((m) => m.id.includes("claude-sonnet"))?.id || options[0]?.id || "");
      })
      .catch(() => setError("Could not load the model list."));
    refreshRuns();
  }, []);

  const answerCols = columnsOf(answerBook, answerSheet);
  const referenceCols = columnsOf(referenceBook, referenceSheet);
  const sharedCols = answerCols.filter(
    (col) => referenceCols.includes(col) && col !== answerColumn && col !== referenceColumn,
  );
  const rubricSheetChoices = (referenceBook?.sheetNames || []).filter((name) => name !== referenceSheet);

  useEffect(() => {
    if (!answerBook) return;
    setAnswerSheet(preferSheet(answerBook.sheetNames, "sheet1"));
    setMappingTouched(false);
  }, [answerBook]);

  useEffect(() => {
    if (!referenceBook) return;
    setReferenceSheet(preferSheet(referenceBook.sheetNames, "sheet1"));
    const rubricName = referenceBook.sheetNames.find((sheet) => sheet.trim().toLowerCase() === "sheet2") || "";
    setRubricSheet(rubricName);
    setRubricTouched(false);
    setMappingTouched(false);
  }, [referenceBook]);

  const answerColKey = answerCols.join("\0");
  const referenceColKey = referenceCols.join("\0");
  useEffect(() => {
    if (mappingTouched || !answerColKey || !referenceColKey) return;
    const answers = answerColKey.split("\0");
    const references = referenceColKey.split("\0");
    setKeyPairs(suggestKeys(answers, references));
    setAnswerColumn(suggestColumn(answers, /answer|response|output|prediction|model/i, answers.at(-1)));
    setReferenceColumn(suggestColumn(references, /correct|gold|reference|truth|expected|answer/i, references.at(-1)));
    setCategoryColumn(references.find((col) => /categor|type|variant/i.test(col)) || "");
  }, [answerColKey, referenceColKey, mappingTouched]);

  useEffect(() => {
    if (rubricTouched) return;
    if (!referenceBook || !rubricSheet) {
      setRubric("");
      return;
    }
    setRubric(rowsToRubric(referenceBook.sheets[rubricSheet] || []));
  }, [referenceBook, rubricSheet, rubricTouched]);

  const joined = useMemo(() => {
    if (!answerBook || !referenceBook) return null;
    return joinSheets({
      answers: answerBook.sheets[answerSheet] || [],
      reference: referenceBook.sheets[referenceSheet] || [],
      keys: keyPairs,
      answerColumn,
      referenceColumn,
      categoryColumn,
    });
  }, [answerBook, referenceBook, answerSheet, referenceSheet, keyPairs, answerColumn, referenceColumn, categoryColumn]);

  const sampleLimit = Math.max(1, Number(sampleSize) || 10);
  useEffect(() => {
    if (!joined?.items?.length || savedItems) return;
    setSampleIndexes(pickSampleIndexes(joined.items, sampleLimit));
  }, [joined, sampleLimit, sampleDraw, savedItems]);

  const sampleItems = useMemo(() => {
    const wanted = new Set(sampleIndexes);
    return (joined?.items || []).filter((item) => wanted.has(item.row_index));
  }, [joined, sampleIndexes]);
  const preview = savedItems ? displayItems(savedItems) : sampleItems;
  const showingSaved = Boolean(savedItems);

  async function onPickFile(file, setter) {
    if (!file) return;
    setError("");
    setRunId(null);
    setSavedItems(null);
    setProgress(null);
    try {
      setter(await readWorkbook(file));
    } catch (err) {
      setError(err?.message || "Could not read that file.");
    }
  }

  function touchMapping(updater) {
    setMappingTouched(true);
    setRunId(null);
    setSavedItems(null);
    updater();
  }

  function toggleSharedKey(col) {
    touchMapping(() => {
      const on = keyPairs.some((pair) => pair.answer === col && pair.reference === col);
      setKeyPairs(
        on
          ? keyPairs.filter((pair) => !(pair.answer === col && pair.reference === col))
          : [...keyPairs.filter((pair) => pair.answer !== col && pair.reference !== col), { answer: col, reference: col }],
      );
    });
  }

  async function runScope(scope) {
    if (!joined?.items?.length && !runId) {
      setError("Upload both files and check that at least one row joins.");
      return;
    }
    stopRef.current = false;
    setError("");
    setBusy(scope);
    try {
      let id = runId;
      let items = savedItems;
      const config = currentConfig();
      if (!id || !items || config !== lockedConfig) {
        if (!joined?.items?.length) throw new Error("Upload both files and check that at least one row joins.");
        const marked = markSample(joined.items);
        const created = await createRun(marked);
        id = created.id;
        items = marked;
        setRunId(id);
        setLockedConfig(config);
        setSavedItems(items);
        await refreshRuns();
      }
      let budget = scope === "failed" ? Math.max(progress?.failed || 0, 1) : 100000;
      while (!stopRef.current && budget > 0) {
        const step = await postJson(`/api/judge/runs/${id}/grade`, { scope, limit: 2 });
        const gradedCount = step.graded?.length || 0;
        if (!gradedCount) break;
        budget -= gradedCount;
        setProgress(step);
        setSavedItems((current) => mergeGrades(current || items, step.graded));
        const left = scope === "sample" ? step.sampleRemaining : step.remaining;
        if (scope !== "failed" && left === 0) break;
      }
      await refreshRuns();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function createRun(items) {
    const runBody = await postJson("/api/judge/runs", {
      name: name.trim() || defaultRunName(answerBook, referenceBook),
      judge_model: judgeModel,
      prompt_template: prompt,
      rubric_text: rubric,
      sample_size: Math.max(1, Number(sampleSize) || 10),
      answer_filename: answerBook?.filename,
      reference_filename: referenceBook?.filename,
      key_columns: keyPairs,
      answer_column: answerColumn,
      reference_column: referenceColumn,
      category_column: categoryColumn || null,
      score_labels: normalizeScores(scores),
    });
    for (let i = 0; i < items.length; i += 200) {
      await postJson(`/api/judge/runs/${runBody.run.id}/items`, { items: items.slice(i, i + 200) });
    }
    return runBody.run;
  }

  async function openRun(id) {
    setError("");
    setBusy("load");
    try {
      const body = await postJson(`/api/judge/runs/${id}`, null, "GET");
      setRunId(body.run.id);
      setLockedConfig(JSON.stringify({
        prompt: body.run.prompt_template || DEFAULT_JUDGE_PROMPT,
        judgeModel: body.run.judge_model || "",
        rubric: body.run.rubric_text || "",
        sampleSize: body.run.sample_size || 10,
        keyPairs: body.run.key_columns || [],
        answerColumn: body.run.answer_column || "",
        referenceColumn: body.run.reference_column || "",
        categoryColumn: body.run.category_column || "",
        scores: normalizeScores(body.run.score_labels),
        sampleIndexes: (body.items || []).filter((item) => item.in_sample).map((item) => item.row_index),
      }));
      setName(body.run.name || "");
      setJudgeModel(body.run.judge_model || "");
      setPrompt(body.run.prompt_template || DEFAULT_JUDGE_PROMPT);
      setSampleSize(body.run.sample_size || 10);
      setRubric(body.run.rubric_text || "");
      setRubricTouched(true);
      setMappingTouched(true);
      setKeyPairs(body.run.key_columns?.length ? body.run.key_columns : [{ answer: "", reference: "" }]);
      setAnswerColumn(body.run.answer_column || "");
      setReferenceColumn(body.run.reference_column || "");
      setCategoryColumn(body.run.category_column || "");
      setScores(normalizeScores(body.run.score_labels));
      setSampleIndexes((body.items || []).filter((item) => item.in_sample).map((item) => item.row_index));
      setSavedItems(body.items || []);
      setProgress({
        total: body.items?.length || 0,
        remaining: (body.items || []).filter((item) => !item.judged_at).length,
        sampleRemaining: (body.items || []).filter((item) => item.in_sample && !item.judged_at).length,
        failed: (body.items || []).filter((item) => item.error).length,
        status: body.run.status,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  function currentConfig() {
    return JSON.stringify({
      prompt,
      judgeModel,
      rubric,
      sampleSize: Math.max(1, Number(sampleSize) || 10),
      keyPairs,
      answerColumn,
      referenceColumn,
      categoryColumn,
      scores: normalizeScores(scores),
      sampleIndexes: [...sampleIndexes].sort((a, b) => a - b),
    });
  }

  function markSample(items) {
    const size = Math.min(sampleLimit, items.length);
    const valid = sampleIndexes.filter((index) => index >= 0 && index < items.length);
    const indexes = valid.length === size ? valid : pickSampleIndexes(items, size);
    const wanted = new Set(indexes);
    return items.map((item) => ({ ...item, in_sample: wanted.has(item.row_index) }));
  }

  function redrawSample() {
    stopRef.current = true;
    setRunId(null);
    setLockedConfig("");
    setSavedItems(null);
    setProgress(null);
    setSampleDraw((value) => value + 1);
  }

  function resetRun() {
    stopRef.current = true;
    setRunId(null);
    setLockedConfig("");
    setSavedItems(null);
    setProgress(null);
    setName("");
    setPrompt(DEFAULT_JUDGE_PROMPT);
    setScores(DEFAULT_SCORES.map((row) => ({ ...row })));
    setRubricTouched(false);
    setError("");
  }

  async function download(format) {
    if (!runId) return;
    const response = await fetch(`/api/judge/runs/${runId}/export?format=${format}`);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(body.error || "Export failed.");
      return;
    }
    const blob = await response.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `judge-run.${format === "json" ? "json" : "csv"}`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const sampleCount = showingSaved
    ? (savedItems || []).filter((item) => item.in_sample).length
    : sampleItems.length;

  return (
    <div className="h-screen flex flex-col bg-[color:var(--color-bg)]">
      <header className="h-14 shrink-0 flex items-center justify-between gap-3 px-4 border-b border-[color:var(--color-border)] bg-[color:var(--color-panel)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-6 h-6 rounded-md bg-gradient-to-br from-[color:var(--color-accent)] to-[color:var(--color-accent-2)] shrink-0" />
          <div className="min-w-0">
            <div className="font-semibold text-sm tracking-tight flex items-center gap-1.5">
              <Scale size={14} /> Judge
            </div>
            <div className="text-[11px] text-[color:var(--color-muted)] truncate">
              Score model answers against a reference sheet
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={resetRun} className="btn btn-secondary">New judge run</button>
          <Link href="/" className="btn btn-ghost">Sessions</Link>
        </div>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)]">
        <aside className="overflow-y-auto border-b lg:border-b-0 lg:border-r border-[color:var(--color-border)] bg-[color:var(--color-panel)] p-4 space-y-4">
          {runs.length > 0 && (
            <label className="block">
              <span className="block text-xs font-medium mb-1.5">Previous runs</span>
              <select className={fieldClass} value={runId || ""} onChange={(e) => e.target.value && openRun(e.target.value)}>
                <option value="">Select a saved run</option>
                {runs.map((run) => (
                  <option key={run.id} value={run.id}>
                    {run.name} · {run.status}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="block">
            <span className="block text-xs font-medium mb-1.5">Run name</span>
            <input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="River heights, day 3" />
          </label>

          <label className="block">
            <span className="block text-xs font-medium mb-1.5">Judge model</span>
            <select className={fieldClass} value={judgeModel} onChange={(e) => setJudgeModel(e.target.value)}>
              {models.map((model) => (
                <option key={model.id} value={model.id}>{model.label}</option>
              ))}
            </select>
            <p className="text-[11px] text-[color:var(--color-muted)] mt-1">Web search is off. The judge only sees the two sheets.</p>
          </label>

          <ScoreList scores={scores} onChange={setScores} />

          <label className="block">
            <span className="block text-xs font-medium mb-1.5">Judge prompt</span>
            <textarea
              className={`${fieldClass} min-h-40 font-mono text-[12px] leading-relaxed`}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <p className="text-[11px] text-[color:var(--color-muted)] mt-1">
              Keep {"{{answer}}"}, {"{{reference}}"}, {"{{category}}"}, {"{{keys}}"}, {"{{rubric}}"}, and {"{{scores}}"}. The score list above is inserted at {"{{scores}}"}.
            </p>
            {!prompt.includes("{{scores}}") && (
              <p className="text-[11px] text-[color:var(--color-danger)] mt-1">
                This prompt does not use the score list. Add {"{{scores}}"} where the judge should read it, or start a new run.
              </p>
            )}
          </label>

          <div>
            <span className="block text-xs font-medium mb-1.5">Sample size</span>
            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                max={200}
                className={fieldClass}
                value={sampleSize}
                onChange={(e) => setSampleSize(e.target.value)}
              />
              <button type="button" className="btn btn-secondary shrink-0" disabled={!joined?.items?.length} onClick={redrawSample}>
                New sample
              </button>
            </div>
            <p className="text-[11px] text-[color:var(--color-muted)] mt-1">
              Drawn at random and spread across question types. The same rows stay in the sample until you click New sample.
            </p>
          </div>

          <FileSlot label="Model answers" book={answerBook} onFile={(file) => onPickFile(file, setAnswerBook)} />
          <FileSlot label="Reference answers" book={referenceBook} onFile={(file) => onPickFile(file, setReferenceBook)} />

          {(answerBook?.sheetNames.length > 1 || referenceBook?.sheetNames.length > 1) && (
            <div className="space-y-2">
              <p className="text-[11px] text-[color:var(--color-muted)]">
                This file has more than one sheet. Choose which one to use.
              </p>
              {answerBook?.sheetNames.length > 1 && (
                <SheetSelect label="Model answers sheet" names={answerBook.sheetNames} value={answerSheet} onChange={setAnswerSheet} />
              )}
              {referenceBook?.sheetNames.length > 1 && (
                <SheetSelect label="Reference sheet" names={referenceBook.sheetNames} value={referenceSheet} onChange={setReferenceSheet} />
              )}
              {rubricSheetChoices.length > 0 && referenceBook?.sheetNames.length > 1 && (
                <SheetSelect
                  label="Category rules sheet"
                  names={["", ...rubricSheetChoices]}
                  value={rubricSheetChoices.includes(rubricSheet) ? rubricSheet : ""}
                  onChange={(value) => {
                    setRubricTouched(false);
                    setRubricSheet(value);
                  }}
                  blankLabel="None"
                />
              )}
            </div>
          )}

          {answerCols.length > 0 && referenceCols.length > 0 && (
            <div className="rounded-lg border border-[color:var(--color-border)] bg-[color:var(--color-panel-2)] p-3 space-y-3">
              <div>
                <div className="text-xs font-medium">Match rows on</div>
                <p className="text-[11px] text-[color:var(--color-muted)] mt-1">
                  A model answer is compared with the reference row that has the same value in each selected column.
                </p>
              </div>
              {!differentNames && sharedCols.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {sharedCols.map((col) => {
                    const on = keyPairs.some((pair) => pair.answer === col && pair.reference === col);
                    return (
                      <button
                        key={col}
                        type="button"
                        className={on ? "btn btn-accent-soft" : "btn btn-secondary"}
                        onClick={() => toggleSharedKey(col)}
                      >
                        {col}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-[color:var(--color-muted)]">
                    <span>Model file</span>
                    <span>Reference file</span>
                  </div>
                  {keyPairs.map((pair, index) => (
                    <div key={index} className="grid grid-cols-2 gap-2">
                      <select className={fieldClass} value={pair.answer} onChange={(e) => touchMapping(() => setKeyPairs(replacePair(keyPairs, index, "answer", e.target.value)))}>
                        {answerCols.map((col) => <option key={col}>{col}</option>)}
                      </select>
                      <select className={fieldClass} value={pair.reference} onChange={(e) => touchMapping(() => setKeyPairs(replacePair(keyPairs, index, "reference", e.target.value)))}>
                        {referenceCols.map((col) => <option key={col}>{col}</option>)}
                      </select>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => touchMapping(() => setKeyPairs([...keyPairs, { answer: answerCols[0], reference: referenceCols[0] }]))}
                  >
                    Add another column
                  </button>
                </div>
              )}
              {sharedCols.length > 0 && (
                <button type="button" className="btn btn-ghost" onClick={() => setDifferentNames((value) => !value)}>
                  {differentNames ? "Use the same column names" : "Column names are different"}
                </button>
              )}
              <ColumnSelect label="Model answer" cols={answerCols} value={answerColumn} onChange={(value) => touchMapping(() => setAnswerColumn(value))} />
              <ColumnSelect label="Correct answer" cols={referenceCols} value={referenceColumn} onChange={(value) => touchMapping(() => setReferenceColumn(value))} />
              <ColumnSelect label="Category" cols={["", ...referenceCols]} value={categoryColumn} onChange={(value) => touchMapping(() => setCategoryColumn(value))} blankLabel="None" />
            </div>
          )}

          <label className="block">
            <span className="block text-xs font-medium mb-1.5">Category rules</span>
            <textarea
              className={`${fieldClass} min-h-24 text-[12px]`}
              value={rubric}
              onChange={(e) => {
                setRubricTouched(true);
                setRubric(e.target.value);
              }}
              placeholder="Optional. Paste the rules for each category. Leave this empty if the category column is enough."
            />
          </label>
        </aside>

        <main className="min-h-0 overflow-y-auto p-4">
          {error && (
            <div className="mb-3 rounded-md border border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)] px-3 py-2 text-sm">
              {error}
            </div>
          )}

          {joined && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <Stat label="Joined" value={joined.items.length} />
              <Stat label="Answers with no reference" value={joined.unmatchedAnswers} warn={joined.unmatchedAnswers > 0} />
              <Stat label="Reference rows unused" value={joined.unmatchedReference} warn={joined.unmatchedReference > 0} />
            </div>
          )}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button className="btn btn-primary" disabled={Boolean(busy) || !joined?.items?.length} onClick={() => runScope("sample")}>
              <Play size={14} /> {busy === "sample" ? "Judging sample…" : `Run sample (${sampleCount})`}
            </button>
            <button className="btn btn-secondary" disabled={Boolean(busy) || !runId} onClick={() => runScope("all")}>
              <Play size={14} /> {busy === "all" ? "Judging the rest…" : "Run the rest"}
            </button>
            <button className="btn btn-secondary" disabled={Boolean(busy) || !progress?.failed} onClick={() => runScope("failed")}>
              Retry failed
            </button>
            {busy && (
              <button className="btn btn-ghost" onClick={() => { stopRef.current = true; }}>
                <Square size={13} /> Stop
              </button>
            )}
            <button className="btn btn-secondary" disabled={!runId} onClick={() => download("csv")}>
              <Download size={14} /> CSV
            </button>
            <button className="btn btn-secondary" disabled={!runId} onClick={() => download("json")}>
              <Download size={14} /> JSON
            </button>
            {progress && (
              <span className="text-xs text-[color:var(--color-muted)]">
                {progress.total - progress.remaining} / {progress.total} judged
                {progress.failed ? ` · ${progress.failed} failed` : ""}
                {progress.status ? ` · ${progress.status}` : ""}
              </span>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-[color:var(--color-border)] bg-[color:var(--color-panel)]">
            <table className="w-full text-left text-sm border-collapse">
              <thead className="bg-[color:var(--color-panel-2)] text-xs text-[color:var(--color-muted)]">
                <tr>
                  {["#", "Keys", "Category", "Model answer", "Reference", "Score", "Reason"].map((heading) => (
                    <th key={heading} className="px-3 py-2 font-medium border-b border-[color:var(--color-border)]">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-[color:var(--color-muted)]">
                      Upload both files. The preview shows whether each model answer found its reference row.
                      <span className="mt-3 flex flex-wrap items-center justify-center gap-2">
                        <a className="btn btn-secondary" href="/samples/judge-model-answers.csv" download>Small answers</a>
                        <a className="btn btn-secondary" href="/samples/judge-reference.csv" download>Small reference</a>
                        <a className="btn btn-secondary" href="/samples/judge-model-answers-large.csv" download><Download size={13} /> Large answers</a>
                        <a className="btn btn-secondary" href="/samples/judge-reference-large.csv" download><Download size={13} /> Large reference</a>
                      </span>
                    </td>
                  </tr>
                )}
                {preview.map((item) => (
                  <tr key={item.row_index} className="align-top">
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)] text-[color:var(--color-muted)]">{item.row_index + 1}</td>
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)] whitespace-nowrap">{formatKeys(item.keys)}</td>
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)]">{item.category || "—"}</td>
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)] max-w-xs" title={item.model_answer}>{clip(item.model_answer)}</td>
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)] max-w-xs" title={item.reference_answer}>{clip(item.reference_answer)}</td>
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)] whitespace-nowrap">
                      {item.error ? <span className="text-[color:var(--color-danger)]">failed</span> : formatScore(item)}
                    </td>
                    <td className="px-3 py-2 border-b border-[color:var(--color-border)] max-w-sm" title={item.reason || item.error}>{clip(item.reason || item.error || "")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!showingSaved && sampleItems.length > 0 && (
            <p className="mt-2 text-xs text-[color:var(--color-muted)]">
              Showing the sample of {sampleItems.length}: {sampleCoverage(sampleItems)}. Run the rest scores the other rows as well. These sample rows stay in the export.
            </p>
          )}
          {showingSaved && preview.length < savedItems.length && (
            <p className="mt-2 text-xs text-[color:var(--color-muted)]">
              Showing the {preview.length} sample rows. They stay at the top after you run the rest. The number is the original row in the file.
            </p>
          )}
          {showingSaved && preview.length === savedItems.length && savedItems.some((item) => item.in_sample) && (
            <p className="mt-2 text-xs text-[color:var(--color-muted)]">
              Sample rows are listed first. The number is the original row in the file.
            </p>
          )}
        </main>
      </div>
    </div>
  );

  async function refreshRuns() {
    const response = await fetch("/api/judge/runs");
    const body = await response.json().catch(() => ({}));
    if (response.ok) setRuns(body.runs || []);
  }
}

function ScoreList({ scores, onChange }) {
  const duplicate = scores.some((row, index) => scores.some((other, otherIndex) => (
    otherIndex !== index && (String(other.score) === String(row.score) || other.label.trim().toLowerCase() === row.label.trim().toLowerCase())
  )));

  function update(index, field, value) {
    onChange(scores.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  return (
    <div className="space-y-2">
      <div>
        <div className="text-xs font-medium">Scores</div>
        <p className="text-[11px] text-[color:var(--color-muted)] mt-1">
          The judge picks one. The number is written on every row so the results can be counted.
        </p>
      </div>
      {scores.map((row, index) => (
        <div key={index} className="rounded-md border border-[color:var(--color-border)] bg-[color:var(--color-panel-2)] p-2 space-y-2">
          <div className="flex gap-2">
            <label className="w-16 shrink-0">
              <span className="block text-[11px] text-[color:var(--color-muted)] mb-1">Number</span>
              <input
                type="number"
                className={fieldClass}
                value={row.score}
                onChange={(e) => update(index, "score", e.target.value)}
              />
            </label>
            <label className="min-w-0 flex-1">
              <span className="block text-[11px] text-[color:var(--color-muted)] mb-1">Name</span>
              <input
                className={fieldClass}
                value={row.label}
                placeholder="correct"
                onChange={(e) => update(index, "label", e.target.value)}
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-[11px] text-[color:var(--color-muted)] mb-1">What it means</span>
            <input
              className={fieldClass}
              value={row.meaning}
              placeholder="When the judge should choose this"
              onChange={(e) => update(index, "meaning", e.target.value)}
            />
          </label>
          {scores.length > 1 && (
            <button type="button" className="btn btn-ghost" onClick={() => onChange(scores.filter((_, i) => i !== index))}>
              Remove
            </button>
          )}
        </div>
      ))}
      {duplicate && (
        <p className="text-[11px] text-[color:var(--color-danger)]">
          Two scores share a number or a name. Counting those rows will mix them together.
        </p>
      )}
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onChange([...scores, { score: nextScoreNumber(scores), label: "", meaning: "" }])}
      >
        Add a score
      </button>
    </div>
  );
}

function FileSlot({ label, book, onFile }) {
  return (
    <div>
      <span className="block text-xs font-medium mb-1.5">{label}</span>
      <label className="flex items-center gap-2 min-w-0 rounded-md border border-[color:var(--color-border)] bg-[color:var(--color-panel)] px-1.5 py-1.5 cursor-pointer hover:border-[color:var(--color-border-strong)]">
        <span className="btn btn-secondary shrink-0 pointer-events-none">Choose file</span>
        <span className={`text-xs truncate ${book ? "text-[color:var(--color-text)]" : "text-[color:var(--color-muted)]"}`}>
          {book?.filename || "No file selected"}
        </span>
        <input
          type="file"
          accept=".csv,.tsv,.xlsx,.xls"
          className="sr-only"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </label>
    </div>
  );
}

function SheetSelect({ label, names, value, onChange, blankLabel }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium mb-1.5">{label}</span>
      <select className={fieldClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {names.map((name) => <option key={name || "blank"} value={name}>{name || blankLabel}</option>)}
      </select>
    </label>
  );
}

function ColumnSelect({ label, cols, value, onChange, blankLabel }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium mb-1.5">{label}</span>
      <select className={fieldClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {cols.map((col) => <option key={col || "blank"} value={col}>{col || blankLabel}</option>)}
      </select>
    </label>
  );
}

function Stat({ label, value, warn }) {
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs border ${warn ? "border-[color:var(--color-danger)] bg-[color:var(--color-danger-soft)]" : "border-[color:var(--color-border)] bg-[color:var(--color-panel)]"}`}>
      {label}: <b>{value}</b>
    </span>
  );
}

function columnsOf(book, sheet) {
  const row = book?.sheets?.[sheet]?.[0];
  return row ? Object.keys(row) : [];
}

function preferSheet(names, wanted) {
  return names.find((name) => name.trim().toLowerCase() === wanted) || names[0] || "";
}

function replacePair(pairs, index, side, value) {
  return pairs.map((pair, i) => (i === index ? { ...pair, [side]: value } : pair));
}

function nextScoreNumber(scores) {
  const numbers = scores.map((row) => Number(row.score)).filter((value) => Number.isFinite(value));
  return (numbers.length ? Math.max(...numbers) : 0) + 1;
}

function formatScore(item) {
  if (item.score != null && item.label) return `${item.score} ${item.label}`;
  if (item.label) return item.label;
  if (item.score != null) return String(item.score);
  return "—";
}

function sampleCoverage(items) {
  const counts = new Map();
  for (const item of items) {
    const label = sampleGroup(item) || "Other";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts.entries()].map(([label, count]) => `${label} ${count}`).join(", ");
}

function formatKeys(keys) {
  if (!keys || typeof keys !== "object") return "";
  return Object.entries(keys).map(([key, value]) => `${key}=${value}`).join(", ");
}

function clip(value) {
  const text = String(value || "");
  return text.length > 180 ? `${text.slice(0, 180)}…` : text || "—";
}

function defaultRunName(answers, reference) {
  const left = (answers?.filename || "answers").replace(/\.[^.]+$/, "");
  const right = (reference?.filename || "reference").replace(/\.[^.]+$/, "");
  return `${left} vs ${right}`;
}

function mergeGrades(items, graded) {
  if (!graded?.length) return items;
  const byIndex = new Map(graded.map((item) => [item.row_index, item]));
  return items.map((item) => {
    const next = byIndex.get(item.row_index);
    if (!next) return item;
    return { ...item, ...next };
  });
}

async function postJson(url, body, method) {
  const response = await fetch(url, {
    method: method || "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload;
}

async function readWorkbook(file) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const sheets = {};
  for (const name of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { defval: "", raw: false });
    sheets[name] = rows.filter((row) => Object.values(row).some((value) => String(value).trim() !== ""));
  }
  return { filename: file.name, sheetNames: workbook.SheetNames, sheets };
}
