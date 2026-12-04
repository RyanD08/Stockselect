/**
 * Values-fit scoring engine.
 *
 * Restructured 2026-08-21 to match the 28-question schema imported from
 * RyanD08/stock-select-data-mine — see data/import_schema_comparison.md
 * for the full before/after (question renumbering, two new categories,
 * MERGED_QUESTION_GROUPS removed since the new per-company data no longer
 * makes Q1/Q3 or Q11/Q12 literal duplicates of each other). Financial-
 * quality scoring (financialQualityAlignment and everything it depends on,
 * from here down to the end of this file) is UNCHANGED throughout — this
 * pass only ever touched ESG/values-side scoring, per the task's explicit
 * "do not overwrite financial data" rule.
 *
 * Later the same day, blue-chip preference and dividend-income preference
 * were restored at the client's explicit request, using the financial data
 * (market_cap_tier, dividend yield_tier) that was never touched by the ESG
 * import in the first place — see "Risk preferences" below.
 *
 * Still the same day: a client-requested simulation ("how many of the 502
 * companies can actually appear in a recommendation?") found only 34.7%
 * ever could, across thousands of simulated client profiles -- and that
 * sweeping MINIMUM_VALUES_MATCH from 54 down to a near-trivial 42 barely
 * moved that number, proving the floor was never the real constraint. The
 * actual cause: unitImportance's old LINEAR rating weighting let ~25
 * neutral/no-data fields dilute a client's genuine top priorities into an
 * indistinguishable ~50-58 band for nearly every company. Fixed by
 * squaring importance and excluding genuinely-missing data from the
 * weighting denominator entirely (see unitImportance/questionHasData
 * below) -- simulated to raise reachability to 43.2% on its own, no floor
 * or cap changes at all. MINIMUM_VALUES_MATCH (54->52) and MAX_PER_SECTOR
 * (3->5) were then also loosened modestly on top of that fix, landing
 * around 48% in simulation. Full methodology and numbers in
 * data/import_schema_comparison.md "Scoring formula recalibration".
 *
 * 2026-08-22: a follow-up simulation ("who keeps showing up") found that
 * fixing reachability had an unaddressed side effect -- a small group of
 * companies structurally immune to every exclusionary screen (never
 * scoring negatively on any values question they have data for, simply by
 * not being in a screened industry) appeared in recommended portfolios
 * 7.4x more often on average than every other company. Ford Motor Company
 * appeared in 75% of 3,000 simulated portfolios regardless of what the
 * simulated client said mattered. First fixed with a flat ranking discount
 * for zero-negative companies (parity, +5pp reachability) -- then revised
 * the same day to a continuous version, OVERREP_MAX_PENALTY / (1 +
 * negativeCount) (see that constant and scoreCompany below), after
 * noticing the flat version was a cliff: a company with exactly one real
 * negative got zero discount and could still dominate almost as much as a
 * fully clean one. The continuous version decays smoothly instead, and
 * simulated better on every metric (0 companies left over 50% of
 * portfolios vs. 4, 66.3% universe reachability vs. 60.4%). Eligibility is
 * untouched either way, so the Aug-21 reachability fix is unaffected.
 *
 * 2026-08-23: removed the "religious investment compliance"
 * (halal/kosher/faith-based screening) question entirely -- it had 0%
 * real data coverage across the whole live dataset (no comprehensive
 * public source exists at S&P 500 scale, confirmed during the data-
 * quality audit) and could never contribute anything but a hardcoded-
 * neutral score, the same reasoning the animal-testing question was
 * removed for during the 2026-08-21 restructure. religiousComplianceAlignment()
 * and its questionHasData()/ALIGNMENT_FNS entries are gone, not just
 * hidden. The Religious Values category's other question, "avoiding
 * interest-based financial products" (which does have real data), moved
 * into Ethical / "Sin Stock" Screens rather than being removed with it --
 * same field, same wording, same alignment function, just re-slotted.
 * Every question from that point on renumbered down to close the gap; see
 * data/import_schema_comparison.md for the full old-id -> new-id mapping.
 * Net question count: 30 -> 29 rated + the horizon selector.
 *
 * Every scored question (ids 1-25 are the values screens; ids 26, 28, 29
 * are risk/portfolio-construction preferences scored in the financial part,
 * id 27 sets the values/financial ratio -- see valuesWeight) is either:
 *
 *   - EXCLUSIONARY: the client is rating how much they want to *avoid* a
 *     trait. A company's alignment value a_i sits in [-1, 0] — 0 if the
 *     company lacks the trait (neutral, no penalty), down to -1 if it has
 *     the trait strongly. It never rewards a company for scoring well.
 *
 *   - PREFERENCE: the client is rating how much they want to *seek out* a
 *     trait. a_i sits in [0, +1] — 0 if the company lacks the trait
 *     (neutral, no bonus), up to +1 if it has the trait strongly. It never
 *     penalizes a company for lacking the trait.
 *
 *   - TRADE-OFF: the client is rating a preference between two opposites
 *     (stability vs. growth). a_i sits in [-1, +1] — +1 if the company
 *     sits at the preferred end, -1 at the other end, 0 at a genuine
 *     middle ground. See "Risk preferences" below for why these use a
 *     different importance mapping than every other question here.
 *
 * Every judgment-based ESG question (environmental / social_labor /
 * governance / political — everything except the objective sin-stock
 * booleans and the community/identity questions, which read plain identity
 * fields rather than a confidence-rated research field) has its a_i
 * additionally scaled by CONFIDENCE_WEIGHT, read directly from that
 * question's own underlying field, so a well-documented, High-confidence
 * finding counts more than a Low-confidence or unverified one of the same
 * nominal value. "No verifiable data found" (confidence "None") always
 * scores a neutral 0 before any confidence weighting is even applied — the
 * two mechanisms aren't redundant: the first ensures missing data never
 * penalizes or rewards a company, the second ensures a *found but shaky*
 * data point doesn't move the score as much as a solid one.
 *
 * Financial quality — valuation (P/E, PEG), growth, profitability (margin,
 * ROE, FCF margin), analyst sentiment, and a time-horizon-selected return
 * weighted by beta/market-cap/dividends per the client's derived Risk
 * Profile (see financialQualityAlignment) -- and the risk preferences
 * (stability, blue-chip, dividend-income) together make up the financial
 * part of the score, blended with the values part at an explicit ratio.
 * See the 2026-11-12 note at the end of this comment; until then all of
 * these sat in the same weighted sum as the values questions.
 *
 * These terms use a different importance mapping than every other question
 * in this file: importance = rating - 1 (so 1->0, 5->4), instead of the
 * raw 1-5 rating. A rating of 1 ("not important to me") must produce
 * literally zero effect on the score in either direction — a client who
 * doesn't care about dividends shouldn't see even a small, easy-to-miss
 * penalty applied to a strong dividend payer just for how the weighted
 * average happens to divide out. Ratings 2-5 scale up normally from there.
 * (Q1-25 don't need this: they're one-directional, so a low rating already
 * can't push a company the "wrong" way — only trade-off-style, both-
 * directions questions have that risk.)
 *
 * The values-over-returns question (Q27) sets the values/financial ratio
 * (see valuesWeight). Before 2026-11-12 it instead set how much financial
 * quality counted in the shared sum and added its own term rewarding
 * weaker financials.
 *
 * The derived Risk Profile (Conservative/Balanced/Growth) still exists and
 * is still shown to the client (see deriveRiskProfile) — it just no longer
 * drives any of the above. It's a descriptive summary label now, not a
 * scoring mechanism, though it's still used to shape financialQualityAlignment
 * (see that function) since "what counts as a good return for a Growth
 * client" is a genuinely different question than "for a Conservative client.")
 *
 * 2026-11-12 (owner's choice): the ranking score is now an explicit
 * values/financial split instead of one shared weighted sum. Previously
 * financial quality, the risk preferences, and Q27's "reward weaker
 * financials" nudge all competed inside the same sum as the 25 values
 * questions, so how much they mattered depended on how many values
 * questions a company happened to have data for. Now:
 *
 *   valuesPart    = 50 + 50 * (Σ importance_i * a_i / Σ importance_i), values questions 1-25
 *   financialPart = 50 + 50 * (Σ importance_j * a_j / Σ importance_j), financial quality + Q26/28/29
 *   score = w * valuesPart + (1 - w) * financialPart - overrepPenalty, clipped to [0,100]
 *
 * w slides from 0.60 to 0.70 with Q27 ("willingness to accept lower returns
 * for values alignment") -- see valuesWeight(). That question now does this
 * one job; its old second role (a separate term rewarding weaker
 * financials) is gone, since a higher values weight already expresses it.
 *
 * Also 2026-11-12: companies with real data on fewer than
 * MIN_VALUES_DATA_QUESTIONS values questions are never recommended (see
 * hasEnoughValuesData). Missing data scores neutral, so a company with
 * almost none could never conflict with anything a client cared about and
 * read as a Strong Match by default -- EQR and AVB, with data on 2 of 24
 * questions, were in about 60% of simulated portfolios because of it.
 *
 * 50 is the neutral starting point for each part. Strong Match always ranks
 * above Partial Match; score only orders within a tier.
 */

