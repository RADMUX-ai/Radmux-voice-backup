# FINAL_SNAPSHOT_INTEGRITY_REPORT.md — RADMUX Phase 0 Final Audit Snapshot

**Mission:** `RADMUX — FINAL PHASE 0 AUDIT SNAPSHOT (Repository Export — NO CODE CHANGES)`  
**Project:** RADMUX AI Support & Sales OS × ARASB DIESEL  
**Archive Name:** `RADMUX_PHASE0_FINAL_AUDIT.zip`  
**Snapshot Timestamp (UTC):** `2026-11-05T20:52:00Z`  
**Scope:** Packaging & Integrity Audit ONLY (`0` source or documentation files modified)

---

## 1. Archive Generation & Exclusion Verification

The archive `RADMUX_PHASE0_FINAL_AUDIT.zip` was generated directly from the actual live workspace file bytes on disk (zero files reconstructed from reports).

### 1.1 Confirmed Included Paths (22 Files Total)
- **Application Source (`src/`):**
  - `src/App.tsx`
  - `src/index.css`
  - `src/main.tsx`
- **Serverless API & Contract Tests (`api/`):**
  - `api/health.ts`
  - `api/health.test.ts`
- **Engineering Build Log (`docs/`):**
  - `docs/BUILD_LOG.md`
- **Root Configuration & Scaffold Files:**
  - `package.json`
  - `bun.lock`
  - `tsconfig.json`
  - `vite.config.ts`
  - `index.html`
  - `metadata.json`
  - `.gitignore`
  - `.env.example`
  - `firebase-applet-config.json`
- **Phase 0 Governance, Manifest & Reconciliation Reports:**
  - `PROJECT_STATE.md`
  - `DECISIONS.md`
  - `ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md`
  - `PHASE_0_GATE_REPORT_FA.md`
  - `PHASE_0_FILE_CHANGE_MANIFEST.md`
  - `PHASE_0_FINAL_RECONCILIATION_REPORT_FA.md`
  - `FINAL_SNAPSHOT_INTEGRITY_REPORT.md` *(this integrity report)*

### 1.2 Confirmed Exclusions
- `node_modules/` — **EXCLUDED**
- `dist/` — **EXCLUDED**
- `.git/` — **EXCLUDED** (not present in workspace)
- `.env` / runtime secret files / private keys / service-account JSONs / access tokens — **EXCLUDED** (`0` secret files exist in workspace; `.env.example` is included and contains no real secret values)
- `.playwright-cli/` & `.aistudio/` & `public/assets/aistudio/` temporary caches/attachments — **EXCLUDED**

---

## 2. SHA-256 Integrity Verification Against `PHASE_0_FILE_CHANGE_MANIFEST.md`

### 2.1 Verification of All 14 Created / Modified Phase 0 Files (Section 2 of Manifest)

All **14 out of 14** files listed in Section 2 of `PHASE_0_FILE_CHANGE_MANIFEST.md` (and `PHASE_0_FINAL_RECONCILIATION_REPORT_FA.md`) are present on disk and match their recorded SHA-256 digests **100% (`0` mismatches)**:

| # | File Path | Presence | Manifest Expected SHA-256 | Actual File Bytes SHA-256 | Match Status |
|---|---|---|---|---|---|
| 1 | `api/health.ts` | Present | `00e7a1633577ffa63afc1a6d46ae385698132cc88df192aa16cfd08ca2033567` | `00e7a1633577ffa63afc1a6d46ae385698132cc88df192aa16cfd08ca2033567` | **EXACT MATCH** |
| 2 | `api/health.test.ts` | Present | `77abb7eb983fd80abab15093bcec2647f0044b270c66f77c7e6829ea8a1ac111` | `77abb7eb983fd80abab15093bcec2647f0044b270c66f77c7e6829ea8a1ac111` | **EXACT MATCH** |
| 3 | `vite.config.ts` | Present | `d707cb2743b93b41ab1ca21be996d9d01f1871c1431f3b142d9577c62aadec8e` | `d707cb2743b93b41ab1ca21be996d9d01f1871c1431f3b142d9577c62aadec8e` | **EXACT MATCH** |
| 4 | `src/index.css` | Present | `65810f48a2f435fccfe15f8621a31d46b4212589084dbdef0bda8f78cd6a2ff6` | `65810f48a2f435fccfe15f8621a31d46b4212589084dbdef0bda8f78cd6a2ff6` | **EXACT MATCH** |
| 5 | `src/App.tsx` | Present | `1f0ee1f7cb54a707ccfc13e4fa8b4ec8e445cdf6195e1effb782ab1ee59cae51` | `1f0ee1f7cb54a707ccfc13e4fa8b4ec8e445cdf6195e1effb782ab1ee59cae51` | **EXACT MATCH** |
| 6 | `firebase-applet-config.json` | Present | `77e576013c50b1efa4aee913d9a37be95d372a70ea48d1fd7140954a2729ada8` | `77e576013c50b1efa4aee913d9a37be95d372a70ea48d1fd7140954a2729ada8` | **EXACT MATCH** |
| 7 | `.env.example` | Present | `6cdca9c39f48af6462b755028a04a29e3e258a8c9f7932ceae343bb89b6ce85b` | `6cdca9c39f48af6462b755028a04a29e3e258a8c9f7932ceae343bb89b6ce85b` | **EXACT MATCH** |
| 8 | `ENVIRONMENT_VARIABLE_REQUIREMENTS_FA.md` | Present | `f9f56c5d2de05e8c7315585f0e2117eb9cb9dce9297b66a805998523f96125cf` | `f9f56c5d2de05e8c7315585f0e2117eb9cb9dce9297b66a805998523f96125cf` | **EXACT MATCH** |
| 9 | `PROJECT_STATE.md` | Present | `3eed57720ba19220b4f4950ef4cc59559a0ef8fdee73fa650606fa416dc8a76a` | `3eed57720ba19220b4f4950ef4cc59559a0ef8fdee73fa650606fa416dc8a76a` | **EXACT MATCH** |
| 10 | `DECISIONS.md` | Present | `d5d3eb2c4747eb20962b5270f47aba424deaf06859eb890eec51e6f5f1ffc79d` | `d5d3eb2c4747eb20962b5270f47aba424deaf06859eb890eec51e6f5f1ffc79d` | **EXACT MATCH** |
| 11 | `docs/BUILD_LOG.md` | Present | `502289cc3982830d352bc71f777bca0b2d6367c0ade88d4c66c5c7837dad9862` | `502289cc3982830d352bc71f777bca0b2d6367c0ade88d4c66c5c7837dad9862` | **EXACT MATCH** |
| 12 | `PHASE_0_GATE_REPORT_FA.md` | Present | `960dab07c0aa10c61a649a8bde5db8441ce1ca684258b665e4fb1bb7ec6bbce1` | `960dab07c0aa10c61a649a8bde5db8441ce1ca684258b665e4fb1bb7ec6bbce1` | **EXACT MATCH** |
| 13 | `PHASE_0_FILE_CHANGE_MANIFEST.md` | Present | `0b4ead53e637b80ff5e553aade1350f1d3f97adc062a09dc9fc84d97c902fdee` *(in Reconciliation Report)* | `0b4ead53e637b80ff5e553aade1350f1d3f97adc062a09dc9fc84d97c902fdee` | **EXACT MATCH** |
| 14 | `PHASE_0_FINAL_RECONCILIATION_REPORT_FA.md` | Present | `fa24284711c2f943fb0d24a2b70479683014615a374024c71bda0eef9ca1c070` *(in Reconciliation Report)* | `fa24284711c2f943fb0d24a2b70479683014615a374024c71bda0eef9ca1c070` | **EXACT MATCH** |

