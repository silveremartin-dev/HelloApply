/**
 * HelloApply: Cloud Edition - Executive Dossier Renderer (Typst-Grade Google Docs + PDF Engine)
 * VERSION: 7.1.0
 *
 * Renders a structured 4-page Executive Dossier (2-page CV + 2-page Technical Background Brief)
 * matching the visual hierarchy, typography, multi-column cards, callout boxes, and density of
 * the reference Typst templates (CV_Manager_Architect_Developer_EN.typ / FR.typ).
 *
 * New in v7.1.0:
 * - Adaptive Density-Based Typography Scaling: Automatically estimates vertical fill for each page
 *   and scales font sizes & spacing independently for the CV (Pages 1-2, shared scale) and the
 *   Technical Brief (Pages 3-4, shared scale) so pages are cleanly filled without bottom emptiness.
 *
 * Uses DocumentApp for fast, reliable structural construction + a single Docs v1 API batchUpdate
 * pass for precision per-side borders (3pt left accent bars, blue section underlines, borderless
 * spacers, preventOverflow on project cards).
 */

const DOSSIER_PALETTE = {
  darkSlate:  "#0f172a",
  skyBlue:    "#0284c7",
  deepBlue:   "#0369a1",
  bodyText:   "#1e293b",
  secondary:  "#334155",
  muted:      "#475569",
  subtle:     "#64748b",
  calloutBg:  "#f1f5f9",
  cardBg:     "#f8fafc",
  cardBorder: "#cbd5e1",
  lightBorder:"#e2e8f0",
  white:      "#ffffff"
};

const DOSSIER_LAYOUT_PROFILES = {
  standard: {
    fontFamily: "Roboto",
    marginTop: 34,
    marginBottom: 28,
    marginLeft: 34,
    marginRight: 34,
    nameSize: 15.5,
    headlineSize: 9.8,
    contactSize: 8.1,
    sectionSize: 9.5,
    expRoleSize: 8.8,
    expDateSize: 8.1,
    bodySize: 8.2,
    pillarTitleSize: 8.3,
    pillarBodySize: 7.7,
    eduDetailSize: 7.6,
    lineSpacing: 1.12,
    sectionBefore: 7.0,
    sectionAfter: 2.5,
    expBefore: 0,
    bulletAfter: 1.2,
    cardPadV: 4.5,
    cardPadH: 7.5,
    // Pages 3 & 4 (Technical Background Brief) — larger typography to fill A4 pages cleanly
    tbTitleSize: 15.5,
    tbSubtitleSize: 10.0,
    tbContactSize: 8.6,
    tbScopeSize: 9.2,
    tbSectionSize: 10.2,
    cardTitleSize: 10.2,
    cardStackSize: 8.4,
    cardBodySize: 9.2,
    tbLineSpacing: 1.18,
    tbCardPadV: 6.5,
    tbCardGapSize: 6.0,
    tbBulletAfter: 2.2,
    tbExpertiseTitleSize: 9.4,
    tbExpertiseBodySize: 8.8
  },
  compact: {
    fontFamily: "Roboto",
    marginTop: 26,
    marginBottom: 22,
    marginLeft: 30,
    marginRight: 30,
    nameSize: 14.5,
    headlineSize: 9.2,
    contactSize: 7.8,
    sectionSize: 9.0,
    expRoleSize: 8.4,
    expDateSize: 7.8,
    bodySize: 7.7,
    pillarTitleSize: 7.9,
    pillarBodySize: 7.3,
    eduDetailSize: 7.2,
    lineSpacing: 1.07,
    sectionBefore: 5.5,
    sectionAfter: 2.0,
    expBefore: 0,
    bulletAfter: 0.8,
    cardPadV: 3.5,
    cardPadH: 6.5,
    // Pages 3 & 4
    tbTitleSize: 14.8,
    tbSubtitleSize: 9.5,
    tbContactSize: 8.2,
    tbScopeSize: 8.8,
    tbSectionSize: 9.6,
    cardTitleSize: 9.6,
    cardStackSize: 8.0,
    cardBodySize: 8.7,
    tbLineSpacing: 1.14,
    tbCardPadV: 5.0,
    tbCardGapSize: 4.5,
    tbBulletAfter: 1.6,
    tbExpertiseTitleSize: 8.9,
    tbExpertiseBodySize: 8.3
  },
  ultraCompact: {
    fontFamily: "Roboto",
    marginTop: 20,
    marginBottom: 18,
    marginLeft: 26,
    marginRight: 26,
    nameSize: 13.5,
    headlineSize: 8.8,
    contactSize: 7.4,
    sectionSize: 8.5,
    expRoleSize: 8.0,
    expDateSize: 7.4,
    bodySize: 7.2,
    pillarTitleSize: 7.5,
    pillarBodySize: 6.9,
    eduDetailSize: 6.8,
    lineSpacing: 1.03,
    sectionBefore: 4.0,
    sectionAfter: 1.5,
    expBefore: 0,
    bulletAfter: 0.4,
    cardPadV: 2.5,
    cardPadH: 5.5,
    // Pages 3 & 4
    tbTitleSize: 14.0,
    tbSubtitleSize: 9.0,
    tbContactSize: 7.8,
    tbScopeSize: 8.4,
    tbSectionSize: 9.0,
    cardTitleSize: 9.0,
    cardStackSize: 7.6,
    cardBodySize: 8.2,
    tbLineSpacing: 1.10,
    tbCardPadV: 3.8,
    tbCardGapSize: 3.0,
    tbBulletAfter: 1.1,
    tbExpertiseTitleSize: 8.4,
    tbExpertiseBodySize: 7.8
  }
};

const DOSSIER_ADAPTIVE_BOUNDS = {
  cvMinScale: 0.84,
  cvMaxScale: 1.22,
  tbMinScale: 0.85,
  tbMaxScale: 1.24,
  scaleStep: 0.02,
  targetFillRatio: 0.94,      // Aim for ~94% of usable A4 height (backed by exact PDF page-count fallback)
  page2TargetFillRatio: 0.88, // Gentle vertical spacing boost on Page 2 when lighter than Page 1 (same font size)
  footerReservePt: 18         // Running footer vertical reserve on A4 (841.89pt)
};

function round1_(n) {
  return Math.round(n * 10) / 10;
}

function round2_(n) {
  return Math.round(n * 100) / 100;
}