const SCORED_QUESTION_IDS = Array.from({ length: 25 }, (_, i) => i + 1); // 1-25
// Risk/portfolio-construction trade-off questions folded directly into the
// score (see header comment) but deliberately NOT part of SCORED_QUESTION_IDS:
// valuesFitScore() and classifyTier()'s conflict/tier-capping logic both
// iterate SCORED_QUESTION_IDS only, so these -- like financial quality --
// contribute to the blended ranking score without being able to either (a)
// count toward the minimum values-match floor or (b) cap a company's tier
// at Partial Match. That's intentional: these are financial/portfolio-
// construction preferences, not ethical/values screens, so they shouldn't
// change what counts as a genuine values match any more than a company's
// P/E ratio should.
const RISK_DIRECT_QUESTION_IDS = [26, 28, 29];

// Explicit values/financial split (see header comment, 2026-11-12). Q27
// rated 1 ("not willing to accept lower returns for values") gives 60/40;
// rated 5 gives 70/30; the default 3 gives 65/35.
const VALUES_WEIGHT_MIN = 0.6;
const VALUES_WEIGHT_MAX = 0.7;
function valuesWeight(answers) {
  const rating = answers[27] || 3;
  return VALUES_WEIGHT_MIN + ((VALUES_WEIGHT_MAX - VALUES_WEIGHT_MIN) * (rating - 1)) / 4;
}

// Fixed weight of overall financial quality inside the financial part,
// on the same 0-4 scale the risk preferences use (rating - 1). 3 = as much
// as a risk preference the client rated 4/5.
const FINANCIAL_QUALITY_IMPORTANCE = 3;

// Minimum number of values questions (out of the 24 that don't depend on
// the client's own industry-tie answer) a company needs real data on to be
// recommended. 10 keeps ExxonMobil (10, including its fossil-fuel screen)
// and excludes EQR, AVB (2 each) and HONA (9). Owner-chosen 2026-11-12.
const MIN_VALUES_DATA_QUESTIONS = 10;
const DATA_COVERAGE_QUESTION_IDS = Array.from({ length: 25 }, (_, i) => i + 1).filter((id) => id !== 24);
function valuesDataCount(company, ctx) {
  return DATA_COVERAGE_QUESTION_IDS.filter((qid) => questionHasData(qid, company, ctx)).length;
}
function hasEnoughValuesData(company, ctx) {
  return valuesDataCount(company, ctx) >= MIN_VALUES_DATA_QUESTIONS;
}

// One "scoring unit" per scored question id. (v2 had MERGED_QUESTION_GROUPS
// here, folding Q1/Q3 and Q8/Q9 into one term each because both members of
// a pair always computed the exact same alignment value off a shared
// placeholder datapoint. That's no longer true: the imported dataset gives
// each question its own genuinely distinct field -- e.g. Q1 carbon/fossil-
// fuel involvement (a 10-K keyword-scan enum) and Q3 pollution violations
// (real EPA ECHO penalty data) can now disagree for the same company -- so
// merging them would silently discard a real distinction instead of
// avoiding a double-count. Every function below that used to iterate
// SCORING_UNITS for this reason now iterates SCORED_QUESTION_IDS directly.)
const SCORING_UNITS = SCORED_QUESTION_IDS.map((id) => ({ ids: [id] }));

function unitLabel(unit) {
  return unit.label || getQuestion(unit.ids[0]).short;
}

// Recalibrated 2026-08-21 (see data/import_schema_comparison.md "Scoring
// formula recalibration"): squares each rating instead of using it
// linearly, so a client's actual top priorities (4s/5s) dominate the
// weighted sum instead of being diluted by ~25 other fields left at the
// neutral default of 3. Simulated against 502 real companies: this alone
// (no floor/cap changes) raised the fraction of the S&P 500 that can ever
// appear in a recommended portfolio from 34.7% to 43.2%, and roughly
// doubled the spread of values-fit scores across companies (stddev 1.71 ->
// 3.60 on a fixed neutral profile) -- confirming the flat linear average
// was compressing nearly every company into an indistinguishable ~50-58
// band, not the values-match floor (see MINIMUM_VALUES_MATCH below).
//
// Steepened to the 4th power 2026-11-12, for the same reason: with squaring,
// a 5 counted only 2.8x a 3, so the ~18 questions a typical person leaves at
// the default 3 together outweighed the 3-6 they actually rated 4-5, and
// companies that look mildly good on everything won for nearly everyone.
// At the 4th power a 5 counts 7.7x a 3. Simulated on 1,000 realistic
// surveys: holdings fit people's 4-5 rated priorities ~11% better, the
// number of companies ever recommended rose from 155 to ~250, and the
// most-picked company fell from 72% of portfolios to under 50%.
const IMPORTANCE_EXPONENT = 4;
function questionImportance(rating) {
  return Math.pow(rating || 3, IMPORTANCE_EXPONENT);
}
function unitImportance(unit, answers) {
  const sum = unit.ids.reduce((total, id) => total + questionImportance(answers[id]), 0);
  return sum / unit.ids.length;
}

// The RAW (un-powered) 1-5 rating -- used wherever code asks "did the
// client actually rate this a high priority?" (classifyTier's conflict
// detection, buildRationale's high-priority filter), as opposed to
// unitImportance's 4th-power value, which is only meant for the weighted-sum
// math above. That value's minimum (81, at the
// default rating of 3) already exceeds HIGH_PRIORITY_THRESHOLD (4), so
// using it for these "is this really a 4-5 rating" checks would trigger
// unconditionally -- every question would read as "high priority," and in
// buildRationale specifically it would drown out genuinely high-priority
// financial/risk terms (which stayed on the original 0-5 scale) in the
// pool comparison.
function unitRawRating(unit, answers) {
  const sum = unit.ids.reduce((total, id) => total + (answers[id] || 3), 0);
  return sum / unit.ids.length;
}

// Companion to unitImportance: a question with genuinely no verifiable
// data for this company must not just score neutral (0) -- its importance
// weight also has to be excluded from the denominator entirely, or a
// client's high priority on an unanswerable question silently dilutes
// their real, answerable priorities (the same root problem unitImportance
// above addresses, from the other side). Mirrors each ALIGNMENT_FNS
// entry's own no-data check exactly, one case per scored question
// (ids 1-25); ids 26+ (risk/financial terms) never call this.
function questionHasData(qid, company, ctx) {
  switch (qid) {
    case 1: {
      const screen = fossilFuelScreen(company);
      if (screen && typeof screen.involved === 'boolean') return true;
      return !hasNoData(fieldOf(company, 'carbon_fossil_fuel_involvement'));
    }
    case 2: return !hasNoData(fieldOf(company, 'renewable_clean_tech_involvement'));
    case 3: { const f = fieldOf(company, 'environmental_pollution_violations'); return !hasNoData(f) && typeof f.value === 'object'; }
    case 4: return !hasNoData(fieldOf(company, 'sustainable_agriculture_resource_use'));
    case 5: return !hasNoData(fieldOf(company, 'fair_wages_labor_practices'));
    case 6: { const f = fieldOf(company, 'labor_disputes_exploitation_history'); return !hasNoData(f) && typeof f.value === 'object' && typeof f.value.case_count === 'number'; }
    case 7: return !hasNoData(fieldOf(company, 'workplace_diversity_equity_inclusion'));
    case 8: return false; // worker safety: source data unusable, see workerSafetyAlignment
    case 9: { const f = fieldOf(company, 'board_transparency_independence'); return !hasNoData(f) && typeof f.value === 'object' && typeof f.value.pct_independent_directors === 'number'; }
    case 10: { const f = fieldOf(company, 'ceo_pay_ratio'); return !hasNoData(f) && typeof f.value === 'number'; }
    case 11: { const f = fieldOf(company, 'fraud_corruption_scandal_history'); return !hasNoData(f) && typeof f.value === 'object' && typeof f.value.case_count === 'number'; }
    case 12: return !hasNoData(fieldOf(company, 'shareholder_rights_voting_structure'));
    case 13: return !hasNoData(fieldOf(company, 'tobacco_involvement'));
    case 14: return !hasNoData(fieldOf(company, 'alcohol_involvement'));
    case 15: return !hasNoData(fieldOf(company, 'gambling_casino_involvement'));
    case 16: return !hasNoData(fieldOf(company, 'weapons_defense_involvement'));
    case 17: return !hasNoData(fieldOf(company, 'adult_entertainment_involvement'));
    case 18: return !hasNoData(fieldOf(company, 'interest_based_financial_products'));
    case 19: return false; // paused 2026-12-04, see politicalDonationAlignment
    case 20: { const f = fieldOf(company, 'countries_of_concern_operations'); return !hasNoData(f) && Array.isArray(f.value); }
    case 21: { const f = fieldOf(company, 'data_privacy_practices'); return !hasNoData(f) && typeof f.value === 'object' && typeof f.value.item_1_05_incident_count === 'number'; }
    case 22: return true; // domestic HQ -- hq_country is always populated, real identity data
    case 23: { const fl = fieldOf(company, 'founder_led'); const fo = fieldOf(company, 'family_owned'); return !hasNoData(fl) || !hasNoData(fo); }
    case 24: return !!ctx.tiesSector; // inert for this question entirely when the client leaves it unset
    case 25: return !hasNoData(fieldOf(company, 'women_led'));
    default: return true;
  }
}

