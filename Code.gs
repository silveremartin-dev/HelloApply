/**
 * HelloApply: Cloud Edition
 * VERSION: 6.4.0 (Decoupled Modular Architecture Edition)
 * LAST UPDATED: 24/09/2026 15:15
 * 
 * New in v6.4.0:
 * - Decoupled Candidate Profile: Fully extracted all personal candidate information, portfolio notes, tone references, and geographic preferences into a dedicated 'Profile.gs' configuration file.
 * - Universal Codebase: 'Code.gs' now acts strictly as an agnostic orchestration and rendering engine.
 * 
 * New in v6.3.1:
 * - Optional Technical Note: Added 'includeTechnicalNote: true/false' in CANDIDATE_PROFILE, enabling anyone to toggle the technical note on or off.
 * 
 * New in v6.3.0:
 * - Systematic Technical Realization Note: Automatically appends the Technical Realization Note ("Note de réalisation technique" in French / "Technical Background Brief" in English) on distinct pages directly following the CV.
 * - Multi-Page PageBreak Support: Added native markdown page break support ('---pagebreak---' / '[PAGE_BREAK]') in DocumentApp renderer.
 * - Full URL Auto-Linking: Enhanced link formatting engine to convert all standard HTTPS links (OpenPrimer, Episteme, HuggingFace, etc.) into clickable, styled links.
 */

// --- RUNTIME & WORKSPACE CONFIGURATION ---
// Note: Candidate identity, templates, geographic mobility, and portfolio notes are defined in Profile.gs
const TEST_MODE = false; // Set to true to run infinite tests on the latest emails

const ROOT_FOLDER_NAME = "Candidature Express";
const INPUT_FOLDER_NAME = "input";
const OUTPUT_FOLDER_NAME = "output";

const TRACKING_SHEET_NAME = 'Suivi_Candidatures';
const TRACKING_TAB_NAME = 'Suivi candidatures';
const MANUAL_JOBS_SHEET_NAME = 'Offres Manuelles';
const MIN_MATCH_SCORE = 75;
const MAX_GENERATIONS_PER_RUN = 3; // Prevent timeout & API exhaustion by processing at most 3 jobs in a single run
const GEMINI_FAST_MODEL = "gemini-3.1-flash-lite"; // Fast screening, metadata extraction, Letter & Memo
const GEMINI_DOSSIER_MODEL = "gemini-2.5-flash";    // High-density 4-page Executive CV + Technical Brief (falls back to GEMINI_FAST_MODEL)

/**
 * Main Entry Point
 * TEST_MODE: processes at most 1 LinkedIn job + 1 HelloWork job, then stops.
 */
function main() {
  const startTime = new Date().getTime();
  const MAX_EXECUTION_TIME_MS = 260000; // 4.3 minutes, extremely safe threshold to avoid the Google 6 min timeout

  const props = PropertiesService.getScriptProperties();
  const lastRunStr = props.getProperty('LAST_RUN_TIMESTAMP');
  const lastRun = TEST_MODE ? new Date(Date.now() - 48 * 60 * 60 * 1000) : (lastRunStr ? new Date(lastRunStr) : new Date(Date.now() - 12 * 60 * 60 * 1000));

  console.log(`[START] Scanning since ${lastRun.toLocaleString()}...`);
  if (TEST_MODE) console.warn('⚠️ [MODE TEST] Limité à 1 offre LinkedIn + 1 offre HelloWork maximum.');

  let threads = [];
  const queries = [
    'subject:"nouvelles offres" "HelloWork"',
    'subject:"alerte" "LinkedIn"',
    'from:jobalerts-noreply@linkedin.com',
    'from:jobs-listings@linkedin.com',
    'from:jobs-noreply@linkedin.com',
    'from:notification@emails.hellowork.com',
    'from:offres@emails.hellowork.com',
    'from:alerte@emails.hellowork.com',
    'from:nepasrepondre@hellowork.com',
    'subject:HelloWork',
    'subject:LinkedIn'
  ];
  
  queries.forEach(q => {
    const result = GmailApp.search(q, 0, TEST_MODE ? 5 : 10);
    console.log(`  - Query "${q}" found ${result.length} threads.`);
    threads = threads.concat(result);
  });
  
  threads = threads.filter((t, index, self) => index === self.findIndex((th) => t.getId() === th.getId()));
  console.log(`[SEARCH] Total unique threads found: ${threads.length}`);

  const root = getOrCreateFolder(ROOT_FOLDER_NAME);
  const inputFolder = getOrCreateFolderIn(root, INPUT_FOLDER_NAME);
  const outputFolder = getOrCreateFolderIn(root, OUTPUT_FOLDER_NAME);
  
  const masterCV = readAnyFileIn(inputFolder, CANDIDATE_PROFILE.masterCvName);
  const cvTemplateText = readAnyFileIn(inputFolder, CANDIDATE_PROFILE.templateCvName);
  const letterTemplateText = readAnyFileIn(inputFolder, CANDIDATE_PROFILE.templateLetterName);

  if (!masterCV) {
    console.error("[ERROR] Master CV not found. Aborting.");
    return;
  }

  // Check and process any pending manual URLs in 'Offres Manuelles' tab
  try {
    processManualJobsFromSheet();
  } catch (manualErr) {
    console.warn(`[MANUAL] Note lors de la vérification des offres manuelles : ${manualErr.message}`);
  }

  // Production & Test mode quotas
  let testLinkedInCount = 0;
  let testHelloWorkCount = 0;
  const TEST_MATCH_THRESHOLD = 95;
  
  let generationCount = 0;
  let exitRequested = false;
  let skippedCount = 0;

  for (const thread of threads) {
    if (exitRequested) break;
    if (TEST_MODE && testLinkedInCount >= 1 && testHelloWorkCount >= 1) break;
    
    // Safety check: close to Google execution limit (6 min)
    if (new Date().getTime() - startTime > MAX_EXECUTION_TIME_MS) {
      console.log(`[TIMEOUT] Proche de la limite Apps Script (6 min). Arrêt gracieux, la suite au prochain passage.`);
      exitRequested = true;
      break;
    }

    if (!TEST_MODE && thread.getLastMessageDate() <= lastRun && !thread.isUnread()) {
      skippedCount++;
      continue;
    }

    const messages = thread.getMessages();
    for (const message of messages) {
      if (exitRequested) break;
      if (TEST_MODE && testLinkedInCount >= 1 && testHelloWorkCount >= 1) break;
      if (new Date().getTime() - startTime > MAX_EXECUTION_TIME_MS) {
        console.log(`[TIMEOUT] Proche de la limite Apps Script (6 min). Arrêt gracieux.`);
        exitRequested = true;
        break;
      }
      
      if (!TEST_MODE && message.getDate() <= lastRun && !message.isUnread()) continue;

      const subject = message.getSubject();
      const body = message.getPlainBody();
      const jobUrls = extractJobUrls(body);
      
      console.log(`[MAIL] Analysing email: "${subject}"`);

      for (let rawUrl of jobUrls) {
        if (exitRequested) break;
        if (TEST_MODE && testLinkedInCount >= 1 && testHelloWorkCount >= 1) break;
        if (new Date().getTime() - startTime > MAX_EXECUTION_TIME_MS) {
          console.log(`[TIMEOUT] Proche de la limite Apps Script (6 min). Arrêt gracieux.`);
          exitRequested = true;
          break;
        }

        let decodedUrl = decodeHelloworkTrackingUrl(rawUrl);
        let url = cleanUrl(decodedUrl);
        const isLinkedIn = url.includes('linkedin.com');
        const isHelloWork = url.includes('hellowork.com');

        // TEST_MODE: skip if we already have 1 LinkedIn + 1 HelloWork
        if (TEST_MODE) {
          if (isLinkedIn && testLinkedInCount >= 1) continue;
          if (isHelloWork && testHelloWorkCount >= 1) continue;
        }
        
        // Resolve click-tracking redirections for HelloWork to get the clean final page link
        if (url.includes('emails.hellowork.com/clic') || url.includes('hellowork.com/redirect')) {
          console.log(`[RESOLVING] Resolving redirect for: ${url}`);
          const resolved = resolveRedirects(url);
          if (!resolved || resolved === url || !resolved.includes('/emplois/')) {
            console.warn(`[SKIP] Could not resolve tracking URL to a valid job page: ${url}`);
            continue; // Skip unresolvable tracking URLs
          }
          url = cleanUrl(resolved);
          console.log(`[RESOLVED] Final URL: ${url}`);
        }
        
        // Strict Post-Resolution Validator: Ensure the final URL is indeed a deep job detail page
        const isRealLinkedInJob = url.includes('linkedin.com/jobs/view/') || url.includes('linkedin.com/view/');
        const isRealHelloWorkJob = url.includes('hellowork.com/') && (url.includes('/emplois/') || url.includes('/offre-'));
        
        if (!isRealLinkedInJob && !isRealHelloWorkJob) {
          console.warn(`[SKIP] Final URL is not a valid job detail page: ${url}`);
          continue;
        }
        
        const jobId = getJobId(url);
        
        // 1st guard: fast ScriptProperties cache (survives between runs, avoids sheet scan)
        if (isJobProcessed(jobId)) {
          console.log(`[SKIP] Already processed (cache): ${jobId}`);
          continue;
        }
        
        // 2nd guard: slower sheet scan (fallback if cache was reset or job was processed before cache existed)
        const previousJob = findJobInSheet(outputFolder, jobId);
        if (previousJob) {
          console.log(`[SKIP] Already processed (sheet): ${jobId} — ${previousJob.position} @ ${previousJob.company} (${previousJob.date})`);
          markJobProcessed(jobId); // Sync cache so future runs are fast
          continue;
        }

        try {
          let description = fetchJobDescription(url);
          let context = description;
          let isFallback = false;
          
          if (!description || description === "authWall") {
            console.warn(`[WARN] Login wall detected for ${url}. Using email content as fallback.`);
            context = `[URL: ${url}]\n[EMAIL SUBJECT: ${subject}]\n[EMAIL BODY: ${body}]`;
            isFallback = true;
          }

          const analysis = analyzeAndTailor(context, masterCV, cvTemplateText, letterTemplateText, url);
          if (analysis) {
            analysis.url = url;
            analysis.originalUrl = rawUrl; // Save original URL from email for reporting
            analysis.source = url.includes('linkedin.com') ? 'LinkedIn' : 'HelloWork';
            analysis.raw_description = context; // Save full context for the draft copy
            analysis.isEmailFallback = isFallback;
            
            const requiredScore = TEST_MODE ? TEST_MATCH_THRESHOLD : MIN_MATCH_SCORE;
            if (analysis.decision === "Postuler" && analysis.score >= requiredScore) {
              processJob(inputFolder, outputFolder, analysis);
              if (TEST_MODE) {
                if (isLinkedIn) testLinkedInCount++;
                else testHelloWorkCount++;
                console.log(`[TEST] Job processed (LinkedIn: ${testLinkedInCount}/1, HelloWork: ${testHelloWorkCount}/1) with score ${analysis.score}%`);
              } else {
                generationCount++;
                console.log(`[GENERATION] Candidature générée (${generationCount}/${MAX_GENERATIONS_PER_RUN}) pour ${analysis.company}`);
                if (generationCount >= MAX_GENERATIONS_PER_RUN) {
                  console.log(`[SHIELD] Cap maximum de générations atteint (${MAX_GENERATIONS_PER_RUN}) pour ce passage. Arrêt gracieux.`);
                  exitRequested = true;
                }
              }
            } else {
              console.log(`[IGNORED] ${analysis.position} at ${analysis.company} (Score: ${analysis.score}%, Decision: ${analysis.decision}, Required: ${requiredScore}%)`);
              logToSheet(outputFolder, analysis, "", "", ""); // Always log rejected/ignored jobs
            }
            
            // Mark job as processed to prevent duplicates
            markJobProcessed(jobId);
          }
          
          // Throttling in production to avoid hitting API rate limits or saturating network resources
          if (!TEST_MODE) {
            console.log(`[THROTTLE] Pause de sécurité de 2 secondes...`);
            Utilities.sleep(2000);
          }
        } catch (e) { console.error(`[ERROR] ${url}: ${e.message}`); }
      }
    }
    
    if (!TEST_MODE && thread.isUnread()) {
      thread.markRead();
      console.log(`[MAIL] Marked thread as read: "${thread.getFirstMessageSubject()}"`);
    }
  }
  console.log(`[END] Scan completed. Checked ${threads.length} threads. Processed ${threads.length - skippedCount} threads, skipped ${skippedCount} older or read threads.`);
  if (!TEST_MODE) props.setProperty('LAST_RUN_TIMESTAMP', new Date().toISOString());
}