function clamp_(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/**
 * Builds a complete layout configuration by scaling the standard profile independently
 * for Pages 1-2 (cvScale) and Pages 3-4 (tbScale), preserving typographic consistency
 * within each 2-page pair.
 */
function buildScaledDossierConfig(cvScale, tbScale, opts) {
  const base = DOSSIER_LAYOUT_PROFILES.standard;
  const o = opts || {};
  const cs = clamp_(cvScale || 1.0, DOSSIER_ADAPTIVE_BOUNDS.cvMinScale, DOSSIER_ADAPTIVE_BOUNDS.cvMaxScale);
  const ts = clamp_(tbScale || 1.0, DOSSIER_ADAPTIVE_BOUNDS.tbMinScale, DOSSIER_ADAPTIVE_BOUNDS.tbMaxScale);
  const minScale = Math.min(cs, ts);

  let marginTop = 32;
  let marginBottom = 26;
  let marginLeft = 34;
  let marginRight = 34;
  if (minScale < 0.90) {
    marginTop = 20;
    marginBottom = 18;
    marginLeft = 26;
    marginRight = 26;
  } else if (minScale < 0.96) {
    marginTop = 26;
    marginBottom = 22;
    marginLeft = 30;
    marginRight = 30;
  }

  return {
    fontFamily: base.fontFamily,
    cvScale: round2_(cs),
    tbScale: round2_(ts),
    marginTop: marginTop,
    marginBottom: marginBottom,
    marginLeft: marginLeft,
    marginRight: marginRight,
    // Pages 1 & 2 (CV) — unified scale across both CV pages
    nameSize: round1_(base.nameSize * cs),
    headlineSize: round1_(base.headlineSize * cs),
    contactSize: round1_(base.contactSize * cs),
    sectionSize: round1_(base.sectionSize * cs),
    expRoleSize: round1_(base.expRoleSize * cs),
    expDateSize: round1_(base.expDateSize * cs),
    bodySize: round1_(base.bodySize * cs),
    pillarTitleSize: round1_(base.pillarTitleSize * cs),
    pillarBodySize: round1_(base.pillarBodySize * cs),
    eduDetailSize: round1_(base.eduDetailSize * cs),
    lineSpacing: round2_(clamp_(base.lineSpacing + (cs - 1.0) * 0.35, 1.03, 1.24)),
    sectionBefore: round1_(clamp_(base.sectionBefore * Math.pow(cs, 1.4), 4.0, 14.0)),
    sectionAfter: round1_(clamp_(base.sectionAfter * cs, 1.5, 5.0)),
    expBefore: 0,
    expPadBottom: round1_(o.expPadBottom || 0),
    page2ExpPadBottom: round1_(o.page2ExpPadBottom || 0),
    page2EduBeforeBonus: round1_(o.page2EduBeforeBonus || 0),
    bulletAfter: round1_(clamp_(base.bulletAfter * Math.pow(cs, 1.6), 0.4, 3.2)),
    cardPadV: round1_(clamp_(base.cardPadV * Math.pow(cs, 1.3), 2.5, 8.5)),
    cardPadH: round1_(clamp_(base.cardPadH * Math.pow(cs, 0.5), 5.5, 9.0)),
    // Pages 3 & 4 (Technical Background Brief) — unified scale across both portfolio pages
    tbTitleSize: round1_(base.tbTitleSize * ts),
    tbSubtitleSize: round1_(base.tbSubtitleSize * ts),
    tbContactSize: round1_(base.tbContactSize * ts),
    tbScopeSize: round1_(base.tbScopeSize * ts),
    tbSectionSize: round1_(base.tbSectionSize * ts),
    tbSectionBefore: round1_(clamp_(base.sectionBefore * Math.pow(ts, 1.4), 4.0, 14.0)),
    tbSectionAfter: round1_(clamp_(base.sectionAfter * ts, 1.5, 5.5)),
    cardTitleSize: round1_(base.cardTitleSize * ts),
    cardStackSize: round1_(base.cardStackSize * ts),
    cardBodySize: round1_(base.cardBodySize * ts),
    tbLineSpacing: round2_(clamp_(base.tbLineSpacing + (ts - 1.0) * 0.35, 1.08, 1.30)),
    tbCardPadV: round1_(clamp_(base.tbCardPadV * Math.pow(ts, 1.5), 3.5, 12.0)),
    tbCardGapSize: round1_(clamp_(base.tbCardGapSize * Math.pow(ts, 1.6), 3.0, 13.0)),
    tbBulletAfter: round1_(clamp_(base.tbBulletAfter * Math.pow(ts, 1.5), 1.0, 4.5)),
    tbExpertiseTitleSize: round1_(base.tbExpertiseTitleSize * ts),
    tbExpertiseBodySize: round1_(base.tbExpertiseBodySize * ts)
  };
}

function stripInlineMarkdown_(str) {
  return String(str || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/^>\s*/, "")
    .trim();
}

/**
 * Estimates rendered height (in pt) of a single paragraph in Google Docs (Roboto font).
 * Calibrated directly against Google Docs A4 PDF exports of the Executive Dossier.
 */
function estimateParaHeightPt_(text, widthPt, fontSize, lineSpacing, spaceBefore, spaceAfter, charFactor) {
  const clean = stripInlineMarkdown_(text);
  const cf = charFactor || 0.425;
  const cpl = Math.max(10, Math.floor(widthPt / (fontSize * cf)));
  const lines = clean.length === 0 ? 1 : Math.max(1, Math.ceil(clean.length / cpl));
  const lineH = fontSize * (lineSpacing || 1.1) * 1.08;
  return lines * lineH + (spaceBefore || 0) + (spaceAfter || 0);
}

/**
 * Estimates vertical height (in pt) of each page of the Executive Dossier for a given layout config.
 * Calibrated against Google Docs A4 PDF output (595.28 x 841.89 pt, Roboto).
 */
function estimateDossierPageHeights(dossier, cfg, includeTechnicalNote) {
  const pageHeight = 841.89;
  const usableHeight = pageHeight - cfg.marginTop - cfg.marginBottom - DOSSIER_ADAPTIVE_BOUNDS.footerReservePt;
  const contentWidth = 595.28 - cfg.marginLeft - cfg.marginRight;
  const tableGap = 5.5; // Natural Google Docs inter-table vertical advance

  const estSectionH = (size, before, after) =>
    (size * 1.05 * 1.08) + before + after + 3.0; // includes 1.15pt border + 2pt padding

  const estExpH = (exp, padBottom) => {
    const dateColW = Math.min(126, Math.round(108 * Math.max(1, cfg.expDateSize / 8.1)));
    const leftColW = contentWidth - dateColW;
    const roleLine = (exp.role || "") + (exp.company ? ` — ${exp.company}` : "") + (exp.location ? ` (${exp.location})` : "");
    let h = estimateParaHeightPt_(roleLine, leftColW, cfg.expRoleSize, 1.05, 0, 1.5, 0.45);
    if (exp.intro && exp.intro.trim()) {
      h += estimateParaHeightPt_(exp.intro, contentWidth, cfg.bodySize, cfg.lineSpacing, 0, 1.2, 0.425);
    }
    (exp.bullets || []).forEach(b => {
      h += estimateParaHeightPt_("• " + b, contentWidth - 9, cfg.bodySize, cfg.lineSpacing, 0, cfg.bulletAfter, 0.425);
    });
    if (exp.environment && exp.environment.trim()) {
      h += estimateParaHeightPt_("• Environnement : " + exp.environment, contentWidth - 9, cfg.bodySize - 0.1, cfg.lineSpacing, 0, 0, 0.425);
    }
    return h + (padBottom || 0) + tableGap;
  };

  // --- PAGE 1 ---
  let page1 = 0;
  page1 += estimateParaHeightPt_("CANDIDATE FULL NAME", contentWidth, cfg.nameSize, 1.05, 0, 1.5, 0.54);
  page1 += estimateParaHeightPt_(dossier.headline || "HEADLINE", contentWidth, cfg.headlineSize, 1.08, 0, 2.0, 0.50);
  page1 += estimateParaHeightPt_("Location | Phone | Email", contentWidth, cfg.contactSize, 1.05, 0, 0.5, 0.44);
  page1 += estimateParaHeightPt_("LinkedIn | GitHub", contentWidth, cfg.contactSize, 1.05, 0, 4.5, 0.44);

  // Executive summary callout
  const calloutW = contentWidth - (cfg.cardPadH * 2 + 1);
  page1 += estimateParaHeightPt_(dossier.executive_summary || "", calloutW, cfg.bodySize, cfg.lineSpacing, 0, 0, 0.425) + cfg.cardPadV * 2 + tableGap;

  // Pillars section + 3-column grid
  page1 += estSectionH(cfg.sectionSize, cfg.sectionBefore, cfg.sectionAfter);
  const pillarColW = (contentWidth - 12) / 3 - Math.max(4, (cfg.cardPadH - 1.5) * 2);
  let maxPillarH = 0;
  (dossier.competency_pillars || []).forEach(pillar => {
    let ch = estimateParaHeightPt_(pillar.title || "", pillarColW, cfg.pillarTitleSize, 1.05, 0, 2.0, 0.45);
    (pillar.bullets || []).forEach(b => {
      ch += estimateParaHeightPt_("• " + b, pillarColW - 8, cfg.pillarBodySize, cfg.lineSpacing - 0.02, 0, cfg.bulletAfter, 0.425);
    });
    if (ch > maxPillarH) maxPillarH = ch;
  });
  page1 += maxPillarH + cfg.cardPadV * 2 + tableGap;

  // Experiences Page 1
  page1 += estSectionH(cfg.sectionSize, cfg.sectionBefore, cfg.sectionAfter);
  (dossier.experiences_page1 || []).forEach(exp => {
    page1 += estExpH(exp, cfg.expPadBottom || 0);
  });

  // --- PAGE 2 ---
  let page2 = 0;
  page2 += estSectionH(cfg.sectionSize, cfg.sectionBefore, cfg.sectionAfter);
  const p2ExpPad = (cfg.page2ExpPadBottom || 0) + (cfg.expPadBottom || 0);
  (dossier.experiences_page2 || []).forEach(exp => {
    page2 += estExpH(exp, p2ExpPad);
  });

  page2 += estSectionH(cfg.sectionSize, cfg.sectionBefore + (cfg.page2EduBeforeBonus || 0), cfg.sectionAfter);
  const eduColW = (contentWidth - 10) / 2 - cfg.cardPadH * 2;
  let maxEduH = 0;
  [dossier.education_left, dossier.education_right].forEach(block => {
    if (!block) return;
    let ch = estimateParaHeightPt_(block.title || "", eduColW, cfg.pillarTitleSize, 1.05, 0, 2.5, 0.45);
    (block.items || []).forEach(item => {
      const isLang = /langue|language/i.test(item.degree || "");
      if (isLang) {
        ch += estimateParaHeightPt_("• " + (item.degree || "") + ": " + (item.detail || ""), eduColW - 8, cfg.eduDetailSize + 0.2, cfg.lineSpacing, 1, 0.5, 0.425);
      } else {
        ch += estimateParaHeightPt_("• " + (item.degree || ""), eduColW - 8, cfg.pillarBodySize + 0.2, 1.05, 0.5, 0, 0.45);
        if (item.detail) {
          ch += estimateParaHeightPt_(item.detail, eduColW - 9, cfg.eduDetailSize, 1.05, 0, 1.5, 0.425);
        }
      }
    });
    if (ch > maxEduH) maxEduH = ch;
  });
  page2 += maxEduH + (cfg.cardPadV + 0.5) * 2 + tableGap;

  // --- PAGES 3 & 4 ---
  let page3 = 0;
  let page4 = 0;
  if (includeTechnicalNote && dossier.technical_brief) {
    const tb = dossier.technical_brief;
    const tbSecBefore = cfg.tbSectionBefore || cfg.sectionBefore;
    const tbSecAfter = cfg.tbSectionAfter || cfg.sectionAfter;
    const cardW = contentWidth - (cfg.cardPadH * 2 + 3);

    const estProjectCardH = (proj) => {
      let ch = estimateParaHeightPt_(proj.title || "", cardW, cfg.cardTitleSize, 1.05, 0, 1.2, 0.45);
      const stackArr = Array.isArray(proj.stack) ? proj.stack : (typeof proj.stack === "string" ? proj.stack.split(/[•,]/).map(s => s.trim()).filter(Boolean) : []);
      if (stackArr.length > 0) {
        ch += estimateParaHeightPt_("Stack : " + stackArr.join(" • "), cardW, cfg.cardStackSize, 1.05, 0, 2.0, 0.45);
      }
      if (proj.summary && proj.summary.trim()) {
        ch += estimateParaHeightPt_(proj.summary, cardW, cfg.cardBodySize, cfg.tbLineSpacing, 0, 2.2, 0.425);
      }
      (proj.bullets || []).forEach(b => {
        ch += estimateParaHeightPt_("• " + b, cardW - 9, cfg.cardBodySize - 0.1, cfg.tbLineSpacing, 0, cfg.tbBulletAfter, 0.425);
      });
      const gapH = cfg.tbCardGapSize * 1.08;
      return ch + cfg.tbCardPadV * 2 + tableGap + gapH;
    };

    // Page 3
    page3 += estimateParaHeightPt_("NOTE DE RÉALISATION TECHNIQUE & PORTFOLIO PROJETS", contentWidth, cfg.tbTitleSize, 1.05, 0, 2.0, 0.52);
    page3 += estimateParaHeightPt_(tb.subtitle || "SUBTITLE", contentWidth, cfg.tbSubtitleSize, 1.05, 0, 2.5, 0.50);
    page3 += estimateParaHeightPt_("Dossier technique de référence destiné aux Directions Générales", contentWidth, cfg.tbContactSize, 1.05, 0, 1.0, 0.44);
    page3 += estimateParaHeightPt_("Candidat | Phone | Email | GitHub", contentWidth, cfg.tbContactSize, 1.05, 0, 6.0, 0.44);
    page3 += estimateParaHeightPt_(tb.scope || "", calloutW, cfg.tbScopeSize, cfg.tbLineSpacing, 0, 0, 0.425) + cfg.tbCardPadV * 2 + tableGap;
    page3 += estSectionH(cfg.tbSectionSize, tbSecBefore, tbSecAfter);
    (tb.projects_part1 || []).forEach(proj => {
      page3 += estProjectCardH(proj);
    });

    // Page 4
    page4 += estSectionH(cfg.tbSectionSize, tbSecBefore, tbSecAfter);
    (tb.projects_part2 || []).forEach(proj => {
      page4 += estProjectCardH(proj);
    });
    page4 += estSectionH(cfg.tbSectionSize, tbSecBefore, tbSecAfter);
    const expBoxColW = contentWidth / 2 - (cfg.cardPadH + 1) * 2;
    let maxExpBoxH = 0;
    [tb.expertise_left, tb.expertise_right].forEach(block => {
      if (!block) return;
      let ch = estimateParaHeightPt_(block.title || "", expBoxColW, cfg.tbExpertiseTitleSize, 1.05, 0, 2.5, 0.45);
      (block.bullets || []).forEach(b => {
        ch += estimateParaHeightPt_("• " + b, expBoxColW - 9, cfg.tbExpertiseBodySize, cfg.tbLineSpacing, 0, cfg.tbBulletAfter, 0.425);
      });
      if (ch > maxExpBoxH) maxExpBoxH = ch;
    });
    page4 += maxExpBoxH + (cfg.tbCardPadV + 1) * 2 + tableGap;
    page4 += estimateParaHeightPt_("Closing note", contentWidth, cfg.tbContactSize - 0.3, 1.05, 6, 0, 0.44);
  }

  return {
    page1: round1_(page1),
    page2: round1_(page2),
    page3: round1_(page3),
    page4: round1_(page4),
    usableHeight: round1_(usableHeight)
  };
}

/**
 * Computes optimal density-adaptive layout scales:
 * - cvScale shared across Pages 1 & 2 (so CV font size stays consistent across both pages)
 * - tbScale shared across Pages 3 & 4 (independent from CV, consistent across both portfolio pages)
 * - Gentle vertical spacing balance on Page 2 when Page 2 has less content than Page 1
 */
function computeAdaptiveDossierConfig(dossier, includeTechnicalNote) {
  const b = DOSSIER_ADAPTIVE_BOUNDS;

  // 1. Find highest cvScale where both Page 1 and Page 2 fit within targetFillRatio
  let bestCvScale = b.cvMinScale;
  for (let s = b.cvMaxScale; s >= b.cvMinScale - 0.001; s = round2_(s - b.scaleStep)) {
    const testCfg = buildScaledDossierConfig(s, 1.0);
    const est = estimateDossierPageHeights(dossier, testCfg, false);
    const maxCvH = Math.max(est.page1, est.page2);
    if (maxCvH <= est.usableHeight * b.targetFillRatio) {
      bestCvScale = s;
      break;
    }
  }

  // 2. Find highest tbScale where both Page 3 and Page 4 fit within targetFillRatio
  let bestTbScale = 1.0;
  if (includeTechnicalNote && dossier.technical_brief) {
    bestTbScale = b.tbMinScale;
    for (let s = b.tbMaxScale; s >= b.tbMinScale - 0.001; s = round2_(s - b.scaleStep)) {
      const testCfg = buildScaledDossierConfig(bestCvScale, s);
      const est = estimateDossierPageHeights(dossier, testCfg, true);
      const maxTbH = Math.max(est.page3, est.page4);
      if (maxTbH <= est.usableHeight * b.targetFillRatio) {
        bestTbScale = s;
        break;
      }
    }
  }

  // 3. Gentle vertical breathing room on Page 2 if it's noticeably lighter than Page 1 (same font size!)
  let page2ExpPadBottom = 0;
  let page2EduBeforeBonus = 0;
  const prelimCfg = buildScaledDossierConfig(bestCvScale, bestTbScale);
  const prelimEst = estimateDossierPageHeights(dossier, prelimCfg, includeTechnicalNote);
  const p2Spare = prelimEst.usableHeight * b.page2TargetFillRatio - prelimEst.page2;
  const p2ExpCount = (dossier.experiences_page2 || []).length;
  if (p2Spare > 30 && p2ExpCount > 0) {
    // Distribute a subtle fraction of spare space so Page 2 feels balanced without looking stretched
    page2ExpPadBottom = round1_(clamp_((p2Spare * 0.50) / p2ExpCount, 0, 11.0));
    page2EduBeforeBonus = round1_(clamp_(p2Spare * 0.14, 0, 12.0));
  }

  const finalCfg = buildScaledDossierConfig(bestCvScale, bestTbScale, {
    page2ExpPadBottom: page2ExpPadBottom,
    page2EduBeforeBonus: page2EduBeforeBonus
  });
  const finalEst = estimateDossierPageHeights(dossier, finalCfg, includeTechnicalNote);

  return {
    cvScale: bestCvScale,
    tbScale: bestTbScale,
    cfg: finalCfg,
    estimates: finalEst
  };
}

/**
 * Generates an editable Google Doc and calibrated 4-page PDF from a structured executive dossier object.
 * Automatically adapts typography scales independently for CV (Pages 1-2) and Technical Brief (Pages 3-4)
 * based on text density, then verifies exact PDF page count and steps down cleanly if any page overflows.
 *
 * @param {Folder} inputFolder
 * @param {Folder} outputFolder
 * @param {string} templateName
 * @param {Object} dossier Structured dossier from generateStructuredDossier() / enrichDossierDefaults()
 * @param {string} finalName Base filename without extension
 * @param {boolean} includeTechnicalNote Whether to include Pages 3-4 (default true)
 * @returns {{ docUrl: string, pdfBlob: Blob, pageCount: number }}
 */
function generateExecutiveDossierFiles(inputFolder, outputFolder, templateName, dossier, finalName, includeTechnicalNote = true) {
  const files = inputFolder.getFilesByName(templateName);
  if (!files.hasNext()) throw new Error(`Template ${templateName} introuvable.`);
  const copy = files.next().makeCopy(finalName, outputFolder);
  const docId = copy.getId();

  const targetPages = includeTechnicalNote ? 4 : 2;
  const adaptive = computeAdaptiveDossierConfig(dossier, includeTechnicalNote);
  const est = adaptive.estimates;

  console.log(
    `[DOSSIER RENDERER] Adaptive density estimate (usable ${est.usableHeight}pt): ` +
    `P1=${est.page1}pt (${Math.round(est.page1 / est.usableHeight * 100)}%), ` +
    `P2=${est.page2}pt (${Math.round(est.page2 / est.usableHeight * 100)}%) [cvScale=${adaptive.cvScale}] | ` +
    `P3=${est.page3}pt (${Math.round(est.page3 / est.usableHeight * 100)}%), ` +
    `P4=${est.page4}pt (${Math.round(est.page4 / est.usableHeight * 100)}%) [tbScale=${adaptive.tbScale}]`
  );

  // Ordered candidates: density-optimal first, then gentle step-downs only if PDF overflows targetPages
  const candidates = [
    {
      label: `adaptive(cv=${adaptive.cvScale}, tb=${adaptive.tbScale})`,
      cfg: adaptive.cfg
    },
    {
      label: `adaptive-step1(cv=${round2_(adaptive.cvScale * 0.95)}, tb=${round2_(adaptive.tbScale * 0.95)})`,
      cfg: buildScaledDossierConfig(adaptive.cvScale * 0.95, adaptive.tbScale * 0.95, {
        page2ExpPadBottom: adaptive.cfg.page2ExpPadBottom * 0.6,
        page2EduBeforeBonus: adaptive.cfg.page2EduBeforeBonus * 0.6
      })
    },
    {
      label: `adaptive-step2(cv=${round2_(adaptive.cvScale * 0.90)}, tb=${round2_(adaptive.tbScale * 0.90)})`,
      cfg: buildScaledDossierConfig(adaptive.cvScale * 0.90, adaptive.tbScale * 0.90)
    },
    {
      label: "compact",
      cfg: DOSSIER_LAYOUT_PROFILES.compact
    },
    {
      label: "ultraCompact",
      cfg: DOSSIER_LAYOUT_PROFILES.ultraCompact
    }
  ];

  let finalPageCount = targetPages;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    renderExecutiveDossierToDoc(docId, dossier, candidate.cfg, includeTechnicalNote);

    let measuredPages = targetPages;
    try {
      const tempBlob = copy.getAs(MimeType.PDF);
      const tempFile = outputFolder.createFile(tempBlob.setName(finalName + "_measure.pdf"));
      measuredPages = getPdfPageCount(tempFile.getId());
      tempFile.setTrashed(true);
    } catch (e) {
      console.warn(`[DOSSIER RENDERER] Could not measure PDF page count (${candidate.label}): ${e.message}`);
    }

    finalPageCount = measuredPages;
    console.log(`[DOSSIER RENDERER] Layout "${candidate.label}" -> ${measuredPages} page(s) (target: ${targetPages}).`);

    if (measuredPages <= targetPages) {
      break;
    }
  }

  const pdfBlob = copy.getAs(MimeType.PDF).setName(finalName + ".pdf");
  outputFolder.createFile(pdfBlob);
  return { docUrl: copy.getUrl(), pdfBlob: pdfBlob, pageCount: finalPageCount };
}