function unitHasData(unit, company, ctx) {
  return unit.ids.every((id) => questionHasData(id, company, ctx));
}

function unitAlignment(unit, company, ctx) {
  const sum = unit.ids.reduce((total, id) => total + ALIGNMENT_FNS[id](company, ctx), 0);
  return sum / unit.ids.length;
}

const HIGH_PRIORITY_THRESHOLD = 4; // client ratings of 4-5 count as "highest priority"
const CONFLICT_ALIGNMENT_THRESHOLD = -0.5; // a_i at or below this counts as a strong conflict
const MAX_PORTFOLIO_SIZE = 15;
// Raised 3 -> 5 on 2026-08-21 alongside the scoring formula recalibration
// (see unitImportance/MINIMUM_VALUES_MATCH comments and
// data/import_schema_comparison.md) -- simulated: at cap=3 even removing
// this limit entirely only reached ~48% universe reachability, so the cap
// alone was never the main constraint, but a modest loosening still helps
// on top of the formula fix (which did the real work) without abandoning
// sector diversification as a goal.
const MAX_PER_SECTOR = 5;

// Reserved theme slots (2026-08-29): a blended score across 25+ weighted
// criteria structurally can't let one or two questions dominate a ranking
// without breaking every other client's results -- simulation confirmed
// that even maxing the clean-tech question, disabling every risk
// preference, and prioritizing values over returns only moved First Solar
// (the closest thing to a pure-play clean-energy stock in this dataset) to
// ~#66 of 502. Rather than reshape the scoring math for every client, a
// client who rates this specific "thematic preference" question 4-5/5 gets
// 1-2 of their 15 slots reserved for a curated, hand-verified clean-energy
// pick -- a narrow, explicit guarantee instead of a blended-average hope.
//
// This intentionally does NOT use renewable_clean_tech_involvement (the
// dataset's only per-company clean-tech field, a 10-K keyword scan) to
// pick candidates automatically: every "High" flag on that field carries
// the same Medium confidence, so it can't distinguish a real clean-energy
// company from one that merely mentions "renewable energy" in passing --
// confirmed by testing it directly: the strongest available filter on that
// field still surfaced Aflac, Nasdaq, and multiple oil/gas majors (whose
// business the fossil-fuel screen simply doesn't happen to flag) as top
// "clean energy" matches. CURATED_CLEAN_ENERGY_TICKERS is a manually
// maintained, hand-verified exception to the rest of this file's fully
// data-driven design instead -- every ticker here was checked directly
// against additional_data_sources.fossil_fuel_screen (must be
// involved: false) AND is a genuine, primarily clean-energy business, not
// just a company with some renewable exposure. Commonly-perceived "clean
// energy" names were deliberately left off after checking: NextEra,
// Constellation, Vistra, AES, and GE Vernova are all confirmed
// fossil-involved in this dataset (diversified utilities/equipment makers
// with real natural gas or oil/gas exposure, not pure-plays -- see each
// one's own fossil_fuel_screen.matched_categories). Enphase, SolarEdge,
// Plug Power, and Sunrun aren't S&P 500 constituents in this dataset at
// all, so they can't appear regardless. Revisit this list whenever S&P 500
// membership changes -- it will not update itself, and a short list here
// is a known, current limitation of the underlying data, not a bug.
const CURATED_CLEAN_ENERGY_TICKERS = ['FSLR'];
const THEMED_RESERVATION_QUESTION_ID = 2; // "Prioritizing renewable/clean tech"
function themedReservedSlotCount(answers) {
  const rating = answers[THEMED_RESERVATION_QUESTION_ID] || 3;
  let desired = 0;
  if (rating >= 5) desired = 2;
  else if (rating >= 4) desired = 1;
  return Math.min(desired, CURATED_CLEAN_ENERGY_TICKERS.length);
}

// Added 2026-08-22: a "who keeps showing up" simulation (3,000 random
// client profiles) found that companies with ZERO negative alignment
// across every values question they have real data for -- i.e. companies
// structurally immune to every exclusionary screen, simply by not being in
// a screened industry -- appeared in recommended portfolios 7.4x more
// often on average than every other company (45 of 502 companies, ~9% of
// the dataset, averaged a 14% appearance rate vs. 1.9% for everyone else).
// Ford Motor Company was the extreme case: it appeared in 75% of all
// simulated portfolios simply because no exclusionary question could ever
// score it negatively, regardless of what a given client said mattered.
// Fixed the same day with a flat penalty for zero-negative companies
// (5 -> 1.0x parity, +5pp reachability), which shipped and confirmed live.
//
// Revised later the same day: the flat version was a cliff -- a company
// with exactly ONE real negative (e.g. AMGN, NDAQ's elevated CEO pay
// ratio) got zero discount, so it could still dominate almost as much as
// a fully clean company used to. Replaced with a continuous discount (see
// overrepPenalty in scoreCompany below): OVERREP_MAX_PENALTY / (1 +
// negativeCount), so each additional real negative smoothly shrinks the
// discount instead of it vanishing entirely after the first one. Swept
// OVERREP_MAX_PENALTY across 8/12/16 (3,000-trial confirmation at 12):
// 12 was the best of the three -- zero companies left appearing in over
// half of all portfolios (the flat version still had 4) and the best
// universe reachability of anything tried (66.3%, vs 60.4% under the flat
// version, 50.8% before either fix). Bucketing appearance rate by real-
// negative-count at MAX_PENALTY=12 confirmed no group runs away with it
// (0 negatives: 2.6%, 1: 2.3%, 2: 3.8%, 3: 3.3%, 4+: 1.5%). Still does not
// touch valuesFitScore/meetsValuesFloor -- eligibility (and the Aug-21
// reachability fix) is untouched either way, only the ranking score is.
// 2026-11-12: now subtracted from the values part (whose spread across
// companies is only a few points) instead of the whole score, so 12 became
// 2. Swept 0-6 in simulation: 2 spread picks slightly more than 0 with no
// loss in how well holdings fit people's priorities.
const OVERREP_MAX_PENALTY = 2;

// Judgment-based ESG scores are dampened by how well-documented they are,
// so a Low-confidence "safe" finding no longer counts the same as a
// High-confidence, verifiably-earned one. Objective facts (sin-stock
// flags, founder-led/family-owned booleans read directly, domestic-HQ,
// industry ties) are never dampened this way.
const CONFIDENCE_WEIGHT = { High: 1.0, Medium: 0.7, Low: 0.4, None: 0 };

function confidenceWeight(level) {
  return CONFIDENCE_WEIGHT[level] !== undefined ? CONFIDENCE_WEIGHT[level] : 1.0;
}

// --- Imported-dataset field helpers -----------------------------------
// Every ESG field in esg_dataset_sp500.json (see
// data/import_schema_comparison.md) is either absent, or an object of
// shape { value, source, source_url, confidence, notes, last_updated }.
// "No verifiable data found" (confidence "None") is the field's own
// explicit way of saying no source could answer it -- always neutral (0),
// never guessed at, matching every other "no data" case already in this
// scoring engine (analyst upside, 5-year return, etc.).

function fieldOf(company, key) {
  const f = company[key];
  return f && typeof f === 'object' ? f : null;
}

// fossilfreefunds.org (As You Sow)'s own named-list fossil-fuel screen,
// bundled per-company under additional_data_sources -- see
// carbonFossilFuelAlignment/renewableCleanTechAlignment below for why this
// is preferred over the plain 10-K keyword scan.
function fossilFuelScreen(company) {
  const sources = company.additional_data_sources;
  return sources && sources.fossil_fuel_screen ? sources.fossil_fuel_screen : null;
}