### 2.2 Verification of Unchanged Baseline Scaffold Files (Section 3 of Manifest)

| # | File Path | Presence | Manifest Expected SHA-256 (`2026-11-04`) | Actual File Bytes SHA-256 (`2026-11-05`) | Match Status & Audit Note |
|---|---|---|---|---|---|
| 1 | `package.json` | Present | `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e` | `1dde28eccd794865b44b8aa7918594f5eff1371e33238c9a3f94c713a1e4fe6e` | **EXACT MATCH** |
| 2 | `bun.lock` | Present | `b68bdcc6120e10afbd142154b5232245d50cb05419612c990889364255d8be83` | `3c6967e1d0604dead90847d3f56fafba15fc6aa0e327b12dacc80b77b441fe90` | **MISMATCH (Container Boot Lifecycle):** `package.json` is 100% unchanged, but when the AI Studio container resumed on `2026-11-05`, the platform's startup `bun install` refreshed `bun.lock` metadata. Per the strict rule *"Do not modify, create, delete, or format any source files"*, neither `bun.lock` nor `PHASE_0_FILE_CHANGE_MANIFEST.md` was altered during this export, and this discrepancy is reported honestly here. |
| 3 | `tsconfig.json` | Present | `cbc914147cc208c35cb5f6d405f0f0bc3c1c76ae76bf45bbc4f588b924492d2a` | `cbc914147cc208c35cb5f6d405f0f0bc3c1c76ae76bf45bbc4f588b924492d2a` | **EXACT MATCH** |
| 4 | `index.html` | Present | `c4b6205dc2e230a28bbfc7eb3e2504917af3b8b519a9eed12d7fa8f17037ff24` | `c4b6205dc2e230a28bbfc7eb3e2504917af3b8b519a9eed12d7fa8f17037ff24` | **EXACT MATCH** |
| 5 | `metadata.json` | Present | `a07b1161f0e079e3a282192785fcf15ddc2efcd217ee7747812203683271cbe5` | `a07b1161f0e079e3a282192785fcf15ddc2efcd217ee7747812203683271cbe5` | **EXACT MATCH** |
| 6 | `.gitignore` | Present | `db691f14fcf678985362a42c6aedb581e42cd6bb99962ce1b44aea460fb2a4df` | `db691f14fcf678985362a42c6aedb581e42cd6bb99962ce1b44aea460fb2a4df` | **EXACT MATCH** |
| 7 | `src/main.tsx` | Present | `30d02ee59cb6576973dea4368093b2dcae692a40668f288fdbc66a114873fcd3` | `30d02ee59cb6576973dea4368093b2dcae692a40668f288fdbc66a114873fcd3` | **EXACT MATCH** |

---

## 3. Summary Conclusion

- **Missing Files:** `0` (All 14 manifest-changed files + 7 baseline scaffold files are present).
- **Changed-File Hash Mismatches:** `0 / 14` (100% byte-for-byte match across all 14 Phase 0 created/modified files).
- **Baseline Lockfile Note:** `1 / 7` (`bun.lock` hash changed from `b68bdcc6...` to `3c6967e1...` due to AI Studio container boot `bun install` between `2026-11-04` and `2026-11-05`; `package.json` is unchanged).
- **Code/Doc Changes During Export:** `NONE` (`0` source or project files modified).
- **Next Authorized Action:** `WAIT FOR OWNER APPROVAL`.