/**
 * Renders the structured executive dossier into the given Google Doc ID.
 * Phase 1: DocumentApp constructs all paragraphs, rich inline formatting, tables, and page breaks.
 * Phase 2: Docs v1 API applies per-side borders, section underlines, spacer transparency, and preventOverflow.
 */
function renderExecutiveDossierToDoc(docId, dossier, cfg, includeTechnicalNote = true) {
  const doc = DocumentApp.openById(docId);
  const isEn = (dossier.language || "fr").toLowerCase().startsWith("en");

  // Clear existing header & footer
  if (doc.getHeader()) doc.getHeader().clear();
  if (doc.getFooter()) doc.getFooter().clear();

  const body = doc.getBody();
  const firstPara = clearBodyCompletely(body);

  // Set A4 page dimensions & margins
  body.setPageWidth(595.28);
  body.setPageHeight(841.89);
  body.setMarginTop(cfg.marginTop);
  body.setMarginBottom(cfg.marginBottom);
  body.setMarginLeft(cfg.marginLeft);
  body.setMarginRight(cfg.marginRight);

  const contentWidth = 595.28 - cfg.marginLeft - cfg.marginRight;
  const tableSpecs = [];       // Records table type in exact document order for Docs API styling
  const sectionTitlesSet = {}; // Records exact uppercase section titles for blue bottom border

  // =========================================================================
  // PAGE 1: IDENTITY, EXECUTIVE SUMMARY, 3-COLUMN PILLARS, EXPERIENCE (1/2)
  // =========================================================================
  const nameP = firstPara;
  nameP.setText(CANDIDATE_PROFILE.fullName.toUpperCase());
  styleParagraph(nameP, cfg.fontFamily, cfg.nameSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.CENTER, 0, 1.5, 1.05);

  const headlineP = body.appendParagraph(dossier.headline || "");
  styleParagraph(headlineP, cfg.fontFamily, cfg.headlineSize, true, DOSSIER_PALETTE.skyBlue, DocumentApp.HorizontalAlignment.CENTER, 0, 2, 1.08);

  const phoneDisplay = isEn ? (CANDIDATE_PROFILE.phoneInt || CANDIDATE_PROFILE.phone) : (CANDIDATE_PROFILE.phone || CANDIDATE_PROFILE.phoneInt);
  const locDisplay = isEn
    ? `${CANDIDATE_PROFILE.location} (Regional Mobility & Remote)`
    : `${CANDIDATE_PROFILE.location} (Mobilité régionale & Remote)`;
  const contactLine1 = `${locDisplay} | ${phoneDisplay} | ${CANDIDATE_PROFILE.email}`;
  const linkedinLabel = isEn ? "LinkedIn:" : "LinkedIn :";
  const githubLabel = isEn ? "GitHub:" : "GitHub :";
  const contactLine2 = `${linkedinLabel} [${CANDIDATE_PROFILE.linkedinRaw.replace(/\/$/, "")}](${CANDIDATE_PROFILE.linkedinUrl}) | ${githubLabel} [${CANDIDATE_PROFILE.githubRaw.replace(/\/$/, "")}](${CANDIDATE_PROFILE.githubUrl})`;

  const c1 = appendRichParagraph(body, contactLine1, cfg.fontFamily, cfg.contactSize, DOSSIER_PALETTE.muted, DocumentApp.HorizontalAlignment.CENTER, 0, 0.5, 1.05);
  const c2 = appendRichParagraph(body, contactLine2, cfg.fontFamily, cfg.contactSize, DOSSIER_PALETTE.muted, DocumentApp.HorizontalAlignment.CENTER, 0, 4.5, 1.05);

  // Executive Summary Callout Box (1x1 Table with 3pt left blue border)
  addCalloutBox(body, dossier.executive_summary, cfg, contentWidth, "summary_callout", tableSpecs);

  // Section: Core Competencies & Strategic Pillars
  const pillarsTitle = isEn ? "CORE COMPETENCIES & STRATEGIC PILLARS" : "PILIERS D'EXPERTISE & COMPÉTENCES CLÉS";
  addSectionTitle(body, pillarsTitle, cfg, sectionTitlesSet);
  addThreeColumnPillars(body, dossier.competency_pillars || [], cfg, contentWidth, tableSpecs);

  // Section: Professional Experience (1/2)
  const exp1Title = isEn ? "PROFESSIONAL EXPERIENCE (1/2)" : "EXPÉRIENCES PROFESSIONNELLES (1/2)";
  addSectionTitle(body, exp1Title, cfg, sectionTitlesSet);
  (dossier.experiences_page1 || []).forEach(exp => {
    addExperienceBlock(body, exp, cfg, contentWidth, isEn, tableSpecs, cfg.expPadBottom || 0);
  });

  // =========================================================================
  // PAGE 2: PROFESSIONAL EXPERIENCE (2/2) & 2-COLUMN EDUCATION CARDS
  // =========================================================================
  body.appendPageBreak();

  const exp2Title = isEn ? "PROFESSIONAL EXPERIENCE (2/2 - CONTINUED)" : "EXPÉRIENCES PROFESSIONNELLES (2/2 - SUITE)";
  addSectionTitle(body, exp2Title, cfg, sectionTitlesSet);
  const p2ExpPadBottom = (cfg.expPadBottom || 0) + (cfg.page2ExpPadBottom || 0);
  (dossier.experiences_page2 || []).forEach(exp => {
    addExperienceBlock(body, exp, cfg, contentWidth, isEn, tableSpecs, p2ExpPadBottom);
  });

  const eduTitle = isEn ? "EDUCATION & CREDENTIALS" : "FORMATION ACADÉMIQUE & DIPLÔMES";
  addSectionTitle(body, eduTitle, cfg, sectionTitlesSet, null, cfg.sectionBefore + (cfg.page2EduBeforeBonus || 0), cfg.sectionAfter);
  addTwoColumnEducation(body, dossier.education_left, dossier.education_right, cfg, contentWidth, tableSpecs);

  // =========================================================================
  // PAGES 3 & 4: TECHNICAL BACKGROUND BRIEF & PROJECT PORTFOLIO
  // =========================================================================
  if (includeTechnicalNote && dossier.technical_brief) {
    const tb = dossier.technical_brief;
    const tbSecBefore = cfg.tbSectionBefore || cfg.sectionBefore;
    const tbSecAfter = cfg.tbSectionAfter || cfg.sectionAfter;

    // --- PAGE 3: HEADER, SCOPE CALLOUT, PROJECTS 1 TO 4 ---
    body.appendPageBreak();

    const tbTitle = isEn ? "TECHNICAL BACKGROUND BRIEF & PROJECT PORTFOLIO" : "NOTE DE RÉALISATION TECHNIQUE & PORTFOLIO PROJETS";
    const tbTitleP = body.appendParagraph(tbTitle);
    styleParagraph(tbTitleP, cfg.fontFamily, cfg.tbTitleSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.CENTER, 0, 2, 1.05);

    const tbSubP = body.appendParagraph((tb.subtitle || "").toUpperCase());
    styleParagraph(tbSubP, cfg.fontFamily, cfg.tbSubtitleSize, true, DOSSIER_PALETTE.skyBlue, DocumentApp.HorizontalAlignment.CENTER, 0, 2.5, 1.05);

    const audienceLine = isEn
      ? "Technical Dossier for the attention of Executive Boards, Chief Technology Officers (CTO) and Recruiters"
      : "Dossier technique de référence destiné aux Directions Générales, Directeurs Techniques (CTO) et Recruteurs";
    const candidateLine = isEn
      ? `Candidate: **${CANDIDATE_PROFILE.fullName}** | ${phoneDisplay} | ${CANDIDATE_PROFILE.email} | [${CANDIDATE_PROFILE.githubRaw.replace(/\/$/, "")}](${CANDIDATE_PROFILE.githubUrl})`
      : `Candidat : **${CANDIDATE_PROFILE.fullName}** | ${phoneDisplay} | ${CANDIDATE_PROFILE.email} | [${CANDIDATE_PROFILE.githubRaw.replace(/\/$/, "")}](${CANDIDATE_PROFILE.githubUrl})`;

    appendRichParagraph(body, audienceLine, cfg.fontFamily, cfg.tbContactSize, DOSSIER_PALETTE.muted, DocumentApp.HorizontalAlignment.CENTER, 0, 1, 1.05);
    appendRichParagraph(body, candidateLine, cfg.fontFamily, cfg.tbContactSize, DOSSIER_PALETTE.muted, DocumentApp.HorizontalAlignment.CENTER, 0, 6, 1.05);

    const scopeLabel = isEn ? "**Strategic & Operational Scope:** " : "**Cadrage Stratégique & Opérationnel :** ";
    const scopeText = (tb.scope || "").startsWith("**") ? tb.scope : (scopeLabel + (tb.scope || ""));
    addCalloutBox(body, scopeText, cfg, contentWidth, "scope_callout", tableSpecs, cfg.tbScopeSize, cfg.tbLineSpacing, cfg.tbCardPadV);

    const p1Title = isEn ? "SELECTED LANDMARK ENGINEERING PROJECTS (PART 1)" : "SÉLECTION DE RÉALISATIONS TECHNIQUES CLÉS (PARTIE 1)";
    addSectionTitle(body, p1Title, cfg, sectionTitlesSet, cfg.tbSectionSize, tbSecBefore, tbSecAfter);
    (tb.projects_part1 || []).forEach(proj => {
      addProjectCard(body, proj, cfg, contentWidth, isEn, tableSpecs);
    });

    // --- PAGE 4: PROJECTS 5 TO 8 + CROSS-FUNCTIONAL EXPERTISE ---
    body.appendPageBreak();

    const p2Title = isEn ? "SELECTED LANDMARK ENGINEERING PROJECTS (PART 2)" : "SÉLECTION DE RÉALISATIONS TECHNIQUES CLÉS (PARTIE 2)";
    addSectionTitle(body, p2Title, cfg, sectionTitlesSet, cfg.tbSectionSize, tbSecBefore, tbSecAfter);
    (tb.projects_part2 || []).forEach(proj => {
      addProjectCard(body, proj, cfg, contentWidth, isEn, tableSpecs);
    });

    const expDeliverableTitle = isEn
      ? "CROSS-FUNCTIONAL EXPERTISE DELIVERABLE TO YOUR ORGANIZATION"
      : "SYNTHÈSE DE VALEUR AJOUTÉE POUR VOTRE ORGANISATION";
    addSectionTitle(body, expDeliverableTitle, cfg, sectionTitlesSet, cfg.tbSectionSize, tbSecBefore, tbSecAfter);
    addTwoColumnExpertiseBox(body, tb.expertise_left, tb.expertise_right, cfg, contentWidth, tableSpecs);

    const closingNote = isEn
      ? "Complete portfolio, references, source code repositories, and interactive demos available upon request."
      : "Dossier complet, références détaillées, dépôts de code source et démonstrations interactives disponibles sur demande.";
    const closingP = body.appendParagraph(closingNote);
    styleParagraph(closingP, cfg.fontFamily, cfg.tbContactSize - 0.3, false, DOSSIER_PALETTE.subtle, DocumentApp.HorizontalAlignment.CENTER, 6, 0, 1.05);
    closingP.editAsText().setItalic(true);
  }

  // Subtle Running Footer
  try {
    const footer = doc.addFooter();
    const footerText = isEn
      ? `Curriculum Vitæ & Technical Dossier — ${CANDIDATE_PROFILE.fullName} (Management • Architecture • Engineering)`
      : `Curriculum Vitæ & Dossier Technique — ${CANDIDATE_PROFILE.fullName} (Management • Architecture • Ingénierie)`;
    const fp = footer.getNumChildren() > 0 ? footer.getChild(0).asParagraph() : footer.appendParagraph("");
    fp.setText(footerText);
    styleParagraph(fp, cfg.fontFamily, 7.4, false, DOSSIER_PALETTE.subtle, DocumentApp.HorizontalAlignment.CENTER, 2, 0, 1.0);
  } catch (e) {
    console.warn("[DOSSIER RENDERER] Footer skipped: " + e.message);
  }

  doc.saveAndClose();

  // =========================================================================
  // PHASE 2: DOCS V1 API PRECISION STYLING (Per-side borders, underlines, cantSplit)
  // =========================================================================
  applyDocsApiPrecisionStyling(docId, tableSpecs, sectionTitlesSet, cfg);
}