function hasNoData(f) {
  return !f || f.confidence === 'None' || f.value === 'No verifiable data found' || f.value === undefined || f.value === null;
}

const LEVEL_EXCLUSIONARY = { High: -1, Medium: -0.5, Low: 0 };
const LEVEL_PREFERENCE = { High: 1, Medium: 0.5, Low: 0 };

// Generic enum (High/Medium/Low/None) field -> alignment, with confidence
// weighting applied from the same field's own confidence rating.
function enumFieldAlignment(company, key, table) {
  const f = fieldOf(company, key);
  if (hasNoData(f)) return 0;
  const raw = table[f.value] !== undefined ? table[f.value] : 0;
  return raw * confidenceWeight(f.confidence);
}

function booleanFieldAlignment(company, key, direction) {
  const f = fieldOf(company, key);
  if (hasNoData(f)) return 0;
  if (f.value !== true) return 0;
  return direction * confidenceWeight(f.confidence);
}

function parseUsdString(s) {
  if (typeof s !== 'string') return null;
  const digits = s.replace(/[^0-9.]/g, '');
  const n = parseFloat(digits);
  return Number.isFinite(n) ? n : null;
}

// Q1/Q2: business-description keyword-scan involvement level -- with a real
// problem uncovered by a client's own results: the two scans run
// independently over the same 10-K "Item 1 Business" text, so a huge share
// of energy/utility companies get flagged "High" on BOTH carbon involvement
// AND clean-tech involvement at once (confirmed in this dataset for
// Chevron, First Solar, NextEra Energy, Constellation Energy, and Vistra
// alike), which canceled a client's avoid-fossil and prefer-clean-tech
// answers against each other for exactly the companies where they should
// matter most -- while the same keyword scan sometimes finds nothing at all
// (ExxonMobil's 10-K couldn't be fetched, so it scored a fully unpenalized
// neutral despite being a fossil-fuel major).
//
// Q1 now prefers fossilfreefunds.org's own named-list fossil-fuel screen
// (bundled per-company under additional_data_sources.fossil_fuel_screen,
// see fossilFuelScreen above) when present: it's far more precise (53 real
// matches across the S&P 500 vs. the keyword scan's 228 "High" flags,
// confirmed against this dataset directly) and covers 497 of 502 companies,
// including ExxonMobil, where the keyword scan has nothing. The keyword
// scan is only a fallback for the handful of companies missing it.
//
// Q2 still has to lean on the keyword scan -- the named-list screen is
// fossil-only, it never confirms a company IS clean energy -- but now
// withholds credit whenever that same company is confirmed fossil-involved
// by the more reliable screen, so a real fossil-fuel company's boilerplate
// climate-risk language can no longer buy back the penalty it just earned.
function carbonFossilFuelAlignment(company) {
  const screen = fossilFuelScreen(company);
  if (screen && typeof screen.involved === 'boolean') {
    if (!screen.involved) return 0;
    return LEVEL_EXCLUSIONARY.High * confidenceWeight(screen.confidence);
  }
  return enumFieldAlignment(company, 'carbon_fossil_fuel_involvement', LEVEL_EXCLUSIONARY);
}
function renewableCleanTechAlignment(company) {
  const screen = fossilFuelScreen(company);
  if (screen && screen.involved === true) return 0;
  return enumFieldAlignment(company, 'renewable_clean_tech_involvement', LEVEL_PREFERENCE);
}

// Q3: real EPA ECHO enforcement data (total penalties), not a keyword scan.
function pollutionViolationsAlignment(company) {
  const f = fieldOf(company, 'environmental_pollution_violations');
  if (hasNoData(f) || typeof f.value !== 'object') return 0;
  const penalties = parseUsdString(f.value.total_penalties_usd);
  if (penalties === null || penalties <= 0) return 0;
  let raw = -1;
  if (penalties < 1e6) raw = -0.3;
  else if (penalties < 1e7) raw = -0.6;
  return raw * confidenceWeight(f.confidence);
}

function sustainableAgAlignment(company) {
  return enumFieldAlignment(company, 'sustainable_agriculture_resource_use', LEVEL_PREFERENCE);
}
function fairWagesAlignment(company) {
  return enumFieldAlignment(company, 'fair_wages_labor_practices', LEVEL_PREFERENCE);
}

// Q6: NLRB case search is blocked in the source pipeline's environment for
// nearly every company (see data/import_schema_comparison.md), so this is
// almost always neutral in practice -- real when present.
function laborDisputesAlignment(company) {
  const f = fieldOf(company, 'labor_disputes_exploitation_history');
  if (hasNoData(f) || typeof f.value !== 'object') return 0;
  const count = f.value.case_count;
  if (typeof count !== 'number' || count <= 0) return 0;
  const raw = count <= 2 ? -0.3 : count <= 5 ? -0.6 : -1;
  return raw * confidenceWeight(f.confidence);
}

function diversityAlignment(company) {
  return enumFieldAlignment(company, 'workplace_diversity_equity_inclusion', LEVEL_PREFERENCE);
}

// Q8: treated as no data for every company (2026-11-17). The only source,
// an OSHA establishment-search row count, came back as exactly 1 for all
// 184 companies that have it -- Walmart, Amazon, UPS and Tesla included --
// so it was counting the wrong table, not inspections, and it gave every
// one of them the same "good safety" bonus. OSHA's site now also blocks
// the data pipeline. Until real violation/penalty data replaces it (the
// Labor Department's bulk OSHA files), the question is inert rather than
// wrong: questionHasData(8) is false, so a client's rating on it is
// excluded from their weighting.
function workerSafetyAlignment() {
  return 0;
}

function boardIndependenceAlignment(company) {
  const f = fieldOf(company, 'board_transparency_independence');
  if (hasNoData(f) || typeof f.value !== 'object') return 0;
  const pct = f.value.pct_independent_directors;
  if (typeof pct !== 'number') return 0;
  const raw = pct >= 80 ? 1 : pct >= 50 ? 0.5 : 0;
  return raw * confidenceWeight(f.confidence);
}

function ceoPayRatioAlignment(company) {
  const f = fieldOf(company, 'ceo_pay_ratio');
  if (hasNoData(f) || typeof f.value !== 'number') return 0;
  const ratio = f.value;
  let raw = 0;
  if (ratio > 600) raw = -1;
  else if (ratio > 300) raw = -0.6;
  else if (ratio > 100) raw = -0.3;
  return raw * confidenceWeight(f.confidence);
}

// Q11: value shape is inconsistent across companies in the source dataset
// (documented case_count/description per its own schema doc, but real
// records like Apple's instead carry a raw, unfiltered
// full_text_search_hits count its own README calls "not confirmed
// litigation releases") -- only the documented case_count shape is scored;
// an unrecognized shape contributes nothing rather than guessing.
function fraudScandalAlignment(company) {
  const f = fieldOf(company, 'fraud_corruption_scandal_history');
  if (hasNoData(f) || typeof f.value !== 'object') return 0;
  const caseCount = f.value.case_count;
  if (typeof caseCount !== 'number') return 0;
  const raw = caseCount <= 0 ? 0 : caseCount <= 2 ? -0.4 : -0.8;
  return raw * confidenceWeight(f.confidence);
}

function votingStructureAlignment(company) {
  const f = fieldOf(company, 'shareholder_rights_voting_structure');
  if (hasNoData(f)) return 0;
  const raw = f.value === 'multi_class' ? -1 : f.value === 'dual_class' ? -0.7 : 0;
  return raw * confidenceWeight(f.confidence);
}

function interestBasedFinanceAlignment(company) {
  return booleanFieldAlignment(company, 'interest_based_financial_products', -1);
}

// Q19: paused 2026-12-04. The field is "Disclosed" for every company that
// runs a corporate political action committee registered with the FEC, and
// "no data" for every company that doesn't -- so it measured having a PAC,
// not how openly a company discloses political spending. Scoring it steered
// clients who care about transparency toward companies that donate through
// a PAC. questionHasData(19) is false, so a rating on it is left out of the
// client's weighting until a real disclosure rating replaces it.
function politicalDonationAlignment() {
  return 0;
}

function countriesOfConcernAlignment(company) {
  const f = fieldOf(company, 'countries_of_concern_operations');
  if (hasNoData(f) || !Array.isArray(f.value)) return 0;
  const raw = f.value.length > 0 ? -1 : 0;
  return raw * confidenceWeight(f.confidence);
}

