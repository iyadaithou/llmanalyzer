-- Editable score list for a judge run. The number is what gets counted
-- in an export. The label and meaning are what the judge is told to use.

alter table public.judge_runs
  add column if not exists score_labels jsonb not null default '[
    {"score": 1, "label": "correct", "meaning": "The answer matches the reference on the facts that matter."},
    {"score": 2, "label": "incorrect", "meaning": "The answer is wrong or contradicts the reference."},
    {"score": 3, "label": "wave-off", "meaning": "The answer waves the item off instead of giving the requested facts."},
    {"score": 4, "label": "didn''t answer", "meaning": "The answer is empty or does not address the question."}
  ]'::jsonb;