// ============================================================================
// STRUCTURAL BUILDERS (DocumentApp)
// ============================================================================

function addSectionTitle(body, titleUpper, cfg, sectionTitlesSet, fontSizeOverride, spaceBeforeOverride, spaceAfterOverride) {
  const text = titleUpper.toUpperCase();
  sectionTitlesSet[text] = true;
  const p = body.appendParagraph(text);
  const sBefore = (spaceBeforeOverride !== undefined && spaceBeforeOverride !== null) ? spaceBeforeOverride : cfg.sectionBefore;
  const sAfter = (spaceAfterOverride !== undefined && spaceAfterOverride !== null) ? spaceAfterOverride : cfg.sectionAfter;
  styleParagraph(p, cfg.fontFamily, fontSizeOverride || cfg.sectionSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.LEFT, sBefore, sAfter, 1.05);
  try {
    p.setAttributes({ [DocumentApp.Attribute.KEEP_WITH_NEXT]: true });
  } catch (e) {}
  return p;
}

function addCalloutBox(body, markdownText, cfg, contentWidth, specType, tableSpecs, fontSizeOverride, lineSpacingOverride, padVOverride) {
  const table = body.appendTable([[""]]);
  table.setBorderWidth(0);
  table.setColumnWidth(0, contentWidth);
  const cell = table.getCell(0, 0);
  const padV = padVOverride || cfg.cardPadV;
  cell.setBackgroundColor(DOSSIER_PALETTE.calloutBg);
  cell.setPaddingTop(padV);
  cell.setPaddingBottom(padV);
  cell.setPaddingLeft(cfg.cardPadH + 1);
  cell.setPaddingRight(cfg.cardPadH);

  const p = cell.getChild(0).asParagraph();
  populateRichParagraph(p, markdownText || "", cfg.fontFamily, fontSizeOverride || cfg.bodySize, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.JUSTIFY, 0, 0, lineSpacingOverride || cfg.lineSpacing);
  tableSpecs.push({ type: specType });
}