function dataPrivacyAlignment(company) {
  const f = fieldOf(company, 'data_privacy_practices');
  if (hasNoData(f) || typeof f.value !== 'object') return 0;
  const count = f.value.item_1_05_incident_count;
  if (typeof count !== 'number') return 0;
  // A disclosed material cybersecurity incident (8-K Item 1.05, required
  // since Dec 2023) counts against the company. It used to score a small
  // positive (0.3) -- just less than "no incident" -- which still rewarded
  // a company that had a reported breach. Changed 2026-11-17.
  const raw = count === 0 ? 1 : count === 1 ? -0.6 : -1;
  return raw * confidenceWeight(f.confidence);
}

// Q22 (domestic HQ): deliberately reads the site's own hq_country string
// (real, address-derived data already on every company) and compares it
// against the client's OWN chosen home-country text input, rather than the
// imported dataset's domestic_hq boolean (which is fixed relative to the
// United States only) -- the live site lets a client set a home country
// other than the US, which the imported field can't support. See
// data/import_schema_comparison.md.
function domesticHqAlignment(company, ctx) {
  return company.hq_country && company.hq_country.startsWith(ctx.homeCountry) ? 1 : 0;
}

// Q23 (founder-led/family-owned): per the 2026-08-21 import, sourced from
// the imported dataset's founder_led/family_owned fields (a more
// extensively-validated, name-anchored pipeline -- see
// data/import_schema_comparison.md for why this supersedes this repo's
// own prior remediation pass on the same two fields).
function founderFamilyAlignment(company) {
  const fl = fieldOf(company, 'founder_led');
  const fo = fieldOf(company, 'family_owned');
  const flTrue = fl && fl.value === true;
  const foTrue = fo && fo.value === true;
  if (!flTrue && !foTrue) return 0;
  const relevant = flTrue ? fl : fo;
  return 1 * confidenceWeight(relevant.confidence);
}

function industryTieAlignment(company, ctx) {
  return ctx.tiesSector && company.sector === ctx.tiesSector ? 1 : 0;
}

function womenLedAlignment(company) {
  return booleanFieldAlignment(company, 'women_led', 1);
}

const ALIGNMENT_FNS = {
  1: carbonFossilFuelAlignment,
  2: renewableCleanTechAlignment,
  3: pollutionViolationsAlignment,
  4: sustainableAgAlignment,
  5: fairWagesAlignment,
  6: laborDisputesAlignment,
  7: diversityAlignment,
  8: workerSafetyAlignment,
  9: boardIndependenceAlignment,
  10: ceoPayRatioAlignment,
  11: fraudScandalAlignment,
  12: votingStructureAlignment,
  13: (c) => booleanFieldAlignment(c, 'tobacco_involvement', -1),
  14: (c) => booleanFieldAlignment(c, 'alcohol_involvement', -1),
  15: (c) => booleanFieldAlignment(c, 'gambling_casino_involvement', -1),
  16: (c) => booleanFieldAlignment(c, 'weapons_defense_involvement', -1),
  17: (c) => booleanFieldAlignment(c, 'adult_entertainment_involvement', -1),
  18: interestBasedFinanceAlignment,
  19: politicalDonationAlignment,
  20: countriesOfConcernAlignment,
  21: dataPrivacyAlignment,
  22: domesticHqAlignment,
  23: founderFamilyAlignment,
  24: industryTieAlignment,
  25: womenLedAlignment,
};

// Q26 (stability-over-growth). Unchanged from v2's Q21.
const NEUTRAL_BETA = 1.0; // ~market-average volatility
const BETA_SWING = 1.0; // beta this far from neutral in either direction reaches ±1
function stabilityDirectAlignment(company) {
  const beta = company.market_profile.beta_est;
  if (beta === null || beta === undefined) return 0;
  return Math.max(-1, Math.min(1, (NEUTRAL_BETA - beta) / BETA_SWING));
}

// Q29 (dividend-income preference). DIVIDEND_YIELD_RANK (defined below,
// reused here) treats "Low" as the neutral center: a non-payer is actively
// penalized, a high-yield payer is actively rewarded, exactly matching the
// "preference for dividend-paying income stocks over growth-focused
// reinvestment" framing. Restored 2026-08-21, unchanged from v2's Q24.
function dividendDirectAlignment(company) {
  const rank = dividendYieldRank(company.dividend_policy);
  return Math.max(-1, Math.min(1, (rank - 2) / 2));
}

// Q28 (blue-chip preference). MARKET_CAP_RANK (defined below, reused
// here): Mega/Large rewarded, Mid/Small penalized, centered between Large
// and Mid. This is the *soft* blue-chip preference (ratings 1-4); a rating
// of 5 is instead a hard filter -- see isBlueChipEligible. Restored
// 2026-08-21, unchanged from v2's Q23.
function blueChipDirectAlignment(company) {
  const rank = MARKET_CAP_RANK[company.market_profile.market_cap_tier];
  if (rank === undefined) return 0;
  return Math.max(-1, Math.min(1, (rank - 1.5) / 1.5));
}

// Blue-chip question at 5/5 is a hard pre-filter (see buildPortfolio); 1-4
// don't filter anything. Restored 2026-08-21, unchanged from v2's
// Q23/isBlueChipEligible.
function isBlueChipEligible(company, answers) {
  const blueChipRating = answers[28] || 3;
  if (blueChipRating < 5) return true;
  return company.market_profile.market_cap_tier === 'Mega';
}

const RISK_ALIGNMENT_FNS = {
  26: stabilityDirectAlignment,
  28: blueChipDirectAlignment,
  29: dividendDirectAlignment,
};

function scoreCompany(company, answers, ctx, riskProfile) {
  let valuesNum = 0;
  let valuesDen = 0;
  const alignments = {};

  SCORING_UNITS.forEach((unit) => {
    const hasData = unitHasData(unit, company, ctx);
    const importance = hasData ? unitImportance(unit, answers) : 0;
    const alignment = unitAlignment(unit, company, ctx);
    unit.ids.forEach((id) => { alignments[id] = alignment; });
    valuesNum += importance * alignment;
    valuesDen += importance;
  });

  // Financial part: overall financial quality (rescaled from its 0-1
  // reward-only range to -1..+1 so it can sit below the neutral 50 too)
  // plus the stability/blue-chip/dividend preferences, each with the
  // rating-1 mapping so a rating of 1 is a true no-op.
  const financialAlignment = financialQualityAlignment(company, riskProfile, ctx.timeHorizon);
  let financialNum = FINANCIAL_QUALITY_IMPORTANCE * (2 * financialAlignment - 1);
  let financialDen = FINANCIAL_QUALITY_IMPORTANCE;
  RISK_DIRECT_QUESTION_IDS.forEach((qId) => {
    const importance = Math.max(0, (answers[qId] || 3) - 1);
    const alignment = RISK_ALIGNMENT_FNS[qId](company);
    alignments[qId] = alignment;
    financialNum += importance * alignment;
    financialDen += importance;
  });

  const valuesPart = valuesDen > 0 ? 50 + 50 * (valuesNum / valuesDen) : 50;
  const financialPart = 50 + 50 * (financialNum / financialDen);
  const w = valuesWeight(answers);

  // Only used by buildRationale, to decide whether "strong financial
  // fundamentals" is worth naming as a reason: high when the client was
  // unwilling to trade returns for values.
  const financialImportance = 6 - (answers[27] || 3);

  // Over-representation dampener (see OVERREP_MAX_PENALTY above): count how
  // many values questions a company has real data on AND scores negatively.
  // A company with real data on a question is only immune to that specific
  // exclusionary screen if it's not the target of it -- companies with
  // fewer real negatives are, on average, more likely to be structurally
  // immune across the board, so the discount decays smoothly as the real-
  // negative count rises instead of vanishing entirely after the first one.
  // Eligibility (valuesFitScore/meetsValuesFloor) deliberately does not use
  // this -- only the blended ranking score does.
  let negativeCount = 0;
  SCORED_QUESTION_IDS.forEach((qid) => {
    if (questionHasData(qid, company, ctx) && alignments[qid] < 0) negativeCount += 1;
  });
  const overrepPenalty = OVERREP_MAX_PENALTY / (1 + negativeCount);

  // Standalone score for a single company with no pool to compare against
  // (Ticker Tester). Portfolio ranking replaces this with the scale-matched
  // blend in applyBlendedRankScores.
  const raw = w * (valuesPart - overrepPenalty) + (1 - w) * financialPart;
  const score = Math.round(Math.min(100, Math.max(0, raw)));
  return {
    score,
    alignments,
    financialImportance,
    financialAlignment,
    valuesPart,
    financialPart,
    overrepPenalty,
  };
}

