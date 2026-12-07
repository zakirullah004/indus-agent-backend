/**
 * University-Wide Academic Program Registry & Dynamic Normalization
 *
 * Centralizes the canonical catalog of all academic programs offered at Indus University
 * across all faculties and departments (Computing & IT, Art & Design, Engineering Technologies,
 * Health & Allied Sciences, Business & Management Sciences, Transnational & Professional).
 *
 * Provides:
 * - Canonical program metadata (degree code, faculty, level, credit hours, per-credit tuition).
 * - Exact chunk mappings to official fee and criteria schedule tables in ChromaDB.
 * - Dynamic alias normalization for abbreviations, colloquial short names, and Roman Urdu.
 * - Program-level tuition calculations adhering strictly to official published schedules.
 */

export const PROGRAM_REGISTRY = [
  // =========================================================================
  // 1. MASTER & GRADUATE PROGRAMMES (Ordered first to avoid BS/undergrad conflict)
  // =========================================================================
  {
    id: 'mscs',
    canonical: 'MS Computer Science MSCS',
    degreeCode: 'MSCS',
    faculty: 'Faculty of Computing & Information Technology',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: 33,
    firstSemCreditHours: 10,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-8',
    patterns: [
      /\b(?:ms[\s_-]?cs|m\.s\.?[\s_-]?c\.?s\.?)(?!\w)/gi,
      /\bmaster\s+of\s+science\s+(?:in\s+)?computer\s+science\b/gi,
      /\bms\s+computer\s+science\b/gi,
    ],
  },
  {
    id: 'ms-management-science',
    canonical: 'MS Management Science',
    degreeCode: 'MSMS',
    faculty: 'Faculty of Management Sciences',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: null, // Total credits unpublished in official records
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-14',
    patterns: [
      /\b(?:ms[\s_-]?ms|m\.s\.?[\s_-]?m\.?s\.?)(?!\w)/gi,
      /\bmaster\s+of\s+science\s+(?:in\s+)?management\s+sciences?\b/gi,
      /\bms\s+management\s+sciences?\b/gi,
    ],
  },
  {
    id: 'ms-media',
    canonical: 'MS Media Studies',
    degreeCode: 'MS Media Studies',
    faculty: 'Faculty of Art, Design & Media',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: null, // Unpublished in official records
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-7',
    patterns: [
      /\b(?:ms|master\s+of\s+science)\s+media(?:\s+studies)?\b/gi,
    ],
  },
  {
    id: 'ms-mech-tech',
    canonical: 'MS Mechanical Engineering Technology',
    degreeCode: 'MS Mechanical Tech',
    faculty: 'Faculty of Engineering & Technology',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: null, // Unpublished in official records
    firstSemCreditHours: 12,
    feeChunkId: 'fee-php-chunk-14',
    criteriaChunkId: 'criteria-php-chunk-10',
    patterns: [
      /\b(?:ms|master\s+of\s+science)\s+mechanical(?:\s+engineering)?(?:\s+technology)?\b/gi,
    ],
  },
  {
    id: 'ms-elec-tech',
    canonical: 'MS Electrical Engineering Technology',
    degreeCode: 'MS Electrical Tech',
    faculty: 'Faculty of Engineering & Technology',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: null, // Unpublished in official records
    firstSemCreditHours: 12,
    feeChunkId: 'fee-php-chunk-14',
    criteriaChunkId: 'criteria-php-chunk-10',
    patterns: [
      /\b(?:ms|master\s+of\s+science)\s+electrical(?:\s+engineering)?(?:\s+technology)?\b/gi,
    ],
  },
  {
    id: 'mba-bba-bg',
    canonical: 'Master of Business Administration (MBA) (BBA Background)',
    degreeCode: 'MBA (BBA Background)',
    faculty: 'Faculty of Management Sciences',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: 66,
    firstSemCreditHours: 15,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-14',
    patterns: [
      /\bmba\s*(?:\(|\[)?\s*bba\s+background(?:\)|\])?\b/gi,
      /\bmba\s+with\s+bba\s+background\b/gi,
    ],
  },
  {
    id: 'mba',
    canonical: 'Master of Business Administration MBA',
    degreeCode: 'MBA',
    faculty: 'Faculty of Management Sciences',
    level: 'graduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: 66,
    firstSemCreditHours: 15,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-14',
    patterns: [
      /\b(?:mba|m\.b\.a\.?)(?!\w)/gi,
      /\bmaster\s+of\s+business\s+administration\b/gi,
    ],
  },

  // =========================================================================
  // 2. ASSOCIATE DEGREE PROGRAMMES (ADP / 2-Year Degrees)
  // =========================================================================
  {
    id: 'ad-fashion',
    canonical: 'Associate Degree in Fashion (2 Years)',
    degreeCode: 'AD Fashion',
    faculty: 'Faculty of Art, Design & Media',
    level: 'associate',
    tuitionPerCredit: 7000,
    requiredCreditHours: 70,
    firstSemCreditHours: 16,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-6',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?fashion(?:\s+design)?\b/gi,
    ],
  },
  {
    id: 'ad-textile',
    canonical: 'Associate Degree in Textile Design (2 Years)',
    degreeCode: 'AD Textile',
    faculty: 'Faculty of Art, Design & Media',
    level: 'associate',
    tuitionPerCredit: 7000,
    requiredCreditHours: 70,
    firstSemCreditHours: 16,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-6',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?textile(?:\s+design)?\b/gi,
    ],
  },
  {
    id: 'ad-interior',
    canonical: 'Associate Degree in Interior Design (2 Years)',
    degreeCode: 'AD Interior',
    faculty: 'Faculty of Art, Design & Media',
    level: 'associate',
    tuitionPerCredit: 7000,
    requiredCreditHours: 70,
    firstSemCreditHours: 18,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-6',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?interior(?:\s+design)?\b/gi,
    ],
  },
  {
    id: 'ad-media',
    canonical: 'Associate Degree in Media and Communication Studies (2 Years)',
    degreeCode: 'AD Media',
    faculty: 'Faculty of Art, Design & Media',
    level: 'associate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 70,
    firstSemCreditHours: 18,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-6',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?media(?:\s+(?:&|and)\s+communication(?:\s+studies)?)?\b/gi,
    ],
  },
  {
    id: 'ad-business-analytics',
    canonical: 'Associate Degree in Business Analytics (2 Years)',
    degreeCode: 'AD Business Analytics',
    faculty: 'Faculty of Management Sciences',
    level: 'associate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 66,
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-13',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?business\s+analytics\b/gi,
    ],
  },
  {
    id: 'ad-data-analyst',
    canonical: 'Associate Degree in Data Analyst (2 Years)',
    degreeCode: 'AD Data Analyst',
    faculty: 'Faculty of Management Sciences',
    level: 'associate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 66,
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-13',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?data\s+analyst\b/gi,
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?data\s+analytics\b/gi,
    ],
  },
  {
    id: 'ad-digital-marketing',
    canonical: 'Associate Degree in Digital Marketing (2 Years)',
    degreeCode: 'AD Digital Marketing',
    faculty: 'Faculty of Management Sciences',
    level: 'associate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 66,
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-13',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?digital\s+marketing\b/gi,
    ],
  },
  {
    id: 'ad-islamic-banking',
    canonical: 'Associate Degree in Islamic Banking and Finance (2 Years)',
    degreeCode: 'AD Islamic Banking',
    faculty: 'Faculty of Management Sciences',
    level: 'associate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 66,
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-13',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?islamic\s+banking(?:\s+(?:&|and)\s+finance)?\b/gi,
    ],
  },
  {
    id: 'ad-supply-chain',
    canonical: 'Associate Degree in Supply Chain Management (2 Years)',
    degreeCode: 'AD Supply Chain',
    faculty: 'Faculty of Management Sciences',
    level: 'associate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 66,
    firstSemCreditHours: 12,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-13',
    criteriaChunkId: 'criteria-php-chunk-13',
    patterns: [
      /\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?supply\s+chain(?:\s+management)?\b/gi,
    ],
  },

  // =========================================================================
  // 3. BACHELOR / UNDERGRADUATE PROGRAMMES
  // =========================================================================
  {
    id: 'bsse',
    canonical: 'BS Software Engineering BSSE',
    degreeCode: 'BSSE',
    faculty: 'Faculty of Computing & Information Technology',
    level: 'undergraduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: 140,
    firstSemCreditHours: 15,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-7',
    patterns: [
      /\b(?:bs[\s_-]?(?:\(|\[)?\s*se(?:\s*(?:\)|\]))?|b\.s\.?[\s_-]?(?:\(|\[)?\s*s\.?e\.?(?:\s*(?:\)|\]))?)(?!\w)/gi,
      /(?:(?:\b(?:bs|bachelor\s+of\s+science))[\s_-]+)?\bsoftware\s+engineering\b/gi,
      /(?:بی\s*ایس)?\s*سافٹ\s*ویئر\s*انجینئرنگ/gi,
      /بی\s*ایس\s*ایس\s*ای/gi,
    ],
  },
  {
    id: 'bscs',
    canonical: 'BS Computer Science BSCS',
    degreeCode: 'BSCS',
    faculty: 'Faculty of Computing & Information Technology',
    level: 'undergraduate',
    tuitionPerCredit: 8500,
    requiredCreditHours: 140,
    firstSemCreditHours: 15,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-7',
    patterns: [
      /\b(?:bs[\s_-]?(?:\(|\[)?\s*cs(?:\s*(?:\)|\]))?|b\.s\.?[\s_-]?(?:\(|\[)?\s*c\.?s\.?(?:\s*(?:\)|\]))?)(?!\w)/gi,
      /(?<!\b(?:ms|m\.s\.?|master)[\s_-]+)(?:\b(?:bs|b\.s\.?|bachelor\s+of\s+science)[\s_-]+)?\bcomputer\s+science\b/gi,
      /(?:بی\s*ایس)?\s*کمپیوٹر\s*سائنس/gi,
      /بی\s*ایس\s*سی\s*ایس/gi,
    ],
  },
  {
    id: 'bsit',
    canonical: 'BS Information Technology BSIT',
    degreeCode: 'BSIT',
    faculty: 'Faculty of Computing & Information Technology',
    level: 'undergraduate',
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-7',
    patterns: [
      /\b(?:bs[\s_-]?(?:\(|\[)?\s*it(?:\s*(?:\)|\]))?|b\.s\.?[\s_-]?(?:\(|\[)?\s*i\.?t\.?(?:\s*(?:\)|\]))?)(?!\w)/gi,
      /(?:\b(?:bs|bachelor\s+of\s+science)[\s_-]+)?\binformation\s+technology\b/gi,
    ],
  },
  {
    id: 'bfd',
    canonical: 'Bachelor of Fashion Design BFD',
    degreeCode: 'BFD',
    faculty: 'Faculty of Art, Design & Media',
    level: 'undergraduate',
    tuitionPerCredit: 7000,
    requiredCreditHours: 134,
    firstSemCreditHours: 17,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-4',
    patterns: [
      /\b(?:bfd|b\.f\.d\.?)(?!\w)/gi,
      /\bbachelor\s+of\s+fashion\s+design\b/gi,
      /\b(?:bs|bachelor)\s+fashion(?:\s+design)?\b/gi,
      /(?<!\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?)\bfashion\s+design\b/gi,
    ],
  },
  {
    id: 'btd',
    canonical: 'Bachelor of Textile Design BTD',
    degreeCode: 'BTD',
    faculty: 'Faculty of Art, Design & Media',
    level: 'undergraduate',
    tuitionPerCredit: 7000,
    requiredCreditHours: 134,
    firstSemCreditHours: 17,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-4',
    patterns: [
      /\b(?:btd|b\.t\.d\.?)(?!\w)/gi,
      /\bbachelor\s+of\s+textile\s+design\b/gi,
      /\b(?:bs|bachelor)\s+textile(?:\s+design)?\b/gi,
      /(?<!\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?)\btextile\s+design\b/gi,
    ],
  },
  {
    id: 'bid',
    canonical: 'Bachelor of Interior Design BID',
    degreeCode: 'BID',
    faculty: 'Faculty of Art, Design & Media',
    level: 'undergraduate',
    tuitionPerCredit: 7000,
    requiredCreditHours: 142,
    firstSemCreditHours: 18,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-5',
    patterns: [
      /\b(?:bid|b\.i\.d\.?|bia|b\.i\.a\.?)(?!\w)/gi,
      /\bbachelor\s+of\s+interior\s+design\b/gi,
      /\b(?:bs|bachelor)\s+interior(?:\s+design)?\b/gi,
      /(?<!\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?)\binterior\s+design\b/gi,
    ],
  },
  {
    id: 'bs-media',
    canonical: 'Bachelor of Science in Media & Communication Studies',
    degreeCode: 'BSMCS',
    faculty: 'Faculty of Art, Design & Media',
    level: 'undergraduate',
    tuitionPerCredit: 7408,
    requiredCreditHours: 132,
    firstSemCreditHours: 19,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-5',
    patterns: [
      /(?:\b(?:bs|bachelor\s+of\s+science)[\s_-]+(?:in\s+)?)?\bmedia\s+(?:&|and)\s+communication\s+studies\b/gi,
      /\b(?:bs|bachelor)\s+media(?:\s+studies)?\b/gi,
      /(?<!\b(?:associate\s+degree|ad|adp)\s+(?:in\s+)?)\bmedia\s+(?:&|and)\s+communication\b/gi,
    ],
  },
  {
    id: 'be-civil',
    canonical: 'B.E.Tech Civil',
    degreeCode: 'B.E.Tech Civil',
    faculty: 'Faculty of Engineering & Technology',
    level: 'undergraduate',
    tuitionPerCredit: 4500,
    requiredCreditHours: 146,
    firstSemCreditHours: 15,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-9',
    patterns: [
      /\bb\.?e\.?[\s_-]?tech\s+civil\b/gi,
      /\bbet\s+civil\b/gi,
      /\bcivil\s+tech(?:nology)?\b/gi,
      /\bbachelor\s+of\s+engineering\s+technology\s+(?:in\s+)?civil\b/gi,
      /\b(?:be|bs)\s+civil\s+tech(?:nology)?\b/gi,
    ],
  },
  {
    id: 'be-mech',
    canonical: 'B.E.Tech Mechanical',
    degreeCode: 'B.E.Tech Mechanical',
    faculty: 'Faculty of Engineering & Technology',
    level: 'undergraduate',
    tuitionPerCredit: 4500,
    requiredCreditHours: 146,
    firstSemCreditHours: 15,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-9',
    patterns: [
      /\bb\.?e\.?[\s_-]?tech\s+mechanical\b/gi,
      /\bbet\s+mechanical\b/gi,
      /\bmechanical\s+tech(?:nology)?\b/gi,
      /\bbachelor\s+of\s+engineering\s+technology\s+(?:in\s+)?mechanical\b/gi,
      /\b(?:be|bs)\s+mechanical\s+tech(?:nology)?\b/gi,
    ],
  },
  {
    id: 'be-elec',
    canonical: 'B.E.Tech Electrical',
    degreeCode: 'B.E.Tech Electrical',
    faculty: 'Faculty of Engineering & Technology',
    level: 'undergraduate',
    tuitionPerCredit: 4500,
    requiredCreditHours: 146,
    firstSemCreditHours: 15,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-9',
    patterns: [
      /\bb\.?e\.?[\s_-]?tech\s+electrical\b/gi,
      /\bbet\s+electrical\b/gi,
      /\belectrical\s+tech(?:nology)?\b/gi,
      /\bbachelor\s+of\s+engineering\s+technology\s+(?:in\s+)?electrical\b/gi,
      /\b(?:be|bs)\s+electrical\s+tech(?:nology)?\b/gi,
    ],
  },
  {
    id: 'be-electronics',
    canonical: 'B.E.Tech Electronics',
    degreeCode: 'B.E.Tech Electronics',
    faculty: 'Faculty of Engineering & Technology',
    level: 'undergraduate',
    tuitionPerCredit: 4500,
    requiredCreditHours: 146,
    firstSemCreditHours: 15,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-9',
    patterns: [
      /\bb\.?e\.?[\s_-]?tech\s+electronics\b/gi,
      /\bbet\s+electronics\b/gi,
      /\belectronics\s+tech(?:nology)?\b/gi,
      /\bbachelor\s+of\s+engineering\s+technology\s+(?:in\s+)?electronics\b/gi,
      /\b(?:be|bs)\s+electronics\s+tech(?:nology)?\b/gi,
    ],
  },
  {
    id: 'dpt',
    canonical: 'Doctor of Physical Therapy DPT',
    degreeCode: 'DPT',
    faculty: 'Faculty of Allied Health Sciences',
    level: 'undergraduate',
    tuitionPerCredit: 7500,
    requiredCreditHours: 189,
    firstSemCreditHours: 18,
    durationSemesters: 10,
    durationYears: 5,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-11',
    patterns: [
      /\b(?:dpt|d\.p\.t\.?)(?!\w)/gi,
      /\bdoctor\s+of\s+physical\s+therapy\b/gi,
      /\bphysical\s+therapy\b/gi,
      /\bphysiotherapy\b/gi,
      /فزیکل\s*تھراپی/gi,
      /ڈی\s*پی\s*ٹی/gi,
    ],
  },
  {
    id: 'bs-psychology',
    canonical: 'BS Psychology',
    degreeCode: 'BS Psychology',
    faculty: 'Faculty of Allied Health Sciences',
    level: 'undergraduate',
    tuitionPerCredit: 7500,
    requiredCreditHours: 136,
    firstSemCreditHours: 19,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-11',
    patterns: [
      /(?:\b(?:bs|bachelor\s+of\s+science)[\s_-]+)?\bpsychology\b/gi,
      /سائیکالوجی/gi,
    ],
  },
  {
    id: 'bs-med-tech',
    canonical: 'BS Medical Technology',
    degreeCode: 'BSMT',
    faculty: 'Faculty of Allied Health Sciences',
    level: 'undergraduate',
    tuitionPerCredit: 7500,
    requiredCreditHours: 131,
    firstSemCreditHours: 17,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-11',
    patterns: [
      /\b(?:bs[\s_-]?mt|b\.s\.?[\s_-]?m\.?t\.?)(?!\w)/gi,
      /(?:\b(?:bs|bachelor\s+of\s+science)[\s_-]+)?\bmedical\s+technology\b/gi,
      /\bmed(?:\s+tech|\s+technology)\b/gi,
    ],
  },
  {
    id: 'bba-4yr',
    canonical: 'Bachelor of Business Administration BBA',
    degreeCode: 'BBA',
    faculty: 'Faculty of Management Sciences',
    level: 'undergraduate',
    tuitionPerCredit: 7779,
    requiredCreditHours: 136,
    firstSemCreditHours: 12,
    durationSemesters: 8,
    durationYears: 4,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-12',
    patterns: [
      /\b(?:bba|b\.b\.a\.?)(?!\w)(?!\s*\(?2\s*year)/gi,
      /\bbachelor\s+of\s+business\s+administration(?!\s*\(?2\s*year)/gi,
      /بزنس\s*ایڈمنسٹریشن/gi,
      /بی\s*بی\s*اے/gi,
    ],
  },
  {
    id: 'bba-2yr',
    canonical: 'Bachelor of Business Administration (BBA) (2 Years)',
    degreeCode: 'BBA 2 Years',
    faculty: 'Faculty of Management Sciences',
    level: 'undergraduate',
    tuitionPerCredit: 7779,
    requiredCreditHours: null,
    durationSemesters: 4,
    durationYears: 2,
    feeChunkId: 'fee-php-chunk-12',
    criteriaChunkId: 'criteria-php-chunk-12',
    patterns: [
      /\bbba\s*(?:\(|\[)?\s*2\s*years?(?:\)|\])?\b/gi,
    ],
  },
  {
    id: 'be-electrical',
    canonical: 'BE Electrical Engineering',
    degreeCode: 'BE Electrical',
    faculty: 'Faculty of Engineering & Technology',
    level: 'undergraduate',
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-9',
    patterns: [
      /(?:\b(?:b\.?e\.?|bachelor\s+of\s+engineering)[\s_-]+)?\belectrical\s+engineering\b/gi,
    ],
  },

  // =========================================================================
  // 4. PROFESSIONAL & TRANSNATIONAL QUALIFICATIONS
  // =========================================================================
  {
    id: 'acca',
    canonical: 'Association of Chartered Certified Accountants (ACCA)',
    degreeCode: 'ACCA',
    faculty: 'Professional Qualification',
    level: 'professional',
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-1',
    patterns: [
      /\b(?:acca|a\.c\.c\.a\.?)(?!\w)/gi,
      /\bassociation\s+of\s+chartered\s+certified\s+accountants\b/gi,
    ],
  },
  {
    id: 'lrn-foundation',
    canonical: 'International Foundation Year Programme (LRN, UK)',
    degreeCode: 'LRN Foundation',
    faculty: 'Transnational',
    level: 'transnational',
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-2',
    patterns: [
      /\binternational\s+foundation\s+year\b/gi,
      /\blrn(?:\s+uk)?\b/gi,
    ],
  },
  {
    id: 'pearson-btec',
    canonical: 'Pearson BTEC Higher Nationals (HN)',
    degreeCode: 'BTEC',
    faculty: 'Transnational',
    level: 'transnational',
    feeChunkId: 'fee-php-chunk-11',
    criteriaChunkId: 'criteria-php-chunk-3',
    patterns: [
      /\bpearson\s+btec\b/gi,
      /\bbtec(?:\s+higher\s+nationals)?\b/gi,
    ],
  },
];

/**
 * Structured Official Eligibility Metadata for all 36 Academic Programs
 * Verified directly against criteria.php official chunks.
 */
export const PROGRAM_ELIGIBILITY = {
  'mscs': {
    minPercentage: 50,
    minMarksNote: '16 years of education in computing with min 50% marks or 2.0 CGPA',
    acceptedGroups: ['bachelor_computing', 'be_computer', 'bachelor_relevant'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'University Entry Test / GAT General Test with a minimum 60% score',
    disciplines: ['computing', 'software', 'it', 'computer_science'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ms-management-science': {
    minPercentage: 50,
    minMarksNote: 'BBA (4 years)/ MBA (16 years)/ equivalent with min 50% marks and 2.0 CGPA',
    acceptedGroups: ['bba_4yr', 'mba_16yr'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'University Entry Test / GAT General Test with a minimum 60% score',
    disciplines: ['business', 'management'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ms-media': {
    minPercentage: 50,
    minMarksNote: '16 years of education in media/relevant with CGPA 2.0 and above',
    acceptedGroups: ['bachelor_media', 'bachelor_relevant'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'University Entry Test / GAT General Test with a minimum 60% score',
    disciplines: ['media', 'communication'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ms-mech-tech': {
    minPercentage: 50,
    minMarksNote: '16 years of education or 4 years degree after DAE/Intermediate with min 2.0 CGPA',
    acceptedGroups: ['bachelor_engineering_tech', 'b_tech', 'be'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'GAT-General / University test with minimum 60% cumulative score',
    disciplines: ['engineering', 'technology', 'mechanical'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ms-elec-tech': {
    minPercentage: 50,
    minMarksNote: '16 years of education or 4 years degree after DAE/Intermediate with min 2.0 CGPA',
    acceptedGroups: ['bachelor_engineering_tech', 'b_tech', 'be'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'University Entry Test / GAT General Test with a minimum 60% score',
    disciplines: ['engineering', 'technology', 'electrical'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'mba-bba-bg': {
    minPercentage: 50,
    minMarksNote: 'BBA (4 years) or equivalent with CGPA 2.0 and above',
    acceptedGroups: ['bba_4yr'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'University Entry Test / GAT General Test with a minimum 60% score',
    disciplines: ['business', 'management', 'administration'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'mba': {
    minPercentage: 50,
    minMarksNote: 'Masters or 16 years of non-business education BE, MBBS, MA, MSc with CGPA 2.0 and above',
    acceptedGroups: ['bachelor_16yr', 'masters_16yr'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'University Entry Test / GAT General Test with a minimum 60% score',
    disciplines: ['business', 'management', 'administration'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-fashion': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['art', 'design', 'fashion', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-textile': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['art', 'design', 'textile', 'fashion', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-interior': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['art', 'design', 'interior', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-media': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['media', 'communication', 'journalism', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-business-analytics': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['business', 'management', 'analytics'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-data-analyst': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['business', 'management', 'analytics', 'computing'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-digital-marketing': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['business', 'management', 'marketing'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-islamic-banking': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['business', 'management', 'finance', 'banking'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'ad-supply-chain': {
    minPercentage: 33,
    minMarksNote: 'Passing Marks in Intermediate (HSSC) or equivalent (IBCC equivalence is required)',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'None required',
    disciplines: ['business', 'management', 'supply_chain'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bsse': {
    minPercentage: 50,
    minMarksNote: 'Minimum 50% marks in HSSC (Pre-Engineering), HSSC (Pre-Medical) with Additional mathematics, ICS, or DAE',
    acceptedGroups: ['pre_engineering', 'ics', 'dae', 'a_level', 'general_science'],
    conditionalRequirements: [
      {
        group: 'pre_medical',
        condition: 'Pre-Medical students are eligible provided they have passed or take Additional Mathematics.',
        conditionUrdu: 'Pre-Medical ke students Additional Mathematics ke sath eligible hain.',
      },
    ],
    disallowedGroups: ['commerce', 'arts'],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'Standard academic eligibility',
    disciplines: ['computing', 'software', 'technology', 'it'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bscs': {
    minPercentage: 50,
    minMarksNote: 'Minimum 50% marks in HSSC (Pre-Engineering), HSSC (Pre-Medical) with Additional mathematics, ICS, or DAE',
    acceptedGroups: ['pre_engineering', 'ics', 'dae', 'a_level', 'general_science'],
    conditionalRequirements: [
      {
        group: 'pre_medical',
        condition: 'Pre-Medical students are eligible provided they have passed or take Additional Mathematics.',
        conditionUrdu: 'Pre-Medical ke students Additional Mathematics ke sath eligible hain.',
      },
    ],
    disallowedGroups: ['commerce', 'arts'],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'Standard academic eligibility',
    disciplines: ['computing', 'software', 'technology', 'it', 'computer_science'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bsit': {
    minPercentage: 50,
    minMarksNote: 'Minimum 50% marks in HSSC (Pre-Engineering), HSSC (Pre-Medical) with Additional mathematics, ICS, or DAE',
    acceptedGroups: ['pre_engineering', 'ics', 'dae', 'a_level', 'general_science'],
    conditionalRequirements: [
      {
        group: 'pre_medical',
        condition: 'Pre-Medical students are eligible provided they have passed or take Additional Mathematics.',
        conditionUrdu: 'Pre-Medical ke students Additional Mathematics ke sath eligible hain.',
      },
    ],
    disallowedGroups: ['commerce', 'arts'],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'Standard academic eligibility',
    disciplines: ['computing', 'technology', 'it'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bfd': {
    minPercentage: 45,
    minMarksNote: 'Intermediate/ A Level or other equivalent qualification with a minimum 45% Percentage',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry test and interview',
    disciplines: ['art', 'design', 'fashion', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'btd': {
    minPercentage: 45,
    minMarksNote: 'Intermediate/ A Level or other equivalent qualification with a minimum 45% Percentage',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry test and interview',
    disciplines: ['art', 'design', 'textile', 'fashion', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bid': {
    minPercentage: 45,
    minMarksNote: 'Intermediate/ A Level or other equivalent qualification with a minimum 45% Percentage',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry test and interview',
    disciplines: ['art', 'design', 'interior', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bs-media': {
    minPercentage: 45,
    minMarksNote: 'Intermediate/ A Level or other equivalent qualification with minimum 45% Percentage',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry test and interview',
    disciplines: ['media', 'communication', 'journalism', 'creative'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'be-civil': {
    minPercentage: 50,
    minMarksNote: 'Intermediate/ A Level or an equivalent qualification with minimum 50% score in Science Group (Pre-Engineering / DAE Civil)',
    acceptedGroups: ['pre_engineering', 'dae'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_medical', 'commerce', 'arts', 'ics'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry Test and interviews',
    disciplines: ['engineering', 'technology', 'civil'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'be-mech': {
    minPercentage: 50,
    minMarksNote: 'Intermediate/ A Level or an equivalent qualification with minimum 50% score in Science Group (Pre-Engineering / DAE Mechanical)',
    acceptedGroups: ['pre_engineering', 'dae'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_medical', 'commerce', 'arts', 'ics'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry Test and interviews',
    disciplines: ['engineering', 'technology', 'mechanical'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'be-elec': {
    minPercentage: 50,
    minMarksNote: 'Intermediate/ A Level or an equivalent qualification with minimum 50% score in Science Group (Pre-Engineering / DAE Electrical)',
    acceptedGroups: ['pre_engineering', 'dae'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_medical', 'commerce', 'arts', 'ics'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry Test and interviews',
    disciplines: ['engineering', 'technology', 'electrical'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'be-electronics': {
    minPercentage: 50,
    minMarksNote: 'Intermediate/ A Level or an equivalent qualification with minimum 50% score in Science Group (Pre-Engineering / DAE Electronics)',
    acceptedGroups: ['pre_engineering', 'dae'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_medical', 'commerce', 'arts', 'ics'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry Test and interviews',
    disciplines: ['engineering', 'technology', 'electronics'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'dpt': {
    minPercentage: 60,
    minMarksNote: 'Minimum 60% in Intermediate/A Levels (Pre-Medical) or any other equivalent/ relevant qualification',
    acceptedGroups: ['pre_medical'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_engineering', 'ics', 'commerce', 'arts', 'dae', 'general_science'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'University based entry test & interview',
    disciplines: ['health', 'medical', 'physical_therapy', 'physiotherapy'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bs-psychology': {
    minPercentage: 45,
    minMarksNote: 'Minimum 45% in Intermediate/A Levels or any other equivalent/ relevant qualification',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'University based entry test & interview',
    disciplines: ['health', 'psychology', 'social_sciences'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bs-med-tech': {
    minPercentage: 50,
    minMarksNote: 'Minimum 50% in Intermediate/A Levels (Pre-Medical) or any other equivalent/ relevant qualification',
    acceptedGroups: ['pre_medical'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_engineering', 'ics', 'commerce', 'arts', 'dae', 'general_science'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'University based entry test & interview',
    disciplines: ['health', 'medical', 'medical_technology', 'laboratory'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bba-4yr': {
    minPercentage: 50,
    minMarksNote: 'Minimum 50% in Intermediate/ A Level or an equivalent qualification with minimum D Grade',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry test and interview',
    disciplines: ['business', 'management', 'administration', 'commerce', 'marketing', 'finance'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'bba-2yr': {
    minPercentage: 50,
    minMarksNote: 'Minimum 50% in 14 years of education (B.COM. BA, BSC, ADP) with minimum 2nd Division',
    acceptedGroups: ['bachelor_14yr', 'adp'],
    conditionalRequirements: [],
    disallowedGroups: ['intermediate_only'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry test and interview',
    disciplines: ['business', 'management', 'administration'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'be-electrical': {
    minPercentage: 50,
    minMarksNote: 'Intermediate/ A Level or an equivalent qualification with minimum 50% score in Science Group (Pre-Engineering / DAE)',
    acceptedGroups: ['pre_engineering', 'dae'],
    conditionalRequirements: [],
    disallowedGroups: ['pre_medical', 'commerce', 'arts', 'ics'],
    requiresEntryTest: true,
    requiresInterview: true,
    testDetails: 'Aptitude / Entry Test and interviews',
    disciplines: ['engineering', 'electrical'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'acca': {
    minPercentage: null,
    minMarksNote: 'Foundation: Matric & O-Levels, Inter Pre-Med, Pre-Eng, Commerce. Knowledge: A-Levels (3 passes, C in English/Maths), ADP',
    acceptedGroups: ['matric', 'pre_medical', 'pre_engineering', 'commerce', 'a_level', 'adp'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: false,
    requiresInterview: false,
    testDetails: 'Standard ACCA entry guidelines',
    disciplines: ['accounting', 'finance', 'commerce', 'chartered_accountancy'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'lrn-foundation': {
    minPercentage: 50,
    minMarksNote: 'Completed Matriculation (Matric) with 50% of an average score, O-Levels, or equivalent',
    acceptedGroups: ['matric', 'o_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'English Proficiency test / IELTS 5.5',
    disciplines: ['business', 'computing', 'fashion', 'textile', 'foundation'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
  'pearson-btec': {
    minPercentage: 50,
    minMarksNote: 'Local Qualifications: Intermediate (12 years of education) with average score of 50%. International: 8 O Levels + 3 A Levels',
    acceptedGroups: ['pre_engineering', 'pre_medical', 'ics', 'commerce', 'arts', 'general_science', 'dae', 'a_level'],
    conditionalRequirements: [],
    disallowedGroups: [],
    requiresEntryTest: true,
    requiresInterview: false,
    testDetails: 'English Proficiency test',
    disciplines: ['computing', 'business', 'fashion', 'textile', 'film'],
    officialCriteriaUrl: 'https://www.indus.edu.pk/criteria.php',
  },
};

// Automatically assign structured eligibility metadata to each program in the registry
for (const prog of PROGRAM_REGISTRY) {
  prog.eligibility = PROGRAM_ELIGIBILITY[prog.id] || null;
}

/**
 * Backward-compatible list of academic program normalization objects.
 * Preserves the exact structure expected by legacy modules.
 */
export const ACADEMIC_PROGRAMS = PROGRAM_REGISTRY.map((p) => ({
  canonical: p.canonical,
  patterns: p.patterns,
}));

/**
 * Resolves a text query into the matched program object from PROGRAM_REGISTRY.
 * Matches specific programs first (MS / Associate Degrees) before generic Bachelor terms.
 *
 * @param {string} text
 * @returns {object | null} Matched program or null
 */
export function resolveProgram(text) {
  if (!text || typeof text !== 'string') return null;

  // Direct canonical match
  for (const prog of PROGRAM_REGISTRY) {
    if (text.includes(prog.canonical)) {
      return prog;
    }
  }

  // Regex pattern matching
  for (const prog of PROGRAM_REGISTRY) {
    for (const pattern of prog.patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(text)) {
        pattern.lastIndex = 0;
        return prog;
      }
    }
  }

  return null;
}

/**
 * Extracts multiple distinct academic programs mentioned in a text query.
 * Preserves the original occurrence order in the query text.
 * Prevents duplicate matches and nested substring collisions.
 *
 * @param {string} text
 * @returns {Array<object>} Array of program objects from PROGRAM_REGISTRY in order of appearance
 */
export function extractMultiplePrograms(text) {
  if (!text || typeof text !== 'string') return [];

  const found = [];
  const matchedIds = new Set();

  for (const prog of PROGRAM_REGISTRY) {
    let matchPos = -1;

    // Check direct canonical match first
    if (text.includes(prog.canonical)) {
      matchPos = text.indexOf(prog.canonical);
    } else {
      for (const pattern of prog.patterns) {
        pattern.lastIndex = 0;
        const m = pattern.exec(text);
        if (m) {
          pattern.lastIndex = 0;
          matchPos = m.index;
          break;
        }
      }
    }

    if (matchPos !== -1 && !matchedIds.has(prog.id)) {
      matchedIds.add(prog.id);
      found.push({ prog, pos: matchPos });
    }
  }

  // Preserve occurrence order in user query
  found.sort((a, b) => a.pos - b.pos);
  return found.map((f) => f.prog);
}

/**
 * Normalizes conversational and spaced degree aliases to standard searchable representations.
 * Preserves existing canonical terms and avoids double replacement or corruption (e.g. MSCS -> MSBSCS).
 * Supports multi-program queries independently.
 *
 * @param {string} query
 * @returns {string} Normalized query string
 */
export function normalizeDegreeAliases(query) {
  if (!query || typeof query !== 'string') return query || '';

  // Multi-program resolution: normalize each matched program independently
  const multiProgs = extractMultiplePrograms(query);
  if (multiProgs.length > 1) {
    let result = query;
    for (const prog of multiProgs) {
      if (result.includes(prog.canonical)) continue;
      for (const pattern of prog.patterns) {
        pattern.lastIndex = 0;
        if (pattern.test(result)) {
          pattern.lastIndex = 0;
          result = result.replace(pattern, prog.canonical);
          break;
        }
      }
    }
    return result;
  }

  // Direct targeted resolution for single-program queries
  const resolved = resolveProgram(query);
  if (resolved) {
    if (query.includes(resolved.canonical)) return query;
    for (const pattern of resolved.patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(query)) {
        pattern.lastIndex = 0;
        return query.replace(pattern, resolved.canonical);
      }
    }
  }

  let result = query;
  for (const prog of PROGRAM_REGISTRY) {
    // If the canonical name is already in the query, do not replace further for this program
    if (result.includes(prog.canonical)) continue;

    for (const pattern of prog.patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(result)) {
        pattern.lastIndex = 0;
        result = result.replace(pattern, prog.canonical);
        break; // Match at most one pattern per program
      }
    }
  }

  return result;
}

/**
 * Dynamically calculates total tuition fee from official published figures.
 * Returns detailed breakdown or explanation if required credit hours are unpublished.
 *
 * @param {object|string} programOrName - Program object or degree name
 * @returns {{
 *   calculable: boolean,
 *   program: string,
 *   tuitionPerCredit: number | null,
 *   requiredCreditHours: number | null,
 *   totalTuitionFee: number | null,
 *   firstSemCreditHours: number | null,
 *   formattedTotal: string | null,
 *   note?: string
 * }}
 */
export function calculateTuition(programOrName) {
  const prog = typeof programOrName === 'string' ? resolveProgram(programOrName) : programOrName;
  if (!prog) {
    return {
      calculable: false,
      program: 'Unknown',
      tuitionPerCredit: null,
      requiredCreditHours: null,
      totalTuitionFee: null,
      firstSemCreditHours: null,
      formattedTotal: null,
      note: 'Program not found in official registry',
    };
  }

  const rate = prog.tuitionPerCredit;
  const credits = prog.requiredCreditHours;

  if (rate && credits) {
    const total = rate * credits;
    return {
      calculable: true,
      program: prog.canonical,
      degreeCode: prog.degreeCode,
      tuitionPerCredit: rate,
      requiredCreditHours: credits,
      firstSemCreditHours: prog.firstSemCreditHours || null,
      totalTuitionFee: total,
      formattedTotal: `PKR ${total.toLocaleString('en-US')}`,
    };
  }

  return {
    calculable: false,
    program: prog.canonical,
    degreeCode: prog.degreeCode,
    tuitionPerCredit: rate || null,
    requiredCreditHours: null,
    firstSemCreditHours: prog.firstSemCreditHours || null,
    totalTuitionFee: null,
    formattedTotal: null,
    note: 'Total required credit hours are not published in official website records.',
  };
}

/**
 * Returns structured, verified official program facts from PROGRAM_REGISTRY
 * for grounding fee, credit-hour, duration, and eligibility answers alongside RAG chunks.
 *
 * @param {string} queryOrProgram
 * @returns {object | null}
 */
export function getStructuredProgramContext(queryOrProgram) {
  const prog = resolveProgram(queryOrProgram);
  if (!prog) return null;

  const tuition = calculateTuition(prog);
  const firstSemTuition = (prog.tuitionPerCredit && prog.firstSemCreditHours)
    ? prog.tuitionPerCredit * prog.firstSemCreditHours
    : null;

  return {
    id: prog.id,
    canonical: prog.canonical,
    degreeCode: prog.degreeCode,
    faculty: prog.faculty,
    level: prog.level,
    durationYears: prog.durationYears || null,
    durationSemesters: prog.durationSemesters || null,
    tuitionPerCredit: prog.tuitionPerCredit || null,
    firstSemCreditHours: prog.firstSemCreditHours || null,
    firstSemTuitionFee: firstSemTuition,
    formattedFirstSemTuition: firstSemTuition ? `PKR ${firstSemTuition.toLocaleString('en-US')}` : null,
    requiredCreditHours: prog.requiredCreditHours || null,
    totalTuitionFee: tuition.totalTuitionFee,
    formattedTotalTuition: tuition.formattedTotal,
    tuitionNote: !prog.tuitionPerCredit
      ? 'Tuition fee rate for this program is not published in the official fee.php schedule.'
      : (!prog.requiredCreditHours
          ? 'Total required credit hours are not published in the official fee.php schedule, so total program tuition cannot be calculated.'
          : null),
    eligibility: prog.eligibility || null,
    feeChunkId: prog.feeChunkId || null,
    criteriaChunkId: prog.criteriaChunkId || null,
  };
}

/**
 * Returns relevant ChromaDB chunk IDs for a program's fee schedule.
 * Always includes fee-php-chunk-14 (Other Payables, Registration Fee, Degree Fee).
 *
 * @param {object|string} programOrName
 * @returns {string[]} Array of chunk IDs
 */
export function getFeeChunkIdsForProgram(programOrName) {
  const prog = typeof programOrName === 'string' ? resolveProgram(programOrName) : programOrName;
  const chunkIds = new Set(['fee-php-chunk-14']);
  if (prog && prog.feeChunkId) {
    chunkIds.add(prog.feeChunkId);
  }
  return Array.from(chunkIds);
}

/**
 * Verifies whether a query is asking about degree offerings/availability and checks
 * the queried degree entities against the canonical PROGRAM_REGISTRY.
 *
 * Distinguishes:
 * - Known official degree programs (BSCS, MSCS, DPT, BTD, etc.)
 * - Unregistered / unverified degree inquiries (PhD in Quantum Computing, BS Aerospace Engineering, MBBS)
 * - Compound inquiries containing both known and unknown degrees
 *
 * @param {string} text
 * @returns {{
 *   isDegreeInquiry: boolean,
 *   hasKnownProgram: boolean,
 *   hasUnknownProgram: boolean,
 *   knownPrograms: Array<object>,
 *   unknownPrograms: Array<string>
 * }}
 */
export function verifyDegreeOffering(text) {
  if (!text || typeof text !== 'string') {
    return {
      isDegreeInquiry: false,
      hasKnownProgram: false,
      hasUnknownProgram: false,
      knownPrograms: [],
      unknownPrograms: [],
    };
  }

  const clean = text.trim();

  // 1. Detect if query is asking about program offerings/availability
  const isOfferingInquiry =
    /\b(?:does|do|is|are|can\s+i\s+study|can\s+we\s+study)\s+(?:the\s+)?(?:indus\s+(?:university\s+)?)?(?:offer|have|provide|conduct|run)\b/i.test(clean) ||
    /\b(?:is|are)\s+(?:there\s+)?(?:an?\s+)?(.+?)\s+(?:offered|available|conducted|taught)\b/i.test(clean) ||
    /\bdo\s+you\s+(?:offer|have|provide|teach)\b/i.test(clean) ||
    /\b(?:offer|offers|offering|available|teach|teaches)\s+(?:a\s+|an\s+)?(?:phd|ms|bs|bachelor|master|doctorate|diploma|degree)\b/i.test(clean) ||
    /\b(?:kya\s+)?(?:indus\s+(?:university\s+)?)?(?:mein\s+)?(.+?)\s+(?:offer\s+hota|offer\s+hoti|karwate|karwati|karwata|hota\s+hai|hoti\s+hai|offer\s+karta|parhate|parhata|mojood\s+hai)\b/i.test(clean) ||
    /کیا\s*انڈس\s*یونیورسٹی\s*(.+?)\s*پیش\s*کرتی\s*ہے|کیا\s*(.+?)\s*آفر\s*ہوتا\s*ہے/.test(clean);

  if (!isOfferingInquiry) {
    return {
      isDegreeInquiry: false,
      hasKnownProgram: false,
      hasUnknownProgram: false,
      knownPrograms: [],
      unknownPrograms: [],
    };
  }

  // 2. Identify known programs in the query
  const knownPrograms = extractMultiplePrograms(clean);

  // 3. Extract queried subjects/programs
  // Strip question framing prefix and suffix
  let core = clean
    .replace(/^(?:does\s+indus(?:\s+university)?\s+offer\s+|do\s+you\s+(?:offer|have|provide)\s+|do\s+they\s+(?:offer|have)\s+|is\s+there\s+(?:a|an)\s+|are\s+there\s+(?:any\s+)?|can\s+i\s+study\s+|can\s+we\s+study\s+|kya\s+indus(?:\s+university)?\s+mein\s+|kya\s+indus(?:\s+university)?\s+|kya\s+|indus\s+mein\s+)/i, '')
    .replace(/\s+(?:karwata|karwate|karwati|hota|hoti|parhata|parhate)\s+hai\??$/i, '')
    .replace(/\s+(?:offer\s+karta|offer\s+karte|offer\s+hota|offer\s+hoti)\s+hai\??$/i, '')
    .replace(/\s+(?:offered|available|present|taught|conducted)(?:\s+(?:at|in)\s+indus(?:\s+university)?)?\??$/i, '')
    .replace(/[?!.]+$/, '')
    .trim();

  // Strip leading articles
  core = core.replace(/^(?:a|an|the)\s+/i, '');

  // Split multi-program queries separated by "and", "aur", "&", "or", "ya"
  const segments = core.split(/\s+(?:and|aur|&|or|ya)\s+/i).map((s) => s.trim().replace(/^(?:a|an|the)\s+/i, '')).filter(Boolean);

  const unknownPrograms = [];

  for (const seg of segments) {
    // Check if this segment matches a known program
    const resolved = resolveProgram(seg);
    if (!resolved) {
      // Check if it's already covered in knownPrograms
      const alreadyInKnown = knownPrograms.some(
        (kp) =>
          seg.toLowerCase() === kp.degreeCode.toLowerCase() ||
          kp.canonical.toLowerCase().includes(seg.toLowerCase())
      );
      if (!alreadyInKnown) {
        // Check if segment looks like an academic degree/program or field of study
        const isAcademicCandidate =
          /\b(?:phd|doctorate|doctoral|bs|b\.s|ms|m\.s|master|bachelor|associate|diploma|engineering|computing|science|studies|arts|design|technology|degree|program|programme|mbbs|bds|llb|pharm-d)\b/i.test(seg);
        if (isAcademicCandidate) {
          unknownPrograms.push(seg);
        }
      }
    }
  }

  return {
    isDegreeInquiry: true,
    hasKnownProgram: knownPrograms.length > 0,
    hasUnknownProgram: unknownPrograms.length > 0,
    knownPrograms,
    unknownPrograms,
  };
}

export default {
  PROGRAM_REGISTRY,
  ACADEMIC_PROGRAMS,
  resolveProgram,
  extractMultiplePrograms,
  normalizeDegreeAliases,
  calculateTuition,
  getStructuredProgramContext,
  getFeeChunkIdsForProgram,
  verifyDegreeOffering,
};