function addThreeColumnPillars(body, pillars, cfg, contentWidth, tableSpecs) {
  const spacerW = 6;
  const colW = (contentWidth - 2 * spacerW) / 3;
  const table = body.appendTable([["", "", "", "", ""]]);
  table.setBorderWidth(0);
  table.setColumnWidth(0, colW);
  table.setColumnWidth(1, spacerW);
  table.setColumnWidth(2, colW);
  table.setColumnWidth(3, spacerW);
  table.setColumnWidth(4, colW);

  [1, 3].forEach(idx => {
    const sp = table.getCell(0, idx);
    sp.setBackgroundColor(DOSSIER_PALETTE.white);
    sp.setPaddingTop(0); sp.setPaddingBottom(0); sp.setPaddingLeft(0); sp.setPaddingRight(0);
    sp.getChild(0).asParagraph().setFontSize(1);
  });

  [0, 1, 2].forEach(pIdx => {
    const cellIdx = pIdx * 2;
    const cell = table.getCell(0, cellIdx);
    const pillar = pillars[pIdx] || { title: "", bullets: [] };
    cell.setBackgroundColor(DOSSIER_PALETTE.cardBg);
    cell.setPaddingTop(cfg.cardPadV);
    cell.setPaddingBottom(cfg.cardPadV);
    cell.setPaddingLeft(cfg.cardPadH - 1.5);
    cell.setPaddingRight(cfg.cardPadH - 1.5);

    const titleP = cell.getChild(0).asParagraph();
    titleP.setText(pillar.title || "");
    styleParagraph(titleP, cfg.fontFamily, cfg.pillarTitleSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.LEFT, 0, 2, 1.05);

    (pillar.bullets || []).forEach(b => {
      const cleanB = String(b || "").trim().replace(/^(?:[-•]\s*|\*\s+)/, "");
      const bp = cell.appendParagraph("");
      populateBulletParagraph(bp, cleanB, cfg.fontFamily, cfg.pillarBodySize, DOSSIER_PALETTE.bodyText, DOSSIER_PALETTE.skyBlue, 0, cfg.bulletAfter, cfg.lineSpacing - 0.02, 8, 8, DocumentApp.HorizontalAlignment.LEFT);
    });
  });

  tableSpecs.push({ type: "pillars_grid" });
}