// Values-only score -- the confidence-weighted formula over
// SCORED_QUESTION_IDS alone, before it is blended with the financial
// sub-score. Deliberately excludes financial quality AND the
// risk/portfolio-construction trade-off terms so a company can't buy its
// way past a genuine values mismatch with good financials or a risk-
// profile match -- this is what the minimum values match floor
// (MINIMUM_VALUES_MATCH below) is evaluated against, not the blended score
// scoreCompany() returns for ranking.
function valuesFitScore(company, answers, ctx) {
  let numerator = 0;
  let denominator = 0;
  SCORING_UNITS.forEach((unit) => {
    const hasData = unitHasData(unit, company, ctx);
    const importance = hasData ? unitImportance(unit, answers) : 0;
    const alignment = unitAlignment(unit, company, ctx);
    numerator += importance * alignment;
    denominator += importance;
  });
  const raw = denominator > 0 ? 50 + 50 * (numerator / denominator) : 50;
  return Math.round(Math.min(100, Math.max(0, raw)));
}

// Recalibrated 54 -> 52 on 2026-08-21, alongside the unitImportance
// formula change above (see that comment and
// data/import_schema_comparison.md "Scoring formula recalibration" for the
// full simulation). The prior value (54) was tuned against the old
// placeholder-ESG dataset where every company scored near-identically;
// once real per-company data landed, simulation showed the floor was NOT
// the actual bottleneck on how much of the S&P 500 could ever appear in a
// recommendation (dropping it all the way to 42 barely moved the needle,
// 34.7% -> ~40%) -- the flat linear weighted-average formula was doing the
// real damping, addressed above. This modest floor reduction, combined
// with the formula fix and MAX_PER_SECTOR's widening, raises universe
// reachability to ~48% in simulation while keeping the floor's original
// purpose intact: requiring genuine positive alignment, not just "not
// disqualified" -- a company still cannot clear it on financial strength
// alone (financial quality is excluded from valuesFitScore by design, see
// that function).
const MINIMUM_VALUES_MATCH = 52;

function meetsValuesFloor(company, answers, ctx) {
  return valuesFitScore(company, answers, ctx) >= MINIMUM_VALUES_MATCH;
}

// Purely descriptive (see header comment "Risk preferences") — shown to
// the client as a summary label ("Your Risk Profile") and used to shape
// financialQualityAlignment's formula. Averages the 4 inverted risk-
// question answers (stability, values-over-returns, blue-chip, dividend-
// income; ids 26-29) into a single growth-orientation axis.
function deriveRiskProfile(answers) {
  const growthAxisValues = [26, 27, 28, 29].map((qId) => 6 - (answers[qId] || 3));
  const avg = growthAxisValues.reduce((sum, v) => sum + v, 0) / growthAxisValues.length;
  if (avg <= 2.3) return 'Conservative';
  if (avg <= 3.7) return 'Balanced';
  return 'Growth';
}

function classifyTier(alignments, answers) {
  const conflicts = [];
  SCORING_UNITS.forEach((unit) => {
    const rawRating = unitRawRating(unit, answers);
    if (rawRating >= HIGH_PRIORITY_THRESHOLD && alignments[unit.ids[0]] <= CONFLICT_ALIGNMENT_THRESHOLD) {
      conflicts.push(unit);
    }
  });
  return { tier: conflicts.length > 0 ? 'Partial' : 'Strong', conflicts };
}

function buildPartialMatchNote(conflicts) {
  const labels = conflicts.map((unit) => lowerFirst(unitLabel(unit)));
  if (labels.length === 1) return `Does not fully meet your preference for ${labels[0]}.`;
  const last = labels[labels.length - 1];
  const rest = labels.slice(0, -1);
  return `Does not fully meet your preferences for ${rest.join(', ')} and ${last}.`;
}

function lowerFirst(str) {
  return str.charAt(0).toLowerCase() + str.slice(1);
}

// Q27 ("willingness to accept lower returns for values alignment") is
// deliberately excluded from the candidate pool below -- it still
// contributes to the actual numeric score (see its dual role in
// scoreCompany), but naming it as a reason in the rationale sentence reads
// as circular ("this company scores well because you're willing to accept
// a lower score for it") rather than a real, legible reason the way every
// other candidate here is.
function buildRationale(alignments, answers, financialImportance, financialAlignment) {
  const candidates = SCORING_UNITS.map((unit) => ({
    label: unitLabel(unit),
    importance: unitRawRating(unit, answers),
    alignment: alignments[unit.ids[0]],
  }));
  candidates.push({ label: 'Strong financial fundamentals', importance: financialImportance, alignment: financialAlignment });
  RISK_DIRECT_QUESTION_IDS.forEach((qId) => {
    candidates.push({
      label: getQuestion(qId).short,
      importance: Math.max(0, (answers[qId] || 3) - 1),
      alignment: alignments[qId],
    });
  });

  const highPriority = candidates.filter((c) => c.importance >= HIGH_PRIORITY_THRESHOLD);
  const pool = highPriority.length > 0 ? highPriority : candidates;

  const ranked = pool
    .filter((c) => c.alignment > 0)
    .sort((a, b) => b.alignment - a.alignment)
    .slice(0, 2);

  if (ranked.length === 0) {
    return 'Reasonable overall values alignment across your stated priorities.';
  }
  return `Strong fit on ${ranked.map((c) => c.label).join(' and ')}.`;
}

function noteMatches(note, regex) {
  return !!note && regex.test(note);
}

// Scans the same fields Q1/Q3, Q6, Q11-12, Q20 already score, for a
// company-facing "controversy" tie-breaker independent of the client's own
// answers (see sortScoredEntries). Not a re-scoring pass -- just counts how
// many of these distinct concern signals are actually present.
function controversyCount(company) {
  let count = 0;
  if (carbonFossilFuelAlignment(company) < 0) count += 1;
  if (pollutionViolationsAlignment(company) < 0) count += 1;
  if (laborDisputesAlignment(company) < 0) count += 1;
  if (fraudScandalAlignment(company) < 0) count += 1;
  if (votingStructureAlignment(company) < 0) count += 1;
  if (countriesOfConcernAlignment(company) < 0) count += 1;
  return count;
}

const MARKET_CAP_RANK = { Mega: 3, Large: 2, Mid: 1, Small: 0 };

const DIVIDEND_YIELD_RANK = { High: 4, Medium: 3, Low: 2, 'Very Low': 1, None: 0 };

function dividendYieldRank(dividendPolicy) {
  const tier = dividendPolicy && dividendPolicy.yield_tier;
  if (!tier || tier === 'None') return 0;
  return DIVIDEND_YIELD_RANK[tier] !== undefined ? DIVIDEND_YIELD_RANK[tier] : 0;
}

// Fixed-scale (not pool-relative) 0-1 normalizers, so financial quality
// composes as an ordinary per-company alignment function exactly like the
// ESG-based ones above, instead of needing a second normalization pass over
// a candidate set. Bounds are set from the dataset's actual observed range
// with a little headroom, and clamped to [0,1] so outliers just cap out
// rather than skewing the scale.
function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}
function betaAlignment(beta) {
  // higher beta = more reward (risk tolerance) — used for Growth clients
  return clamp01((beta - 0.3) / (2.2 - 0.3));
}
function stabilityAlignment(beta) {
  // lower beta = more reward — used for Conservative clients
  return 1 - betaAlignment(beta);
}
function marketCapAlignment(tier) {
  return (MARKET_CAP_RANK[tier] || 0) / 3;
}
function dividendYieldAlignment(dividendPolicy) {
  return dividendYieldRank(dividendPolicy) / 4;
}

// A missing fundamental (null in the dataset — unprofitable, not
// meaningful for the sector, or too-low growth to compute) is treated as
// neutral rather than penalized, consistent with how every other
// preference-type criterion in this file treats "no data."
const NEUTRAL_ALIGNMENT = 0.5;

