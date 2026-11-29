# Research Report: Atiku–Amaechi 2027 Policy Sources

Phase 6 (updated per the owner's Phase 6 instructions) · Research on **15 November 2026** · Prepared for the project owner.

## Key limitation

**An authenticated, comprehensive Atiku Abubakar–Rotimi Amaechi 2027 joint manifesto has not been located.** No joint ticket manifesto, policy document or launch of one has been reported, and no joint campaign channel publishes one. No such document has been created or implied: the assistant says so in every policy answer.

## What was found, by source category (kept separate)

| Category | Status | Sources |
|---|---|---|
| **Joint ticket** (class A) | **None found** | — |
| **Party policy: ADC 2027 Manifesto and Policy Principles** (class B) | **Exists but no official copy available.** Adopted at the ADC convention on 14 Apr 2026, announced May 2026; no official website, not posted on @ADCNig, media link none | S001 (not obtained); official committee announcement S005 |
| **Atiku campaign statements** (class C) | **9 official statements archived**, all from Atiku Abubakar's verified X account @atiku (posts, ADC Presidential Campaign Council statements, and a long-form address) | C201–C209 |
| **Amaechi campaign statements** (class D) | **None on the priority topics.** His verified account @ChibuikeAmaechi shows campaign activity, not policy | — |
| **Media reports** (class E) | 13 reports from established outlets, used only as supporting evidence | S101–S113 |
| **Excluded** | The ADC North-West governors' agenda (state level, not the ticket); a forged resignation letter (court finding); fake ADC links; **atiku.org** (not official) | S006, disputed-documents.md |

## Priority topics: what each source says (exact quotes in `research/policy-register.csv`)

Statement types: **official commitment / proposal** (manifesto, class A–B), **campaign statement** (candidate's official channel, class C–D), **unverified claim** (media only, class E–F). Commitment level: promise / proposal / aim.

### Security
| Policy | Type | Level | Source |
|---|---|---|---|
| Strengthen the security architecture; training, equipment, welfare; community-based approaches (P001) | Campaign statement | Promise | C209, 12 Aug 2026, para. 53 |
| Police Dignity Guarantee Plan: Police Exit Bill, restore gratuity, Police Pension Board Bill within 30 days of taking office (P002) | Campaign statement | Promise | C207, 2 Nov 2026 |
| "I will end the insecurity that haunts our communities" (P003) | Campaign statement | Aim (no specifics) | C206, 4 Nov 2026 |
| Four-level security framework in the ADC manifesto (P015) | **Unverified claim** | — | S101 (media) |

### Subsidy and cost of living
| Policy | Type | Level | Source |
|---|---|---|---|
| Restore a targeted subsidy, not the import system (P004) | Campaign statement | Promise | C201, 25 Aug 2026 |
| Targeted production subsidy for fuel refined in Nigeria, to reduce pump prices (P005) | Campaign statement | Promise | C202, 24 Sep 2026 |
| Capped and budgeted production support with safeguards (P006) | Campaign statement | Proposal | C203, 8 Oct 2026 |
| Move support from importation to production and Nigerian refineries (P007) | Campaign statement | Proposal | C204, 29 Oct 2026 |
| Production-based subsidy for qualifying products refined in Nigeria (P008) | Campaign statement | Proposal | C205, 4 Nov 2026 |
| **Restore electricity subsidy** (P009) | **Unverified claim** | — | Media only (S107; S108, S109). Not found in any official statement |

**Not specified in any source:** the size or cap of the subsidy, its cost, which products qualify, eligibility, financing, and start date.

### Education
| Policy | Type | Level | Source |
|---|---|---|---|
| Schools to emphasise science, technology, vocational education, agriculture, digital skills, critical thinking and entrepreneurship; no brilliant child denied tertiary education because parents are poor (P010) | Campaign statement | Aim (no programme) | C209, para. 50 |
| State of emergency in education in the ADC manifesto (P011) | **Unverified claim** | — | S101 (media) |

### Agriculture
| Policy | Type | Level | Source |
|---|---|---|---|
| Expand transparent access to finance for farmers, young entrepreneurs, artisans… (P012) | Campaign statement | Promise | C209, para. 49 |
| Roads, storage and markets for farmers (P013) | Campaign statement | Aim / vision | C209, para. 102 |
| Food security as a national security priority, irrigation (ADC manifesto) (P014) | **Unverified claim** | — | S101 (media) |

Other areas recorded: 30% of legislative candidates under 40 (P016), broadband as essential infrastructure (P017).

## How sources were authenticated
- **Official channels:** @atiku and @ADCNig are verified X accounts whose statements match national media reports. Posts were captured exactly as published through the read-only api.fxtwitter.com mirror (X itself requires a login), with the verification flag, posting date, original URL and retrieval date, and a **SHA-256** of each archived file (`research/tools/capture-x.mjs`).
- **Quotes:** every official quote in the policy register is checked **word for word** against its archived original by the import (`npm run kb -- import`); a single changed word or a tampered file stops the import.
- **Media:** used only to corroborate or to record an unverified claim; never stored as answerable text.

## Disputed items and risks (verification/disputed-documents.md)
- Legal standing of the ADC leadership and the nomination (judgment of 5 Nov 2026; appeal does not automatically suspend it).
- C207 is signed "2nd October, 2026" but was posted on 2 November 2026 as a follow-up statement; the posting date is used.
- Fake ADC websites and links; atiku.org is not official.

## Knowledge base status (Atlas, 15 Nov 2026)
- Imported as **drafts**: 10 official documents (C201–C209 and S005), 13 quote sections, 17 policy records (13 campaign statements, 4 unverified claims linked to media reports), 24 research sources (S006 recorded as rejected).
- **Approved: 0. Answerable: 0.** Approval needs a reviewer other than the importer (owner decision).
- A full end-to-end test in a separate throw-away database (import → approve → index → real Gemini answers → database deleted) confirmed: every answer starts with "An official joint Atiku–Amaechi manifesto has not been published, so this answer comes from official campaign statements, not from a manifesto."; each source is labelled "Campaign statement" with date, channel and paragraph; commitment levels are kept; unstated details are said to be unspecified; the media-only electricity subsidy gets the "couldn't find a verified commitment" text.

## Research gaps
1. The official ADC 2027 Manifesto and Policy Principles (S001).
2. Any joint ticket document, and any Amaechi policy statements.
3. Official text of the 28 May 2026 acceptance speech (media versions differ).
4. Atiku's statements on agriculture beyond finance and infrastructure (none found on fertiliser, irrigation or mechanisation).
5. Outcome of the appeal against the 5 Nov 2026 judgment.

## Adding documents later (no frontend change, no rebuild)
See `docs/knowledge-base-guide.md`: `kb ingest` (archive and extract) → add quotes to `policy-register.csv` → `kb import` (word-for-word check, drafts) → `kb review` (a different person approves) → `kb index` (the running API uses it immediately).

## Decisions needed from the owner
1. **Name the reviewer** who approves content (must differ from the person who imports). Until then nothing is answerable.
2. Obtain the **official ADC manifesto** (and any joint ticket document) from the party.
3. Confirm that **official campaign statements** (class C/D) may be used with the fixed source note shown above.
4. Decide how to proceed if the **appeal** fails.