function addExperienceBlock(body, exp, cfg, contentWidth, isEn, tableSpecs, padBottomOverride) {
  // Borderless 2x2 table:
  //   Row 0: Left = Role — Company (Location) | Right = Dates in Sky Blue
  //   Row 1: Merged full-width cell containing Intro + Bullets + Environment
  // Keeping header + body inside one table eliminates Google Docs' post-table gap between title and intro,
  // while placing the natural inter-table spacing cleanly BETWEEN distinct experiences.
  const dateColW = Math.min(126, Math.round(108 * Math.max(1, cfg.expDateSize / 8.1)));
  const leftColW = contentWidth - dateColW;
  const expTable = body.appendTable([["", ""], ["", ""]]);
  expTable.setBorderWidth(0);
  expTable.setColumnWidth(0, leftColW);
  expTable.setColumnWidth(1, dateColW);

  const leftCell = expTable.getCell(0, 0);
  const rightCell = expTable.getCell(0, 1);
  [leftCell, rightCell].forEach(c => {
    c.setPaddingTop(0);
    c.setPaddingBottom(1.5);
    c.setPaddingLeft(0);
    c.setPaddingRight(0);
  });

  const leftP = leftCell.getChild(0).asParagraph();
  const roleStr = exp.role || "";
  const compStr = exp.company ? ` — ${exp.company}` : "";
  const cleanLoc = exp.location ? exp.location.replace(/\s*\(([^)]+)\)/g, ", $1").trim() : "";
  const locStr = cleanLoc ? ` (${cleanLoc})` : "";
  leftP.setText(roleStr + compStr + locStr);
  styleParagraph(leftP, cfg.fontFamily, cfg.expRoleSize, false, DOSSIER_PALETTE.secondary, DocumentApp.HorizontalAlignment.LEFT, 0, 0, 1.05);
  try {
    const txt = leftP.editAsText();
    if (roleStr.length > 0) {
      txt.setBold(0, roleStr.length - 1, true);
      txt.setForegroundColor(0, roleStr.length - 1, DOSSIER_PALETTE.darkSlate);
    }
    if (exp.company) {
      const compStart = roleStr.length + 3; // after " — "
      const compEnd = compStart + exp.company.length - 1;
      txt.setBold(compStart, compEnd, true);
      txt.setForegroundColor(compStart, compEnd, DOSSIER_PALETTE.secondary);
    }
    if (locStr.length > 0) {
      const locStart = roleStr.length + compStr.length;
      const locEnd = locStart + locStr.length - 1;
      txt.setFontSize(locStart, locEnd, Math.max(6.8, cfg.expRoleSize - 1.0));
      txt.setForegroundColor(locStart, locEnd, DOSSIER_PALETTE.subtle);
    }
  } catch (e) {}

  const rightP = rightCell.getChild(0).asParagraph();
  rightP.setText(exp.dates || "");
  styleParagraph(rightP, cfg.fontFamily, cfg.expDateSize, true, DOSSIER_PALETTE.skyBlue, DocumentApp.HorizontalAlignment.RIGHT, 0, 0, 1.05);

  // Row 1: Body cell (merged across both columns in Phase 2 Docs API pass)
  const bodyCell = expTable.getCell(1, 0);
  const emptyCell = expTable.getCell(1, 1);
  const row1PadBottom = padBottomOverride || 0;
  [bodyCell, emptyCell].forEach(c => {
    c.setPaddingTop(0);
    c.setPaddingBottom(row1PadBottom);
    c.setPaddingLeft(0);
    c.setPaddingRight(0);
  });

  let usedFirstPara = false;
  const nextBodyPara = () => {
    if (!usedFirstPara) {
      usedFirstPara = true;
      return bodyCell.getChild(0).asParagraph();
    }
    return bodyCell.appendParagraph("");
  };

  // Intro line
  if (exp.intro && exp.intro.trim()) {
    const introP = nextBodyPara();
    populateRichParagraph(introP, exp.intro.trim(), cfg.fontFamily, cfg.bodySize, DOSSIER_PALETTE.secondary, DocumentApp.HorizontalAlignment.JUSTIFY, 0, 1.2, cfg.lineSpacing);
  }

  // Achievement bullets
  (exp.bullets || []).forEach(b => {
    const cleanB = String(b || "").trim().replace(/^(?:[-•]\s*|\*\s+)/, "");
    const bp = nextBodyPara();
    populateBulletParagraph(bp, cleanB, cfg.fontFamily, cfg.bodySize, DOSSIER_PALETTE.bodyText, DOSSIER_PALETTE.darkSlate, 0, cfg.bulletAfter, cfg.lineSpacing, 9, 9);
  });

  // Environment bullet
  if (exp.environment && exp.environment.trim()) {
    const envLabel = isEn ? "**Environment:** " : "**Environnement :** ";
    const envP = nextBodyPara();
    populateBulletParagraph(envP, envLabel + exp.environment.trim(), cfg.fontFamily, cfg.bodySize - 0.1, DOSSIER_PALETTE.secondary, DOSSIER_PALETTE.darkSlate, 0, 0, cfg.lineSpacing, 9, 9);
  }

  tableSpecs.push({ type: "exp_block", padBottom: row1PadBottom });
}

function addTwoColumnEducation(body, eduLeft, eduRight, cfg, contentWidth, tableSpecs) {
  const spacerW = 10;
  const colW = (contentWidth - spacerW) / 2;
  const table = body.appendTable([["", "", ""]]);
  table.setBorderWidth(0);
  table.setColumnWidth(0, colW);
  table.setColumnWidth(1, spacerW);
  table.setColumnWidth(2, colW);

  const sp = table.getCell(0, 1);
  sp.setBackgroundColor(DOSSIER_PALETTE.white);
  sp.setPaddingTop(0); sp.setPaddingBottom(0); sp.setPaddingLeft(0); sp.setPaddingRight(0);
  sp.getChild(0).asParagraph().setFontSize(1);

  [
    { cell: table.getCell(0, 0), data: eduLeft },
    { cell: table.getCell(0, 2), data: eduRight }
  ].forEach(({ cell, data }) => {
    const block = data || { title: "", items: [] };
    cell.setBackgroundColor(DOSSIER_PALETTE.cardBg);
    cell.setPaddingTop(cfg.cardPadV + 0.5);
    cell.setPaddingBottom(cfg.cardPadV + 0.5);
    cell.setPaddingLeft(cfg.cardPadH);
    cell.setPaddingRight(cfg.cardPadH);

    const titleP = cell.getChild(0).asParagraph();
    titleP.setText(block.title || "");
    styleParagraph(titleP, cfg.fontFamily, cfg.pillarTitleSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.LEFT, 0, 2.5, 1.05);

    (block.items || []).forEach(item => {
      const degP = cell.appendParagraph("");
      const isLangLine = /langue|language/i.test(item.degree || "");
      if (isLangLine) {
        populateBulletParagraph(degP, `**${item.degree}**: ${item.detail || ""}`, cfg.fontFamily, cfg.eduDetailSize + 0.2, DOSSIER_PALETTE.bodyText, DOSSIER_PALETTE.darkSlate, 1, 0.5, cfg.lineSpacing, 8, 8, DocumentApp.HorizontalAlignment.LEFT);
      } else {
        populateBulletParagraph(degP, `**${item.degree || ""}**`, cfg.fontFamily, cfg.pillarBodySize + 0.2, DOSSIER_PALETTE.darkSlate, DOSSIER_PALETTE.darkSlate, 0.5, 0, 1.05, 8, 8, DocumentApp.HorizontalAlignment.LEFT);
        if (item.detail) {
          const detP = cell.appendParagraph("");
          populateRichParagraph(detP, item.detail, cfg.fontFamily, cfg.eduDetailSize, DOSSIER_PALETTE.muted, DocumentApp.HorizontalAlignment.LEFT, 0, 1.5, 1.05);
          detP.setIndentStart(9);
        }
      }
    });
  });

  tableSpecs.push({ type: "edu_grid" });
}

function addProjectCard(body, proj, cfg, contentWidth, isEn, tableSpecs) {
  const table = body.appendTable([[""]]);
  table.setBorderWidth(0);
  table.setColumnWidth(0, contentWidth);

  const cell = table.getCell(0, 0);
  cell.setBackgroundColor(DOSSIER_PALETTE.cardBg);
  cell.setPaddingTop(cfg.tbCardPadV);
  cell.setPaddingBottom(cfg.tbCardPadV);
  cell.setPaddingLeft(cfg.cardPadH + 2);
  cell.setPaddingRight(cfg.cardPadH + 1);

  // Title
  const titleP = cell.getChild(0).asParagraph();
  titleP.setText(proj.title || "");
  styleParagraph(titleP, cfg.fontFamily, cfg.cardTitleSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.LEFT, 0, 1.2, 1.05);

  // Stack line
  const stackArr = Array.isArray(proj.stack) ? proj.stack : (typeof proj.stack === "string" ? proj.stack.split(/[•,]/).map(s => s.trim()).filter(Boolean) : []);
  if (stackArr.length > 0) {
    const stackLabel = isEn ? "Stack: " : "Stack : ";
    const stackP = cell.appendParagraph(stackLabel + stackArr.join(" • "));
    styleParagraph(stackP, cfg.fontFamily, cfg.cardStackSize, true, DOSSIER_PALETTE.deepBlue, DocumentApp.HorizontalAlignment.LEFT, 0, 2.0, 1.05);
  }

  // Summary
  if (proj.summary && proj.summary.trim()) {
    const sumP = cell.appendParagraph("");
    populateRichParagraph(sumP, proj.summary.trim(), cfg.fontFamily, cfg.cardBodySize, DOSSIER_PALETTE.secondary, DocumentApp.HorizontalAlignment.JUSTIFY, 0, 2.2, cfg.tbLineSpacing);
  }

  // Bullets
  (proj.bullets || []).forEach(b => {
    const cleanB = String(b || "").trim().replace(/^(?:[-•]\s*|\*\s+)/, "");
    const bp = cell.appendParagraph("");
    populateBulletParagraph(bp, cleanB, cfg.fontFamily, cfg.cardBodySize - 0.1, DOSSIER_PALETTE.bodyText, DOSSIER_PALETTE.skyBlue, 0, cfg.tbBulletAfter, cfg.tbLineSpacing, 9, 9);
  });

  tableSpecs.push({ type: "project_card" });

  // Spacer paragraph between cards
  const gap = body.appendParagraph("");
  styleParagraph(gap, cfg.fontFamily, cfg.tbCardGapSize, false, DOSSIER_PALETTE.white, DocumentApp.HorizontalAlignment.LEFT, 0, 0, 1.0);
}