function peAlignment(pe) {
  if (pe === null || pe === undefined) return NEUTRAL_ALIGNMENT;
  return clamp01((60 - pe) / (60 - 8)); // lower P/E = cheaper relative to earnings = better
}
function pegAlignment(peg) {
  if (peg === null || peg === undefined) return NEUTRAL_ALIGNMENT;
  return clamp01((6 - peg) / (6 - 0.5));
}
function revenueGrowthAlignment(growthPct) {
  return clamp01((growthPct - -5) / (40 - -5));
}
function profitMarginAlignment(marginPct) {
  return clamp01((marginPct - -5) / (40 - -5));
}
function roeAlignment(roePct) {
  if (roePct === null || roePct === undefined) return NEUTRAL_ALIGNMENT;
  // Buyback-driven ROE spikes (e.g. low/negative shareholder equity) are an
  // accounting artifact, not extraordinary quality — cap before normalizing
  // so they don't mechanically dominate the composite.
  const capped = Math.min(roePct, 60);
  return clamp01(capped / 60);
}
function fcfMarginAlignment(fcfMarginPct) {
  if (fcfMarginPct === null || fcfMarginPct === undefined) return NEUTRAL_ALIGNMENT; // not meaningful for financial-sector companies
  return clamp01((fcfMarginPct - -5) / (35 - -5));
}
const ANALYST_CONSENSUS_SCORE = { 'Strong Buy': 1.0, Buy: 0.75, Hold: 0.5, Sell: 0.25, 'Strong Sell': 0.0 };
function analystConsensusAlignment(consensus) {
  return ANALYST_CONSENSUS_SCORE[consensus] !== undefined ? ANALYST_CONSENSUS_SCORE[consensus] : NEUTRAL_ALIGNMENT;
}
function analystUpsideAlignment(upsidePct) {
  if (upsidePct === null || upsidePct === undefined) return NEUTRAL_ALIGNMENT;
  return clamp01((upsidePct - -5) / (15 - -5));
}

// Bounds per time horizon, since 6-month/1-year/5-year returns naturally
// span different ranges (a great 6-month return and a great 5-year
// annualized return are not the same number).
const HORIZON_RETURN_BOUNDS = {
  short: [-10, 25],
  medium: [-12, 45],
  long: [-10, 40],
};

function horizonReturnValue(company, timeHorizon) {
  if (timeHorizon === 'short') return company.financial_metrics.six_month_return_pct;
  if (timeHorizon === 'medium') return company.financial_metrics.one_year_return_pct;
  return company.performance_tier.five_year_annualized_return_pct_est;
}

// The client's selected time horizon picks which return field is used; the
// client's derived Risk Profile still decides how that return is weighted
// against beta/cap/dividends. This is one of the 9 metrics averaged into
// financialQualityAlignment below, not a separate score.
function timeHorizonReturnAlignment(company, riskProfile, timeHorizon) {
  const beta = company.market_profile.beta_est;
  const ret = horizonReturnValue(company, timeHorizon);
  if (ret === null || ret === undefined) return NEUTRAL_ALIGNMENT;
  const bounds = HORIZON_RETURN_BOUNDS[timeHorizon] || HORIZON_RETURN_BOUNDS.long;
  const [min, max] = bounds;
  const retAlign = clamp01((ret - min) / (max - min));

  if (riskProfile === 'Growth') {
    // reward high return AND high beta (risk tolerance, not risk-adjusted)
    return (retAlign + betaAlignment(beta)) / 2;
  }
  if (riskProfile === 'Conservative') {
    // reward large cap + high dividend yield + stability, lightly reward return
    return (
      0.3 * marketCapAlignment(company.market_profile.market_cap_tier) +
      0.3 * dividendYieldAlignment(company.dividend_policy) +
      0.3 * stabilityAlignment(beta) +
      0.1 * retAlign
    );
  }
  // Balanced: reward risk-adjusted return. Dividing by a sub-1 beta can push
  // the result above the raw return range, so the top bound gets 25%
  // headroom rather than clamping every low-beta company's ratio to 1.
  const riskAdjusted = beta > 0 ? ret / beta : ret;
  return clamp01((riskAdjusted - min) / (max * 1.25 - min));
}

// Patch v16 §2: for a Growth risk profile on a Long-term horizon, equal
// weighting treats a client optimizing for long-term growth the same as one
// optimizing for income or stability — a cheap, low-growth "value" stock
// could outscore a genuine growth company on metrics that don't actually
// matter to this client. Order matches the `components` array in
// financialQualityAlignment below exactly. Everyone else keeps equal
// weighting.
const GROWTH_PROFILE_WEIGHTS = {
  inv_pe: 0.5, // de-emphasized — growth investors reasonably accept higher P/E
  inv_peg: 1.5, // emphasized — PEG already adjusts valuation for growth rate
  growth: 2.0, // emphasized — revenue growth is the core signal for this client
  margin: 1.0,
  roe: 1.0,
  fcf: 1.0,
  consensus: 1.0,
  upside: 1.5, // emphasized — forward-looking signal matters more for growth
  ret: 2.0, // emphasized — long-horizon return (already selected via time horizon)
};
const GROWTH_PROFILE_WEIGHT_ORDER = ['inv_pe', 'inv_peg', 'growth', 'margin', 'roe', 'fcf', 'consensus', 'upside', 'ret'];

// Financial quality, folded into scoreCompany as one more preference-type
// criterion (reward-only, 0-1, never penalizes) — 9 normalized sub-metrics:
// 8 fundamentals/analyst signals plus the risk-profile-aware,
// time-horizon-selected return above. Equal weight for everyone except a
// Growth risk profile on a Long-term horizon, which uses GROWTH_PROFILE_WEIGHTS
// instead (Patch v16 §2).
function financialQualityAlignment(company, riskProfile, timeHorizon) {
  const fm = company.financial_metrics;
  const components = [
    peAlignment(fm.pe_ratio),
    pegAlignment(fm.peg_ratio),
    revenueGrowthAlignment(fm.revenue_growth_yoy_pct),
    profitMarginAlignment(fm.profit_margin_pct),
    roeAlignment(fm.roe_pct),
    fcfMarginAlignment(fm.free_cash_flow_margin_pct),
    analystConsensusAlignment(fm.analyst_consensus),
    analystUpsideAlignment(fm.analyst_price_target_upside_pct),
    timeHorizonReturnAlignment(company, riskProfile, timeHorizon),
  ];

  if (riskProfile === 'Growth' && timeHorizon === 'long') {
    const weights = GROWTH_PROFILE_WEIGHT_ORDER.map((key) => GROWTH_PROFILE_WEIGHTS[key]);
    const weightedSum = components.reduce((sum, v, i) => sum + v * weights[i], 0);
    const weightTotal = weights.reduce((sum, w) => sum + w, 0);
    return weightedSum / weightTotal;
  }

  return components.reduce((sum, v) => sum + v, 0) / components.length;
}

// Financial Caution Flags: a soft signal for real financial red flags,
// independent of values fit. Unlike everything else in this file, this is
// evaluated on raw dataset fields rather than folded into the weighted
// alignment sum — it never removes a company from results, but it (a) caps
// its tier at Partial Match regardless of values alignment, (b) knocks a
// flat penalty off its ranking score, and (c) surfaces a visible badge
// naming the specific concern(s) so a client can tell a low ranking is
// about financial health, values misalignment, or both.
const CAUTION_PENALTY = 15;
// The same penalty for portfolio ranking, where scores are in standard
// deviations of the pool (see applyBlendedRankScores) rather than points.
// 3 SD is about what 15 points was against the old score's spread.
const CAUTION_PENALTY_SD = 3;

function detectCautionFlags(company) {
  const fm = company.financial_metrics;
  const flags = [];

  if (fm.analyst_consensus === 'Sell' || fm.analyst_consensus === 'Strong Sell') {
    flags.push('Currently rated Sell by analyst consensus');
  }

  const weakConsensus = fm.analyst_consensus === 'Hold' || fm.analyst_consensus === 'Sell' || fm.analyst_consensus === 'Strong Sell';
  if (fm.profit_margin_pct < 0 && weakConsensus) {
    flags.push('Currently unprofitable with limited analyst confidence in a turnaround');
  }

  const fiveYear = company.performance_tier.five_year_annualized_return_pct_est;
  if (fiveYear < 0 && fm.one_year_return_pct < 0 && fm.six_month_return_pct < 0) {
    flags.push('Negative returns over the past 6 months, 1 year, and 5 years');
  }

  // Patch v15 §2b: a severe single-year decline is a real red flag on its
  // own, even when it doesn't trip the "negative across all three horizons"
  // rule above (e.g. still up over 5 years, or 6-month return not yet
  // negative) and even when 8 other decent-to-strong metrics would
  // otherwise average it up to "Above Average" in the composite score.
  if (fm.one_year_return_pct <= -25) {
    flags.push('Down 25% or more over the past year');
  }

  return flags;
}

const BELOW_VALUES_THRESHOLD_NOTE =
  "This company's overall values alignment does not meet the tool's minimum bar for a genuine match. " +
  'Shown only to fill out your 15-company portfolio because not enough companies met that bar within your other preferences.';

