import html
import json
import os
import re
from collections import defaultdict

PROJ = "/Users/munjongmin/.gemini/antigravity/scratch/odap-concept-book"
BASE = os.path.join(PROJ, "data", "last_round")
QUESTIONS_FILE = os.path.join(BASE, "parsed_questions.json")
BATCHES_FILE = os.path.join(BASE, "batches.json")
CONCEPTS_DIR = os.path.join(BASE, "concepts")
OUT_JSON = os.path.join(PROJ, "public", "last_round_data.json")
OUT_JS = os.path.join(PROJ, "public", "last_round_data.js")

with open(QUESTIONS_FILE, encoding="utf-8") as f:
    q_list = json.load(f)
with open(BATCHES_FILE, encoding="utf-8") as f:
    batches = json.load(f)

raw_q_map = {q["qid"]: q for q in q_list}
all_qids = set(raw_q_map.keys())

merged_concepts = []
all_explanations = {}
covered_qids = set()
seq = 0

for b in batches:
    bid = b["batchId"]
    path = os.path.join(CONCEPTS_DIR, f"{bid}.json")
    if not os.path.exists(path):
        print(f"WARNING: missing batch {bid}")
        continue
    with open(path, encoding="utf-8") as f:
        bdata = json.load(f)

    for k, v in bdata.get("explanations", {}).items():
        all_explanations[int(k)] = v

    for c in bdata.get("concepts", []):
        qids = [int(x) for x in c.get("questionIds", []) if int(x) in all_qids]
        if not qids:
            continue
        seq += 1
        covered_qids.update(qids)
        merged_concepts.append({
            "id": f"lr_c_{seq:04d}",
            "order": seq,
            "subject": bdata["subject"],
            "category": c.get("category", bdata["subject"]),
            "title": c.get("title", ""),
            "summary": c.get("summary", ""),
            "keyPoints": c.get("keyPoints", []),
            "mnemonics": c.get("mnemonics", ""),
            "questionIds": [f"lr_{qid}" for qid in qids],
        })

missing = sorted(all_qids - covered_qids)
if missing:
    print(f"Attaching {len(missing)} remaining questions to subject fallback cards")
    by_s = defaultdict(list)
    for qid in missing:
        by_s[raw_q_map[qid]["subject"]].append(qid)
    for subj, qids in by_s.items():
        seq += 1
        merged_concepts.append({
            "id": f"lr_c_{seq:04d}",
            "order": seq,
            "subject": subj,
            "category": f"{subj} 보충",
            "title": f"{subj} 추가 기출 문항",
            "summary": "해당 과목의 추가 기출 문항 모음입니다.",
            "keyPoints": ["아래 연결 문항의 정답과 해설을 확인하며 핵심 내용을 형광펜으로 표시하세요."],
            "mnemonics": "",
            "questionIds": [f"lr_{qid}" for qid in qids],
        })
        covered_qids.update(qids)

CIRCLED = {"1": "①", "2": "②", "3": "③", "4": "④", "5": "⑤"}

def format_ans(ans_str):
    if not ans_str:
        return ""
    parts = [p.strip() for p in str(ans_str).split(",") if p.strip()]
    return ", ".join(CIRCLED.get(p, p) for p in parts)

def format_front_html(text):
    esc = html.escape(text)
    # Put choices ①~⑤ on clean lines if jammed together
    esc = re.sub(r"\s*([①②③④⑤])", r"<br>\1", esc)
    esc = esc.replace("\n", "<br>")
    esc = re.sub(r"^(<br>)+", "", esc)
    esc = re.sub(r"(<br>){3,}", "<br><br>", esc)
    return esc

questions_out = {}
for qid, q in raw_q_map.items():
    exp_obj = all_explanations.get(qid, {})
    ans = q["answerKey"] or exp_obj.get("answer", "")
    exp_text = exp_obj.get("explanation", "")
    ans_display = format_ans(ans) if ans else "확인 필요"
    back_html = f"<div><strong>정답: {html.escape(ans_display)}</strong></div>"
    if exp_text:
        exp_html = html.escape(exp_text).replace("\n", "<br>")
        exp_html = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", exp_html)
        back_html += f"<div style='margin-top:6px;'>{exp_html}</div>"

    key = f"lr_{qid}"
    questions_out[key] = {
        "qid": key,
        "displayNum": f"{q['examTitle']} {q['periodLabel']} #{q['qnum']}",
        "subject": q["subject"],
        "source": q["examTitle"],
        "tags": q["periodLabel"],
        "pdfLink": f"{q['pdf']}#page={q['page']}",
        "pdfPage": q["page"],
        "frontHtml": format_front_html(q["text"]),
        "backHtml": back_html,
        "frontText": q["text"],
        "backText": f"정답: {ans_display}\n{exp_text}",
    }

subj_concepts = defaultdict(int)
subj_qids = defaultdict(set)
for c in merged_concepts:
    subj_concepts[c["subject"]] += 1
    subj_qids[c["subject"]].update(c["questionIds"])

subjects = [
    {"name": s, "conceptCount": subj_concepts[s], "questionCount": len(subj_qids[s])}
    for s in sorted(subj_concepts.keys(), key=lambda x: -len(subj_qids[x]))
]

data = {
    "subjects": subjects,
    "concepts": merged_concepts,
    "questions": questions_out,
}

raw_json = json.dumps(data, ensure_ascii=False)
with open(OUT_JSON, "w", encoding="utf-8") as f:
    f.write(raw_json)
with open(OUT_JS, "w", encoding="utf-8") as f:
    f.write("window.__LAST_ROUND_DATA__ = " + raw_json + ";\n")

print(f"Merged Last Round Concept Book -> {OUT_JS}")
print(f"Subjects: {len(subjects)}, Concepts: {len(merged_concepts)}, Questions: {len(covered_qids)}/{len(all_qids)}, Explanations: {len(all_explanations)}/{len(all_qids)}")