function addTwoColumnExpertiseBox(body, expLeft, expRight, cfg, contentWidth, tableSpecs) {
  const colW = contentWidth / 2;
  const table = body.appendTable([["", ""]]);
  table.setBorderWidth(0);
  table.setColumnWidth(0, colW);
  table.setColumnWidth(1, colW);

  [
    { cell: table.getCell(0, 0), data: expLeft },
    { cell: table.getCell(0, 1), data: expRight }
  ].forEach(({ cell, data }) => {
    const block = data || { title: "", bullets: [] };
    cell.setBackgroundColor(DOSSIER_PALETTE.cardBg);
    cell.setPaddingTop(cfg.tbCardPadV + 1);
    cell.setPaddingBottom(cfg.tbCardPadV + 1);
    cell.setPaddingLeft(cfg.cardPadH + 1);
    cell.setPaddingRight(cfg.cardPadH + 1);

    const titleP = cell.getChild(0).asParagraph();
    titleP.setText(block.title || "");
    styleParagraph(titleP, cfg.fontFamily, cfg.tbExpertiseTitleSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.LEFT, 0, 2.5, 1.05);

    (block.bullets || []).forEach(b => {
      const cleanB = String(b || "").trim().replace(/^(?:[-•]\s*|\*\s+)/, "");
      const bp = cell.appendParagraph("");
      populateBulletParagraph(bp, cleanB, cfg.fontFamily, cfg.tbExpertiseBodySize, DOSSIER_PALETTE.bodyText, DOSSIER_PALETTE.darkSlate, 0, cfg.tbBulletAfter, cfg.tbLineSpacing, 9, 9, DocumentApp.HorizontalAlignment.LEFT);
    });
  });

  tableSpecs.push({ type: "expertise_box" });
}

// ============================================================================
// RICH TEXT & INLINE MARKDOWN PARSER (**bold**, *italic*, [text](url), urls, emails)
// ============================================================================

function styleParagraph(p, fontFamily, fontSize, isBold, color, alignment, spaceBefore, spaceAfter, lineSpacing) {
  const attrs = {};
  attrs[DocumentApp.Attribute.FONT_FAMILY] = fontFamily;
  attrs[DocumentApp.Attribute.FONT_SIZE] = fontSize;
  attrs[DocumentApp.Attribute.BOLD] = !!isBold;
  attrs[DocumentApp.Attribute.FOREGROUND_COLOR] = color;
  attrs[DocumentApp.Attribute.SPACING_BEFORE] = spaceBefore;
  attrs[DocumentApp.Attribute.SPACING_AFTER] = spaceAfter;
  attrs[DocumentApp.Attribute.LINE_SPACING] = lineSpacing;
  p.setAttributes(attrs);
  p.setAlignment(alignment);
  const txt = p.editAsText();
  if (p.getText().length > 0) {
    txt.setFontFamily(fontFamily);
    txt.setFontSize(fontSize);
    txt.setBold(!!isBold);
    txt.setForegroundColor(color);
  }
}

function appendRichParagraph(container, text, fontFamily, fontSize, color, alignment, spaceBefore, spaceAfter, lineSpacing) {
  const p = container.appendParagraph("");
  populateRichParagraph(p, text, fontFamily, fontSize, color, alignment, spaceBefore, spaceAfter, lineSpacing);
  return p;
}

function populateBulletParagraph(p, markdownText, fontFamily, fontSize, textColor, bulletColor, spaceBefore, spaceAfter, lineSpacing, indentStart = 8, hanging = 8, alignment = DocumentApp.HorizontalAlignment.JUSTIFY) {
  populateRichParagraph(p, "• " + (markdownText || ""), fontFamily, fontSize, textColor, alignment, spaceBefore, spaceAfter, lineSpacing);
  p.setIndentStart(indentStart);
  p.setIndentFirstLine(Math.max(0, indentStart - hanging));
  try {
    const txt = p.editAsText();
    if (p.getText().length > 0) {
      txt.setForegroundColor(0, 0, bulletColor);
      txt.setBold(0, 0, true);
    }
  } catch (e) {}
}

/**
 * Parses **bold**, *italic*, [text](url), plain URLs, and emails cleanly into a Paragraph.
 * Zero raw markdown characters left behind!
 */
function populateRichParagraph(p, rawMarkdown, fontFamily, fontSize, baseColor, alignment, spaceBefore, spaceAfter, lineSpacing) {
  const cleanRaw = (rawMarkdown || "").replace(/^>\s*/, "").trim();
  p.setText(cleanRaw || " ");
  styleParagraph(p, fontFamily, fontSize, false, baseColor, alignment, spaceBefore, spaceAfter, lineSpacing);
  if (!cleanRaw) return;

  const txt = p.editAsText();

  // 1. Markdown links: [label](url)
  let current = p.getText();
  const mdLinkRe = /\[([^\]]+)\]\(([^)]+)\)/;
  let m;
  while ((m = mdLinkRe.exec(current)) !== null) {
    const start = m.index;
    const label = m[1];
    const url = m[2];
    txt.deleteText(start, start + m[0].length - 1);
    txt.insertText(start, label);
    const end = start + label.length - 1;
    txt.setLinkUrl(start, end, url);
    txt.setForegroundColor(start, end, DOSSIER_PALETTE.skyBlue);
    txt.setUnderline(start, end, false);
    txt.setFontSize(start, end, fontSize);
    txt.setFontFamily(start, end, fontFamily);
    current = p.getText();
  }

  // 2. Bold: **text**
  current = p.getText();
  const boldRe = /\*\*([^*]+)\*\*/;
  while ((m = boldRe.exec(current)) !== null) {
    const start = m.index;
    const inner = m[1];
    txt.deleteText(start, start + m[0].length - 1);
    txt.insertText(start, inner);
    const end = start + inner.length - 1;
    txt.setBold(start, end, true);
    txt.setForegroundColor(start, end, DOSSIER_PALETTE.darkSlate);
    txt.setFontSize(start, end, fontSize);
    txt.setFontFamily(start, end, fontFamily);
    current = p.getText();
  }

  // 3. Italic: *text* (only matched when not part of **)
  current = p.getText();
  const italicRe = /\*([^*\n]+)\*/;
  while ((m = italicRe.exec(current)) !== null) {
    const start = m.index;
    const inner = m[1];
    txt.deleteText(start, start + m[0].length - 1);
    txt.insertText(start, inner);
    const end = start + inner.length - 1;
    txt.setItalic(start, end, true);
    txt.setFontSize(start, end, fontSize);
    txt.setFontFamily(start, end, fontFamily);
    current = p.getText();
  }

  // 4. Plain URLs (https://..., github.com/..., linkedin.com/..., huggingface.co/..., openprimer.app)
  current = p.getText();
  const urlRe = /(?:https?:\/\/[^\s,;)|]+|(?:github\.com|linkedin\.com\/in|huggingface\.co\/spaces)\/[^\s,;)|]+|\bopenprimer\.app\b)/gi;
  while ((m = urlRe.exec(current)) !== null) {
    const full = m[0].replace(/\.$/, "");
    const start = m.index;
    const end = start + full.length - 1;
    const href = /^https?:\/\//i.test(full) ? full : ("https://" + full);
    try {
      txt.setLinkUrl(start, end, href);
      txt.setForegroundColor(start, end, DOSSIER_PALETTE.skyBlue);
      txt.setUnderline(start, end, false);
    } catch (e) {}
  }

  // 5. Plain Emails
  current = p.getText();
  const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  while ((m = emailRe.exec(current)) !== null) {
    const start = m.index;
    const end = start + m[0].length - 1;
    try {
      txt.setLinkUrl(start, end, "mailto:" + m[0]);
      txt.setForegroundColor(start, end, DOSSIER_PALETTE.skyBlue);
      txt.setUnderline(start, end, false);
    } catch (e) {}
  }
}

// ============================================================================
// DOCS V1 API PRECISION STYLING (Per-side borders, underlines, preventOverflow)
// ============================================================================