function buildScoredEntry(company, answers, ctx, riskProfile) {
  const parts = scoreCompany(company, answers, ctx, riskProfile);
  const { score, alignments, financialImportance, financialAlignment } = parts;
  const { tier: valuesFitTier, conflicts } = classifyTier(alignments, answers);
  const cautionFlags = detectCautionFlags(company);
  // Tier cap: a caution flag overrides an otherwise-Strong values match —
  // never silently disqualified, just never allowed to read as "Strong."
  const tier = cautionFlags.length > 0 ? 'Partial' : valuesFitTier;
  // Flat penalty applied to the already-blended score used for ranking —
  // a company can still climb back into range on an exceptional values
  // match, but a mediocre one combined with a caution flag typically
  // falls out of the top 15 (see CAUTION_PENALTY comment above).
  const penalizedScore = cautionFlags.length > 0 ? Math.max(0, score - CAUTION_PENALTY) : score;
  return {
    company,
    score: penalizedScore,
    valuesPart: parts.valuesPart - parts.overrepPenalty,
    financialPart: parts.financialPart,
    alignments,
    tier,
    conflicts,
    cautionFlags,
    rationale: buildRationale(alignments, answers, financialImportance, financialAlignment),
    note: conflicts.length > 0 ? buildPartialMatchNote(conflicts) : null,
    controversyCount: controversyCount(company),
  };
}

// Strong before Partial before Below Values Threshold as a hard rule; score
// orders within a tier; then controversy count / ticker as successive
// tie-breakers.
const TIER_RANK = { Strong: 0, Partial: 1, 'Below Values Threshold': 2 };

function sortScoredEntries(entries) {
  entries.sort((a, b) => {
    if (TIER_RANK[a.tier] !== TIER_RANK[b.tier]) return TIER_RANK[a.tier] - TIER_RANK[b.tier];
    if (b.score !== a.score) return b.score - a.score;
    if (a.controversyCount !== b.controversyCount) return a.controversyCount - b.controversyCount;
    return a.company.ticker.localeCompare(b.company.ticker);
  });
  return entries;
}

// Fills `selected` (respecting MAX_PORTFOLIO_SIZE and the shared, running
// sectorCounts so diversification holds across both the primary and
// backfill passes) from a sorted list of candidates.
function fillFromCandidates(candidates, selected, sectorCounts) {
  for (const entry of candidates) {
    if (selected.length >= MAX_PORTFOLIO_SIZE) break;
    const sector = entry.company.sector;
    const countInSector = sectorCounts[sector] || 0;
    if (countInSector >= MAX_PER_SECTOR) continue;
    sectorCounts[sector] = countInSector + 1;
    selected.push(entry);
  }
}

// The full ranked candidate list a portfolio draws from: values-floor
// primary candidates first (tier/score sorted), then below-threshold
// backfill candidates in the same order buildPortfolio() below fills from.
// Exposed separately from buildPortfolio() so the Results screen's manual
// remove/repopulate controls (js/app.js) can find the next-best qualified
// replacement using this exact same ranking, rather than a second,
// possibly-diverging notion of "next best."
// Values vs. financial split, by influence (2026-11-12). Across companies
// the values part barely moves (most of the 24 questions don't apply to a
// given company, so it typically spans a few points) while the financial
// part spans tens of points. Blending the raw parts 65/35 therefore let
// financials decide most of the ranking -- the reverse of the intent. So
// within each survey both parts are first put on the same scale (standard
// deviations from the pool's average), then blended with valuesWeight():
// "65% values" now means values decide 65% of the ordering.
//
// The financial side is also capped at FINANCIAL_Z_CAP standard deviations
// either way, so an exceptional financial score can help a company but
// can't carry it past better values matches on its own. Without the cap,
// Amgen (financials ~3 SD above average) landed in 79-91% of simulated
// portfolios; with it, holdings also fit people's top priorities better.
// entry.score becomes 50 + 10 x that blend (0-100, ranking only -- never
// shown to visitors).
const FINANCIAL_Z_CAP = 0.75;
function applyBlendedRankScores(entries, answers) {
  if (entries.length === 0) return;
  const stats = (key) => {
    const mean = entries.reduce((s, e) => s + e[key], 0) / entries.length;
    const sd = Math.sqrt(entries.reduce((s, e) => s + (e[key] - mean) ** 2, 0) / entries.length) || 1;
    return { mean, sd };
  };
  const v = stats('valuesPart');
  const f = stats('financialPart');
  const w = valuesWeight(answers);
  for (const e of entries) {
    const financialZ = Math.max(-FINANCIAL_Z_CAP, Math.min(FINANCIAL_Z_CAP, (e.financialPart - f.mean) / f.sd));
    let blend = (w * (e.valuesPart - v.mean)) / v.sd + (1 - w) * financialZ;
    if (e.cautionFlags.length > 0) blend -= CAUTION_PENALTY_SD;
    e.score = Math.round(Math.min(100, Math.max(0, 50 + 10 * blend)) * 10) / 10;
  }
}

function buildScoredCandidatePool(dataset, answers, clientContext) {
  const ctx = {
    homeCountry: (clientContext && clientContext.homeCountry) || 'United States',
    tiesSector: (clientContext && clientContext.tiesSector) || null,
    timeHorizon: (clientContext && clientContext.timeHorizon) || 'long',
  };
  const riskProfile = deriveRiskProfile(answers);

  // Blue-chip preference (id 28) at 5/5 is a hard, non-negotiable
  // pre-filter -- smaller companies are excluded outright, never
  // backfilled/relaxed, since "only suggest blue-chip" should mean
  // literally that. Ratings 1-4 don't filter anything: they're a soft,
  // graded preference instead (see blueChipDirectAlignment above).
  // Thin-data companies (see hasEnoughValuesData) are left out here, the
  // same way and for the same reason as the blue-chip filter: never
  // recommended or backfilled, but still viewable in Ticker Tester.
  const blueChipEligible = dataset.companies.filter(
    (company) => isBlueChipEligible(company, answers) && hasEnoughValuesData(company, ctx)
  );

  const scored = blueChipEligible.map((c) => ({
    entry: buildScoredEntry(c, answers, ctx, riskProfile),
    meetsFloor: meetsValuesFloor(c, answers, ctx),
  }));
  applyBlendedRankScores(scored.map((s) => s.entry), answers);
  const primaryCandidates = sortScoredEntries(scored.filter((s) => s.meetsFloor).map((s) => s.entry));
  const backfillCandidates = sortScoredEntries(
    scored
      .filter((s) => !s.meetsFloor)
      .map(({ entry }) => {
        entry.tier = 'Below Values Threshold';
        entry.note = BELOW_VALUES_THRESHOLD_NOTE;
        return entry;
      })
  );

  return { riskProfile, pool: [...primaryCandidates, ...backfillCandidates] };
}

// Shared by buildPortfolio() below AND the Results screen's own initial
// fill (js/app.js renderResults(), before any manual remove/repopulate
// edit exists) -- both need the exact same "reserved slots, then normal
// fill" behavior, so it lives here once rather than as two
// possibly-diverging copies. Once a client manually edits their holdings,
// state.manualPortfolioTickers takes over in app.js and this function is
// no longer consulted for that session -- the reservation is a starting
// recommendation, not something a client is locked into.
function fillPortfolioHoldings(pool, answers) {
  const sectorCounts = {};
  const selected = [];

  // See THEMED_RESERVATION_QUESTION_ID/CURATED_CLEAN_ENERGY_TICKERS above:
  // reserve 1-2 slots for the client's curated clean-energy pick(s) before
  // the normal fill, restricted to candidates that already cleared the
  // real values floor (never force in a company that fails a genuine
  // values screen just for its theme match), then fill the rest of the
  // portfolio from the remaining pool exactly as before.
  const reservedCount = themedReservedSlotCount(answers);
  if (reservedCount > 0) {
    const curatedTickers = new Set(CURATED_CLEAN_ENERGY_TICKERS);
    const themedCandidates = pool.filter(
      (entry) => curatedTickers.has(entry.company.ticker) && entry.tier !== 'Below Values Threshold'
    );
    fillFromCandidates(themedCandidates.slice(0, reservedCount), selected, sectorCounts);
  }
  const reservedTickers = new Set(selected.map((entry) => entry.company.ticker));
  fillFromCandidates(pool.filter((entry) => !reservedTickers.has(entry.company.ticker)), selected, sectorCounts);

  // Re-sort the combined (reserved + normally-filled) list back into the
  // pool's own score order, so a reserved pick that didn't score at the
  // very top doesn't visually jump to the top of the holdings list -- it
  // appears exactly where its own score/tier would normally place it.
  sortScoredEntries(selected);
  return selected;
}

function buildPortfolio(dataset, answers, clientContext) {
  const { riskProfile, pool } = buildScoredCandidatePool(dataset, answers, clientContext);
  const selected = fillPortfolioHoldings(pool, answers);

  const allocationPct = selected.length > 0 ? 100 / selected.length : 0;
  selected.forEach((entry) => {
    entry.allocationPct = allocationPct;
  });

  return { riskProfile, holdings: selected };
}
