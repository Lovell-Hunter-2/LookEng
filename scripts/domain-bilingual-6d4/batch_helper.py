#!/usr/bin/env python3
"""Helper to strictly validate a 6D.4 model TSV batch, merge via pipeline, and write a per-batch checkpoint."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common_6d4 import BASE_6D4, CHECKPOINT_DIR, MODEL_BATCHES_DIR, is_valid_vi_translation, sha256_file, utc_now


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("domain")
    parser.add_argument("tsv_name")
    parser.add_argument("--expected-pending-file", default="batch_001.jsonl")
    parser.add_argument("--batch-size", type=int, default=450)
    args = parser.parse_args()

    dom = args.domain
    tsv_path = MODEL_BATCHES_DIR / dom / args.tsv_name
    pend_path = BASE_6D4 / "cache" / "pending_batches" / dom / args.expected_pending_file
    assert tsv_path.exists(), f"Missing TSV: {tsv_path}"
    assert pend_path.exists(), f"Missing pending JSONL: {pend_path}"

    pend_rows = [json.loads(l) for l in pend_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    pend_map = {r["senseId"]: r["headword"] for r in pend_rows}
    if len(pend_map) != len(pend_rows):
        print(f"[info] {pend_path.name} has {len(pend_rows)} lines covering {len(pend_map)} unique senseIds (upstream collision present)")

    lines = [l for l in tsv_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    assert lines[0] == "sense_id\tmeaningVi\ttranslationStatus\tnote", f"Bad TSV header in {tsv_path}"

    seen: list[str] = []
    mt_cnt = 0
    hrr_cnt = 0
    for idx, line in enumerate(lines[1:], 1):
        parts = line.split("\t")
        assert len(parts) == 4, f"{tsv_path.name} line {idx}: expected 4 tab-separated cols, got {len(parts)}"
        sid, vi, st, note = parts[0].strip(), parts[1].strip(), parts[2].strip(), parts[3].strip()
        assert sid in pend_map, f"{tsv_path.name} line {idx}: senseId {sid} not in {pend_path.name}"
        assert st in {"MODEL_TRANSLATED", "HUMAN_REVIEW_REQUIRED"}, f"Invalid status {st} on {sid}"
        if st == "HUMAN_REVIEW_REQUIRED":
            assert vi.startswith("[Cần rà soát nguồn] "), f"HRR missing prefix on {sid}: {vi}"
            hrr_cnt += 1
        else:
            mt_cnt += 1
        assert is_valid_vi_translation(vi, pend_map[sid]), f"Invalid Vietnamese translation on {sid} ({pend_map[sid]}): {vi}"
        seen.append(sid)

    assert len(set(seen)) == len(seen), f"Duplicate senseIds in {tsv_path.name}"
    assert len(seen) == len(pend_map), (
        f"Unique senseId count mismatch: TSV={len(seen)} vs unique pending={len(pend_map)} (raw lines={len(pend_rows)})"
    )

    dom_ckpt_path = CHECKPOINT_DIR / f"{dom}_checkpoint.json"
    gcp_path = CHECKPOINT_DIR / "global_checkpoint.json"
    before_dom = json.loads(dom_ckpt_path.read_text(encoding="utf-8"))["statusCounts"]
    before_gcp = json.loads(gcp_path.read_text(encoding="utf-8"))["statusCounts"]

    print(f"[check] {dom}/{args.tsv_name}: {len(seen)}/{len(pend_map)} unique pending valid (MT={mt_cnt}, HRR={hrr_cnt}). Running pipeline...")
    subprocess.run(
        [
            sys.executable,
            "scripts/domain-bilingual-6d4/run_6d4_pipeline.py",
            "--domains",
            dom,
            "--batch-size",
            str(args.batch_size),
            "--export-pending-batches",
        ],
        check=True,
    )

    after_dom_obj = json.loads(dom_ckpt_path.read_text(encoding="utf-8"))
    after_gcp_obj = json.loads(gcp_path.read_text(encoding="utf-8"))
    after_dom = after_dom_obj["statusCounts"]
    after_gcp = after_gcp_obj["statusCounts"]

    assert after_dom.get("SOURCE_VERIFIED", 0) == before_dom.get("SOURCE_VERIFIED", 0), (
        f"SOURCE_VERIFIED changed on {dom}: {before_dom.get('SOURCE_VERIFIED',0)} -> {after_dom.get('SOURCE_VERIFIED',0)}"
    )
    assert after_gcp.get("SOURCE_VERIFIED", 0) == before_gcp.get("SOURCE_VERIFIED", 0), "Global SOURCE_VERIFIED changed!"
    pres = json.loads((BASE_6D4 / "audit" / "preservation_and_duplicate_audit.json").read_text(encoding="utf-8"))
    assert pres["status"] == "PASS" and pres["phase6d4IntroducedDuplicates"] == 0, f"Preservation audit failed: {pres}"

    ckpt_dir = CHECKPOINT_DIR / "batch_005"
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    stem = tsv_path.stem
    ckpt_data = {
        "batchId": f"{dom}/{stem}",
        "domainId": dom,
        "batchSize": len(seen),
        "subBatchPlan": "sequential <=150",
        "timestamp": utc_now(),
        "tsvRelativePath": str(tsv_path.relative_to(BASE_6D4.parent.parent)),
        "tsvSha256": sha256_file(tsv_path),
        "outputSha256": after_dom_obj["outputSha256"],
        "beforeDomainStatusCounts": before_dom,
        "afterDomainStatusCounts": after_dom,
        "beforeGlobalStatusCounts": before_gcp,
        "afterGlobalStatusCounts": after_gcp,
        "modelTranslatedInBatch": mt_cnt,
        "humanReviewInBatch": hrr_cnt,
        "senseIds": seen,
        "errors": [],
    }
    ckpt_file = ckpt_dir / f"{dom}_{stem}.json"
    ckpt_file.write_text(json.dumps(ckpt_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[ok] {dom} after={after_dom} | global={after_gcp} | ckpt={ckpt_file.name}")


if __name__ == "__main__":
    main()
