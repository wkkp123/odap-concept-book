import json
import os
from collections import defaultdict

PROJ = "/Users/munjongmin/.gemini/antigravity/scratch/odap-concept-book"
QUESTIONS_FILE = os.path.join(PROJ, "data", "questions.json")
BATCHES_FILE = os.path.join(PROJ, "data", "batches.json")
CONCEPTS_DIR = os.path.join(PROJ, "data", "concepts")
OUT_FILE = os.path.join(PROJ, "public", "study_data.json")

with open(QUESTIONS_FILE, encoding="utf-8") as f:
    questions_list = json.load(f)

with open(BATCHES_FILE, encoding="utf-8") as f:
    batches = json.load(f)

questions_map = {str(q["qid"]): q for q in questions_list}
all_qids = {q["qid"] for q in questions_list}

merged_concepts = []
covered_qids = set()
concept_seq = 0

for b in batches:
    bid = b["batchId"]
    path = os.path.join(CONCEPTS_DIR, f"{bid}.json")
    if not os.path.exists(path):
        print(f"WARNING: Missing batch output {bid}")
        continue
    with open(path, encoding="utf-8") as f:
        bdata = json.load(f)

    for c in bdata.get("concepts", []):
        qids = [int(x) for x in c.get("questionIds", []) if str(int(x)) in questions_map]
        if not qids:
            continue
        concept_seq += 1
        covered_qids.update(qids)
        merged_concepts.append({
            "id": f"c_{concept_seq:04d}",
            "order": concept_seq,
            "subject": bdata["subject"],
            "category": c.get("category", bdata["subject"]),
            "title": c.get("title", ""),
            "summary": c.get("summary", ""),
            "keyPoints": c.get("keyPoints", []),
            "mnemonics": c.get("mnemonics", ""),
            "questionIds": qids,
        })

missing = sorted(all_qids - covered_qids)
if missing:
    print(f"WARNING: {len(missing)} questions were not covered: {missing[:20]}")
    by_subj = defaultdict(list)
    for qid in missing:
        by_subj[questions_map[str(qid)]["subject"]].append(qid)
    for subj, qids in by_subj.items():
        concept_seq += 1
        merged_concepts.append({
            "id": f"c_{concept_seq:04d}",
            "order": concept_seq,
            "subject": subj,
            "category": f"{subj} 보충",
            "title": f"{subj} 추가 확인 문항",
            "summary": "개별 확인이 필요한 문항 모음입니다.",
            "keyPoints": ["아래 연결 문항의 정답과 해설을 확인하며 핵심 내용을 형광펜으로 표시하세요."],
            "mnemonics": "",
            "questionIds": qids,
        })
        covered_qids.update(qids)

# Compute subject summary stats
subj_concepts = defaultdict(int)
subj_qids = defaultdict(set)
for c in merged_concepts:
    subj_concepts[c["subject"]] += 1
    subj_qids[c["subject"]].update(c["questionIds"])

subjects = [
    {
        "name": s,
        "conceptCount": subj_concepts[s],
        "questionCount": len(subj_qids[s]),
    }
    for s in sorted(subj_concepts.keys(), key=lambda x: -len(subj_qids[x]))
]

study_data = {
    "subjects": subjects,
    "concepts": merged_concepts,
    "questions": questions_map,
}

with open(OUT_FILE, "w", encoding="utf-8") as f:
    json.dump(study_data, f, ensure_ascii=False)

print(f"Merged successfully -> {OUT_FILE}")
print(f"Subjects: {len(subjects)}, Concept cards: {len(merged_concepts)}, Covered questions: {len(covered_qids)}/{len(all_qids)}")