function analyzeAndTailor(context, masterCV, cvTemplateText, letterTemplateText, originalUrl, forceApply = false) {
  const jobId = getJobId(originalUrl);
  const numericId = jobId.replace(/^(HW_|LI_)/, "");
  
  // Dynamically calculate current dates to inject into the LLM prompt
  const now = new Date();
  const monthsFr = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const monthsEn = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const dateFr = `${CANDIDATE_PROFILE.city}, le ${now.getDate()} ${monthsFr[now.getMonth()]} ${now.getFullYear()}`;
  const dateEn = `${CANDIDATE_PROFILE.city}, ${monthsEn[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;

  const projectCatalogIndex = (typeof getProjectCatalogIndex === "function") ? getProjectCatalogIndex("en") : "";

  const prompt = `
    TASK: You are an expert AI sourcing agent and technical ghostwriter. Your objective is to perform Stage 1 screening and asymmetric application drafting for a highly senior profile (30+ years experience).
    Extract five precise meta-fields from the job description:
    - 'contract_type': e.g., "CDI", "CDD", "Freelance", or "?" if you cannot extract the information.
    - 'location': e.g., "${CANDIDATE_PROFILE.city}", "Paris", or "?" if you cannot extract the information.
    - 'is_in_morbihan': true or false. Determine if the office/location of the job is situated within the candidate's home region/department (${CANDIDATE_PROFILE.department || "56"}) in France.
    - 'workplace_setting': e.g., "Full remote", "Hybride / Télétravail partiel", "Présentiel", or "?" if you cannot extract the information. CRITICAL: Analyze the entire description text carefully, not just the job title, as remote availability is often mentioned only in the description body.
    - 'salary': e.g., "45 000 €", "55 k€", or "?" if you cannot extract the information.

    If decision = "Postuler", you will ALSO generate in this JSON response:
    1. 'selected_project_keys': An array of EXACTLY 8 project keys selected from the 18-project catalog below, ordered from MOST relevant (#1) to 8th most relevant (#8) for this specific job offer.
    2. 'letter_markdown': A traditional, premium Cover Letter following the "You, Me, Us" narrative structure and formal styling.
    3. 'memo_markdown': A peer-to-peer Technical Architecture Memo targeting the company's core bottlenecks.
    (Note: The full 4-page Executive CV + Technical Background Brief will be generated in Stage 2 with dedicated token budget using your 'selected_project_keys'.)

    18-PROJECT PORTFOLIO CATALOG (PICK EXACTLY 8 KEYS FOR 'selected_project_keys'):
    ${projectCatalogIndex}

    JOB DESCRIPTION:
    ${context}
    
    TARGET JOB URL:
    ${originalUrl}
    
    EXPECTED JOB ID:
    ${jobId}
    
    NUMERIC ID:
    ${numericId}
    
    CRITICAL FALLBACK & CONTEXT ALIGNMENT:
    If the JOB DESCRIPTION above is a multi-job email body (fallback context), you MUST locate the specific job posting matching the TARGET JOB URL or associated with the EXPECTED JOB ID or NUMERIC ID (matching any links containing the sub-strings '${jobId}' or '${numericId}'). You are strictly prohibited from evaluating, scoring, or generating documents for any other job posting in the text. All extracted details (position, company, description, match reasoning) MUST align exclusively with the single job posting linked to this TARGET JOB URL / EXPECTED JOB ID / NUMERIC ID.
    
    MASTER CV / SOURCE KNOWLEDGE (THE ONLY SOURCE OF TRUTH):
    ${masterCV}
    
    CRITICAL INSTRUCTIONS:
    0. INPUT VALIDATION & RESTRICTIVENESS:
       ${forceApply ? `
       - CRITICAL MANDATORY INSTRUCTION: The candidate has manually requested to apply for this job. You MUST set decision = "Postuler", calculate an adequation score (0-100), select 8 relevant project keys, and ALWAYS generate complete tailored 'letter_markdown' and 'memo_markdown' highlighting the candidate's strongest transferable skills and assets for this target role.
       ` : `
       - CRITICAL: If the specific Company Name or Job Title cannot be found in the description (e.g. if it's an auth wall, empty, or generic boilerplate), you MUST set Score = 0 and Decision = "Ignorer". DO NOT invent a job title like "Not specified". DO NOT generate documents.
       - LOCATION FILTER: The candidate is based in ${CANDIDATE_PROFILE.location}. If the job is 'Présentiel' (on-site) or 'Hybride' (hybrid), the location/commune MUST be in the candidate's home region/department (${CANDIDATE_PROFILE.department || "56"}). If the city is NOT in this department (e.g. Paris, Rennes, Nantes, Brest, Villeurbanne), you MUST set Score = 0 and Decision = "Ignorer".
       - SALARY FILTER: If the annual salary is explicitly mentioned and is strictly below 50k€ (50 000 €) per year, you MUST set Score = 0 and Decision = "Ignorer". If no salary is mentioned, or if it is at or above 50k€ (e.g. 50k€, 55k€, 60k€, etc.), do NOT reject it based on salary.
       - This profile has 30+ years of experience in complex systems. If the role is junior, purely executant, or unrelated to IT Management, Systems Architecture, or Senior AI Engineering, Score strictly < 80%, Decision = "Ignorer".
       `}
       
    1. LANGUAGE DETECTION & CONSISTENCY (ABSOLUTE MANDATORY PRIORITY):
        - Detect the native language of the job description (usually English "en" or French "fr").
        - CRITICAL RULE: If the job description is in English, BOTH generated documents ('letter_markdown', 'memo_markdown') MUST be written 100% ENTIRELY IN ENGLISH.
          * The date line MUST be "${dateEn}".
          * The recipient in the Cover Letter MUST be "Attention: Hiring Team - [Company Name]" (or "Attention: Hiring Manager - [Company Name]"), greeting MUST be "Dear Hiring Manager,".
          * The closing salutation MUST be "Sincerely," (or "Yours sincerely,"). NEVER mix French greetings or closings in English documents!
        - If the job description is in French, BOTH documents MUST be written 100% entirely in French.
          * The date line MUST be "${dateFr}".
          * The recipient MUST be "À l'attention du Responsable du Recrutement - [Company Name]".
          * The greeting MUST be "Madame, Monsieur,".
          * The closing salutation MUST be "Je vous prie d'agréer, Madame, Monsieur, l'expression de mes salutations distinguées.". NEVER mix English greetings or closings in French documents!
        
    2. THE TRADITIONAL COVER LETTER ('letter_markdown'):
        - SENDER BLOCK at the absolute top:
          ${CANDIDATE_PROFILE.fullName}
          [Target Position Title in target language]
          ${CANDIDATE_PROFILE.city} | ${CANDIDATE_PROFILE.phone} | ${CANDIDATE_PROFILE.email}
          LinkedIn: ${CANDIDATE_PROFILE.linkedinUrl}
          GitHub: ${CANDIDATE_PROFILE.githubUrl}
        - Blank line, then DATE LINE ("${dateEn}" or "${dateFr}").
        - RECIPIENT BLOCK, then SUBJECT LINE ("## **Subject: Application for the position of [Target Position]**" or "## **Objet : Candidature au poste de [Poste Cible]**").
        - FORMAL GREETING, then rich "You, Me, Us" narrative linking directly to the candidate's strongest selected projects (Episteme, SwarmForge, Ether, OpenPrimer, Praxis, Volumen, NexusLayer, HelloApply, Google Antigravity).
        - FORMAL CLOSING SALUTATION + SIGN-OFF ("${CANDIDATE_PROFILE.fullName}.").
          
    3. THE PEER-TO-PEER TECHNICAL ARCHITECTURE MEMO ('memo_markdown'):
        - Elite peer-to-peer flash audit addressed directly to the CTO/CEO — NO subordination formulas ("À l'attention de...") and NO traditional greetings ("Madame, Monsieur," / "Dear Hiring Manager,").
        - Exact top header block (same 5 lines as above), blank line, DATE LINE, then SUBJECT LINE:
          - English: "## **Architecture Memo: [Core technical challenge or bottleneck]**"
          - French: "## **Mémo d'Architecture : [Défi technique ou goulot d'étranglement central]**"
        - Structured sections: The Hook / Diagnostic, The Architectural Proposition, The Proof of Work (citing concrete selected projects with real metrics), Assertive Call to Action, Sign-off ("${CANDIDATE_PROFILE.fullName}.").

    4. STRICT BANNING OF "JScience" (OR "Jscience"):
        - Never mention JScience. Always reference **"Episteme"** (450,000+ lines of Java 25/Rust scientific computing), **"SwarmForge"**, or **"Ether"**.

    5. JSON STRUCTURE (Return valid JSON only):
     {
       "company": "Real Company Name",
       "position": "Exact Job Title",
       "score": 0-100,
       "reasoning": "Technical justification of why the candidate's specific PoW solves their architectural problem.",
       "decision": "Postuler" or "Ignorer",
       "contract_type": "CDI",
       "location": "Lorient",
       "is_in_morbihan": true,
       "workplace_setting": "Full remote",
       "salary": "Salary string or '?'",
       "job_description_clean": "Cleaned job description in plain text...",
       "language": "en" or "fr",
       "selected_project_keys": ["episteme", "openprimer", "swarmforge", "ether", "helloapply", "nexuslayer", "praxis", "volumen"],
       "letter_markdown": "Full Cover Letter...",
       "memo_markdown": "Full Technical Architecture Memo..."
     }
  `;
  
  let result = callGemini(prompt, { model: GEMINI_FAST_MODEL, maxOutputTokens: 8192, temperature: 0.25 });
  if (result) {
    if (result.score !== undefined) {
      let sc = parseFloat(result.score);
      if (!isNaN(sc)) {
        result.score = (sc <= 1.0) ? Math.round(sc * 100) : Math.round(sc);
      }
    }
    const fields = ['letter_markdown', 'memo_markdown'];
    fields.forEach(field => {
      if (result[field]) {
        result[field] = result[field].replace(/jscience/gi, "Episteme");
      }
    });

    // Programmatic shield: Guarantee exact dynamic date on Cover Letter and Memo (FR / EN)
    const isEnDoc = result.language && result.language.toLowerCase().startsWith('en');
    const dynamicCurrentDate = isEnDoc ? dateEn : dateFr;
    const dateLineRegex = new RegExp(`^(${CANDIDATE_PROFILE.city || "Lorient"}|[A-Za-z\\u00C0-\\u017F\\s-]+),\\s*(?:le\\s+)?(?:\\d{1,2}\\s+[A-Za-z\\u00C0-\\u017F]+|[A-Za-z\\u00C0-\\u017F]+\\s+\\d{1,2},?)\\s+\\d{4}$`, 'm');
    ['letter_markdown', 'memo_markdown'].forEach(docField => {
      if (result[docField] && dateLineRegex.test(result[docField])) {
        result[docField] = result[docField].replace(dateLineRegex, dynamicCurrentDate);
      }
    });

    // Programmatic shield: Sanitize language consistency
    sanitizeDocumentLanguage(result, isEnDoc);

    // --- JS Post-Analysis Filters (applied only in automated scanning mode) ---
    if (!forceApply) {
      const workplaceSetting = (result.workplace_setting || "").toLowerCase();
      const locationStr = (result.location || "").toLowerCase();
      const isLinkedIn = originalUrl.includes('linkedin.com');
      const isHelloWork = originalUrl.includes('hellowork.com');
      const inMorbihan = result.is_in_morbihan === true || isMorbihan(locationStr);
      
      // 1. Contract Type Filter (CDI / Permanent / Full-time only)
      const contractType = (result.contract_type || "").toUpperCase();
      const isCDIEquivalent = contractType === "CDI" || 
                              contractType.includes("FULL-TIME") || 
                              contractType.includes("FULL TIME") || 
                              contractType.includes("PERMANENT") || 
                              contractType.includes("TEMPS PLEIN") ||
                              contractType.includes("TEMPS-PLEIN");
      
      if (!isCDIEquivalent) {
        console.log(`[FILTER] Rejected ${result.company} because contract type is "${result.contract_type}" instead of CDI / Permanent.`);
        result.decision = "Ignorer";
        result.score = 0;
        result.reasoning = `Contrat autre que CDI (${result.contract_type}). ${result.reasoning}`;
      }
      
      // 2. HelloWork Location Filter (Morbihan only)
      if (isHelloWork && !inMorbihan) {
        console.log(`[FILTER] Rejected ${result.company} (HelloWork) because location "${result.location}" is not in Morbihan.`);
        result.decision = "Ignorer";
        result.score = 0;
        result.reasoning = `Offre HelloWork hors Morbihan: ${result.location}. ${result.reasoning}`;
      }
      
      // 3. LinkedIn Location & Workplace Setting Filter
      if (isLinkedIn) {
        const isFullRemote = workplaceSetting.includes("remote") || workplaceSetting.includes("télétravail") || workplaceSetting.includes("distance");
        if (!inMorbihan && !isFullRemote) {
          console.log(`[FILTER] Rejected ${result.company} (LinkedIn) because it is outside Morbihan ("${result.location}") and not Full Remote (Setting: "${result.workplace_setting}").`);
          result.decision = "Ignorer";
          result.score = 0;
          result.reasoning = `Offre LinkedIn hors Morbihan et non Full Remote: ${result.location} (${result.workplace_setting}). ${result.reasoning}`;
        }
      }
      
      // 4. Salary Filter (>= 50k€)
      if (isSalaryBelow50k(result.salary)) {
        console.log(`[FILTER] Rejected ${result.company} because salary "${result.salary}" is explicitly below 50k€.`);
        result.decision = "Ignorer";
        result.score = 0;
        result.reasoning = `Salaire inférieur à 50k€: ${result.salary}. ${result.reasoning}`;
      }
    } else {
      result.decision = "Postuler";
    }

    // --- STAGE 2: HIGH-DENSITY 4-PAGE EXECUTIVE DOSSIER GENERATION ---
    // Only triggered when the candidate is actually applying (saves quota & gives full 16k output budget!)
    const shouldGenerateDossier = (result.decision === "Postuler") && (forceApply || result.score >= MIN_MATCH_SCORE);
    if (shouldGenerateDossier) {
      const normalizedKeys = (typeof normalizeSelectedProjectKeys === "function")
        ? normalizeSelectedProjectKeys(result.selected_project_keys)
        : DEFAULT_8_PROJECT_KEYS;
      result.selected_project_keys = normalizedKeys;
      result.cv_dossier = generateStructuredDossier(result, masterCV, normalizedKeys);
    }
  }
  return result;
}

/**
 * STAGE 2: Dedicated high-density Gemini call to produce a tailored 4-page Executive Dossier JSON
 * (2-page CV + 2-page Technical Background Brief with 8 richly detailed project cards).
 * Uses GEMINI_DOSSIER_MODEL (gemini-2.5-flash) with automatic fallback + programmatic completeness shield.
 */
function generateStructuredDossier(jobMeta, masterCV, selectedProjectKeys) {
  const isEn = (jobMeta.language || "fr").toLowerCase().startsWith("en");
  const lang = isEn ? "en" : "fr";
  const langLabel = isEn ? "100% EXECUTIVE ENGLISH (zero French words)" : "100% FRANÇAIS EXÉCUTIF (zéro anglicisme inutile)";
  const projectDetailsBlock = (typeof getProjectDetailsForPrompt === "function")
    ? getProjectDetailsForPrompt(selectedProjectKeys, lang)
    : "";
  const goldExample = (typeof GOLD_STANDARD_CV_DATA !== "undefined")
    ? JSON.stringify(isEn ? GOLD_STANDARD_CV_DATA.en : GOLD_STANDARD_CV_DATA.fr, null, 2)
    : "";

  const dossierPrompt = `
    TASK: You are an elite Executive Resume Architect and Principal Technical Writer.
    Produce a HIGH-DENSITY, DEEPLY TAILORED 4-PAGE EXECUTIVE DOSSIER as a single strict JSON object for:
    - TARGET COMPANY: ${jobMeta.company || "Target Company"}
    - TARGET ROLE: ${jobMeta.position || "Senior Technical Leader"}
    - TARGET LANGUAGE: ${langLabel}

    JOB DESCRIPTION:
    ${jobMeta.job_description_clean || ""}

    MASTER CV (SOURCE OF TRUTH — DO NOT HALLUCINATE DATES, COMPANIES, OR DEGREES):
    ${masterCV}

    8 SELECTED PORTFOLIO PROJECTS (TAILOR THESE 8 PROJECTS FOR PAGES 3 & 4 — KEEP REAL METRICS, STACKS & LINKS):
    ${projectDetailsBlock}

    GOLD-STANDARD DENSITY & JSON SCHEMA REFERENCE (MATCH THIS EXACT JSON STRUCTURE AND INFORMATION DENSITY):
    ${goldExample}

    CRITICAL QUALITY & DENSITY REQUIREMENTS:
    1. MATCH THE EXACT JSON SCHEMA ABOVE. Every key must be present:
       - "headline": Tailored executive headline (e.g. "AI KNOWLEDGE GRAPH TEAM LEAD | SYSTEMS & AI ARCHITECT | ENGINEERING MANAGER") in ALL CAPS.
       - "executive_summary": 4 to 5 dense, high-impact lines bridging the candidate's 25-30+ years of experience with the target role's exact needs. Use **bold** for key phrases and quantified metrics (+400% client turnover, etc.).
       - "competency_pillars": EXACTLY 3 objects, each with "title" and "bullets" (EXACTLY 4 concise, keyword-rich bullets formatted as "**Lead**: keywords..."). Tailor the pillar titles and keywords directly to the job offer!
       - "experiences_page1": EXACTLY the 3 major recent roles (1. GitHub Sponsorship & Deep-Tech R&D 07/2025-Present; 2. Techteam / Fives Syleps 06/2024-07/2025; 3. Equitive / Deloitte Group 10/2012-11/2023). Each MUST have:
         * "role", "company", "location", "dates" (strictly truthful!)
         * "intro": 1-2 line high-impact context sentence
         * "bullets": 3 to 5 metric-heavy bullets with **Bold Lead-In**: detailed impact tailored to the job offer
         * "environment": comprehensive comma-separated tech stack
       - "experiences_page2": ALL 5 foundational roles (1. Hardis 03/2011-02/2012; 2. HR Team EDF/Atos Worldgrid 10/2010-03/2011; 3. Steria 04/2006-07/2010; 4. Pioneer Open Source R&D Projects 2002-2008; 5. TECFA — University of Geneva 1994-1999). Each with "role", "company", "location", "dates", "intro", 2-3 crisp bullets, and "environment". NEVER omit older roles — they fill Page 2 cleanly and prove 30+ years of seniority!
       - "education_left": "Science & Computing Degrees" (DEA Cognitive Science & AI, Cert. Neurosciences & DESS Psychology, Master Computer Science & Applied Maths).
       - "education_right": "Humanities, Research & Languages" (Research Master 2 in History, Bachelor's Sociology & Art History, Languages: English C2 Bilingual TOEFL 267/300 | French Native | Spanish B2 | Italian B1).
       - "technical_brief":
         * "subtitle": Tailored uppercase domain subtitle (e.g. "KNOWLEDGE GRAPHS, AGENTIC AI & DISTRIBUTED SYSTEMS ENGINEERING").
         * "scope": 2-3 dense lines framing why these 8 projects prove immediate readiness for ${jobMeta.company || "this organization"}.
         * "projects_part1": EXACTLY 4 richly detailed project cards (numbered "1. ..." to "4. ..."), based on the top 4 selected projects. Each card MUST have:
           - "title": "1. PROJECTNAME: Tailored Subtitle"
           - "stack": array of 5-7 crisp stack tags
           - "summary": 1-2 dense sentences explaining the project and its relevance
           - "bullets": EXACTLY 3 rich, metric-heavy bullets ("**Bold Theme**: concrete architecture details, benchmarks, and the exact GitHub/HuggingFace/live URL from the source catalog — NEVER omit the repo URL and NEVER shrink to 1-line stubs!").
         * "projects_part2": EXACTLY 4 richly detailed project cards (numbered "5. ..." to "8. ..."), based on projects 5-8. Each card MUST have "title", "stack" (5-7 tags), "summary" (1-2 dense sentences), and EXACTLY 3 rich, metric-heavy bullets ALWAYS including the exact GitHub repository URL from the source catalog (e.g. https://github.com/silveremartin-dev/SwarmForge, /Ether, /Praxis, /Volumen, /NexusLayer).
         * "expertise_left": "Management, Strategy & Transformation" with 3 tailored bullets.
         * "expertise_right": "Architecture, AI & Engineering Discipline" with 3 tailored bullets.
    2. STRICTLY FORBIDDEN: Never mention "JScience" (always use "Episteme"). Never leave raw markdown headings (#) or blockquotes (>) inside JSON string values. Only use **bold** for inline emphasis.
    3. LANGUAGE PURITY: Every single field, title, date ("Present" vs "Présent"), and bullet must be in ${langLabel}.
    4. RETURN STRICT VALID JSON ONLY (no prose before or after the JSON object).
  `;

  console.log(`[STAGE 2] Generating high-density 4-page Executive Dossier via ${GEMINI_DOSSIER_MODEL} (${lang.toUpperCase()})...`);
  let rawDossier = callGemini(dossierPrompt, {
    model: GEMINI_DOSSIER_MODEL,
    maxOutputTokens: 16384,
    temperature: 0.25
  });

  if (!rawDossier) {
    console.warn("[STAGE 2] Gemini dossier generation returned null; activating verified Gold-Standard fallback.");
  }

  return enrichDossierDefaults(rawDossier, lang, selectedProjectKeys, jobMeta.position);
}
/**
 * Programmatic shield: Enforces 100% language consistency across CV and Technical Realization Note headers.
 * Prevents French labels ("À l'attention des Recruteurs...", "Candidat :", "Expertise clé :") from leaking into English briefs.
 */
function sanitizeDocumentLanguage(result, isEnDoc) {
  if (!result) return;
  const companyName = result.company || "Hiring Team";
  
  if (isEnDoc) {
    // === 1. TECHNICAL NOTE (ENGLISH) ===
    if (result.technical_note_markdown) {
      result.technical_note_markdown = result.technical_note_markdown
        .replace(/^##\s*NOTE DE R[ÉE]ALISATION TECHNIQUE.*$/gmi, "## TECHNICAL BACKGROUND BRIEF & PROJECT PORTFOLIO")
        .replace(/^[ÀA]\s*l['’]attention des Recruteurs et Directeurs Techniques.*$/gmi, "Technical Dossier for the attention of Executive Boards, Chief Technology Officers (CTO) and Recruiters")
        .replace(/^Candidat\s*:\s*/gmi, "Candidate: ")
        .replace(/^Expertise\s+cl[ée]s?\s*:\s*/gmi, "Core Expertise: ")
        .replace(/Cadrage Strat[ée]gique\s*&\s*Op[ée]rationnel\s*:/gi, "Strategic & Operational Scope:")
        .replace(/^##\s*S[ée]lection de R[ée]alisations Techniques Cl[ée]s\s*\(Partie 1\)/gmi, "## SELECTED LANDMARK ENGINEERING PROJECTS (PART 1)")
        .replace(/^##\s*S[ée]lection de R[ée]alisations Techniques Cl[ée]s\s*\(Partie 2\)/gmi, "## SELECTED LANDMARK ENGINEERING PROJECTS (PART 2)")
        .replace(/^###?\s*(?:\d+\.\s*)?COMP[ÉE]TENCES TRANSVERSALES APPLICABLES [ÀA] VOTRE ORGANISATION.*$/gmi, "### CROSS-FUNCTIONAL EXPERTISE DELIVERABLE TO YOUR ORGANIZATION")
        .replace(/^##\s*Synth[èe]se de Valeur Ajout[ée]e pour Votre Organisation/gmi, "## CROSS-FUNCTIONAL EXPERTISE DELIVERABLE TO YOUR ORGANIZATION")
        .replace(/Management,\s*Strat[ée]gie\s*&\s*Transformation/gi, "Management, Strategy & Transformation")
        .replace(/Architecture,\s*IA\s*&\s*Qualit[ée]\s*d['’]Ing[ée]nierie/gi, "Architecture, AI & Engineering Discipline")
        .replace(/Dossier complet, r[ée]f[ée]rences d[ée]taill[ée]es.*disponibles sur demande\./gi, "Complete portfolio, references, source code repositories, and interactive demos available upon request.");
    }
    
    // === 2. CV (ENGLISH) ===
    if (result.cv_markdown) {
      result.cv_markdown = result.cv_markdown
        .replace(/^##\s*PILIERS D['’]EXPERTISE\s*&\s*COMP[ÉE]TENCES CL[ÉE]S.*$/gmi, "## CORE COMPETENCY PILLARS")
        .replace(/^##\s*COMP[ÉE]TENCES CL[ÉE]S.*$/gmi, "## CORE COMPETENCY PILLARS")
        .replace(/^##\s*EXP[ÉE]RIENCES PROFESSIONNELLES.*$/gmi, "## PROFESSIONAL EXPERIENCE")
        .replace(/^##\s*ENVIRONNEMENT TECHNIQUE.*$/gmi, "## TECHNICAL ENVIRONMENT")
        .replace(/^##\s*FORMATION\s*(?:&|ET)\s*LANGUES.*$/gmi, "## EDUCATION & LANGUAGES")
        .replace(/\*\*Environnement technique\s*:\*\*/gi, "**Technical Environment:**")
        .replace(/Environnement technique\s*:/gi, "Technical Environment:");
    }

    // === 3. COVER LETTER (ENGLISH) — STRICT ENGLISH PURITY ===
    if (result.letter_markdown) {
      let lm = result.letter_markdown;
      // Sanitize Recipient / Header in English Letter
      lm = lm.replace(/^[ÀA]\s*l['’]attention\s+(?:du\s+Responsable\s+du\s+Recrutement|de\s+l['’][ée]quipe\s+Recrutement).*$/gmi, `Attention: Hiring Team - ${companyName}`);
      lm = lm.replace(/^[ÀA]\s*l['’]attention\s+de\s+.*$/gmi, `Attention: Hiring Team - ${companyName}`);
      // Sanitize Subject line in English Letter
      lm = lm.replace(/^##\s*\*{0,2}\s*Objet\s*:\s*(?:Candidature\s+(?:au\s+poste\s+de\s+)?)?(.*?)\*{0,2}$/gmi, "## **Subject: Application for the position of $1**");
      // Sanitize Salutation / Greeting in English Letter (NEVER "Madame, Monsieur," in English)
      lm = lm.replace(/^Madame,\s*Monsieur,?\s*$/gmi, "Dear Hiring Manager,");
      lm = lm.replace(/^(?:Cher|Ch[èe]re)\s+.*?,?\s*$/gmi, "Dear Hiring Manager,");
      // Sanitize Closing Salutation in English Letter (NEVER French closing)
      lm = lm.replace(/^(?:Je vous prie d['’]agr[ée]er|Veuillez agr[ée]er|Dans l['’]attente|Avec mes salutations|Salutations distingu[ée]es|Bien cordialement|Cordialement)[\s\S]*?(?=\n\s*[A-Z]|\n\s*${CANDIDATE_PROFILE.safeName}|$)/gmi, "Sincerely,\n\n");
      lm = lm.replace(/Je vous prie d['’]agr[ée]er.*?(?:salutations distingu[ée]es|consid[ée]ration).*?\./gi, "Sincerely,");
      result.letter_markdown = lm;
    }

    // === 4. ARCHITECTURE MEMO (ENGLISH) ===
    if (result.memo_markdown) {
      let memo = result.memo_markdown;
      memo = memo.replace(/^##\s*\*{0,2}\s*M[ée]mo d['’]Architecture\s*:\s*(.*?)\*{0,2}$/gmi, "## **Architecture Memo: $1**");
      memo = memo.replace(/^[ÀA]\s*l['’]attention\s+.*$\n?/gmi, "");
      memo = memo.replace(/^Madame,\s*Monsieur,?\s*$\n?/gmi, "");
      memo = memo.replace(/^Dear\s+Hiring\s+Manager,?\s*$\n?/gmi, "");
      result.memo_markdown = memo;
    }
  } else {
    // === 1. TECHNICAL NOTE (FRENCH) ===
    if (result.technical_note_markdown) {
      result.technical_note_markdown = result.technical_note_markdown
        .replace(/^##\s*TECHNICAL BACKGROUND BRIEF.*$/gmi, "## NOTE DE RÉALISATION TECHNIQUE & PORTFOLIO PROJETS")
        .replace(/^For the attention of Recruiters and Technical Directors.*$/gmi, "Dossier technique de référence destiné aux Directions Générales, Directeurs Techniques (CTO) et Recruteurs")
        .replace(/^Candidate\s*:\s*/gmi, "Candidat : ")
        .replace(/^Core Expertise\s*:\s*/gmi, "Expertise clé : ")
        .replace(/Strategic\s*&\s*Operational\s*Scope\s*:/gi, "Cadrage Stratégique & Opérationnel :")
        .replace(/^##\s*Selected Landmark Engineering Projects\s*\(Part 1\)/gmi, "## SÉLECTION DE RÉALISATIONS TECHNIQUES CLÉS (PARTIE 1)")
        .replace(/^##\s*Selected Landmark Engineering Projects\s*\(Part 2\)/gmi, "## SÉLECTION DE RÉALISATIONS TECHNIQUES CLÉS (PARTIE 2)")
        .replace(/^###?\s*(?:\d+\.\s*)?CROSS-FUNCTIONAL EXPERTISE DELIVERABLE TO YOUR ORGANIZATION.*$/gmi, "### COMPÉTENCES TRANSVERSALES APPLICABLES À VOTRE ORGANISATION")
        .replace(/^##\s*Cross-Functional Expertise Deliverable to Your Organization/gmi, "## SYNTHÈSE DE VALEUR AJOUTÉE POUR VOTRE ORGANISATION")
        .replace(/Management,\s*Strategy\s*&\s*Transformation/gi, "Management, Stratégie & Transformation")
        .replace(/Architecture,\s*AI\s*&\s*Engineering\s*Discipline/gi, "Architecture, IA & Qualité d'Ingénierie")
        .replace(/Complete portfolio, references, source code repositories.*available upon request\./gi, "Dossier complet, références détaillées, dépôts de code source et démonstrations interactives disponibles sur demande.");
    }

    // === 2. CV (FRENCH) ===
    if (result.cv_markdown) {
      result.cv_markdown = result.cv_markdown
        .replace(/^##\s*CORE COMPETENCY PILLARS.*$/gmi, "## PILIERS D'EXPERTISE & COMPÉTENCES CLÉS")
        .replace(/^##\s*KEY COMPETENCIES.*$/gmi, "## PILIERS D'EXPERTISE & COMPÉTENCES CLÉS")
        .replace(/^##\s*PROFESSIONAL EXPERIENCE.*$/gmi, "## EXPÉRIENCES PROFESSIONNELLES")
        .replace(/^##\s*TECHNICAL ENVIRONMENT.*$/gmi, "## ENVIRONNEMENT TECHNIQUE")
        .replace(/^##\s*EDUCATION\s*(?:&|AND)\s*LANGUAGES.*$/gmi, "## FORMATION & LANGUES")
        .replace(/\*\*Technical Environment\s*:\*\*/gi, "**Environnement technique :**")
        .replace(/Technical Environment\s*:/gi, "Environnement technique :");
    }

    // === 3. COVER LETTER (FRENCH) — STRICT FRENCH PURITY ===
    if (result.letter_markdown) {
      let lm = result.letter_markdown;
      lm = lm.replace(/^Attention:\s*(?:Hiring Manager|Hiring Team).*$/gmi, `À l'attention du Responsable du Recrutement - ${companyName}`);
      lm = lm.replace(/^To the attention of\s+.*$/gmi, `À l'attention du Responsable du Recrutement - ${companyName}`);
      lm = lm.replace(/^##\s*\*{0,2}\s*Subject\s*:\s*(?:Application\s+for\s+(?:the\s+position\s+of\s+)?)?(.*?)\*{0,2}$/gmi, "## **Objet : Candidature au poste de $1**");
      lm = lm.replace(/^Dear\s+Hiring\s+Manager,?\s*$/gmi, "Madame, Monsieur,");
      lm = lm.replace(/^Dear\s+(?:Sir|Madam|Mr\.|Ms\.|Hiring\s+Team),?\s*$/gmi, "Madame, Monsieur,");
      lm = lm.replace(/^(?:Sincerely|Yours sincerely|Best regards|Kind regards|Warm regards),?\s*$/gmi, "Je vous prie d'agréer, Madame, Monsieur, l'expression de mes salutations distinguées.");
      result.letter_markdown = lm;
    }

    // === 4. ARCHITECTURE MEMO (FRENCH) ===
    if (result.memo_markdown) {
      let memo = result.memo_markdown;
      memo = memo.replace(/^##\s*\*{0,2}\s*Architecture Memo\s*:\s*(.*?)\*{0,2}$/gmi, "## **Mémo d'Architecture : $1**");
      memo = memo.replace(/^[ÀA]\s*l['’]attention\s+.*$\n?/gmi, "");
      memo = memo.replace(/^Madame,\s*Monsieur,?\s*$\n?/gmi, "");
      memo = memo.replace(/^Dear\s+Hiring\s+Manager,?\s*$\n?/gmi, "");
      result.memo_markdown = memo;
    }
  }
}

function enforceTwoPageCvCompleteness(cvMarkdown, isEnDoc) {
  if (!cvMarkdown) return cvMarkdown;
  let cv = cvMarkdown.trim();

  // 1. Ensure "## PROFESSIONAL EXPERIENCE" / "## EXPÉRIENCES PROFESSIONNELLES" heading exists before first "### " role
  if (!/^##\s*(PROFESSIONAL EXPERIENCE|EXP[ÉE]RIENCES PROFESSIONNELLES)/mi.test(cv)) {
    const expHeader = isEnDoc ? "## PROFESSIONAL EXPERIENCE" : "## EXPÉRIENCES PROFESSIONNELLES";
    cv = cv.replace(/(\n###\s+)/, `\n\n${expHeader}\n$1`);
  }

  // 2. Ensure Education section is present if accidentally omitted by the LLM
  const eduSectionRegex = /^##\s*(EDUCATION|FORMATION)/mi;
  if (!eduSectionRegex.test(cv)) {
    const fullEduSection = isEnDoc
      ? `## EDUCATION & LANGUAGES\n- **Certificate in Cognitive Neurosciences & DESS (M.Sc.) in Experimental Cognitive Psychology:** University of Geneva (1997–1998).\n- **DEA (M.Sc.) in Cognitive Sciences & Artificial Intelligence:** I.N.P.G Grenoble (1994, Honors, Research Fellowship).\n- **Master of Computer Science (Maîtrise) & DEUG MASS (Applied Mathematics):** Université Joseph Fourier & UPMF Grenoble (1993).\n- **Master of History (M2 Research, Historical & Archaeological Data Valorization):** Université de Bretagne Sud, Lorient (2025, Honors).\n- **B.Sc. (Licences L3) in Sociology & Art History:** Universities of Toulouse Le Mirail & Grenoble UPMF (2010).\n- **Languages:** English (C2 - Bilingual, TOEFL 267/300), French (C2 - Native), Spanish (B2 - Professional), Italian (B1 - Conversational).`
      : `## FORMATION & LANGUES\n- **Certificat de Neurosciences Cognitives & DESS de Psychologie Cognitive Expérimentale :** Université de Genève (1997–1998).\n- **DEA Sciences Cognitives (Option Intelligence Artificielle) :** I.N.P.G Grenoble (1994, Mention Assez Bien, Boursier).\n- **Maîtrise d'Informatique & DEUG MASS (Mathématiques Appliquées) :** Université Joseph Fourier & UPMF Grenoble (1993).\n- **Master d'Histoire (M2 Recherche, Valorisation des Savoirs Historiques & Archéologiques) :** Université de Bretagne Sud, Lorient (2025, Mention Bien).\n- **Licences (L3) de Sociologie & d'Histoire de l'Art :** Universités de Toulouse Le Mirail & Grenoble UPMF (2010).\n- **Langues :** Anglais (C2 - Bilingue, TOEFL 267/300), Français (C2 - Langue maternelle), Espagnol (B2 - Professionnel), Italien (B1 - Opérationnel).`;
    cv += "\n\n" + fullEduSection;
  }

  return cv;
}

function fetchJobDescription(url) {
  try {
    const options = {
      'muteHttpExceptions': true,
      'followRedirects': true,
      'headers': {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      }
    };
    
    // For LinkedIn: attempt the public guest API if jobId is present
    if (url.includes('linkedin.com')) {
      const liIdMatch = url.match(/(?:\/view\/|currentJobId=)(\d+)/);
      if (liIdMatch) {
        try {
          const guestUrl = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${liIdMatch[1]}`;
          const guestResp = UrlFetchApp.fetch(guestUrl, options);
          if (guestResp.getResponseCode() === 200) {
            const guestHtml = guestResp.getContentText();
            const guestStripped = extractStrippedContent(guestHtml, url);
            if (guestStripped && guestStripped.length > 150) {
              console.log(`[FETCH] ✅ LinkedIn Guest API extracted (${guestStripped.length} chars)`);
              return guestStripped;
            }
          }
        } catch (e) {
          console.warn(`[FETCH] LinkedIn Guest API fallback error: ${e.message}`);
        }
      }
    }

    const response = UrlFetchApp.fetch(url, options);
    const html = response.getContentText();

    // --- Tier 1: JSON-LD JobPosting (best quality, works even with overlays) ---
    const jsonLd = extractJsonLdJobPosting(html);
    if (jsonLd && jsonLd.length > 100) {
      console.log(`[FETCH] ✅ Tier 1 — JSON-LD JobPosting extracted (${jsonLd.length} chars)`);
      return jsonLd;
    }

    // --- Tier 2: Strip HTML & targeted descriptions (full detailed content) ---
    const stripped = extractStrippedContent(html, url);
    if (stripped && stripped.length > 200) {
      console.log(`[FETCH] ✅ Tier 2 — Detailed HTML/JSON content extracted (${stripped.length} chars)`);
      return stripped;
    }

    // --- Tier 3: Open Graph / meta tags (last resort summary fallback) ---
    const og = extractOpenGraphJob(html);
    if (og && og.length > 150) {
      console.log(`[FETCH] ✅ Tier 3 — Open Graph metadata fallback extracted (${og.length} chars)`);
      return og;
    }

    // Check for explicit auth wall code
    const code = response.getResponseCode();
    if (code === 401 || code === 403) {
      console.warn(`[AUTH WALL] Login page code ${code} for ${url}`);
      return 'authWall';
    }

    console.warn(`[FETCH] ❌ No usable content found for ${url}`);
    return null;
  } catch (e) {
    console.error(`[FETCH ERROR] ${url}: ${e.message}`);
    return null;
  }
}

/** Extracts a clean text summary from a JSON-LD JobPosting schema block */
function extractJsonLdJobPosting(html) {
  try {
    const jsonLdRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = jsonLdRegex.exec(html)) !== null) {
      try {
        const data = JSON.parse(match[1]);
        const posting = findJobPostingNode(data);
        if (posting) return formatJobPostingNode(posting);
      } catch (e) { /* malformed JSON, skip */ }
    }
  } catch (e) {}
  return null;
}

/** Recursively finds a JobPosting node in a JSON-LD graph */
function findJobPostingNode(data) {
  if (!data) return null;
  if (data['@type'] === 'JobPosting') return data;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findJobPostingNode(item);
      if (found) return found;
    }
  }
  if (data['@graph']) return findJobPostingNode(data['@graph']);
  return null;
}

/** Formats a JobPosting node into a clean readable string for Gemini */
function formatJobPostingNode(p) {
  const clean = s => (s || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/\s+/g,' ').trim();
  const parts = [];
  if (p.title)                          parts.push(`Poste : ${clean(p.title)}`);
  if (p.hiringOrganization)             parts.push(`Entreprise : ${clean(p.hiringOrganization.name || p.hiringOrganization)}`);
  if (p.jobLocation && p.jobLocation.address) {
    const a = p.jobLocation.address;
    parts.push(`Lieu : ${[a.addressLocality, a.addressRegion, a.addressCountry].filter(Boolean).join(', ')}`);
  }
  if (p.employmentType)                 parts.push(`Contrat : ${clean(p.employmentType)}`);
  if (p.datePosted)                     parts.push(`Date : ${p.datePosted}`);
  if (p.baseSalary && p.baseSalary.value) {
    const v = p.baseSalary.value;
    parts.push(`Salaire : ${v.minValue || ''}–${v.maxValue || ''} ${v.unitText || ''}`.trim());
  }
  if (p.description)                    parts.push(`\nDescription :\n${clean(p.description)}`);
  if (p.skills)                         parts.push(`Compétences : ${clean(Array.isArray(p.skills) ? p.skills.join(', ') : p.skills)}`);
  if (p.qualifications)                 parts.push(`Qualifications : ${clean(p.qualifications)}`);
  const result = parts.join('\n');
  return result.length > 50 ? result : null;
}

/** Extracts Open Graph / meta tag summary as fallback */
function extractOpenGraphJob(html) {
  const metas = {};
  const metaRegex = /<meta[^>]+(?:property|name)=["']([^"']+)["'][^>]+content=["']([^"']*?)["'][^>]*>/gi;
  let m;
  while ((m = metaRegex.exec(html)) !== null) metas[m[1]] = m[2];
  const parts = [];
  if (metas['og:title'])       parts.push(`Poste : ${metas['og:title']}`);
  if (metas['og:site_name'])   parts.push(`Source : ${metas['og:site_name']}`);
  if (metas['og:description']) parts.push(`Description : ${metas['og:description']}`);
  if (metas['description'])    parts.push(`Résumé : ${metas['description']}`);
  return parts.join('\n');
}

/** Last-resort: strip scripts/styles/tags, prioritise large text blocks */
function extractStrippedContent(html, url) {
  // Remove noisy blocks
  let cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gmi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gmi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  // For LinkedIn: the job description lives in <code> tags as serialised JSON (Voyager API)
  if (url && url.includes('linkedin.com')) {
    const codeMatch = cleaned.match(/<code[^>]*>([\s\S]{500,}?)<\/code>/i);
    if (codeMatch) {
      try {
        // Try to pull plain text out of the encoded JSON blob
        const decoded = codeMatch[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/&quot;/g,'"');
        const descMatch = decoded.match(/"description"\s*:\s*"([\s\S]{100,}?)(?<!\\)"/);
        if (descMatch) return `Description LinkedIn :\n${descMatch[1].replace(/\\n/g,'\n').replace(/\\u[\da-f]{4}/gi, c => String.fromCharCode(parseInt(c.slice(2), 16)))}`.substring(0, 40000);
      } catch(e) {}
    }
  }

  // Generic: strip remaining tags
  return cleaned
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 40000);
}



/**
 * Process Job
 */
function processJob(inputFolder, outputFolder, job) {
  let cvDocUrl = ""; let lmDocUrl = ""; let memoDocUrl = ""; let noteDocUrl = ""; let attachments = [];
  try {
    const rand = Math.floor(Math.random() * 900000) + 10000;
    const cvName = `${CANDIDATE_PROFILE.safeName}-CV-2026-${rand}`;
    const lmName = `${CANDIDATE_PROFILE.safeName}-LM-2026-${rand}`;
    const memoName = `${CANDIDATE_PROFILE.safeName}-Memo-2026-${rand}`;
    const noteName = `${CANDIDATE_PROFILE.safeName}-NoteTechnique-2026-${rand}`;
    
    // Technical Realization Note Handling
    const lang = (job.language || "fr").toLowerCase();
    const shouldIncludeNote = CANDIDATE_PROFILE.includeTechnicalNote !== false;
    const noteMode = (CANDIDATE_PROFILE.technicalNoteMode || "appended").toLowerCase();
    
    let cvResult = null;
    let noteResult = null;

    if (job.cv_dossier && typeof generateExecutiveDossierFiles === "function") {
      // V7.0 Executive Typst-Grade Dossier Pipeline (2-page CV + 2-page Technical Background Brief)
      const appendNoteInDossier = shouldIncludeNote && (noteMode === "appended" || noteMode === "both");
      cvResult = generateExecutiveDossierFiles(
        inputFolder,
        outputFolder,
        CANDIDATE_PROFILE.templateCvName,
        job.cv_dossier,
        cvName,
        appendNoteInDossier
      );
      cvDocUrl = cvResult.docUrl;

      if (shouldIncludeNote && (noteMode === "standalone" || noteMode === "both")) {
        const standaloneMd = (job.technical_note_markdown || "").trim() || getTechnicalNote(lang, job.selected_project_keys, job.position);
        noteResult = generateFilesFromTemplate(inputFolder, outputFolder, CANDIDATE_PROFILE.templateLetterName, standaloneMd, noteName);
        noteDocUrl = noteResult.docUrl;
      }
    } else {
      // Legacy Markdown Fallback
      let technicalNoteMarkdown = (job.technical_note_markdown || "").trim();
      if (!technicalNoteMarkdown) {
        technicalNoteMarkdown = getTechnicalNote(lang, job.selected_project_keys, job.position);
      }
      let fullCvMarkdown = (job.cv_markdown || "").trim();
      if (shouldIncludeNote && technicalNoteMarkdown) {
        if (noteMode === "appended" || noteMode === "both") {
          fullCvMarkdown += "\n\n---pagebreak---\n\n" + technicalNoteMarkdown;
        }
        if (noteMode === "standalone" || noteMode === "both") {
          noteResult = generateFilesFromTemplate(inputFolder, outputFolder, CANDIDATE_PROFILE.templateLetterName, technicalNoteMarkdown, noteName);
          noteDocUrl = noteResult.docUrl;
        }
      }
      cvResult = generateFilesFromTemplate(inputFolder, outputFolder, CANDIDATE_PROFILE.templateCvName, fullCvMarkdown, cvName);
      cvDocUrl = cvResult.docUrl;
    }
    
    const lmResult = generateFilesFromTemplate(inputFolder, outputFolder, CANDIDATE_PROFILE.templateLetterName, job.letter_markdown || "", lmName);
    lmDocUrl = lmResult.docUrl;
    
    const memoResult = generateFilesFromTemplate(inputFolder, outputFolder, CANDIDATE_PROFILE.templateLetterName, job.memo_markdown || "", memoName);
    memoDocUrl = memoResult.docUrl;
    
    attachments = [cvResult.pdfBlob, lmResult.pdfBlob, memoResult.pdfBlob];
    if (noteResult && noteResult.pdfBlob) {
      attachments.push(noteResult.pdfBlob);
    }
    
    createDraft(job, attachments, noteMode, shouldIncludeNote);
    console.log(`[SUCCESS] ${attachments.length} PDFs created (${shouldIncludeNote ? (noteMode === "standalone" ? "CV standard + Note Standalone" : "CV with Technical Note appended" + (noteMode === "both" ? " + Note Standalone" : "")) : "CV standard"}, Letter, Memo) & draft sent for ${job.company} (${job.score}%)`);
  } catch (e) {
    console.error(`[ERROR] Processing ${job.company}: ${e.message}\nStack: ${e.stack || 'N/A'}`);
  }
  logToSheet(outputFolder, job, cvDocUrl, lmDocUrl, memoDocUrl);
  return {
    success: !!(cvDocUrl && lmDocUrl && memoDocUrl),
    cvDocUrl: cvDocUrl,
    lmDocUrl: lmDocUrl,
    memoDocUrl: memoDocUrl,
    noteDocUrl: noteDocUrl
  };
}

/**
 * Utility function to generate a standalone Technical Realization Note on Google Drive on the fly.
 * Can be run manually from the Apps Script editor or called programmatically.
 * 
 * @param {string} lang "fr" or "en"
 * @param {string[]} projectKeys Optional array of keys: ['openprimer', 'episteme', 'ether', 'swarmforge', 'jrobotics', 'praxis', 'volumen']. If null, selects 3 flagship projects.
 * @param {string} customTitle Optional target title
 * @param {string} customExpertise Optional target expertise phrase
 * @returns {Object} { docUrl, pdfBlob }
 */
function generateStandaloneTechnicalNote(lang = "fr", projectKeys = null, customTitle = null, customExpertise = null) {
  const root = getOrCreateFolder(ROOT_FOLDER_NAME);
  const inputFolder = getOrCreateFolderIn(root, INPUT_FOLDER_NAME);
  const outputFolder = getOrCreateFolderIn(root, OUTPUT_FOLDER_NAME);
  
  const noteMarkdown = buildTailoredTechnicalNote(projectKeys, lang, customTitle, customExpertise);
  const rand = Math.floor(Math.random() * 900000) + 10000;
  const isEn = (lang || "").toLowerCase().startsWith("en");
  const fileName = `${CANDIDATE_PROFILE.safeName}-${isEn ? "TechnicalBrief" : "NoteTechnique"}-2026-${rand}`;
  
  const result = generateFilesFromTemplate(inputFolder, outputFolder, CANDIDATE_PROFILE.templateLetterName, noteMarkdown, fileName);
  console.log(`[STANDALONE NOTE] Created successfully: ${result.docUrl}`);
  return result;
}

/**
 * Create Gmail Draft (Embeds a beautifully cleaned & structured job description copy)
 */
function createDraft(job, attachments, noteMode = "appended", shouldIncludeNote = true) {
  const subject = `[Candidature ${job.source}] - ${job.position} - ${job.company} (${job.score}%)`;
  const isAppended = shouldIncludeNote && (noteMode === "appended" || noteMode === "both");
  const isStandalone = shouldIncludeNote && (noteMode === "standalone" || noteMode === "both");
  let docsDescription = `CV${isAppended ? " enrichi de la Note de réalisation technique" : ""}, Lettre de motivation, et Mémo d'architecture`;
  if (isStandalone) {
    docsDescription += ", ainsi que la Note de réalisation technique (PDF autonome)";
  }
  const htmlBody = `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; line-height: 1.6; color: #333; max-width: 600px; border: 1px solid #e2e8f0; padding: 25px; border-radius: 12px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);">
      <p style="font-size: 1.1em; margin-top: 0;">Bonjour ${CANDIDATE_PROFILE.firstName || "Silvère"},</p>
      <p>Voici ta candidature personnalisée prête à l'envoi pour le poste de <strong style="color: #2c5282;">${job.position}</strong> chez <strong style="color: #2c5282;">${job.company}</strong>.</p>
      <p>Les fichiers PDF adaptés (${docsDescription}) sont déjà joints à ce brouillon.</p>
      
      <div style="background: #ebf8ff; padding: 20px; border-left: 5px solid #3182ce; margin: 25px 0; border-radius: 4px;">
        <h3 style="margin-top: 0; color: #2b6cb0; font-size: 1.15em;">[Analyse de l'offre - Match : ${job.score}%]</h3>
        <p style="font-style: italic; color: #2d3748; margin-bottom: 12px;">"${job.reasoning}"</p>
        
        <div style="margin: 15px 0; padding: 10px; background: #fff; border-radius: 6px; border: 1px solid #bee3f8; font-size: 0.9em; color: #2d3748;">
          <ul style="margin: 0; padding-left: 20px; list-style-type: square; line-height: 1.5;">
            <li><strong>Type de contrat :</strong> ${job.contract_type || "?"}</li>
            <li><strong>Lieu :</strong> ${job.location || "?"}</li>
            <li><strong>Cadre de travail :</strong> ${job.workplace_setting || "?"}</li>
            <li><strong>Salaire :</strong> ${job.salary || "?"}</li>
          </ul>
        </div>
        
        <p style="margin: 0; font-size: 0.9em;"><a href="${job.url}" style="color: #3182ce; text-decoration: underline; font-weight: bold;">Voir l'offre originale sur ${job.source}</a></p>
      </div>
      
      <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 30px 0;">
      <h4 style="color: #4a5568; margin-bottom: 10px; font-size: 1.1em; border-bottom: 2px solid #edf2f7; padding-bottom: 6px;">Description du poste ciblée :</h4>
      <div style="font-size: 0.9em; color: #2d3748; background: #f7fafc; padding: 18px; border: 1px solid #e2e8f0; border-radius: 8px; white-space: pre-wrap; max-height: 400px; overflow-y: auto; line-height: 1.5;">
${job.job_description_clean || job.raw_description || "Non disponible"}
      </div>

      <p style="margin-top: 25px; font-size: 0.95em; color: #4a5568;">Bien amicalement,<br><strong style="color: #2d3748;">Ton assistant HelloApply</strong></p>
    </div>
  `;
  GmailApp.createDraft("", subject, "", { htmlBody: htmlBody, attachments: attachments });
}

function generateFilesFromTemplate(inputFolder, outputFolder, templateName, markdownText, finalName) {
  const files = inputFolder.getFilesByName(templateName);
  if (!files.hasNext()) throw new Error(`Template ${templateName} introuvable.`);
  const copy = files.next().makeCopy(finalName, outputFolder);
  const doc = DocumentApp.openById(copy.getId());
  
  // Clear any existing headers and footers to prevent legacy template artifacts
  const header = doc.getHeader();
  if (header) {
    header.clear();
  }
  const footer = doc.getFooter();
  if (footer) {
    footer.clear();
  }
  
  const body = doc.getBody();
  const isCV = templateName.includes("CV") || templateName.toLowerCase().includes("cv");
  
  if (isCV) {
    // --- CV DYNAMIC LAYOUT OPTIMIZER ---
    // Start with Standard Comfortable layout
    let layout = {
      bodySize: 10,
      h1Size: 16,
      h2Size: 11,
      h3Size: 11,
      marginTop: 24,
      marginBottom: 24,
      marginLeft: 36,
      marginRight: 36,
      lineSpacing: 1.15,
      spacingBeforeH1: 10,
      spacingAfterH1: 2,
      spacingBeforeH2: 14,
      spacingAfterH2: 3,
      spacingBeforeH3: 6,
      spacingAfterH3: 2,
      spacingBeforeBody: 2,
      spacingAfterBody: 2,
      spacingBeforeList: 1,
      spacingAfterList: 1
    };
    
    renderMarkdownToDoc(body, markdownText, templateName, layout);
    doc.saveAndClose();
    
    let pdfFile = null;
    let pageCount = 1;
    try {
      const pdfBlobTemp = copy.getAs(MimeType.PDF);
      pdfFile = outputFolder.createFile(pdfBlobTemp.setName(finalName + "_temp.pdf"));
      pageCount = getPdfPageCount(pdfFile.getId());
      pdfFile.setTrashed(true); // Clean up temp file
    } catch (e) {
      console.warn("[WARN] Could not measure page count: " + e.message);
    }
    
    console.log(`[CV OPTIMIZER] Standard render total page count: ${pageCount} pages. Char count: ${markdownText.length}`);
    
    // Check if CV part spills onto extra page (Target CV is exactly 2 full pages)
    const parts = markdownText.split(/\n*(?:---pagebreak---|\[PAGE_BREAK\])\n*/i);
    const hasAppendedNote = parts.length > 1;
    const noteLength = hasAppendedNote ? parts.slice(1).join("\n").length : 0;
    const expectedNotePages = hasAppendedNote ? (parts.length >= 3 || noteLength > 3000 ? 2 : 1) : 0;
    const targetPageCount = 2 + expectedNotePages;
    const isSpill = pageCount > targetPageCount;
    if (isSpill) {
      console.log(`[CV OPTIMIZER] Total pages: ${pageCount} (expected target: ${targetPageCount}). Attempting compact render to fit CV on 2 pages...`);
      let compactLayout = {
        bodySize: 9.3,
        h1Size: 14,
        h2Size: 10,
        h3Size: 10,
        marginTop: 18,
        marginBottom: 18,
        marginLeft: 30,
        marginRight: 30,
        lineSpacing: 1.1,
        spacingBeforeH1: 8,
        spacingAfterH1: 1,
        spacingBeforeH2: 10,
        spacingAfterH2: 2,
        spacingBeforeH3: 4,
        spacingAfterH3: 1,
        spacingBeforeBody: 1,
        spacingAfterBody: 1,
        spacingBeforeList: 0.5,
        spacingAfterList: 0.5
      };
      
      const docToReopen = DocumentApp.openById(copy.getId());
      const bodyToReopen = docToReopen.getBody();
      renderMarkdownToDoc(bodyToReopen, markdownText, templateName, compactLayout);
      docToReopen.saveAndClose();
      
      let compactPageCount = pageCount;
      try {
        const pdfBlobTemp = copy.getAs(MimeType.PDF);
        pdfFile = outputFolder.createFile(pdfBlobTemp.setName(finalName + "_temp.pdf"));
        compactPageCount = getPdfPageCount(pdfFile.getId());
        pdfFile.setTrashed(true);
      } catch (e) {}
      
      console.log(`[CV OPTIMIZER] Compact render total page count: ${compactPageCount} page(s).`);
      
      if (compactPageCount <= targetPageCount) {
        console.log(`[CV OPTIMIZER] Success! CV portion fitted into 2 pages (${compactPageCount} total pages).`);
      } else {
        console.log(`[CV OPTIMIZER] Still ${compactPageCount} pages. Attempting ultra-compact layout to eliminate orphan spill...`);
        let ultraCompactLayout = {
          bodySize: 8.8,
          h1Size: 13.5,
          h2Size: 9.8,
          h3Size: 9.5,
          marginTop: 14,
          marginBottom: 14,
          marginLeft: 24,
          marginRight: 24,
          lineSpacing: 1.06,
          spacingBeforeH1: 6,
          spacingAfterH1: 1,
          spacingBeforeH2: 7,
          spacingAfterH2: 1.5,
          spacingBeforeH3: 3,
          spacingAfterH3: 1,
          spacingBeforeBody: 0.5,
          spacingAfterBody: 0.5,
          spacingBeforeList: 0.3,
          spacingAfterList: 0.3
        };
        const docToReopen2 = DocumentApp.openById(copy.getId());
        const bodyToReopen2 = docToReopen2.getBody();
        renderMarkdownToDoc(bodyToReopen2, markdownText, templateName, ultraCompactLayout);
        docToReopen2.saveAndClose();
      }
    }
  } else {
    // Non-CV: standard render
    renderMarkdownToDoc(body, markdownText, templateName);
    doc.saveAndClose();
  }
  
  const pdfBlob = copy.getAs(MimeType.PDF).setName(finalName + ".pdf");
  outputFolder.createFile(pdfBlob);
  return { docUrl: copy.getUrl(), pdfBlob: pdfBlob };
}

/**
 * Utility to parse PDF page count from PDF binary stream (using `/Type /Pages /Count N`)
 */
function getPdfPageCount(fileId) {
  try {
    const file = DriveApp.getFileById(fileId);
    const blob = file.getAs(MimeType.PDF);
    const data = blob.getDataAsString();
    
    // Parse standard PDF Page Tree Pages object and get Count property
    const pagesTreeMatch = data.match(/\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/);
    if (pagesTreeMatch) {
      const pageCount = parseInt(pagesTreeMatch[1], 10);
      if (pageCount > 0 && pageCount < 10) return pageCount;
    }
    
    // Fallback Page Object regex matching
    const countMatch = data.match(/\/Count\s+(\d+)/);
    if (countMatch) {
      const pageCount = parseInt(countMatch[1], 10);
      if (pageCount > 0 && pageCount < 10) return pageCount;
    }
    
    const pagesMatch = data.match(/\/Type\s*\/Page\b/g);
    if (pagesMatch) {
      return pagesMatch.length;
    }
  } catch (e) {
    console.warn("[WARN] Error parsing PDF page count: " + e.message);
  }
  return 1; // Default fallback
}

function clearBodyCompletely(body) {
  // Append a temporary paragraph at the end to make sure there's always at least one paragraph
  const tempPara = body.appendParagraph(" ");
  
  // Now remove all other elements safely
  const numChildren = body.getNumChildren();
  for (let i = numChildren - 2; i >= 0; i--) {
    try {
      body.removeChild(body.getChild(i));
    } catch (e) { /* ignore */ }
  }
  
  return tempPara;
}

function renderMarkdownToDoc(body, markdownText, templateName, layout) {
  // Clear the body completely using our robust clearance engine
  const firstParagraph = clearBodyCompletely(body);

  const isCV = templateName.includes("CV") || templateName.toLowerCase().includes("cv");

  // Layout default variables (can be adjusted dynamically)
  const cfg = layout || {
    bodySize: 10,
    h1Size: 16,
    h2Size: 11,
    h3Size: 11,
    marginTop: 24,
    marginBottom: 24,
    marginLeft: 36,
    marginRight: 36,
    lineSpacing: 1.15,
    spacingBeforeH1: 10,
    spacingAfterH1: 2,
    spacingBeforeH2: 14,
    spacingAfterH2: 3,
    spacingBeforeH3: 6,
    spacingAfterH3: 2,
    spacingBeforeBody: 2,
    spacingAfterBody: 2,
    spacingBeforeList: 1,
    spacingAfterList: 1
  };

  // Set Margins
  body.setMarginTop(cfg.marginTop);
  body.setMarginBottom(cfg.marginBottom);
  body.setMarginLeft(cfg.marginLeft);
  body.setMarginRight(cfg.marginRight);
  
  const lines = markdownText.split('\n');
  let isFirstLine = true;
  let heading2Count = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    let line = rawLine.trim();
    
    // Detect Page Break directive
    if (line === '---pagebreak---' || line === '[PAGE_BREAK]' || line === '===PAGE_BREAK===') {
      body.appendPageBreak();
      continue;
    }
    
    // Skip empty lines in CV to prevent layout breaking. Keep them in Letter with custom small paragraph height.
    if (!line) {
      if (!isCV) {
        const pSpace = body.appendParagraph(" ");
        pSpace.setSpacingBefore(0);
        pSpace.setSpacingAfter(0);
        pSpace.setFontSize(6); // Tiny font size for precise tight paragraph spacing
      }
      continue;
    }
    
    let p;
    let isHeading1 = line.startsWith('# ');
    let isHeading2 = line.startsWith('## ');
    let isHeading3 = line.startsWith('### ');
    
    // Auto-detect numbered lists and bullets (including unicode bullets •, -, *)
    let isNumberedList = /^\d+\s*\.\s+(.*)/.test(line);
    let isBulletList = /^[-*•]\s+(.*)/.test(line);
    let isListItem = isBulletList || isNumberedList;
    let indentLevel = (rawLine.search(/\S/) >= 2) ? 1 : 0;
    
    if (isFirstLine) {
      isFirstLine = false;
      p = firstParagraph;
      
      // If the first line is a bullet item, we append it and safely clean up the empty first paragraph
      if (isListItem) {
        let textVal = " ";
        if (isNumberedList) {
          textVal = line.match(/^\d+\s*\.\s+(.*)/)[1].trim() || " ";
        } else {
          textVal = line.match(/^[-*•]\s+(.*)/)[1].trim() || " ";
        }
        const item = body.appendListItem(textVal);
        
        const style = {};
        style[DocumentApp.Attribute.FONT_FAMILY] = 'Roboto';
        style[DocumentApp.Attribute.FONT_SIZE] = cfg.bodySize;
        style[DocumentApp.Attribute.FOREGROUND_COLOR] = '#2D3748';
        style[DocumentApp.Attribute.BOLD] = false; // Disable default bold inheritance
        style[DocumentApp.Attribute.SPACING_BEFORE] = cfg.spacingBeforeList;
        style[DocumentApp.Attribute.SPACING_AFTER] = cfg.spacingAfterList;
        style[DocumentApp.Attribute.LINE_SPACING] = cfg.lineSpacing;
        item.setAttributes(style);
        item.setAlignment(DocumentApp.HorizontalAlignment.JUSTIFY);
        item.setGlyphType(DocumentApp.GlyphType.BULLET); // Always enforce bullets
        if (indentLevel > 0) item.setNestingLevel(indentLevel);
        
        const txt = item.editAsText();
        txt.setFontSize(cfg.bodySize);
        txt.setFontFamily('Roboto');
        txt.setBold(false);
        txt.setForegroundColor('#2D3748');
        
        formatInlineStyles(item);
        
        try { body.removeChild(firstParagraph); } catch(e) {}
        continue;
      }
    } else {
      if (isListItem) {
        let textVal = " ";
        if (isNumberedList) {
          textVal = line.match(/^\d+\s*\.\s+(.*)/)[1].trim() || " ";
        } else {
          textVal = line.match(/^[-*•]\s+(.*)/)[1].trim() || " ";
        }
        const item = body.appendListItem(textVal);
        
        const style = {};
        style[DocumentApp.Attribute.FONT_FAMILY] = 'Roboto';
        style[DocumentApp.Attribute.FONT_SIZE] = cfg.bodySize;
        style[DocumentApp.Attribute.FOREGROUND_COLOR] = '#2D3748';
        style[DocumentApp.Attribute.BOLD] = false; // Disable default bold inheritance
        style[DocumentApp.Attribute.SPACING_BEFORE] = cfg.spacingBeforeList;
        style[DocumentApp.Attribute.SPACING_AFTER] = cfg.spacingAfterList;
        style[DocumentApp.Attribute.LINE_SPACING] = cfg.lineSpacing;
        item.setAttributes(style);
        item.setAlignment(DocumentApp.HorizontalAlignment.JUSTIFY);
        item.setGlyphType(DocumentApp.GlyphType.BULLET); // Always enforce bullets
        if (indentLevel > 0) item.setNestingLevel(indentLevel);
        
        const txt = item.editAsText();
        txt.setFontSize(cfg.bodySize);
        txt.setFontFamily('Roboto');
        txt.setBold(false);
        txt.setForegroundColor('#2D3748');
        
        formatInlineStyles(item);
        continue;
      } else {
        p = body.appendParagraph(" ");
      }
    }
    
    // Configure paragraph p
    if (isHeading1) {
      const textVal = line.substring(2).trim() || " ";
      p.setText(textVal);
      
      const style = {};
      style[DocumentApp.Attribute.FONT_FAMILY] = 'Roboto';
      style[DocumentApp.Attribute.FONT_SIZE] = cfg.h1Size;
      style[DocumentApp.Attribute.BOLD] = true;
      style[DocumentApp.Attribute.FOREGROUND_COLOR] = '#1A365D'; // Premium dark blue
      style[DocumentApp.Attribute.SPACING_BEFORE] = cfg.spacingBeforeH1;
      style[DocumentApp.Attribute.SPACING_AFTER] = cfg.spacingAfterH1;
      p.setAttributes(style);
      try {
        p.setAttributes({ [DocumentApp.Attribute.KEEP_WITH_NEXT]: true });
      } catch (e) {
        console.warn("[WARN] Could not set KEEP_WITH_NEXT on H1: " + e.message);
      }
      p.setAlignment(DocumentApp.HorizontalAlignment.LEFT);
      formatInlineStyles(p);
    } else if (isHeading2) {
      heading2Count++;
      const textVal = line.substring(3).trim() || " ";
      p.setText(textVal);
      
      const style = {};
      style[DocumentApp.Attribute.FONT_FAMILY] = 'Roboto';
      style[DocumentApp.Attribute.FONT_SIZE] = cfg.h2Size;
      style[DocumentApp.Attribute.BOLD] = true;
      
      // Keep Objet/Subject line in standard charcoal black
      if (textVal.toLowerCase().includes("objet")) {
        style[DocumentApp.Attribute.FOREGROUND_COLOR] = '#2D3748';
      } else {
        style[DocumentApp.Attribute.FOREGROUND_COLOR] = '#2B6CB0'; // Slate Blue
      }
      
      style[DocumentApp.Attribute.SPACING_BEFORE] = cfg.spacingBeforeH2;
      style[DocumentApp.Attribute.SPACING_AFTER] = cfg.spacingAfterH2;
      p.setAttributes(style);
      try {
        p.setAttributes({ [DocumentApp.Attribute.KEEP_WITH_NEXT]: true });
      } catch (e) {
        console.warn("[WARN] Could not set KEEP_WITH_NEXT on H2: " + e.message);
      }
      
      // Center the CV Title (first Heading 2 in CV, which doesn't contain "objet" or "profil")
      if (isCV && heading2Count === 1 && !textVal.toLowerCase().includes("objet") && !textVal.toLowerCase().includes("profil") && !textVal.toLowerCase().includes("note de réalisation") && !textVal.toLowerCase().includes("technical background brief")) {
        style[DocumentApp.Attribute.FONT_SIZE] = cfg.h2Size + 1; // Slightly larger for CV main title
        p.setAttributes(style);
        p.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
      } else {
        p.setAlignment(DocumentApp.HorizontalAlignment.LEFT);
      }
      formatInlineStyles(p);
    } else if (isHeading3) {
      const textVal = line.substring(4).trim() || " ";
      p.setText(textVal);
      
      const style = {};
      style[DocumentApp.Attribute.FONT_FAMILY] = 'Roboto';
      style[DocumentApp.Attribute.FONT_SIZE] = cfg.h3Size;
      style[DocumentApp.Attribute.BOLD] = true;
      style[DocumentApp.Attribute.FOREGROUND_COLOR] = '#2D3748'; // Charcoal
      style[DocumentApp.Attribute.SPACING_BEFORE] = cfg.spacingBeforeH3;
      style[DocumentApp.Attribute.SPACING_AFTER] = cfg.spacingAfterH3;
      p.setAttributes(style);
      try {
        p.setAttributes({ [DocumentApp.Attribute.KEEP_WITH_NEXT]: true });
      } catch (e) {
        console.warn("[WARN] Could not set KEEP_WITH_NEXT on H3: " + e.message);
      }
      p.setAlignment(DocumentApp.HorizontalAlignment.LEFT);
      formatInlineStyles(p);
    } else {
      const isBlockquote = line.startsWith('> ');
      const textVal = (isBlockquote ? line.substring(2) : line).trim() || " ";
      p.setText(textVal);
      
      const style = {};
      style[DocumentApp.Attribute.FONT_FAMILY] = 'Roboto';
      style[DocumentApp.Attribute.FONT_SIZE] = cfg.bodySize;
      style[DocumentApp.Attribute.FOREGROUND_COLOR] = isBlockquote ? '#0F172A' : '#2D3748';
      style[DocumentApp.Attribute.BOLD] = false; // Disable default bold inheritance
      style[DocumentApp.Attribute.SPACING_BEFORE] = isBlockquote ? 4 : cfg.spacingBeforeBody;
      style[DocumentApp.Attribute.SPACING_AFTER] = isBlockquote ? 4 : cfg.spacingAfterBody;
      style[DocumentApp.Attribute.LINE_SPACING] = cfg.lineSpacing;
      p.setAttributes(style);
      
      const txt = p.editAsText();
      txt.setFontSize(cfg.bodySize);
      txt.setFontFamily('Roboto');
      txt.setBold(false);
      txt.setForegroundColor(isBlockquote ? '#0F172A' : '#2D3748');
      if (isBlockquote) {
        p.setIndentStart(14);
        p.setIndentFirstLine(14);
      }
      
      // Right-align date line in cover letter & memo (FR & EN) — NEVER match contact lines containing "|"
      const isDateLine = !textVal.includes('|') &&
                         /^(?:[A-Za-z\u00C0-\u017F\s-]+),\s*(?:le\s+\d{1,2}\s+[a-z\u00C0-\u017F]+|[a-z\u00C0-\u017F]+\s+\d{1,2},?)\s+\d{4}$/i.test(textVal);
      if (isDateLine) {
        p.setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
      } else {
        p.setAlignment(DocumentApp.HorizontalAlignment.JUSTIFY);
      }
      
      formatInlineStyles(p);
    }
  }
}

function formatInlineStyles(element) {
  let text = element.getText();
  let hasBold = text.includes('**');
  let hasItalic = /\*[^*\n]+\*/.test(text);
  let hasMarkdownLink = text.includes('[');
  let hasUrl = /https?:\/\/[^\s)]+/i.test(text);
  let hasPlainLink = text.toLowerCase().includes('linkedin.com') || text.toLowerCase().includes('github.com');
  let hasEmail = text.includes('@');
  if (!hasBold && !hasItalic && !hasMarkdownLink && !hasUrl && !hasPlainLink && !hasEmail) return;
  
  const textElement = element.editAsText();
  
  // Read existing element-level attributes for base formatting preservation
  let baseFontSize = 10;
  let baseFontFamily = 'Roboto';
  let baseColor = '#2D3748';
  
  try {
    const size = element.getAttributes()[DocumentApp.Attribute.FONT_SIZE];
    if (size) baseFontSize = size;
    const family = element.getAttributes()[DocumentApp.Attribute.FONT_FAMILY];
    if (family) baseFontFamily = family;
    const color = element.getAttributes()[DocumentApp.Attribute.FOREGROUND_COLOR];
    if (color) baseColor = color;
  } catch (e) { /* ignore and use standard fallbacks */ }

  // 1. Process Markdown Links: [Link Text](URL)
  let linkRegex = /\[([^\]]+)\]\(([^)]+)\)/g;
  let linkMatch;
  while ((linkMatch = linkRegex.exec(text)) !== null) {
    const fullMatch = linkMatch[0];
    const linkText = linkMatch[1];
    const linkUrl = linkMatch[2];
    
    const currentText = element.getText();
    const startIdx = currentText.indexOf(fullMatch);
    if (startIdx !== -1) {
      textElement.deleteText(startIdx, startIdx + fullMatch.length - 1);
      textElement.insertText(startIdx, linkText);
      
      textElement.setLinkUrl(startIdx, startIdx + linkText.length - 1, linkUrl);
      textElement.setForegroundColor(startIdx, startIdx + linkText.length - 1, '#2B6CB0');
      textElement.setUnderline(startIdx, startIdx + linkText.length - 1, true);
      textElement.setFontSize(startIdx, startIdx + linkText.length - 1, baseFontSize);
      textElement.setFontFamily(startIdx, startIdx + linkText.length - 1, baseFontFamily);
      
      text = element.getText();
      linkRegex.lastIndex = 0;
    }
  }
  
  // 2. Process Bold Text: **bold text**
  text = element.getText();
  let boldRegex = /\*\*(.*?)\*\*/g;
  let boldMatch;
  while ((boldMatch = boldRegex.exec(text)) !== null) {
    const fullMatch = boldMatch[0];
    const boldText = boldMatch[1];
    
    const currentText = element.getText();
    const startIdx = currentText.indexOf(fullMatch);
    if (startIdx !== -1) {
      textElement.deleteText(startIdx, startIdx + fullMatch.length - 1);
      textElement.insertText(startIdx, boldText);
      
      textElement.setBold(startIdx, startIdx + boldText.length - 1, true);
      
      // Preserve original text color if it's part of an Objet heading or sender info block
      let highlightColor = '#2B6CB0';
      if (text.toLowerCase().includes("objet") || baseColor === '#1A365D') {
        highlightColor = baseColor;
      }
      textElement.setForegroundColor(startIdx, startIdx + boldText.length - 1, highlightColor);
      textElement.setFontSize(startIdx, startIdx + boldText.length - 1, baseFontSize);
      textElement.setFontFamily(startIdx, startIdx + boldText.length - 1, baseFontFamily);
      
      text = element.getText();
      boldRegex.lastIndex = 0;
    }
  }

  // 2.5. Process Italic Text: *italic text*
  text = element.getText();
  let italicRegex = /\*([^*\n]+)\*/g;
  let italicMatch;
  while ((italicMatch = italicRegex.exec(text)) !== null) {
    const fullMatch = italicMatch[0];
    const italicText = italicMatch[1];
    const currentText = element.getText();
    const startIdx = currentText.indexOf(fullMatch);
    if (startIdx !== -1) {
      textElement.deleteText(startIdx, startIdx + fullMatch.length - 1);
      textElement.insertText(startIdx, italicText);
      textElement.setItalic(startIdx, startIdx + italicText.length - 1, true);
      textElement.setFontSize(startIdx, startIdx + italicText.length - 1, baseFontSize);
      textElement.setFontFamily(startIdx, startIdx + italicText.length - 1, baseFontFamily);
      text = element.getText();
      italicRegex.lastIndex = 0;
    }
  }

  // 3. Process Generic URLs & Plain LinkedIn / GitHub Links
  text = element.getText();
  let urlRegex = /(?:https?:\/\/[^\s,;)]+|linkedin\.com\/in\/[^\s,|]+|github\.com\/[^\s,|]+)/gi;
  let urlMatch;
  while ((urlMatch = urlRegex.exec(text)) !== null) {
    const fullMatch = urlMatch[0];
    const startIdx = text.indexOf(fullMatch);
    if (startIdx !== -1) {
      const endIdx = startIdx + fullMatch.length - 1;
      let destinationUrl = fullMatch;
      if (!destinationUrl.startsWith('http://') && !destinationUrl.startsWith('https://')) {
        destinationUrl = 'https://' + destinationUrl;
      }
      textElement.setLinkUrl(startIdx, endIdx, destinationUrl);
      textElement.setForegroundColor(startIdx, endIdx, '#2B6CB0');
      textElement.setUnderline(startIdx, endIdx, true);
      textElement.setFontSize(startIdx, endIdx, baseFontSize);
      textElement.setFontFamily(startIdx, endIdx, baseFontFamily);
    }
  }

  // 4. Process Plain Email Addresses to make them clickable
  text = element.getText();
  let emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  let emailMatch;
  while ((emailMatch = emailRegex.exec(text)) !== null) {
    const fullMatch = emailMatch[0];
    const startIdx = text.indexOf(fullMatch);
    if (startIdx !== -1) {
      const endIdx = startIdx + fullMatch.length - 1;
      textElement.setLinkUrl(startIdx, endIdx, "mailto:" + fullMatch);
      textElement.setForegroundColor(startIdx, endIdx, '#2B6CB0');
      textElement.setUnderline(startIdx, endIdx, true);
      textElement.setFontSize(startIdx, endIdx, baseFontSize);
      textElement.setFontFamily(startIdx, endIdx, baseFontFamily);
    }
  }
}

/**
 * Rolling Job Processed Properties
 */
function isJobProcessed(jobId) {
  if (!jobId) return false;
  const props = PropertiesService.getScriptProperties();
  const processed = JSON.parse(props.getProperty('PROCESSED_JOB_IDS') || '[]');
  return processed.indexOf(jobId) !== -1;
}

/**
 * Scan the tracking sheet to look up a previously processed job by its ID.
 * Returns the job details if found, or null if not found.
 */
function findJobInSheet(folder, jobId) {
  if (!jobId) return null;
  try {
    const files = folder.getFilesByName(TRACKING_SHEET_NAME);
    if (!files.hasNext()) return null;
    
    const sheetFile = SpreadsheetApp.openById(files.next().getId());
    const sheet = sheetFile.getSheets()[0];
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return null;
    
    const lastCol = sheet.getLastColumn();
    const data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    
    // Search from bottom to top (most recent first)
    for (let i = data.length - 1; i >= 0; i--) {
      const row = data[i];
      const offerUrl = row[6] || "";
      if (offerUrl) {
        const rowJobId = getJobId(offerUrl);
        if (rowJobId === jobId) {
          let scoreVal = row[4];
          if (typeof scoreVal === 'number') {
            if (scoreVal <= 1.0) {
              scoreVal = Math.round(scoreVal * 100) + "%";
            } else {
              scoreVal = scoreVal + "%";
            }
          } else {
            scoreVal = String(scoreVal || "");
            if (scoreVal && !scoreVal.includes('%')) {
              scoreVal = scoreVal + "%";
            }
          }
          return {
            date: row[0],
            source: row[1],
            company: row[2],
            position: row[3],
            score: scoreVal,
            status: row[5],
            url: row[6],
            cvUrl: row[7] || "",
            lmUrl: row[8] || "",
            memoUrl: row[9] || "",
            originalUrl: row[10] || "",
            reasoning: row[11] || ""
          };
        }
      }
    }
  } catch (e) {
    console.warn(`[WARN] Error scanning spreadsheet for duplicate jobId ${jobId}: ${e.message}`);
  }
  return null;
}

function markJobProcessed(jobId) {
  if (!jobId) return;
  const props = PropertiesService.getScriptProperties();
  const processed = JSON.parse(props.getProperty('PROCESSED_JOB_IDS') || '[]');
  if (processed.indexOf(jobId) === -1) {
    processed.push(jobId);
    if (processed.length > 300) processed.shift();
    props.setProperty('PROCESSED_JOB_IDS', JSON.stringify(processed));
  }
}

/**
 * HelloWork click-tracking redirect resolver
 */
function resolveRedirects(url) {
  let currentUrl = url;
  let redirectCount = 0;
  while (redirectCount < 5) {
    try {
      const response = UrlFetchApp.fetch(currentUrl, {
        'followRedirects': false,
        'muteHttpExceptions': true,
        'headers': {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        }
      });
      const code = response.getResponseCode();
      if (code >= 300 && code < 400) {
        const headers = response.getHeaders();
        const location = headers['Location'] || headers['location'];
        if (location) {
          if (location.startsWith('/')) {
            const domain = currentUrl.match(/^https?:\/\/[^\/]+/)[0];
            currentUrl = domain + location;
          } else {
            currentUrl = location;
          }
          redirectCount++;
          continue;
        }
      }
      break;
    } catch (e) {
      console.error("[ERROR] Redirect resolution: " + e.message);
      break;
    }
  }
  return currentUrl;
}

/**
 * Decodes HelloWork base64url tracking click URL to its real destination URL.
 */
function decodeHelloworkTrackingUrl(url) {
  if (!url || !url.includes('emails.hellowork.com/clic')) return url;
  try {
    const parts = url.split('/');
    const lastPart = parts[parts.length - 1];
    if (!lastPart) return url;
    
    // Replace URL-safe base64 characters
    const base64Str = lastPart.replace(/-/g, '+').replace(/_/g, '/');
    const decodedBytes = Utilities.base64Decode(base64Str);
    const decodedStr = Utilities.newBlob(decodedBytes).getDataAsString('UTF-8');
    
    const httpsIndex = decodedStr.indexOf('https://');
    if (httpsIndex !== -1) {
      return decodedStr.substring(httpsIndex);
    }
  } catch (e) {
    console.error("[ERROR] Decoding HelloWork tracking URL: " + e.message);
  }
  return url;
}

/**
 * URL Sanitizers
 */
function cleanUrl(url) {
  if (!url) return "";
  let clean = url.trim();
  
  // First, if the URL is completely encoded or has encoded parts, decode it
  try {
    const decoded = decodeURIComponent(clean);
    // If it contains a nested linkedin or hellowork URL, extract it
    const nestedMatch = decoded.match(/(https?:\/\/(?:www\.)?(?:linkedin\.com|hellowork\.com)[^\s"'<>]+)/i);
    if (nestedMatch) {
      clean = nestedMatch[1];
    }
  } catch (e) {}

  if (clean.includes('linkedin.com/comm/jobs/view/')) {
    clean = clean.replace('linkedin.com/comm/jobs/view/', 'linkedin.com/jobs/view/');
  }
  if (clean.includes('urlRedirection=')) {
    const match = clean.match(/urlRedirection=([^&]+)/);
    if (match) {
      try {
        clean = decodeURIComponent(match[1]);
      } catch (e) { /* ignore and use original */ }
    }
  }
  // Always strip query string (? and everything after) to avoid redirect walls and tracking params
  const qIndex = clean.indexOf('?');
  if (qIndex !== -1) {
    clean = clean.substring(0, qIndex);
  }
  return clean;
}

function getJobId(url) {
  if (!url) return "";
  const clean = cleanUrl(url);
  const liMatch = clean.match(/\/view\/(\d+)/);
  if (liMatch) return "LI_" + liMatch[1];
  
  const hwMatch = clean.match(/(?:offre-|emplois\/)(\d+)/);
  if (hwMatch) return "HW_" + hwMatch[1];
  
  return clean;
}

function logToSheet(folder, job, cvUrl, lmUrl, memoUrl) {
  let sheetFile; const files = folder.getFilesByName(TRACKING_SHEET_NAME);
  
  let status = "Rejetée";
  if (cvUrl && lmUrl && memoUrl) {
    status = "Acceptée";
  } else if (job.isEmailFallback) {
    status = "Rejetée (sur email, à revoir)";
  }
  
  const headers = ["Date", "Source", "Entreprise", "Poste", "Score", "Statut", "Salaire", "Lien Offre", "Lien CV (Doc)", "Lien Lettre (Doc)", "Lien Mémo (Doc)", "Lien Origine", "Analyse"];
  
  let sheet;
  if (files.hasNext()) { 
    sheetFile = SpreadsheetApp.openById(files.next().getId()); 
    sheet = sheetFile.getSheets()[0];
    if (sheet.getName() !== TRACKING_TAB_NAME) {
      sheet.setName(TRACKING_TAB_NAME);
    }
    
    // Auto-update spreadsheet headers in-place if they don't match the new layout
    const lastCol = sheet.getLastColumn();
    const existingHeaders = lastCol > 0 ? sheet.getRange(1, 1, 1, Math.max(lastCol, headers.length)).getValues()[0] : [];
    
    // Check if we need to insert the "Lien Mémo (Doc)" column (column 10) dynamically to preserve historical rows
    if (lastCol === 11 && existingHeaders[9] === "Lien Origine") {
      sheet.insertColumnBefore(10);
      console.log(`[UPGRADE] Dynamically inserted column J (10th column) for 'Lien Mémo (Doc)'.`);
    }
    
    // Check if we need to insert the "Salaire" column (column 7) dynamically to preserve historical rows
    const updatedCol = sheet.getLastColumn();
    const updatedHeaders = updatedCol > 0 ? sheet.getRange(1, 1, 1, Math.max(updatedCol, headers.length)).getValues()[0] : [];
    if (updatedHeaders[6] === "Lien Offre") {
      sheet.insertColumnBefore(7);
      console.log(`[UPGRADE] Dynamically inserted column G (7th column) for 'Salaire'.`);
    }
    
    let needsUpdate = false;
    if (sheet.getLastColumn() < headers.length) {
      needsUpdate = true;
    } else {
      const currentHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
      for (let i = 0; i < headers.length; i++) {
        if (currentHeaders[i] !== headers[i]) {
          needsUpdate = true;
          break;
        }
      }
    }
    if (needsUpdate) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      console.log(`[UPDATE] Spreadsheet headers updated successfully to match the 13-column layout.`);
    }
  } 
  else {
    sheetFile = SpreadsheetApp.create(TRACKING_SHEET_NAME);
    folder.addFile(DriveApp.getFileById(sheetFile.getId()));
    DriveApp.getRootFolder().removeFile(DriveApp.getFileById(sheetFile.getId()));
    sheet = sheetFile.getSheets()[0];
    sheet.setName(TRACKING_TAB_NAME);
    sheet.appendRow(headers);
    getOrCreateManualJobsSheet(sheetFile);
  }
  
  const now = new Date();
  const dateTimeStr = now.toLocaleDateString() + " " + now.toLocaleTimeString();
  const rowValues = [dateTimeStr, job.source, job.company, job.position, job.score + "%", status, job.salary || "?", job.url, cvUrl, lmUrl, memoUrl, job.originalUrl || "", job.reasoning];
  
  // Try to find if this jobId already has a row to update in-place instead of creating duplicates
  const jobId = getJobId(job.url);
  let targetRowIndex = -1;
  if (jobId) {
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      // Index for Lien Offre is now 8 (1-based index) because we inserted Salaire before it
      const urls = sheet.getRange(2, 8, lastRow - 1, 1).getValues();
      for (let i = 0; i < urls.length; i++) {
        if (getJobId(urls[i][0]) === jobId) {
          targetRowIndex = i + 2; // 2-based because range starts at row 2
          break;
        }
      }
    }
  }
  
  if (targetRowIndex !== -1) {
    sheet.getRange(targetRowIndex, 1, 1, headers.length).setValues([rowValues]);
    console.log(`[SHEET] Updated existing row ${targetRowIndex} for ${job.company} with status: ${status}`);
  } else {
    sheet.appendRow(rowValues);
    console.log(`[SHEET] Appended new row for ${job.company} with status: ${status}`);
  }
}

function callGemini(prompt, cfgOptions = {}) {
  const primaryModel = cfgOptions.model || GEMINI_FAST_MODEL;
  const fallbackModel = (primaryModel !== GEMINI_FAST_MODEL) ? GEMINI_FAST_MODEL : null;
  const maxTokens = cfgOptions.maxOutputTokens || 16384;
  const temp = (cfgOptions.temperature !== undefined) ? cfgOptions.temperature : 0.25;
  const modelsToTry = fallbackModel ? [primaryModel, fallbackModel] : [primaryModel];

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const activeModel = modelsToTry[mIdx];
    const url = `https://generativelanguage.googleapis.com/v1/models/${activeModel}:generateContent?key=${GEMINI_API_KEY}`;
    const options = {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens, temperature: temp }
      }),
      muteHttpExceptions: true
    };

    const retries = 3;
    let delayMs = 2000;

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = UrlFetchApp.fetch(url, options);
        const code = response.getResponseCode();

        if (code === 404) {
          console.warn(`[WARN] Model ${activeModel} returned 404. Falling back if available...`);
          break;
        }
        if (code === 429 || code === 503) {
          console.warn(`[WARN] Gemini API (${activeModel}) Rate Limit / Busy (${code}) on attempt ${attempt}/${retries}. Retrying in ${delayMs}ms...`);
          Utilities.sleep(delayMs);
          delayMs *= 2.5;
          continue;
        }

        const responseText = response.getContentText();
        let json;
        try {
          json = JSON.parse(responseText);
        } catch (err) {
          console.error(`[ERROR] JSON parsing failed for response text (${activeModel}). Attempt ${attempt}/${retries}.`);
          if (attempt < retries) {
            Utilities.sleep(delayMs);
            delayMs *= 2;
            continue;
          }
          break;
        }

        if (json.error) {
          console.error(`[ERROR] Gemini API (${activeModel}) returned error: ${json.error.message} (Code: ${json.error.code})`);
          if (json.error.code === 404) break;
          if (attempt < retries) {
            Utilities.sleep(delayMs);
            delayMs *= 2;
            continue;
          }
          break;
        }

        if (!json.candidates || json.candidates.length === 0 || !json.candidates[0].content || !json.candidates[0].content.parts || json.candidates[0].content.parts.length === 0) {
          console.error(`[ERROR] Invalid Gemini API payload structure (${activeModel}). Attempt ${attempt}/${retries}.`);
          if (attempt < retries) {
            Utilities.sleep(delayMs);
            delayMs *= 2;
            continue;
          }
          break;
        }

        const outputText = json.candidates[0].content.parts[0].text;
        const match = outputText.match(/\{[\s\S]*\}/);
        return JSON.parse(match ? match[0] : outputText);
      } catch (e) {
        console.error(`[ERROR] Exception calling Gemini API (${activeModel}) on attempt ${attempt}/${retries}: ${e.message}`);
        if (attempt < retries) {
          Utilities.sleep(delayMs);
          delayMs *= 2;
          continue;
        }
      }
    }
  }
  return null;
}

function extractJobUrls(text) {
  const regex = /https:\/\/[^\s"<>]+/g;
  const matches = text.match(regex) || [];
  const seen = new Set();
  return matches.filter(url => {
    let decodedUrl = url;
    try {
      decodedUrl = decodeURIComponent(url);
    } catch (e) {}

    // --- LinkedIn job links only ---
    if (url.includes('linkedin.com/') || decodedUrl.includes('linkedin.com/')) {
      // Must contain /jobs/view/ (real job page) - NOT /company/, /in/, /comm/company/
      if (!decodedUrl.includes('/jobs/view/') && !decodedUrl.includes('/comm/jobs/view/')) return false;
      const clean = cleanUrl(url);
      if (!clean) return false;
      if (seen.has(clean)) return false;
      seen.add(clean);
      return true;
    }
    // --- HelloWork job links only ---
    if (url.includes('hellowork.com') || decodedUrl.includes('hellowork.com')) {
      // Must be a click-tracking link OR a real job/search page
      const isClickTracking = decodedUrl.includes('emails.hellowork.com/clic/');
      const isJobPage = decodedUrl.includes('/emplois/') || decodedUrl.includes('/offre-');
      // /home/redirect is a bare redirect with no path — skip /redirection and all nav pages
      const isBareRedirect = /\/home\/redirect(\?|$)/.test(decodedUrl);
      if (!isClickTracking && !isJobPage && !isBareRedirect) return false;
      // Exclude navigation / footer / account pages
      const navPatterns = ['/fr-fr/', '/page/', '/candidat/', '/company/', '/entreprise/', 'instagram.com', 'facebook.com'];
      if (navPatterns.some(p => decodedUrl.includes(p))) return false;
      const clean = cleanUrl(url);
      if (!clean) return false;
      if (seen.has(clean)) return false;
      seen.add(clean);
      return true;
    }
    return false;
  });
}

function getOrCreateFolder(name) {
  const folders = DriveApp.getRootFolder().getFoldersByName(name);
  return folders.hasNext() ? folders.next() : DriveApp.getRootFolder().createFolder(name);
}

function getOrCreateFolderIn(parent, name) {
  const folders = parent.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : parent.createFolder(name);
}

function readAnyFileIn(folder, fileName) {
  const files = folder.getFilesByName(fileName);
  if (!files.hasNext()) return null;
  const file = files.next();
  const mime = file.getMimeType();
  if (mime === MimeType.GOOGLE_DOCS) {
    return DocumentApp.openById(file.getId()).getBody().getText();
  } else {
    return file.getBlob().getDataAsString('UTF-8');
  }
}

/**
 * Parses and verifies if the salary is below the minimum annual threshold.
 */
function isSalaryBelow50k(salaryStr) {
  if (!salaryStr || salaryStr === "?") return false;
  const normalized = salaryStr.toLowerCase().replace(/\s/g, '');
  const numbers = normalized.match(/\d+/g);
  if (!numbers) return false;
  
  const annualValues = numbers.map(numStr => {
    let val = parseInt(numStr, 10);
    if (val < 100) {
      val = val * 1000;
    }
    if (normalized.includes('mois') || normalized.includes('mensuel') || normalized.includes('/m')) {
      val = val * 12;
    }
    return val;
  });
  
  const maxSalary = Math.max(...annualValues);
  if (maxSalary > 0 && maxSalary < 50000) {
    return true;
  }
  return false;
}

// --- GOOGLE SHEETS MANUAL JOBS PIPELINE & MENU ---

/**
 * Ensures the 'Offres Manuelles' tab exists with proper headers, formatting and guidance.
 */
function getOrCreateManualJobsSheet(sheetFile) {
  let manualSheet = sheetFile.getSheetByName(MANUAL_JOBS_SHEET_NAME);
  const headers = [
    "URL de l'offre",
    "Forcer (Oui/Non)",
    "Statut",
    "Score",
    "Entreprise",
    "Poste",
    "Lien CV (Doc)",
    "Lien Lettre (Doc)",
    "Lien Mémo (Doc)",
    "Date Traitement",
    "Remarques / Erreurs"
  ];
  
  if (!manualSheet) {
    manualSheet = sheetFile.insertSheet(MANUAL_JOBS_SHEET_NAME);
    manualSheet.appendRow(headers);
    
    // Style headers
    const headerRange = manualSheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#1a365d");
    headerRange.setFontColor("#ffffff");
    headerRange.setFontWeight("bold");
    headerRange.setHorizontalAlignment("center");
    
    manualSheet.setFrozenRows(1);
    
    // Column widths
    manualSheet.setColumnWidth(1, 350); // URL
    manualSheet.setColumnWidth(2, 130); // Forcer
    manualSheet.setColumnWidth(3, 200); // Statut
    manualSheet.setColumnWidth(4, 75);  // Score
    manualSheet.setColumnWidth(5, 170); // Entreprise
    manualSheet.setColumnWidth(6, 230); // Poste
    manualSheet.setColumnWidth(7, 180); // Lien CV
    manualSheet.setColumnWidth(8, 180); // Lien LM
    manualSheet.setColumnWidth(9, 180); // Lien Memo
    manualSheet.setColumnWidth(10, 150); // Date
    manualSheet.setColumnWidth(11, 280); // Remarques
    
    // Helper example row
    manualSheet.appendRow([
      "https://www.hellowork.com/fr-fr/emplois/exemple.html",
      "Oui",
      "💡 Exemple (remplacez par vos URLs)",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "Collez vos URLs en colonne A, puis cliquez sur HelloApply > Traiter les URLs"
    ]);
    manualSheet.getRange(2, 1, 1, headers.length).setFontStyle("italic").setFontColor("#718096");
    console.log(`[MANUAL] Onglet '${MANUAL_JOBS_SHEET_NAME}' créé avec succès.`);
  }
  return manualSheet;
}

/**
 * Initialises or verifies the Google Sheets tracking tabs and menu.
 * Renames the first tab to 'Suivi candidatures' and creates 'Offres Manuelles'.
 */
function initManualJobsTab() {
  const root = getOrCreateFolder(ROOT_FOLDER_NAME);
  const outputFolder = getOrCreateFolderIn(root, OUTPUT_FOLDER_NAME);
  let files = outputFolder.getFilesByName(TRACKING_SHEET_NAME);
  let sheetFile;
  
  const headers = ["Date", "Source", "Entreprise", "Poste", "Score", "Statut", "Salaire", "Lien Offre", "Lien CV (Doc)", "Lien Lettre (Doc)", "Lien Mémo (Doc)", "Lien Origine", "Analyse"];
  
  if (!files.hasNext()) {
    console.log("[MANUAL] Création du tableur de suivi 'Suivi_Candidatures'...");
    sheetFile = SpreadsheetApp.create(TRACKING_SHEET_NAME);
    outputFolder.addFile(DriveApp.getFileById(sheetFile.getId()));
    DriveApp.getRootFolder().removeFile(DriveApp.getFileById(sheetFile.getId()));
    const firstSheet = sheetFile.getSheets()[0];
    firstSheet.setName(TRACKING_TAB_NAME);
    firstSheet.appendRow(headers);
  } else {
    sheetFile = SpreadsheetApp.openById(files.next().getId());
    const firstSheet = sheetFile.getSheets()[0];
    if (firstSheet.getName() !== TRACKING_TAB_NAME) {
      firstSheet.setName(TRACKING_TAB_NAME);
    }
  }
  
  getOrCreateManualJobsSheet(sheetFile);
  
  // Install custom menu trigger for the spreadsheet if not already present
  try {
    const triggers = ScriptApp.getProjectTriggers();
    let triggerExists = false;
    triggers.forEach(t => {
      if (t.getHandlerFunction() === 'onSpreadsheetOpen' && t.getTriggerSourceId() === sheetFile.getId()) {
        triggerExists = true;
      }
    });
    if (!triggerExists) {
      ScriptApp.newTrigger('onSpreadsheetOpen')
        .forSpreadsheet(sheetFile)
        .onOpen()
        .create();
    }
  } catch (e) {
    console.warn(`[TRIGGER NOTE] ${e.message}`);
  }
  
  console.log(`✅ [MANUAL] Tableur initialisé avec succès ! Onglet 1: '${TRACKING_TAB_NAME}', Onglet 2: '${MANUAL_JOBS_SHEET_NAME}'.`);
}

/**
 * Menu hook when opening the spreadsheet (works with container-bound or installable trigger).
 */
function onSpreadsheetOpen() {
  try {
    const ui = SpreadsheetApp.getUi();
    ui.createMenu('🤖 HelloApply')
      .addItem('▶️ Traiter les URLs manuelles', 'processManualJobsFromSheet')
      .addSeparator()
      .addItem('🔄 Initialiser / Vérifier les onglets', 'initManualJobsTab')
      .addToUi();
  } catch (e) {
    console.warn(`[UI MENU] Note: ${e.message}`);
  }
}

/**
 * Native spreadsheet onOpen hook.
 */
function onOpen(e) {
  onSpreadsheetOpen();
}

/**
 * Processes a single job URL through the full HelloApply pipeline.
 * @param {string} rawUrl - The job offer URL (HelloWork, LinkedIn, or any web URL).
 * @param {Object} options - Options including forceApply, folders, templates.
 */
function processSingleJobUrl(rawUrl, options) {
  const forceApply = options.forceApply !== false;
  const inputFolder = options.inputFolder;
  const outputFolder = options.outputFolder;
  const masterCV = options.masterCV;
  const cvTemplateText = options.cvTemplateText;
  const letterTemplateText = options.letterTemplateText;
  
  let decodedUrl = decodeHelloworkTrackingUrl(rawUrl);
  let url = cleanUrl(decodedUrl);
  
  // Resolve click-tracking redirections for HelloWork
  if (url.includes('emails.hellowork.com/clic') || url.includes('hellowork.com/redirect')) {
    console.log(`[RESOLVING] Resolving redirect for: ${url}`);
    const resolved = resolveRedirects(url);
    if (resolved && resolved !== url) {
      url = cleanUrl(resolved);
    }
  }
  
  let source = "Web";
  if (url.includes("hellowork.com")) source = "HelloWork";
  else if (url.includes("linkedin.com")) source = "LinkedIn";
  else if (url.includes("welcometothejungle.com")) source = "WTTJ";
  else if (url.includes("apec.fr")) source = "APEC";
  else if (url.includes("francetravail.fr")) source = "FranceTravail";

  const jobId = getJobId(url);
  console.log(`[PROCESS URL] Source: ${source} | Job ID: ${jobId} | URL: ${url}`);
  
  let description = fetchJobDescription(url);
  if (!description || description === "authWall") {
    console.warn(`[WARN] Could not fetch clean page for ${url}`);
    return { success: false, error: "Page protégée par login wall ou contenu inaccessible." };
  }
  
  // Pass forceApply to analyzeAndTailor to ensure complete documents are generated
  const analysis = analyzeAndTailor(description, masterCV, cvTemplateText, letterTemplateText, url, forceApply);
  if (!analysis) {
    return { success: false, error: "Échec de l'analyse IA Gemini." };
  }
  
  analysis.url = url;
  analysis.originalUrl = rawUrl;
  analysis.source = source;
  analysis.raw_description = description;
  analysis.isEmailFallback = false;
  
  const isMatch = analysis.decision === "Postuler" && analysis.score >= MIN_MATCH_SCORE;
  
  if (forceApply || isMatch) {
    const docUrls = processJob(inputFolder, outputFolder, analysis);
    markJobProcessed(jobId);
    return {
      success: true,
      analysis: analysis,
      docUrls: docUrls
    };
  } else {
    logToSheet(outputFolder, analysis, "", "", "");
    markJobProcessed(jobId);
    return {
      success: false,
      analysis: analysis,
      error: `Score insuffisant (${analysis.score}% < ${MIN_MATCH_SCORE}%)`
    };
  }
}

/**
 * Scans the 'Offres Manuelles' tab of Suivi_Candidatures, processes all pending URLs,
 * generates tailored CV/LM/Memo + Gmail drafts, and updates the spreadsheet with live links.
 */
function processManualJobsFromSheet() {
  const root = getOrCreateFolder(ROOT_FOLDER_NAME);
  const inputFolder = getOrCreateFolderIn(root, INPUT_FOLDER_NAME);
  const outputFolder = getOrCreateFolderIn(root, OUTPUT_FOLDER_NAME);
  
  const files = outputFolder.getFilesByName(TRACKING_SHEET_NAME);
  if (!files.hasNext()) {
    console.log("[MANUAL] Aucune feuille de suivi trouvée.");
    return { success: false, message: "Feuille de suivi non trouvée." };
  }
  
  const sheetFile = SpreadsheetApp.openById(files.next().getId());
  const manualSheet = getOrCreateManualJobsSheet(sheetFile);
  
  const masterCV = readAnyFileIn(inputFolder, CANDIDATE_PROFILE.masterCvName);
  const cvTemplateText = readAnyFileIn(inputFolder, CANDIDATE_PROFILE.templateCvName);
  const letterTemplateText = readAnyFileIn(inputFolder, CANDIDATE_PROFILE.templateLetterName);

  if (!masterCV) {
    console.error("[ERROR] Master CV introuvable dans input/.");
    return { success: false, message: "Master CV introuvable." };
  }
  
  const lastRow = manualSheet.getLastRow();
  if (lastRow < 2) {
    console.log("[MANUAL] Aucune ligne à traiter dans 'Offres Manuelles'.");
    return { success: true, count: 0 };
  }
  
  const data = manualSheet.getRange(2, 1, lastRow - 1, 11).getValues();
  let processedCount = 0;
  
  for (let i = 0; i < data.length; i++) {
    const rowNum = i + 2;
    const rawUrl = (data[i][0] || "").toString().trim();
    const forceStr = (data[i][1] || "").toString().trim().toLowerCase();
    const status = (data[i][2] || "").toString().trim();
    
    // Skip empty URLs, placeholder comments, or already completed rows
    if (!rawUrl || rawUrl.startsWith("💡") || rawUrl.startsWith("#") || status.startsWith("✅")) {
      continue;
    }
    
    const forceApply = forceStr !== "non" && forceStr !== "no" && forceStr !== "false";
    
    console.log(`[MANUAL] Ligne ${rowNum} : Traitement de ${rawUrl} (Forcer: ${forceApply})`);
    manualSheet.getRange(rowNum, 3).setValue("⏳ Traitement en cours...").setFontStyle("italic");
    SpreadsheetApp.flush();
    
    try {
      const res = processSingleJobUrl(rawUrl, {
        forceApply: forceApply,
        inputFolder: inputFolder,
        outputFolder: outputFolder,
        masterCV: masterCV,
        cvTemplateText: cvTemplateText,
        letterTemplateText: letterTemplateText
      });
      
      const now = new Date();
      const dateStr = now.toLocaleDateString() + " " + now.toLocaleTimeString();
      
      if (res.success) {
        const analysis = res.analysis;
        manualSheet.getRange(rowNum, 3, 1, 9).setValues([[
          `✅ Candidature générée`,
          analysis.score + "%",
          analysis.company,
          analysis.position,
          res.docUrls.cvDocUrl || "",
          res.docUrls.lmDocUrl || "",
          res.docUrls.memoDocUrl || "",
          dateStr,
          analysis.reasoning ? analysis.reasoning.substring(0, 300) : ""
        ]]).setFontStyle("normal").setFontColor("#000000");
        processedCount++;
      } else if (res.analysis) {
        const analysis = res.analysis;
        manualSheet.getRange(rowNum, 3, 1, 9).setValues([[
          `⚠️ Rejeté (${analysis.score}%)`,
          analysis.score + "%",
          analysis.company,
          analysis.position,
          "",
          "",
          "",
          dateStr,
          `Score insuffisant (${analysis.score}% < ${MIN_MATCH_SCORE}%). Indiquez 'Oui' en colonne B pour forcer la candidature.`
        ]]).setFontStyle("normal").setFontColor("#000000");
      } else {
        manualSheet.getRange(rowNum, 3).setValue("❌ Erreur").setFontStyle("normal");
        manualSheet.getRange(rowNum, 11).setValue(res.error || "Impossible d'extraire le contenu de l'offre");
      }
      SpreadsheetApp.flush();
      Utilities.sleep(1500); // Throttling
    } catch (err) {
      console.error(`[MANUAL ERROR] Ligne ${rowNum}: ${err.message}`);
      manualSheet.getRange(rowNum, 3).setValue("❌ Erreur").setFontStyle("normal");
      manualSheet.getRange(rowNum, 11).setValue(err.message);
      SpreadsheetApp.flush();
    }
  }
  
  console.log(`[MANUAL] Terminé ! ${processedCount} offre(s) traitée(s).`);
  return { success: true, count: processedCount };
}

// --- AUTOMATION TRIGGERS & MAINTENANCE UTILITIES ---

/**
 * Configures the automated hourly background trigger for main() and installs the spreadsheet menu trigger.
 */
function setupTriggers() {
  const triggers = ScriptApp.getProjectTriggers();
  let deletedCount = 0;
  triggers.forEach((trigger) => {
    const fn = trigger.getHandlerFunction();
    if (fn === 'main' || fn === 'onSpreadsheetOpen') {
      ScriptApp.deleteTrigger(trigger);
      deletedCount++;
    }
  });
  console.log(`[TRIGGERS] Supprimé ${deletedCount} ancien(s) déclencheur(s).`);
  
  // 1. Hourly time-driven trigger for email scanning & manual jobs
  ScriptApp.newTrigger('main')
    .timeBased()
    .everyHours(1)
    .create();
  console.log("✅ [TRIGGERS] Déclencheur horaire automatique configuré avec succès ! 'main' s'exécutera désormais toutes les heures en arrière-plan.");

  // 2. Open trigger for Spreadsheet custom menu
  try {
    const root = getOrCreateFolder(ROOT_FOLDER_NAME);
    const outputFolder = getOrCreateFolderIn(root, OUTPUT_FOLDER_NAME);
    const files = outputFolder.getFilesByName(TRACKING_SHEET_NAME);
    if (files.hasNext()) {
      const ssFile = files.next();
      const ss = SpreadsheetApp.openById(ssFile.getId());
      getOrCreateManualJobsSheet(ss);
      ScriptApp.newTrigger('onSpreadsheetOpen')
        .forSpreadsheet(ss)
        .onOpen()
        .create();
      console.log("✅ [TRIGGERS] Déclencheur de menu pour la feuille Google Sheets 'Suivi_Candidatures' installé !");
    }
  } catch (e) {
    console.warn(`[TRIGGERS] Menu Sheets non installé (feuille non encore créée ou permissions) : ${e.message}`);
  }
}

/**
 * Diagnostic tool to check active triggers, execution status, and last run timestamp.
 */
function getTriggerStatus() {
  const triggers = ScriptApp.getProjectTriggers();
  console.log(`=== STATUT DES DÉCLENCHEURS (Triggers) ===`);
  console.log(`Nombre total de déclencheurs actifs : ${triggers.length}`);
  triggers.forEach((t, i) => {
    console.log(`  [${i + 1}] Fonction: ${t.getHandlerFunction()} | Type: ${t.getEventType()} | ID: ${t.getUniqueId()}`);
  });
  
  const props = PropertiesService.getScriptProperties();
  const lastRunStr = props.getProperty('LAST_RUN_TIMESTAMP');
  console.log(`Dernière exécution enregistrée (LAST_RUN_TIMESTAMP) : ${lastRunStr || 'Aucune (première exécution ou réinitialisé)'}`);
}

/**
 * Resets LAST_RUN_TIMESTAMP and processed cache to force HelloApply to re-scan the last 48 hours of emails.
 */
function forceResetAndRescan() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('LAST_RUN_TIMESTAMP');
  props.deleteProperty('PROCESSED_JOB_IDS');
  console.log("✅ [RESET] Cache et timestamp réinitialisés avec succès. L'exécution de 'main()' scannera à nouveau les offres reçues.");
}