function hexToRgbColor(hex) {
  const clean = (hex || "#000000").replace("#", "");
  return {
    color: {
      rgbColor: {
        red: parseInt(clean.substring(0, 2), 16) / 255,
        green: parseInt(clean.substring(2, 4), 16) / 255,
        blue: parseInt(clean.substring(4, 6), 16) / 255
      }
    }
  };
}

function makeBorder(hex, widthPt) {
  if (!widthPt || widthPt <= 0) {
    return {
      color: hexToRgbColor("#ffffff"),
      width: { magnitude: 0, unit: "PT" },
      dashStyle: "SOLID"
    };
  }
  return {
    color: hexToRgbColor(hex),
    width: { magnitude: widthPt, unit: "PT" },
    dashStyle: "SOLID"
  };
}

function applyDocsApiPrecisionStyling(docId, tableSpecs, sectionTitlesSet, cfg) {
  if (typeof Docs === "undefined" || !Docs.Documents) {
    console.warn("[DOSSIER RENDERER] Docs Advanced Service not available; skipping precision border pass.");
    return;
  }

  try {
    const docData = Docs.Documents.get(docId);
    const content = (docData && docData.body && docData.body.content) ? docData.body.content : [];
    const requests = [];
    const mergeRequests = []; // Executed in reverse document order after styling so indices never shift
    let tableIdx = 0;

    content.forEach(el => {
      // 1. Section Heading bottom blue rule + keepWithNext
      if (el.paragraph && el.paragraph.elements) {
        const paraText = el.paragraph.elements
          .map(e => (e.textRun && e.textRun.content) ? e.textRun.content : "")
          .join("")
          .trim();

        if (paraText && sectionTitlesSet[paraText]) {
          requests.push({
            updateParagraphStyle: {
              range: { startIndex: el.startIndex, endIndex: el.endIndex },
              paragraphStyle: {
                keepWithNext: true,
                borderBottom: {
                  color: hexToRgbColor(DOSSIER_PALETTE.skyBlue),
                  width: { magnitude: 1.15, unit: "PT" },
                  padding: { magnitude: 2, unit: "PT" },
                  dashStyle: "SOLID"
                }
              },
              fields: "keepWithNext,borderBottom"
            }
          });
        }
      }

      // 2. Table per-side borders & preventOverflow
      if (el.table) {
        const spec = tableSpecs[tableIdx] || null;
        tableIdx++;
        if (!spec) return;

        const tStart = el.startIndex;
        const noBorder = makeBorder("#ffffff", 0);

        if (spec.type === "summary_callout") {
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: 1 },
              tableCellStyle: {
                backgroundColor: hexToRgbColor(DOSSIER_PALETTE.calloutBg),
                borderLeft: makeBorder(DOSSIER_PALETTE.skyBlue, 3.0),
                borderTop: noBorder,
                borderRight: noBorder,
                borderBottom: noBorder
              },
              fields: "backgroundColor,borderLeft,borderTop,borderRight,borderBottom"
            }
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
        } else if (spec.type === "scope_callout") {
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: 1 },
              tableCellStyle: {
                backgroundColor: hexToRgbColor(DOSSIER_PALETTE.calloutBg),
                borderLeft: makeBorder(DOSSIER_PALETTE.darkSlate, 3.0),
                borderTop: noBorder,
                borderRight: noBorder,
                borderBottom: noBorder
              },
              fields: "backgroundColor,borderLeft,borderTop,borderRight,borderBottom"
            }
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
        } else if (spec.type === "pillars_grid") {
          const cardBorder = makeBorder(DOSSIER_PALETTE.cardBorder, 0.5);
          [0, 2, 4].forEach(col => {
            requests.push({
              updateTableCellStyle: {
                tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: col }, rowSpan: 1, columnSpan: 1 },
                tableCellStyle: {
                  backgroundColor: hexToRgbColor(DOSSIER_PALETTE.cardBg),
                  borderLeft: cardBorder,
                  borderTop: cardBorder,
                  borderRight: cardBorder,
                  borderBottom: cardBorder
                },
                fields: "backgroundColor,borderLeft,borderTop,borderRight,borderBottom"
              }
            });
          });
          [1, 3].forEach(col => {
            requests.push({
              updateTableCellStyle: {
                tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: col }, rowSpan: 1, columnSpan: 1 },
                tableCellStyle: {
                  backgroundColor: hexToRgbColor(DOSSIER_PALETTE.white),
                  borderTop: noBorder,
                  borderBottom: noBorder
                },
                fields: "backgroundColor,borderTop,borderBottom"
              }
            });
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
        } else if (spec.type === "exp_block") {
          // Row 0: Header (Role — Company | Dates) with zero top/side padding and crisp 1.5pt bottom padding
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: 2 },
              tableCellStyle: {
                borderLeft: noBorder,
                borderTop: noBorder,
                borderRight: noBorder,
                borderBottom: noBorder,
                paddingTop: { magnitude: 0, unit: "PT" },
                paddingBottom: { magnitude: 1.5, unit: "PT" },
                paddingLeft: { magnitude: 0, unit: "PT" },
                paddingRight: { magnitude: 0, unit: "PT" }
              },
              fields: "borderLeft,borderTop,borderRight,borderBottom,paddingTop,paddingBottom,paddingLeft,paddingRight"
            }
          });
          // Row 1: Body (Intro + Bullets + Environment) with zero top/side padding and adaptive bottom padding
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 1, columnIndex: 0 }, rowSpan: 1, columnSpan: 2 },
              tableCellStyle: {
                borderLeft: noBorder,
                borderTop: noBorder,
                borderRight: noBorder,
                borderBottom: noBorder,
                paddingTop: { magnitude: 0, unit: "PT" },
                paddingBottom: { magnitude: spec.padBottom || 0, unit: "PT" },
                paddingLeft: { magnitude: 0, unit: "PT" },
                paddingRight: { magnitude: 0, unit: "PT" }
              },
              fields: "borderLeft,borderTop,borderRight,borderBottom,paddingTop,paddingBottom,paddingLeft,paddingRight"
            }
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
          // Queue Row 1 merge (applied in reverse order after all style updates)
          mergeRequests.push({
            mergeTableCells: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 1, columnIndex: 0 }, rowSpan: 1, columnSpan: 2 }
            }
          });
        } else if (spec.type === "edu_grid") {
          const cardBorder = makeBorder(DOSSIER_PALETTE.cardBorder, 0.5);
          [0, 2].forEach(col => {
            requests.push({
              updateTableCellStyle: {
                tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: col }, rowSpan: 1, columnSpan: 1 },
                tableCellStyle: {
                  backgroundColor: hexToRgbColor(DOSSIER_PALETTE.cardBg),
                  borderLeft: cardBorder,
                  borderTop: cardBorder,
                  borderRight: cardBorder,
                  borderBottom: cardBorder
                },
                fields: "backgroundColor,borderLeft,borderTop,borderRight,borderBottom"
              }
            });
          });
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 1 }, rowSpan: 1, columnSpan: 1 },
              tableCellStyle: {
                backgroundColor: hexToRgbColor(DOSSIER_PALETTE.white),
                borderTop: noBorder,
                borderBottom: noBorder
              },
              fields: "backgroundColor,borderTop,borderBottom"
            }
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
        } else if (spec.type === "project_card") {
          const subtleBorder = makeBorder(DOSSIER_PALETTE.lightBorder, 0.5);
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: 1 },
              tableCellStyle: {
                backgroundColor: hexToRgbColor(DOSSIER_PALETTE.cardBg),
                borderLeft: makeBorder(DOSSIER_PALETTE.skyBlue, 3.0),
                borderTop: subtleBorder,
                borderRight: subtleBorder,
                borderBottom: subtleBorder
              },
              fields: "backgroundColor,borderLeft,borderTop,borderRight,borderBottom"
            }
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
        } else if (spec.type === "expertise_box") {
          const blueBorder = makeBorder(DOSSIER_PALETTE.skyBlue, 0.8);
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: 1 },
              tableCellStyle: {
                backgroundColor: hexToRgbColor(DOSSIER_PALETTE.cardBg),
                borderLeft: blueBorder,
                borderTop: blueBorder,
                borderBottom: blueBorder,
                borderRight: noBorder
              },
              fields: "backgroundColor,borderLeft,borderTop,borderBottom,borderRight"
            }
          });
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 0, columnIndex: 1 }, rowSpan: 1, columnSpan: 1 },
              tableCellStyle: {
                backgroundColor: hexToRgbColor(DOSSIER_PALETTE.cardBg),
                borderLeft: noBorder,
                borderTop: blueBorder,
                borderBottom: blueBorder,
                borderRight: blueBorder
              },
              fields: "backgroundColor,borderLeft,borderTop,borderBottom,borderRight"
            }
          });
          requests.push({
            updateTableRowStyle: {
              tableStartLocation: { index: tStart },
              rowIndices: [0],
              tableRowStyle: { preventOverflow: true },
              fields: "preventOverflow"
            }
          });
        }
      }
    });

    const allRequests = requests.concat(mergeRequests.reverse());
    if (allRequests.length > 0) {
      Docs.Documents.batchUpdate({ requests: allRequests }, docId);
      console.log(`[DOSSIER RENDERER] Applied ${allRequests.length} Docs API precision style requests (${mergeRequests.length} merges).`);
    }
  } catch (e) {
    console.warn(`[DOSSIER RENDERER] Docs API precision styling failed (DocumentApp fallback active): ${e.message}`);
  }
}
