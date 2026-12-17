/**
 * HelloApply: Cloud Edition - Executive Dossier Renderer (Typst-Grade Google Docs + PDF Engine)
 * VERSION: 7.0.0
 *
 * Renders a structured 4-page Executive Dossier (2-page CV + 2-page Technical Background Brief)
 * matching the visual hierarchy, typography, multi-column cards, callout boxes, and density of
 * the reference Typst templates (CV_Manager_Architect_Developer_EN.typ / FR.typ).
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

/**
 * Generates an editable Google Doc and calibrated 4-page PDF from a structured executive dossier object.
 * Automatically calibrates typography (standard -> compact -> ultraCompact) to hit the exact page budget.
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
  const profilesToTry = ["standard", "compact", "ultraCompact"];
  let finalPageCount = targetPages;

  for (let i = 0; i < profilesToTry.length; i++) {
    const profileName = profilesToTry[i];
    const cfg = DOSSIER_LAYOUT_PROFILES[profileName];

    renderExecutiveDossierToDoc(docId, dossier, cfg, includeTechnicalNote);

    let measuredPages = targetPages;
    try {
      const tempBlob = copy.getAs(MimeType.PDF);
      const tempFile = outputFolder.createFile(tempBlob.setName(finalName + "_measure.pdf"));
      measuredPages = getPdfPageCount(tempFile.getId());
      tempFile.setTrashed(true);
    } catch (e) {
      console.warn(`[DOSSIER RENDERER] Could not measure PDF page count (${profileName}): ${e.message}`);
    }

    finalPageCount = measuredPages;
    console.log(`[DOSSIER RENDERER] Profile "${profileName}" -> ${measuredPages} page(s) (target: ${targetPages}).`);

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
    addExperienceBlock(body, exp, cfg, contentWidth, isEn, tableSpecs);
  });

  // =========================================================================
  // PAGE 2: PROFESSIONAL EXPERIENCE (2/2) & 2-COLUMN EDUCATION CARDS
  // =========================================================================
  body.appendPageBreak();

  const exp2Title = isEn ? "PROFESSIONAL EXPERIENCE (2/2 - CONTINUED)" : "EXPÉRIENCES PROFESSIONNELLES (2/2 - SUITE)";
  addSectionTitle(body, exp2Title, cfg, sectionTitlesSet);
  (dossier.experiences_page2 || []).forEach(exp => {
    addExperienceBlock(body, exp, cfg, contentWidth, isEn, tableSpecs);
  });

  const eduTitle = isEn ? "EDUCATION & CREDENTIALS" : "FORMATION ACADÉMIQUE & DIPLÔMES";
  addSectionTitle(body, eduTitle, cfg, sectionTitlesSet);
  addTwoColumnEducation(body, dossier.education_left, dossier.education_right, cfg, contentWidth, tableSpecs);

  // =========================================================================
  // PAGES 3 & 4: TECHNICAL BACKGROUND BRIEF & PROJECT PORTFOLIO
  // =========================================================================
  if (includeTechnicalNote && dossier.technical_brief) {
    const tb = dossier.technical_brief;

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
    addSectionTitle(body, p1Title, cfg, sectionTitlesSet, cfg.tbSectionSize);
    (tb.projects_part1 || []).forEach(proj => {
      addProjectCard(body, proj, cfg, contentWidth, isEn, tableSpecs);
    });

    // --- PAGE 4: PROJECTS 5 TO 8 + CROSS-FUNCTIONAL EXPERTISE ---
    body.appendPageBreak();

    const p2Title = isEn ? "SELECTED LANDMARK ENGINEERING PROJECTS (PART 2)" : "SÉLECTION DE RÉALISATIONS TECHNIQUES CLÉS (PARTIE 2)";
    addSectionTitle(body, p2Title, cfg, sectionTitlesSet, cfg.tbSectionSize);
    (tb.projects_part2 || []).forEach(proj => {
      addProjectCard(body, proj, cfg, contentWidth, isEn, tableSpecs);
    });

    const expDeliverableTitle = isEn
      ? "CROSS-FUNCTIONAL EXPERTISE DELIVERABLE TO YOUR ORGANIZATION"
      : "SYNTHÈSE DE VALEUR AJOUTÉE POUR VOTRE ORGANISATION";
    addSectionTitle(body, expDeliverableTitle, cfg, sectionTitlesSet, cfg.tbSectionSize);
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

function addSectionTitle(body, titleUpper, cfg, sectionTitlesSet, fontSizeOverride) {
  const text = titleUpper.toUpperCase();
  sectionTitlesSet[text] = true;
  const p = body.appendParagraph(text);
  styleParagraph(p, cfg.fontFamily, fontSizeOverride || cfg.sectionSize, true, DOSSIER_PALETTE.darkSlate, DocumentApp.HorizontalAlignment.LEFT, cfg.sectionBefore, cfg.sectionAfter, 1.05);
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

function addExperienceBlock(body, exp, cfg, contentWidth, isEn, tableSpecs) {
  // Borderless 2x2 table:
  //   Row 0: Left = Role — Company (Location) | Right = Dates in Sky Blue
  //   Row 1: Merged full-width cell containing Intro + Bullets + Environment
  // Keeping header + body inside one table eliminates Google Docs' post-table gap between title and intro,
  // while placing the natural inter-table spacing cleanly BETWEEN distinct experiences.
  const dateColW = 108;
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
  [bodyCell, emptyCell].forEach(c => {
    c.setPaddingTop(0);
    c.setPaddingBottom(0);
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

  tableSpecs.push({ type: "exp_block" });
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
          // Row 1: Body (Intro + Bullets + Environment) with zero padding and no borders
          requests.push({
            updateTableCellStyle: {
              tableRange: { tableCellLocation: { tableStartLocation: { index: tStart }, rowIndex: 1, columnIndex: 0 }, rowSpan: 1, columnSpan: 2 },
              tableCellStyle: {
                borderLeft: noBorder,
                borderTop: noBorder,
                borderRight: noBorder,
                borderBottom: noBorder,
                paddingTop: { magnitude: 0, unit: "PT" },
                paddingBottom: { magnitude: 0, unit: "PT" },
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
