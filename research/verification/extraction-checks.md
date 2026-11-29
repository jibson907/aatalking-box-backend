# Extraction checks

**Phase 6 (2026-11-15).** No PDF or scanned document was obtained, so no page extraction was needed.

Official X posts (S005, C201–C209) were captured as text exactly as published; the archived file **is** the original text, so the extraction status is "checked". Every quote in `research/policy-register.csv` taken from them was verified **word for word** against the archived file by `npm run kb -- import` (13 quotes, 0 mismatches), and every archive matched its recorded SHA-256 (11 files).

When an official copy arrives, record for each document: file name, SHA-256, page count, pages checked against the original (at least 10%, every page with figures or tables, and every page cited by a policy record), errors found and corrections made, and whether any page needed OCR (only with approval, marked as OCR).
