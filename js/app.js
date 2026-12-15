/**
 * UI controller: survey flow + results rendering.
 * All state lives in memory only — nothing is persisted between visits.
 */

const state = {
  view: 'intro', // 'intro' | 'survey' | 'review' | 'results' | 'account' | 'portfolios' | 'watchlist' | 'tickerTester' | 'tickerCompare' | 'sharedResult' | 'learn' | 'learnLesson' | 'myBadges'
  categoryIndex: 0,
  furthestCategoryIndex: 0, // highest category index reached in the normal forward flow — governs which chips are jumpable
  editOrigin: null, // null | 'review' — set while editing a category reached via the Review screen or the results "Edit My Answers" control
  touchedQuestionIds: new Set(), // questions the client has explicitly tapped an answer for — drives the "answered" highlight
  reviewExpanded: new Set(), // category keys currently expanded on the Review screen
  expandedFinancialDetails: new Set(), // tickers with the "why this holding" details panel (rationale + financials) open on Results
  simulationBreakdownExpanded: false, // whether the $15k historical-simulation company breakdown table is open on Results
  manualPortfolioTickers: null, // null | string[] — null means "use buildPortfolio()'s own top-15 selection"; once the user removes a holding this becomes the authoritative ordered ticker list (can be under 15 until Repopulate is clicked)
  excludedHoldingTickers: new Set(), // tickers manually removed from the current portfolio — never re-suggested by Repopulate
  confirmingRemoveTicker: null, // ticker currently showing its "remove this holding?" inline prompt on Results, or null
  saveResultState: { status: 'idle', errorMessage: null }, // 'idle' | 'saving' | 'saved' | 'error' — the Results screen's "Save My Portfolio" control (see auth.js for the actual save)
  shareResultState: { status: 'idle', url: null, errorMessage: null }, // 'idle' | 'sharing' | 'shared' | 'error' — the Results screen's "Share My Results" control (see createSharedResult in auth.js)
  resultsFeedback: freshResultsFeedbackState(), // the Love / Like / Dislike buttons at the end of Results (see renderResultsFeedbackSection)
  hasPersonalizedAnswers: false, // true once this session has real answers to score against: finished the survey (set below) or loaded a saved portfolio (see auth.js loadPortfolioIntoResults) — read by ticker-tester.js
  answers: {},
  homeCountry: 'United States',
  tiesSector: '',
  timeHorizon: 'long',
  dataset: null,
  datasetError: null,
};

QUESTIONS.forEach((q) => {
  if (q.type === 'horizon') return; // single-select, stored separately in state.timeHorizon
  state.answers[q.id] = 3; // neutral default
});

const appEl = document.getElementById('app');

const VIEW_TITLES = {
  intro: 'TrueNorth — Values-Guided Investing',
  survey: 'Survey — TrueNorth',
  review: 'Review Your Answers — TrueNorth',
  results: 'Your Portfolio — TrueNorth',
  portfolios: 'My Portfolios — TrueNorth',
  watchlist: 'My Watchlist — TrueNorth',
  tickerTester: 'Ticker Tester — TrueNorth',
  tickerCompare: 'Compare Two Companies — TrueNorth',
  sharedResult: 'Shared Portfolio — TrueNorth',
  learn: 'Learn — TrueNorth',
  myBadges: 'My Badges — TrueNorth',
  simulator: 'Simulator — TrueNorth',
};

// Keeps the browser tab title (and so also history/bookmarks) meaningful
// per screen instead of the same generic title everywhere it was showing
// before -- also the other half of the SPA-navigation announcement, next
// to the focus move in render() below: screen readers surface a changed
// document.title the same way they'd surface a real page's <title>.
function updateDocumentTitle() {
  if (state.view === 'account') {
    document.title = `${authViewState.mode === 'signup' ? 'Create Account' : 'Log In'} — TrueNorth`; // js/auth.js
    return;
  }
  if (state.view === 'learnLesson') {
    const lesson = LESSONS.find((l) => l.id === learnLessonViewState.lessonId); // js/learn.js
    document.title = `${lesson ? lesson.title : 'Learn'} — TrueNorth`;
    return;
  }
  document.title = VIEW_TITLES[state.view] || 'TrueNorth — Values-Guided Investing';
}

// Re-renders the current view without moving the scroll position — for
// in-place UI toggles (accordion expand/collapse, financial-details
// dropdown) where jumping the viewport back to top would be jarring.
function renderInPlace() {
  updateDocumentTitle();
  if (state.view === 'intro') renderIntro();
  else if (state.view === 'survey') renderSurvey();
  else if (state.view === 'review') renderReview();
  else if (state.view === 'results') renderResults();
  else if (state.view === 'account') renderAccount(); // js/auth.js
  else if (state.view === 'portfolios') renderMyPortfolios(); // js/auth.js
  else if (state.view === 'watchlist') renderMyWatchlist(); // js/auth.js
  else if (state.view === 'tickerTester') renderTickerTester(); // js/ticker-tester.js
  else if (state.view === 'tickerCompare') renderTickerCompare(); // js/ticker-tester.js
  else if (state.view === 'sharedResult') renderSharedResult(); // js/auth.js
  else if (state.view === 'learn') renderLearnHub(); // js/learn.js
  else if (state.view === 'learnLesson') renderLearnLesson(); // js/learn.js
  else if (state.view === 'myBadges') renderMyBadges(); // js/badges.js
  else if (state.view === 'simulator') renderSimulator(); // js/simulator.js

  // Unconditional, regardless of which view just rendered: the ☆/★
  // watchlist toggle button (js/auth.js) can appear on several different
  // screens (Ticker Tester, Compare, Results, My Watchlist itself), so
  // wiring it once here -- rather than requiring every render function
  // above to remember to call it -- means it's never accidentally missed.
  // A no-op on any view that doesn't happen to render one.
  wireWatchlistToggleButtons(); // js/auth.js
}

// For actual navigation (view/step changes) — re-renders and scrolls to
// top so each new screen or survey step is read from the beginning.
function render() {
  renderInPlace();
  // Moves keyboard focus into the new screen so a screen reader announces
  // it -- #app already carries tabindex="-1" for the skip link, so this is
  // free. preventScroll avoids fighting the smooth scrollTo below with an
  // instant jump-then-animate.
  appEl.focus({ preventScroll: true });
  const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
}

function renderIntro() {
  const hasProgress = state.touchedQuestionIds.size > 0;

  appEl.innerHTML = `
    <section class="card intro-card intro-hero">
      <p class="eyebrow">Values-Guided Investing</p>
      <h1>Find Your True North</h1>
      <p class="lede">
        Answer a short questionnaire about what matters to you as an investor —
        environmental impact, labor practices, governance, ethical screens,
        community ties, and risk philosophy — and we'll build an illustrative,
        equally-weighted portfolio from our sample company dataset that
        reflects your priorities.
      </p>

      <div class="category-preview-row">
        ${CATEGORIES.map(
          (cat) => `
          <div class="category-preview-item">
            <span class="category-icon">${cat.icon}</span>
            <span class="category-preview-label">${escapeHtml(cat.label)}</span>
          </div>
        `
        ).join('')}
      </div>

      <div class="mini-stepper">
        ${CATEGORIES.map(() => '<span class="mini-stepper-dot"></span>').join('')}
        <span class="mini-stepper-text">${CATEGORIES.length} short steps &middot; ~5 min</span>
      </div>

      <div class="intro-cta-row">
        <button id="start-btn" class="btn btn-primary btn-large" ${state.dataset || state.datasetError ? '' : 'disabled'}>
          ${state.datasetError ? 'Try Again' : !state.dataset ? spinnerHtml('Loading data…') : hasProgress ? 'Continue Your Questionnaire' : 'Start the Questionnaire'}
        </button>
        ${hasProgress ? '<button id="restart-fresh-btn" class="btn-link-inline">Start over instead</button>' : ''}
      </div>
      <p class="intro-privacy-note">Nothing you enter is saved or sent anywhere.</p>
      ${state.datasetError ? `<p class="error-text">Could not load company data: ${escapeHtml(state.datasetError)}</p>` : ''}
    </section>
  `;
  const startBtn = document.getElementById('start-btn');
  if (startBtn) {
    startBtn.addEventListener('click', async () => {
      if (state.datasetError) {
        startBtn.disabled = true;
        startBtn.textContent = 'Loading data…';
        await loadDatasetIntoState();
        if (state.view === 'intro') render();
        return;
      }
      state.view = 'survey';
      if (hasProgress) {
        // Resume where they left off rather than restarting from category 0.
        state.categoryIndex = state.furthestCategoryIndex;
        state.editOrigin = null;
      } else {
        state.categoryIndex = 0;
        state.furthestCategoryIndex = 0;
        state.editOrigin = null;
      }
      // Paired with survey_completed (below) so completion rate is
      // computable from Analytics alone -- previously only the completed
      // half of the funnel was logged, with no denominator.
      logAnalyticsEvent('survey_started', { resumed: hasProgress }); // js/firebase-config.js
      render();
    });
  }

  const restartFreshBtn = document.getElementById('restart-fresh-btn');
  if (restartFreshBtn) {
    restartFreshBtn.addEventListener('click', () => {
      resetSurveyState();
      state.view = 'survey';
      logAnalyticsEvent('survey_started', { resumed: false }); // js/firebase-config.js
      render();
    });
  }
}

function renderSurvey() {
  const category = CATEGORIES[state.categoryIndex];
  const questions = questionsForCategory(category.key);
  const isLast = state.categoryIndex === CATEGORIES.length - 1;
  const isEditing = state.editOrigin === 'review';

  appEl.innerHTML = `
    <section class="card survey-card">
      <div class="category-chips">
        ${CATEGORIES.map((cat, i) => renderCategoryChip(cat, i)).join('')}
      </div>
      <div class="survey-sticky-header">
        <p class="step-label" role="status">Step ${state.categoryIndex + 1} of ${CATEGORIES.length}</p>
        <h1><span class="category-icon">${category.icon}</span>${escapeHtml(category.label)}</h1>
      </div>
      <p class="scale-hint">For each item, rate how important it is to you: 1 = not important, 5 = very important.</p>
      <div class="questions-list">
        ${questions.map(renderQuestionRow).join('')}
      </div>
      <div class="nav-row">
        ${
          isEditing
            ? '<button id="back-to-review-btn" class="btn btn-primary">Back to Review</button>'
            : `
              <button id="back-btn" class="btn btn-secondary" ${state.categoryIndex === 0 ? 'disabled' : ''}>Back</button>
              <button id="next-btn" class="btn btn-primary">${isLast ? 'Review My Answers' : 'Next'}</button>
            `
        }
      </div>
    </section>
  `;

  questions.forEach((q) => {
    document.querySelectorAll(`.scale-btn[data-question="${q.id}"]`).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.answers[q.id] = Number(btn.dataset.value);
        state.touchedQuestionIds.add(q.id);
        document.querySelectorAll(`.scale-btn[data-question="${q.id}"]`).forEach((b) => {
          const isSelected = b === btn;
          b.classList.toggle('selected', isSelected);
          b.innerHTML = isSelected ? checkmarkIcon() : b.dataset.value;
        });
        document.getElementById(`question-row-${q.id}`).classList.add('touched');
      });
    });
  });

  const homeCountryInput = document.getElementById('home-country-input');
  if (homeCountryInput) {
    homeCountryInput.addEventListener('input', () => {
      state.homeCountry = homeCountryInput.value.trim() || 'United States';
    });
  }

  const tiesSectorSelect = document.getElementById('ties-sector-select');
  if (tiesSectorSelect) {
    tiesSectorSelect.addEventListener('change', () => {
      state.tiesSector = tiesSectorSelect.value;
    });
  }

  document.querySelectorAll('.horizon-option input').forEach((input) => {
    input.addEventListener('change', () => {
      state.timeHorizon = input.value;
      const questionId = Number(input.name.replace('horizon-', ''));
      state.touchedQuestionIds.add(questionId);
      document.getElementById(`question-row-${questionId}`).classList.add('touched');
      document.querySelectorAll('.horizon-option').forEach((label) => {
        label.classList.toggle('selected', label.querySelector('input').value === state.timeHorizon);
      });
    });
  });

  document.querySelectorAll('.category-chip').forEach((btn) => {
    if (btn.disabled) return;
    btn.addEventListener('click', () => {
      state.categoryIndex = Number(btn.dataset.index);
      render();
    });
  });

  if (isEditing) {
    document.getElementById('back-to-review-btn').addEventListener('click', () => {
      state.editOrigin = null;
      state.view = 'review';
      render();
    });
  } else {
    document.getElementById('back-btn').addEventListener('click', () => {
      if (state.categoryIndex > 0) {
        state.categoryIndex -= 1;
        render();
      }
    });

    document.getElementById('next-btn').addEventListener('click', () => {
      if (isLast) {
        state.furthestCategoryIndex = CATEGORIES.length - 1;
        state.view = 'review';
      } else {
        state.categoryIndex += 1;
        state.furthestCategoryIndex = Math.max(state.furthestCategoryIndex, state.categoryIndex);
      }
      render();
    });
  }
}

// A previously-seen category is jumpable at any time (in normal flow or
// while editing from Review); a category not yet reached in the forward
// flow is shown but disabled, since its answers haven't been presented yet.
// Doubles as the survey's felt progress indicator (a connected stepper),
// not just a text label, so it's one component instead of two.
function renderCategoryChip(category, index) {
  const isJumpable = index <= state.furthestCategoryIndex;
  const classes = ['category-chip'];
  if (index === state.categoryIndex) classes.push('active');
  if (isJumpable) classes.push('visited');
  return `
    <button type="button" class="${classes.join(' ')}" data-index="${index}" ${isJumpable ? '' : 'disabled'} title="${escapeHtml(category.label)}">
      <span class="category-chip-icon">${category.icon}</span>
      <span class="category-chip-label">${index + 1}. ${escapeHtml(category.label)}</span>
    </button>
  `;
}

function renderQuestionRow(q) {
  if (q.type === 'horizon') return renderHorizonQuestionRow(q);

  const current = state.answers[q.id];
  const isTouched = state.touchedQuestionIds.has(q.id);
  return `
    <div id="question-row-${q.id}" class="question-row ${isTouched ? 'touched' : ''}">
      <p class="question-text">${escapeHtml(q.text)}</p>
      <div class="scale">
        ${[1, 2, 3, 4, 5]
          .map(
            (v) => `
          <button
            type="button"
            class="scale-btn ${v === current ? 'selected' : ''}"
            data-question="${q.id}"
            data-value="${v}"
            aria-label="${v}${v === current ? ' (selected)' : ''}"
          >
            ${v === current ? checkmarkIcon() : v}
          </button>
        `
          )
          .join('')}
      </div>
      <div class="scale-labels"><span>Not important</span><span>Very important</span></div>
      ${q.needsHomeCountry ? renderHomeCountryInput() : ''}
      ${q.needsTiesSector ? renderTiesSectorSelect() : ''}
    </div>
  `;
}

function renderHorizonQuestionRow(q) {
  const isTouched = state.touchedQuestionIds.has(q.id);
  return `
    <div id="question-row-${q.id}" class="question-row ${isTouched ? 'touched' : ''}">
      <p class="question-text">${escapeHtml(q.text)}</p>
      <div class="horizon-options">
        ${q.options
          .map(
            (opt) => `
          <label class="horizon-option ${state.timeHorizon === opt.value ? 'selected' : ''}">
            <input type="radio" name="horizon-${q.id}" value="${escapeHtml(opt.value)}" ${state.timeHorizon === opt.value ? 'checked' : ''} />
            <span>${escapeHtml(opt.label)}</span>
          </label>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

function checkmarkIcon() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';
}

// Simplified compass mark echoing the logo (ring + crosshair ticks +
// needle) — used sparingly as a brand signature beyond the header logo.
function compassMotifIcon() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 2.3v2.4M12 19.3v2.4M2.3 12h2.4M19.3 12h2.4"/><path d="M12 7.5l1.9 5.3-1.9 4-1.9-4Z" fill="currentColor" stroke="none"/></svg>';
}

function renderHomeCountryInput() {
  return `
    <div class="sub-input">
      <label for="home-country-input">Your home country (for the domestic-company match)</label>
      <input id="home-country-input" type="text" value="${escapeHtml(state.homeCountry)}" />
    </div>
  `;
}

function renderTiesSectorSelect() {
  return `
    <div class="sub-input">
      <label for="ties-sector-select">Sector you have personal/professional ties to (optional)</label>
      <select id="ties-sector-select">
        <option value="">None / prefer not to say</option>
        ${SECTOR_OPTIONS.map(
          (s) => `<option value="${escapeHtml(s)}" ${state.tiesSector === s ? 'selected' : ''}>${escapeHtml(s)}</option>`
        ).join('')}
      </select>
    </div>
  `;
}

function renderReview() {
  appEl.innerHTML = `
    <section class="card review-card">
      <h1>Review Your Answers</h1>
      <p class="lede">Check everything below and use Edit to revise anything before we build your portfolio.</p>
      ${CATEGORIES.map((category, i) => renderReviewCategory(category, i)).join('')}
      <div class="nav-row">
        <button id="review-submit-btn" class="btn btn-primary">See My Portfolio</button>
      </div>
    </section>
  `;

  document.querySelectorAll('.review-category-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.categoryKey;
      if (state.reviewExpanded.has(key)) state.reviewExpanded.delete(key);
      else state.reviewExpanded.add(key);
      renderInPlace();
    });
  });

  document.querySelectorAll('.review-edit-btn').forEach((btn) => {
    btn.addEventListener('click', (evt) => {
      evt.stopPropagation();
      state.categoryIndex = Number(btn.dataset.categoryIndex);
      state.editOrigin = 'review';
      state.view = 'survey';
      render();
    });
  });

  document.getElementById('review-submit-btn').addEventListener('click', () => {
    // Log survey_completed only the first time this session actually
    // finishes -- reaching this button again via "Edit My Answers" (results
    // screen) -> tweak an answer -> resubmit hits this same handler without
    // ever passing back through the survey_started buttons, which was
    // silently letting completions outnumber starts in Analytics.
    // hasPersonalizedAnswers already means exactly "has this session
    // finished the survey at least once" (false again after Start Over --
    // see resetSurveyState -- so a genuine second full attempt still logs
    // its own completion), so it doubles as that guard with no new state.
    const isFirstCompletion = !state.hasPersonalizedAnswers;
    state.hasPersonalizedAnswers = true; // real answers now exist -- see ticker-tester.js
    // A fresh computation from these (possibly just-edited) answers --
    // any prior manual remove/repopulate edits belonged to the last
    // portfolio, not this one.
    state.manualPortfolioTickers = null;
    state.excludedHoldingTickers.clear();
    state.confirmingRemoveTicker = null;
    if (isFirstCompletion) logAnalyticsEvent('survey_completed'); // js/firebase-config.js
    state.view = 'results';
    render();
  });
}

function renderReviewCategory(category, categoryIndex) {
  const questions = questionsForCategory(category.key);
  const ratedQuestions = questions.filter((q) => q.type !== 'horizon');
  const isCommunity = category.key === 'community';
  const isExpanded = state.reviewExpanded.has(category.key);
  const avg = ratedQuestions.reduce((sum, q) => sum + state.answers[q.id], 0) / ratedQuestions.length;

  return `
    <div class="review-category ${isExpanded ? 'expanded' : ''}">
      <div class="review-category-header">
        <button type="button" class="review-category-toggle" data-category-key="${category.key}">
          <span class="review-chevron">${chevronIcon()}</span>
          <span class="category-icon">${category.icon}</span>
          <span class="review-category-title">${escapeHtml(category.label)}</span>
          <span class="review-avg-meter">
            <span class="review-avg-track"><span class="review-avg-fill" style="width:${(avg / 5) * 100}%"></span></span>
            <span class="review-avg-label">avg ${avg.toFixed(1)}/5</span>
          </span>
        </button>
        <button type="button" class="review-edit-btn" data-category-index="${categoryIndex}">Edit</button>
      </div>
      ${
        isExpanded
          ? `
        <ul class="review-answer-list">
          ${questions
            .map((q) => {
              const answerLabel =
                q.type === 'horizon' ? q.options.find((opt) => opt.value === state.timeHorizon).label : `${state.answers[q.id]}/5`;
              return `<li><span class="review-q-text">${escapeHtml(q.text)}</span><span class="review-q-answer">${escapeHtml(answerLabel)}</span></li>`;
            })
            .join('')}
          ${
            isCommunity
              ? `
            <li><span class="review-q-text">Home country</span><span class="review-q-answer">${escapeHtml(state.homeCountry)}</span></li>
            <li><span class="review-q-text">Industry ties</span><span class="review-q-answer">${state.tiesSector ? escapeHtml(state.tiesSector) : 'None'}</span></li>
          `
              : ''
          }
        </ul>
      `
          : ''
      }
    </div>
  `;
}

function chevronIcon() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
}

// Shared loading indicator -- a small CSS-animated ring (see .spinner in
// css/styles.css) used everywhere a "Loading…"-style label previously stood
// alone, so every async wait in the app reads the same way. `label` is
// optional trailing text; omit it for spinner-only spots (e.g. inside an
// already-labeled disabled button).
function spinnerHtml(label) {
  return `<span class="spinner" role="status" aria-label="Loading"></span>${label ? `<span>${escapeHtml(label)}</span>` : ''}`;
}

// Login is optional (see firebase-config.js/auth.js) — this renders
// nothing at all if Firebase never loaded. One button always: its own
// label carries every state ("Save My Portfolio" / "Saving…" / "Saved!"), and
// a signed-out click redirects to login rather than swapping in a
// different control (see the click handler in renderResults() below).
function renderSaveResultsControl() {
  if (typeof firebaseReady === 'undefined' || !firebaseReady || !authState.ready) return '';

  const { status, errorMessage } = state.saveResultState;

  if (status === 'limit-reached') {
    return `
      <div class="results-toolbar-full save-results-limit">
        <p class="error-text">${escapeHtml(errorMessage)}</p>
        <button type="button" id="go-to-my-portfolios-btn" class="save-results-link">Go to My Portfolios</button>
      </div>
    `;
  }

  const label = status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved!' : 'Save My Portfolio';
  return `
    <span class="results-toolbar-item">
      <button type="button" id="save-results-btn" class="btn btn-primary" ${status === 'saving' ? 'disabled' : ''}>
        ${escapeHtml(label)}
      </button>
      ${status === 'error' ? `<span class="error-text save-results-error">${escapeHtml(errorMessage)}</span>` : ''}
    </span>
  `;
}

// Purely cosmetic: after a successful save, the button's label reverts
// from "Saved!" back to "Save My Portfolio" on its own after a couple of
// seconds, rather than staying changed forever or requiring a click to
// dismiss. Guards against a stale timer firing after the client has since
// saved again, hit an error, or navigated away from the results screen.
function scheduleSaveResultRevert() {
  setTimeout(() => {
    if (state.saveResultState.status !== 'saved') return;
    state.saveResultState = { status: 'idle', errorMessage: null };
    if (state.view === 'results') renderInPlace();
  }, 2500);
}

// Unlike renderSaveResultsControl above, no login check at all -- sharing
// works the same whether or not this visitor is signed in, matching how
// the Results screen itself is already reachable without an account (see
// createSharedResult/firestore.rules for why this is intentionally public).
// Only gated on Firestore actually being available.
function renderShareResultsControl() {
  if (typeof firebaseReady === 'undefined' || !firebaseReady) return '';

  const { status, url, errorMessage } = state.shareResultState;

  if (status === 'shared') {
    // navigator.share is checked at render time (this all runs client-side)
    // so the native OS share sheet only appears where it's actually
    // supported -- mostly mobile browsers. Copy Link stays available
    // everywhere else as the fallback it always was.
    const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    return `
      <div class="results-toolbar-full share-results-done">
        <input type="text" class="share-results-link-input" value="${escapeHtml(url)}" readonly />
        ${canNativeShare ? '<button type="button" id="native-share-btn" class="btn-link-action">Share</button>' : ''}
        <button type="button" id="copy-share-link-btn" class="btn-link-action">Copy Link</button>
      </div>
    `;
  }

  return `
    <span class="results-toolbar-item">
      <button type="button" id="share-results-btn" class="btn btn-primary" ${status === 'sharing' ? 'disabled' : ''}>
        ${status === 'sharing' ? 'Creating link…' : 'Share My Results'}
      </button>
      ${status === 'error' ? `<span class="error-text share-results-error">${escapeHtml(errorMessage)}</span>` : ''}
    </span>
  `;
}

// --- Results feedback: Love / Like / Dislike --------------------------------
// One vote per portfolio shown. `key` is the portfolio the vote is about (its
// tickers in order), so editing answers or removing a holding produces a new
// portfolio and the buttons start fresh. Clicking a different button on the
// same portfolio changes the saved rating instead of adding a second vote.
// Saving lives in auth.js (createResultsFeedback / updateResultsFeedback).
const RESULTS_FEEDBACK_OPTIONS = [
  { rating: 'love', label: 'Love these results' },
  { rating: 'like', label: 'Like these results' },
  { rating: 'dislike', label: 'Dislike these results' },
];

function freshResultsFeedbackState() {
  return {
    key: null,
    docId: null,
    rating: null,
    status: 'idle', // 'idle' | 'saving' | 'saved' | 'error'
    errorMessage: null,
    comment: '',
    commentStatus: 'idle', // 'idle' | 'sending' | 'sent' | 'error'
    commentError: null,
  };
}

function resultsFeedbackKey(holdings) {
  return holdings.map((entry) => entry.company.ticker).join(',');
}

function renderResultsFeedbackSection(holdings) {
  if (typeof firebaseReady === 'undefined' || !firebaseReady || holdings.length === 0) return '';
  const key = resultsFeedbackKey(holdings);
  if (state.resultsFeedback.key !== key) state.resultsFeedback = { ...freshResultsFeedbackState(), key };
  const fb = state.resultsFeedback;
  const busy = fb.status === 'saving';

  const buttons = RESULTS_FEEDBACK_OPTIONS.map(
    (opt) => `
      <button type="button" class="btn results-feedback-btn ${fb.rating === opt.rating ? 'selected' : ''}"
        data-feedback-rating="${opt.rating}" aria-pressed="${fb.rating === opt.rating}" ${busy ? 'disabled' : ''}>
        ${escapeHtml(opt.label)}
      </button>`
  ).join('');

  let followUp = fb.errorMessage ? `<p class="error-text results-feedback-message">${escapeHtml(fb.errorMessage)}</p>` : '';
  if (fb.status === 'saved' && fb.commentStatus === 'sent') {
    followUp += '<p class="results-feedback-message">Thanks, your comment was sent.</p>';
  } else if (fb.status === 'saved') {
    followUp += `
      <p class="results-feedback-message">Thanks, your feedback was saved. You can change it any time by picking another option.</p>
      <label for="results-feedback-comment" class="results-feedback-comment-label">Anything you'd change? (optional)</label>
      <textarea id="results-feedback-comment" class="results-feedback-comment" maxlength="${FEEDBACK_COMMENT_MAX}" rows="3"
        placeholder="For example: a company you didn't expect, or one you wanted to see">${escapeHtml(fb.comment)}</textarea>
      <div class="results-feedback-comment-row">
        <span class="muted results-feedback-count" id="results-feedback-count">${fb.comment.length}/${FEEDBACK_COMMENT_MAX}</span>
        <button type="button" id="results-feedback-comment-btn" class="btn btn-primary" ${fb.commentStatus === 'sending' ? 'disabled' : ''}>
          ${fb.commentStatus === 'sending' ? 'Sending…' : 'Send Comment'}
        </button>
      </div>
      ${fb.commentStatus === 'error' ? `<p class="error-text results-feedback-message">${escapeHtml(fb.commentError)}</p>` : ''}
    `;
  }

  return `
    <div class="results-feedback" aria-labelledby="results-feedback-title">
      <h2 id="results-feedback-title">How do you feel about these results?</h2>
      <div class="results-feedback-buttons" role="group" aria-label="Rate these results">${buttons}</div>
      <div aria-live="polite">${followUp}</div>
    </div>
  `;
}

function wireResultsFeedback({ riskProfile, topPriorities, holdings }) {
  document.querySelectorAll('[data-feedback-rating]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rating = btn.dataset.feedbackRating;
      const fb = state.resultsFeedback;
      if (fb.status === 'saving' || (fb.rating === rating && fb.status === 'saved')) return;
      const previous = { rating: fb.rating, status: fb.docId ? 'saved' : 'idle' };
      state.resultsFeedback = { ...fb, rating, status: 'saving', errorMessage: null };
      renderInPlace();
      try {
        if (fb.docId) {
          await updateResultsFeedback(fb.docId, { rating }); // js/auth.js
        } else {
          const docId = await createResultsFeedback({
            rating,
            riskProfile,
            topPriorities: topPriorities.map((q) => q.short),
            holdings,
            manuallyEdited: !!state.manualPortfolioTickers,
          }); // js/auth.js
          state.resultsFeedback.docId = docId;
        }
        state.resultsFeedback = { ...state.resultsFeedback, status: 'saved' };
        logAnalyticsEvent('results_feedback', { rating }); // js/firebase-config.js
      } catch (err) {
        // A failed first vote leaves nothing saved; a failed change keeps the
        // earlier vote, which is still saved.
        console.error('results feedback failed:', err);
        state.resultsFeedback = {
          ...state.resultsFeedback,
          rating: previous.rating,
          status: previous.status === 'saved' ? 'saved' : 'idle',
          errorMessage: describeFirestoreError(err, 'Could not save your feedback'),
        };
      }
      renderInPlace();
    });
  });

  const commentEl = document.getElementById('results-feedback-comment');
  if (commentEl) {
    commentEl.addEventListener('input', () => {
      state.resultsFeedback.comment = commentEl.value;
      const countEl = document.getElementById('results-feedback-count');
      if (countEl) countEl.textContent = `${commentEl.value.length}/${FEEDBACK_COMMENT_MAX}`;
    });
  }

  const commentBtn = document.getElementById('results-feedback-comment-btn');
  if (commentBtn) {
    commentBtn.addEventListener('click', async () => {
      const fb = state.resultsFeedback;
      const comment = fb.comment.trim();
      if (!comment || !fb.docId) return;
      state.resultsFeedback = { ...fb, commentStatus: 'sending', commentError: null };
      renderInPlace();
      try {
        await updateResultsFeedback(fb.docId, { comment }); // js/auth.js
        state.resultsFeedback = { ...state.resultsFeedback, commentStatus: 'sent' };
        logAnalyticsEvent('results_feedback_comment', { rating: fb.rating }); // js/firebase-config.js
      } catch (err) {
        console.error('results feedback comment failed:', err);
        state.resultsFeedback = {
          ...state.resultsFeedback,
          commentStatus: 'error',
          commentError: describeFirestoreError(err, 'Could not send your comment'),
        };
      }
      renderInPlace();
    });
  }
}

// Draws the next-best qualified replacement(s) from `pool` (the same
// ranked list buildPortfolio() itself fills from) until
// state.manualPortfolioTickers reaches MAX_PORTFOLIO_SIZE or the pool has
// nothing left to offer -- respecting the same per-sector cap
// fillFromCandidates enforces, computed fresh from whatever's currently in
// the portfolio (not the original selection, since removals can free up a
// sector that was previously at cap).
function repopulatePortfolio(pool) {
  if (!state.manualPortfolioTickers) return;
  const poolByTicker = new Map(pool.map((e) => [e.company.ticker, e]));
  const currentTickers = new Set(state.manualPortfolioTickers);
  const sectorCounts = {};
  state.manualPortfolioTickers.forEach((t) => {
    const entry = poolByTicker.get(t);
    if (!entry) return;
    sectorCounts[entry.company.sector] = (sectorCounts[entry.company.sector] || 0) + 1;
  });
  for (const entry of pool) {
    if (state.manualPortfolioTickers.length >= MAX_PORTFOLIO_SIZE) break;
    const ticker = entry.company.ticker;
    if (currentTickers.has(ticker) || state.excludedHoldingTickers.has(ticker)) continue;
    const countInSector = sectorCounts[entry.company.sector] || 0;
    if (countInSector >= MAX_PER_SECTOR) continue;
    sectorCounts[entry.company.sector] = countInSector + 1;
    state.manualPortfolioTickers.push(ticker);
    currentTickers.add(ticker);
  }
}

function renderResults() {
  const { riskProfile, pool } = buildScoredCandidatePool(state.dataset, state.answers, {
    homeCountry: state.homeCountry,
    tiesSector: state.tiesSector,
    timeHorizon: state.timeHorizon,
  });

  let holdings;
  if (state.manualPortfolioTickers) {
    const poolByTicker = new Map(pool.map((e) => [e.company.ticker, e]));
    holdings = state.manualPortfolioTickers.map((t) => poolByTicker.get(t)).filter(Boolean);
  } else {
    holdings = fillPortfolioHoldings(pool, state.answers);
  }
  const allocationPct = holdings.length > 0 ? 100 / holdings.length : 0;
  holdings.forEach((entry) => {
    entry.allocationPct = allocationPct;
  });

  const topPriorities = QUESTIONS.filter((q) => q.id <= 25 && state.answers[q.id] === 5);

  appEl.innerHTML = `
    <section class="card results-card">
      <p class="eyebrow">Your Recommended Portfolio</p>
      <h1>Your TrueNorth Portfolio</h1>

      <div class="results-toolbar">
        <button type="button" class="btn btn-secondary edit-answers-btn" data-edit-answers>Edit My Answers</button>
        <button type="button" id="ticker-tester-cta-btn" class="btn btn-secondary">Test a Company in Ticker Tester</button>
        ${renderSaveResultsControl()}
        ${renderShareResultsControl()}
        ${holdings.length > 0 ? '<button type="button" id="export-csv-btn" class="btn btn-secondary">Download as CSV</button>' : ''}
        ${state.manualPortfolioTickers ? '<button type="button" id="reset-portfolio-btn" class="btn btn-secondary">Reset to Recommended</button>' : ''}
      </div>

      <div class="summary-grid">
        <div class="summary-box">
          <h2>Your Top Priorities</h2>
          ${
            topPriorities.length > 0
              ? `<ul class="priority-list">${topPriorities.map((q) => `<li>${escapeHtml(q.short)}</li>`).join('')}</ul>`
              : '<p class="muted">You rated no single criterion as a 5 out of 5 — your priorities are more evenly balanced.</p>'
          }
        </div>
        <div class="summary-box">
          <h2><span class="compass-motif">${compassMotifIcon()}</span>Your Risk Profile</h2>
          <p class="risk-badge risk-${riskProfile.toLowerCase()}"><span class="risk-icon">${riskProfileIcon(riskProfile)}</span>${riskProfile}</p>
          <p class="muted">${riskProfileBlurb(riskProfile)}</p>
        </div>
      </div>

      ${renderValuesProfileSection()}

      <h2>Recommended Holdings</h2>
      <p class="muted">
        ${holdings.length} companies, equally weighted at ${holdings.length > 0 ? (100 / holdings.length).toFixed(2) : '0'}% each.
        No more than 5 holdings are drawn from any single sector. Strong Matches are always listed ahead of Partial
        Matches. Domestic-company match is based on headquarters in <strong>${escapeHtml(state.homeCountry)}</strong>.
      </p>

      ${
        holdings.length < MAX_PORTFOLIO_SIZE
          ? `
        <div class="portfolio-repopulate-row">
          <p class="muted">Your portfolio has ${holdings.length} of ${MAX_PORTFOLIO_SIZE} holdings.</p>
          <button type="button" id="repopulate-btn" class="btn btn-secondary">Repopulate to ${MAX_PORTFOLIO_SIZE}</button>
        </div>
      `
          : ''
      }

      ${renderSectorChart(holdings)}

      ${renderHistoricalSimulationSection(holdings)}

      <p class="financial-score-framing-note">
        The Financial Score column compares each company's financial profile to others in this tool's
        S&P 500 universe. A
        below-average score does not mean the company is a bad investment — it means it ranks lower on these
        specific metrics relative to a strong peer group.
      </p>

      <div class="table-wrap">
        <table class="results-table holdings-table">
          <thead>
            <tr>
              <th>Ticker</th>
              <th>Company</th>
              <th>Sector</th>
              <th>Match Tier</th>
              <th>Financial Score</th>
              <th>Rationale</th>
              <th><span class="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            ${holdings.map((entry, index) => renderHoldingRow(entry, index)).join('')}
          </tbody>
        </table>
      </div>

      <div class="section-divider">${compassMotifIcon()}</div>

      <h2>Portfolio Rationale</h2>
      <div class="rationale">
        ${buildPortfolioRationale(state.answers, riskProfile, holdings)
          .map((p) => `<p>${escapeHtml(p)}</p>`)
          .join('')}
      </div>

      ${renderResultsFeedbackSection(holdings)}

      <div class="nav-row">
        <button class="btn btn-secondary edit-answers-btn" data-edit-answers>Edit My Answers</button>
        <button id="restart-btn" class="btn btn-secondary">Start Over</button>
      </div>
    </section>
  `;

  wireResultsFeedback({ riskProfile, topPriorities, holdings });
  renderSectorDonutChartIfPresent(holdings);
  renderValuesProfileChartIfPresent();

  const exportCsvBtn = document.getElementById('export-csv-btn');
  if (exportCsvBtn) {
    exportCsvBtn.addEventListener('click', () => exportPortfolioCsv(holdings, exportCsvBtn));
  }

  const resetPortfolioBtn = document.getElementById('reset-portfolio-btn');
  if (resetPortfolioBtn) {
    resetPortfolioBtn.addEventListener('click', () => {
      state.manualPortfolioTickers = null;
      state.excludedHoldingTickers.clear();
      state.confirmingRemoveTicker = null;
      renderInPlace();
    });
  }

  document.querySelectorAll('.financial-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ticker = btn.dataset.ticker;
      if (state.expandedFinancialDetails.has(ticker)) state.expandedFinancialDetails.delete(ticker);
      else state.expandedFinancialDetails.add(ticker);
      renderInPlace();
    });
  });

  document.querySelectorAll('.holding-remove-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmingRemoveTicker = btn.dataset.ticker;
      renderInPlace();
    });
  });

  document.querySelectorAll('.holding-remove-confirm-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      // First removal snapshots the current (fully auto-selected) holdings
      // as the manual list -- everything after that just edits it in place.
      if (!state.manualPortfolioTickers) {
        state.manualPortfolioTickers = holdings.map((entry) => entry.company.ticker);
      }
      const ticker = btn.dataset.ticker;
      state.manualPortfolioTickers = state.manualPortfolioTickers.filter((t) => t !== ticker);
      state.excludedHoldingTickers.add(ticker);
      state.confirmingRemoveTicker = null;
      renderInPlace();
    });
  });

  document.querySelectorAll('.holding-remove-cancel-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmingRemoveTicker = null;
      renderInPlace();
    });
  });

  const repopulateBtn = document.getElementById('repopulate-btn');
  if (repopulateBtn) {
    repopulateBtn.addEventListener('click', () => {
      if (!state.manualPortfolioTickers) {
        state.manualPortfolioTickers = holdings.map((entry) => entry.company.ticker);
      }
      repopulatePortfolio(pool);
      renderInPlace();
    });
  }

  const saveResultsBtn = document.getElementById('save-results-btn');
  if (saveResultsBtn) {
    saveResultsBtn.addEventListener('click', async () => {
      if (!authState.user) {
        // Not logged in -- stash the answers as they are right now, send
        // them to log in, and let auth.js's onAuthStateChanged finish this
        // save automatically the moment they succeed. No second click.
        logAnalyticsEvent('login_wall_hit', { feature: 'save_portfolio' }); // js/firebase-config.js
        pendingSaveAnswers = { ...state.answers };
        authViewState.mode = 'login';
        authViewState.error = null;
        authViewState.info = null;
        state.view = 'account';
        render();
        return;
      }
      state.saveResultState = { status: 'saving', errorMessage: null };
      renderInPlace();
      try {
        await saveNewPortfolio(state.answers);
        state.saveResultState = { status: 'saved', errorMessage: null };
        scheduleSaveResultRevert();
        await afterPortfolioSaved(); // js/auth.js -- Portfolio Builder/Portfolio Collector (js/badges.js)
      } catch (err) {
        // Logged, not just swallowed. The on-screen message also includes
        // the raw Firestore error code (see describeFirestoreError in
        // auth.js) so a real cause like "permission-denied" is diagnosable
        // without opening devtools. The 5-portfolio-limit case is a real,
        // expected outcome rather than a failure, so it gets its own
        // status/message instead of the generic one.
        console.error('saveNewPortfolio failed:', err);
        state.saveResultState =
          err && err.code === 'portfolio-limit-reached'
            ? { status: 'limit-reached', errorMessage: err.message }
            : { status: 'error', errorMessage: describeFirestoreError(err, 'Could not save your portfolio') };
      }
      renderInPlace();
    });
  }

  const shareResultsBtn = document.getElementById('share-results-btn');
  if (shareResultsBtn) {
    shareResultsBtn.addEventListener('click', async () => {
      state.shareResultState = { status: 'sharing', url: null, errorMessage: null };
      renderInPlace();
      try {
        const shareId = await createSharedResult({
          riskProfile,
          topPriorities: topPriorities.map((q) => q.short),
          holdings,
        }); // js/auth.js
        // Routes through the Cloudflare Worker (see cloudflare-worker/) for
        // a per-portfolio link preview once it's deployed and configured --
        // js/firebase-config.js -- otherwise falls back to the plain site
        // link, which still works fine, just with the site's generic preview.
        const url = SHARE_PREVIEW_BASE_URL
          ? `${SHARE_PREVIEW_BASE_URL}/s/${shareId}`
          : `${location.origin}${location.pathname}?shared=${shareId}`;
        state.shareResultState = { status: 'shared', url, errorMessage: null };
        logAnalyticsEvent('share_created', { holdings_count: holdings.length }); // js/firebase-config.js
      } catch (err) {
        console.error('createSharedResult failed:', err);
        state.shareResultState = { status: 'error', url: null, errorMessage: describeFirestoreError(err, 'Could not create a share link') };
      }
      renderInPlace();
    });
  }

  const nativeShareBtn = document.getElementById('native-share-btn');
  if (nativeShareBtn) {
    nativeShareBtn.addEventListener('click', async () => {
      try {
        await navigator.share({
          title: 'TrueNorth — Values-Guided Investing',
          text: 'Check out my values-guided investment portfolio from TrueNorth.',
          url: state.shareResultState.url,
        });
      } catch (err) {
        // AbortError is just the user closing the OS share sheet -- not a
        // real failure. Anything else is a soft failure too: the link is
        // still right there in the input field and Copy Link still works.
      }
    });
  }

  const copyShareLinkBtn = document.getElementById('copy-share-link-btn');
  if (copyShareLinkBtn) {
    copyShareLinkBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(state.shareResultState.url);
        copyShareLinkBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyShareLinkBtn.textContent = 'Copy Link';
        }, 2000);
      } catch (err) {
        // Clipboard API can fail (permissions, non-secure context) -- the
        // link is already visible and selectable in the input field
        // either way, so this is a soft failure, not worth its own message.
      }
    });
  }

  const goToMyPortfoliosBtn = document.getElementById('go-to-my-portfolios-btn');
  if (goToMyPortfoliosBtn) {
    goToMyPortfoliosBtn.addEventListener('click', openMyPortfoliosView);
  }

  const simulationToggleBtn = document.getElementById('simulation-toggle-btn');
  if (simulationToggleBtn) {
    simulationToggleBtn.addEventListener('click', () => {
      state.simulationBreakdownExpanded = !state.simulationBreakdownExpanded;
      renderInPlace();
    });
  }

  // Two buttons (one near the top of the results screen, one in the
  // bottom nav row) trigger the exact same behavior -- the top one exists
  // purely so it's reachable without scrolling on a long results page.
  document.querySelectorAll('[data-edit-answers]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editOrigin = null;
      state.view = 'review';
      render();
    });
  });

  // Ticker Tester already picks up state.answers/state.hasPersonalizedAnswers
  // on its own (see ticker-tester.js) -- reaching Results at all means
  // hasPersonalizedAnswers is already true, so nothing extra to carry over.
  document.getElementById('ticker-tester-cta-btn').addEventListener('click', () => {
    state.view = 'tickerTester';
    render();
  });

  document.getElementById('restart-btn').addEventListener('click', () => {
    resetSurveyState();
    state.view = 'intro';
    render();
  });
}

// Shared full reset, used by both the results "Start Over" button and the
// intro "Start over instead" link (shown when there's in-progress state to
// discard). Clears everything init() seeds, including touched/expanded UI
// state that a plain answer reset previously missed.
function resetSurveyState() {
  QUESTIONS.forEach((q) => {
    if (q.type === 'horizon') return;
    state.answers[q.id] = 3;
  });
  state.homeCountry = 'United States';
  state.tiesSector = '';
  state.timeHorizon = 'long';
  state.expandedFinancialDetails.clear();
  state.simulationBreakdownExpanded = false;
  state.manualPortfolioTickers = null;
  state.excludedHoldingTickers.clear();
  state.confirmingRemoveTicker = null;
  state.saveResultState = { status: 'idle', errorMessage: null };
  state.shareResultState = { status: 'idle', url: null, errorMessage: null };
  state.resultsFeedback = freshResultsFeedbackState();
  state.hasPersonalizedAnswers = false;
  state.touchedQuestionIds.clear();
  state.reviewExpanded.clear();
  state.categoryIndex = 0;
  state.furthestCategoryIndex = 0;
  state.editOrigin = null;
}

const TIER_DISPLAY = {
  Strong: { cssKey: 'strong', badgeText: 'Strong Match' },
  Partial: { cssKey: 'partial', badgeText: 'Partial Match' },
  'Below Values Threshold': { cssKey: 'below-threshold', badgeText: 'Below Values Threshold' },
};

// `index` drives the zebra striping (row-alt) by holding rather than by
// table row, since an opened "Why this holding" panel adds a second row.
function renderHoldingRow(entry, index = 0) {
  const display = TIER_DISPLAY[entry.tier] || TIER_DISPLAY.Partial;
  const tierClass = `tier-${display.cssKey}`;
  const ticker = entry.company.ticker;
  const isDetailsOpen = state.expandedFinancialDetails.has(ticker);
  const rowClass = `row-${display.cssKey}${index % 2 === 1 ? ' row-alt' : ''}`;

  // In-page confirmation instead of window.confirm() -- same reasoning as
  // the Delete Portfolio flow (auth.js): a native confirm() dialog can be
  // silently suppressed on mobile, which looks indistinguishable from the
  // button doing nothing. Real Yes/Cancel buttons, always visible.
  if (state.confirmingRemoveTicker === ticker) {
    return `
      <tr class="holding-remove-confirm-row">
        <td colspan="7">
          <p class="portfolio-delete-confirm-text">Remove ${escapeHtml(entry.company.name)} (${escapeHtml(ticker)}) from your portfolio?</p>
          <div class="portfolio-delete-confirm-actions">
            <button type="button" class="btn-link-action danger holding-remove-confirm-btn" data-ticker="${escapeHtml(ticker)}">Yes, Remove</button>
            <button type="button" class="btn-link-action holding-remove-cancel-btn">Cancel</button>
          </div>
        </td>
      </tr>
    `;
  }

  return `
    <tr class="${rowClass}${isDetailsOpen ? ' details-open' : ''}">
      <td data-label="Ticker">${escapeHtml(ticker)}${renderWatchlistToggleButton(ticker)}</td>
      <td data-label="Company">${escapeHtml(entry.company.name)}</td>
      <td data-label="Sector">${escapeHtml(entry.company.sector)}</td>
      <td data-label="Match Tier"><span class="tier-badge ${tierClass}">${display.badgeText}</span></td>
      <td data-label="Financial Score">${renderFinancialScoreBadge(entry.company)}</td>
      <td data-label="Rationale">
        ${
          entry.cautionFlags && entry.cautionFlags.length > 0
            ? `<div class="caution-note">⚠ Financial caution: ${entry.cautionFlags.map(escapeHtml).join('; ')}</div>`
            : ''
        }
        <button type="button" class="financial-toggle-btn" data-ticker="${escapeHtml(ticker)}" aria-expanded="${isDetailsOpen}"
          aria-controls="holding-details-${escapeHtml(ticker)}">
          <span class="financial-toggle-chevron ${isDetailsOpen ? 'open' : ''}">${chevronIcon()}</span>
          Why this holding
        </button>
      </td>
      <td data-label="Remove">
        <button type="button" class="holding-remove-btn" data-ticker="${escapeHtml(ticker)}" aria-label="Remove ${escapeHtml(entry.company.name)} from portfolio">&times;</button>
      </td>
    </tr>
    ${isDetailsOpen ? renderHoldingDetailsRow(entry, rowClass) : ''}
  `;
}

// "Why this holding" opens as its own full-width row under the holding,
// rather than inside the narrow Rationale column, so the explanation reads
// across the table and the four financial figures sit side by side.
function renderHoldingDetailsRow(entry, rowClass) {
  return `
    <tr class="${rowClass} holding-details-row" id="holding-details-${escapeHtml(entry.company.ticker)}">
      <td colspan="7">
        <div class="holding-details">
          <p class="holding-rationale-text">${escapeHtml(entry.rationale)}</p>
          ${entry.note ? `<p class="partial-note">${escapeHtml(entry.note)}</p>` : ''}
          ${renderFinancialDetails(entry.company)}
        </div>
      </td>
    </tr>
  `;
}

const FINANCIAL_SCORE_LABEL_CLASS = { 'Above Average': 'above', Average: 'average', 'Below Average': 'below' };

// A handful of companies (confirmed via tests/data-integrity.test.js --
// e.g. very recent additions to the index like RDDT) have no verifiable
// financial data at all, so overall_financial_score_label is explicitly
// null rather than guessed -- same "don't invent a value" rule the rest of
// this dataset follows. Both places that display this label (the results
// badge below and the CSV export, exportPortfolioCsv above) go through
// this one function so neither one can independently regress back to
// rendering the literal string "null" for these companies.
function financialScoreLabel(company) {
  return company.financial_metrics.overall_financial_score_label || 'Unrated';
}

function renderFinancialScoreBadge(company) {
  const label = financialScoreLabel(company);
  const colorClass = FINANCIAL_SCORE_LABEL_CLASS[label] || 'average';
  return `<span class="financial-score-badge financial-score-${colorClass}">${escapeHtml(label)}</span>`;
}

function renderFinancialDetails(company) {
  const fm = company.financial_metrics;
  const hasPe = !(fm.pe_ratio === null || fm.pe_ratio === undefined);
  const hasGrowth = !(fm.revenue_growth_yoy_pct === null || fm.revenue_growth_yoy_pct === undefined);
  const yieldTier = company.dividend_policy && company.dividend_policy.yield_tier;
  const metrics = [
    {
      label: 'P/E ratio',
      value: hasPe ? String(fm.pe_ratio) : 'Not meaningful',
      hint: hasPe ? 'Lower = cheaper relative to earnings' : 'Company is not currently profitable',
    },
    { label: 'Revenue growth', value: hasGrowth ? `${fm.revenue_growth_yoy_pct}%` : 'Not available', hint: 'Year over year' },
    { label: 'Analyst consensus', value: fm.analyst_consensus || 'Not available', hint: '' },
    { label: 'Dividend yield', value: yieldTier || 'None', hint: yieldTier ? '' : 'Does not currently pay a dividend' },
  ];

  return `
    <dl class="financial-details-list">
      ${metrics
        .map(
          (m) => `
        <div class="financial-metric">
          <dt>${escapeHtml(m.label)}</dt>
          <dd>${escapeHtml(m.value)}${m.hint ? `<span class="financial-metric-hint">${escapeHtml(m.hint)}</span>` : ''}</dd>
        </div>`
        )
        .join('')}
    </dl>
  `;
}

function renderSectorChart(holdings) {
  if (holdings.length === 0) return '';
  const counts = {};
  holdings.forEach((h) => {
    counts[h.company.sector] = (counts[h.company.sector] || 0) + 1;
  });
  const maxCount = Math.max(...Object.values(counts));
  const sectors = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);

  return `
    <div class="sector-chart">
      <h3>Sector Diversification</h3>
      <div class="sector-chart-layout">
        <div class="sector-donut-wrap">
          <canvas id="sector-donut-chart" role="img" aria-label="Donut chart of sector allocation"></canvas>
        </div>
        <div class="sector-chart-rows">
          ${sectors
            .map(
              (sector) => `
            <div class="sector-chart-row">
              <span class="sector-chart-label">${escapeHtml(sector)}</span>
              <span class="sector-chart-track"><span class="sector-chart-fill" style="width:${(counts[sector] / maxCount) * 100}%"></span></span>
              <span class="sector-chart-count">${counts[sector]}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
}

// Distinct-hue palette for the sector donut below -- more entries than the
// S&P 500's 11 GICS sectors ever needs, cycling only degrades gracefully if
// a future dataset adds sectors beyond this list.
const SECTOR_CHART_COLORS = [
  '#0f1f3d', // --navy
  '#c9962f', // --gold
  '#5b7a63', // muted green
  '#a6543a', // brick
  '#5a6b8c', // slate blue
  '#8a6d9e', // muted plum
  '#c98a3a', // amber
  '#4a8a8a', // teal
  '#9e5b6d', // dusty rose
  '#6b7c3a', // olive
  '#7a5a3a', // umber
];

// Chart.js requires destroying a previous chart bound to a <canvas> before
// creating a new one there (same reasoning as tickerRadarChartInstance in
// js/ticker-tester.js) -- a client editing holdings on Results (remove/
// repopulate) re-renders this same canvas id repeatedly.
let sectorDonutChartInstance = null;

function destroySectorDonutChart() {
  if (sectorDonutChartInstance) {
    sectorDonutChartInstance.destroy();
    sectorDonutChartInstance = null;
  }
}

// Runs after renderResults() has already written the canvas into the DOM.
// Degrades to just the existing bar-list rows (no crash, no blank gap) if
// Chart.js never loaded -- same graceful-degradation convention as Ticker
// Tester's radar chart (see renderTickerRadarChartIfPresent).
function renderSectorDonutChartIfPresent(holdings) {
  const canvas = document.getElementById('sector-donut-chart');
  if (!canvas) {
    destroySectorDonutChart();
    return;
  }
  if (typeof Chart === 'undefined') {
    // Hides the whole fixed-width wrapper, not just the canvas -- otherwise
    // the layout still reserves the donut's 180px column and the bar-list
    // rows are left stranded to the right of a blank gap.
    const wrap = canvas.closest('.sector-donut-wrap');
    if (wrap) wrap.hidden = true;
    else canvas.hidden = true;
    return;
  }

  const counts = {};
  holdings.forEach((h) => {
    counts[h.company.sector] = (counts[h.company.sector] || 0) + 1;
  });
  const sectors = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);

  destroySectorDonutChart();
  sectorDonutChartInstance = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: sectors,
      datasets: [
        {
          data: sectors.map((s) => counts[s]),
          backgroundColor: sectors.map((_, i) => SECTOR_CHART_COLORS[i % SECTOR_CHART_COLORS.length]),
          borderColor: '#f5f1e8', // --cream, so slices separate cleanly against the card background
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#1c2530', boxWidth: 12, padding: 10, font: { size: 11 } } },
      },
    },
  });
}

// --- Your Values Profile radar chart (Results) -----------------------------
//
// A new AGGREGATION of already-collected survey answers, not a new scoring
// method: each category's value is just the plain average of the client's
// own 1-5 importance ratings for that category's questions (horizon
// excluded -- it's a single-select, not a 1-5 rating). Distinct from Ticker
// Tester's radar chart (computeCategoryScores, js/ticker-tester.js), which
// plots a *company's* alignment against those same answers -- this one
// plots the answers themselves, so it needs no company/dataset at all and
// is available the moment the client reaches Results.

let valuesProfileChartInstance = null;

function destroyValuesProfileChart() {
  if (valuesProfileChartInstance) {
    valuesProfileChartInstance.destroy();
    valuesProfileChartInstance = null;
  }
}

function renderValuesProfileSection() {
  return `
    <div class="values-profile-section">
      <h2>Your Values Profile</h2>
      <p class="muted">How much you prioritized each category, based on your survey answers.</p>
      <div class="values-profile-chart-wrap">
        <canvas id="values-profile-chart" role="img" aria-label="Radar chart of your priority rating by category"></canvas>
      </div>
    </div>
  `;
}

function renderValuesProfileChartIfPresent() {
  const canvas = document.getElementById('values-profile-chart');
  if (!canvas) {
    destroyValuesProfileChart();
    return;
  }
  if (typeof Chart === 'undefined') {
    canvas.hidden = true;
    return;
  }

  const categoryAverages = CATEGORIES.map((category) => {
    const questions = questionsForCategory(category.key).filter((q) => q.type !== 'horizon');
    const total = questions.reduce((sum, q) => sum + (state.answers[q.id] || 3), 0);
    return { label: category.label, avg: questions.length > 0 ? total / questions.length : 3 };
  });

  destroyValuesProfileChart();
  valuesProfileChartInstance = new Chart(canvas, {
    type: 'radar',
    data: {
      labels: categoryAverages.map((c) => wrapChartLabel(c.label)), // js/ticker-tester.js
      datasets: [
        {
          label: 'Your priority',
          data: categoryAverages.map((c) => c.avg),
          backgroundColor: 'rgba(15, 31, 61, 0.15)', // --navy, translucent fill
          borderColor: '#0f1f3d', // --navy
          borderWidth: 2,
          pointBackgroundColor: '#0f1f3d',
          pointBorderColor: '#0f1f3d',
        },
      ],
    },
    options: {
      responsive: true,
      layout: { padding: { top: 8, bottom: 8, left: 24, right: 24 } },
      scales: {
        r: {
          min: 1,
          max: 5,
          ticks: { stepSize: 1, showLabelBackdrop: false, color: '#6b675c' },
          pointLabels: { color: '#1c2530', font: { size: 12 } },
          grid: { color: '#e1ddd3' },
          angleLines: { color: '#e1ddd3' },
        },
      },
      plugins: { legend: { display: false } },
    },
  });
}

// --- CSV export (Results) ---------------------------------------------------

function csvField(value) {
  const str = String(value);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

// Shared by the original download (below) and the CSV preview modal's own
// "Download" button -- builds a fresh, short-lived object URL each time
// rather than one long-lived URL threaded through the toast/modal, so
// nothing here has to track when it's safe to revoke. Revoking a couple
// seconds later, not in the same tick as click(), is deliberate -- doing it
// immediately can race the browser's own read of the blob in some browsers
// (notably Safari) and silently no-op the download.
// iOS Safari's support for <a download> against a blob: URL is unreliable
// (varies by iOS version) -- it commonly does NOT save into the Files app
// the way a desktop browser saves into Downloads, sometimes landing in
// Safari's own separate in-browser downloads list instead, sometimes doing
// nothing visible at all. navigator.share() with a real File is the
// correct API for this on iOS: it opens the native Share Sheet, and "Save
// to Files" there is what actually puts the file into Files.app. Feature-
// detected via canShare (not just the presence of navigator.share, which
// exists on some desktop browsers for URLs/text but still returns false
// for files) so desktop keeps using the plain anchor-download path below.
async function triggerFileDownload(content, filename, mimeType) {
  const file = new File([content], filename, { type: mimeType });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return; // client cancelled the Share Sheet -- not a failure
      console.error('navigator.share failed, falling back to anchor download:', err);
    }
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function exportPortfolioCsv(holdings, triggerBtn) {
  const header = ['Ticker', 'Company', 'Sector', 'Match Tier', 'Financial Score', 'Allocation %'];
  const rows = holdings.map((entry) => [
    entry.company.ticker,
    entry.company.name,
    entry.company.sector,
    (TIER_DISPLAY[entry.tier] || TIER_DISPLAY.Partial).badgeText,
    financialScoreLabel(entry.company),
    entry.allocationPct.toFixed(2),
  ]);
  const csv = [header, ...rows].map((row) => row.map(csvField).join(',')).join('\r\n');
  const filename = 'truenorth-portfolio.csv';
  triggerFileDownload(csv, filename, 'text/csv;charset=utf-8;');
  showDownloadToast(filename, csv);
  logAnalyticsEvent('csv_downloaded', { holdings_count: holdings.length }); // js/firebase-config.js

  // The click itself gives no browser-chrome feedback on every platform
  // (no visible download bar in some mobile/embedded browsers), so without
  // this the button looks like it did nothing even on a successful
  // download -- same "confirm the action happened" reasoning as the Save/
  // Share buttons' own saving->saved state flip (renderSaveResultsControl/
  // renderShareResultsControl below).
  if (triggerBtn) {
    const originalText = triggerBtn.textContent;
    triggerBtn.textContent = 'Downloaded ✓';
    triggerBtn.disabled = true;
    setTimeout(() => {
      triggerBtn.textContent = originalText;
      triggerBtn.disabled = false;
    }, 1800);
  }
}

// --- Download toast ----------------------------------------------------
//
// A real download (unlike Save/Share, which just write to Firestore) gets
// no in-page confirmation from the button alone on every platform -- some
// mobile/embedded browsers show no download-shelf UI at all, so a client
// there has no way to tell the file actually landed anywhere. This is a
// second, file-specific confirmation: a dismissible toast bottom-left,
// outside #app (survives renderInPlace(), same convention as the offline
// banner/back-to-top button), naming the file and offering to open its
// content right on the current screen (see openCsvPreviewModal) with one
// click. Generic by filename/content, not CSV-specific, so a future second
// export feature can reuse it as-is.

let downloadToastTimer = null;

function showDownloadToast(filename, content) {
  hideDownloadToast(); // clears any still-showing prior toast's timer first

  const toast = document.createElement('div');
  toast.id = 'download-toast';
  toast.className = 'download-toast';
  toast.setAttribute('role', 'status');
  toast.innerHTML = `
    <button type="button" class="download-toast-open" aria-label="Open ${escapeHtml(filename)}">
      <span class="download-toast-icon">${downloadFileIcon()}</span>
      <span class="download-toast-filename">${escapeHtml(filename)}</span>
    </button>
    <button type="button" class="download-toast-close" aria-label="Dismiss">&times;</button>
  `;
  document.body.appendChild(toast);
  // Adding .visible a frame later (rather than in the markup above) is
  // what makes the slide-up/fade-in actually transition instead of
  // snapping straight to its end state.
  requestAnimationFrame(() => toast.classList.add('visible'));

  toast.querySelector('.download-toast-open').addEventListener('click', () => {
    hideDownloadToast();
    openCsvPreviewModal(filename, content);
  });
  toast.querySelector('.download-toast-close').addEventListener('click', hideDownloadToast);

  downloadToastTimer = setTimeout(hideDownloadToast, 6000);
}

function hideDownloadToast() {
  if (downloadToastTimer) {
    clearTimeout(downloadToastTimer);
    downloadToastTimer = null;
  }
  const toast = document.getElementById('download-toast');
  if (toast) toast.remove();
}

// --- CSV preview modal ---------------------------------------------------
//
// What "open the file" actually means, right on the current screen: the
// same document.body-append modal pattern as Terms/Privacy/FAQ (see
// openFaqModal above) showing the exact CSV text just downloaded, rather
// than trying to navigate to it -- opening a blob: URL in a new tab turned
// out to be unreliable across browsers/popup blockers (see
// triggerFileDownload's own comment on the download side of that same
// lesson). No blob/tab/popup involved here at all, just plain text already
// held in memory.

function handleCsvPreviewModalKeydown(evt) {
  if (evt.key === 'Escape') closeCsvPreviewModal();
  trapModalTabFocus(evt, '#csv-preview-modal-overlay .modal-card');
}

function openCsvPreviewModal(filename, content) {
  if (document.getElementById('csv-preview-modal-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'csv-preview-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="csv-preview-modal-title">
      <div class="modal-header">
        <h2 id="csv-preview-modal-title">${escapeHtml(filename)}</h2>
        <button type="button" id="csv-preview-modal-close-btn" class="modal-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body" tabindex="0">
        <pre class="csv-preview-text">${escapeHtml(content)}</pre>
        <div class="modal-actions">
          <button type="button" id="csv-preview-download-btn" class="btn btn-secondary">Download</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  focusModal('#csv-preview-modal-overlay .modal-card');
  document.getElementById('csv-preview-modal-close-btn').addEventListener('click', closeCsvPreviewModal);
  document.getElementById('csv-preview-download-btn').addEventListener('click', (evt) => {
    triggerFileDownload(content, filename, 'text/csv;charset=utf-8;');
    // Same "confirm the click actually did something" fix as the original
    // Download as CSV button (see exportPortfolioCsv) -- the download
    // itself gives no in-page feedback on every platform, so a working
    // click looked identical to a broken one without this.
    const downloadBtn = evt.currentTarget;
    const originalText = downloadBtn.textContent;
    downloadBtn.textContent = 'Downloaded ✓';
    downloadBtn.disabled = true;
    setTimeout(() => {
      downloadBtn.textContent = originalText;
      downloadBtn.disabled = false;
    }, 1800);
  });
  overlay.addEventListener('click', (evt) => {
    if (evt.target === overlay) closeCsvPreviewModal();
  });
  document.addEventListener('keydown', handleCsvPreviewModalKeydown);
}

function closeCsvPreviewModal() {
  const overlay = document.getElementById('csv-preview-modal-overlay');
  if (overlay) overlay.remove();
  document.removeEventListener('keydown', handleCsvPreviewModalKeydown);
}

function downloadFileIcon() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>';
}

function formatUsd(amount) {
  return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatSignedPct(pct) {
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

// Downstream display-only feature: computeHistoricalSimulation() (js/simulation.js)
// consumes the already-finalized `holdings` list and never feeds back into
// buildPortfolio()/scoring.js. Its disclaimer text now lives in the single
// consolidated disclaimer in the page footer (see index.html +
// initSiteDisclaimerToggle()) rather than pinned here.
function renderHistoricalSimulationSection(holdings) {
  if (holdings.length === 0) return '';

  const sim = computeHistoricalSimulation(holdings);
  const isGain = sim.totalDollarChange >= 0;
  const isExpanded = state.simulationBreakdownExpanded;
  const allIncluded = sim.includedCount === sim.totalCount;

  return `
    <div class="simulation-section">
      <h2>$15,000 Historical Simulation</h2>
      <p class="simulation-hero ${isGain ? 'positive' : 'negative'}">
        Your $15,000 would be worth ${formatUsd(sim.totalValueToday)} today
        (${formatSignedPct(sim.totalPctChange * 100)})
      </p>
      ${
        !allIncluded
          ? `<p class="simulation-coverage-note">Based on ${sim.includedCount} of ${sim.totalCount} companies with complete 12-month pricing data.</p>`
          : ''
      }

      <button type="button" id="simulation-toggle-btn" class="simulation-toggle-btn" aria-expanded="${isExpanded}">
        <span class="financial-toggle-chevron ${isExpanded ? 'open' : ''}">${chevronIcon()}</span>
        See company-by-company breakdown
      </button>

      ${isExpanded ? renderSimulationBreakdownTable(sim) : ''}
    </div>
  `;
}

function renderSimulationBreakdownTable(sim) {
  return `
    <div class="table-wrap simulation-table-wrap">
      <table class="results-table simulation-table">
        <thead>
          <tr>
            <th>Company</th>
            <th>Ticker</th>
            <th>Amount Invested</th>
            <th>Value Today</th>
            <th>% Change</th>
          </tr>
        </thead>
        <tbody>
          ${sim.rows.map(renderSimulationBreakdownRow).join('')}
        </tbody>
        <tfoot>
          <tr class="simulation-total-row">
            <td colspan="2" data-label="Total">Total</td>
            <td data-label="Amount Invested">${formatUsd(sim.perCompanyInvestment * sim.includedCount)}</td>
            <td data-label="Value Today">${formatUsd(sim.totalValueToday)}</td>
            <td data-label="% Change">${formatSignedPct(sim.totalPctChange * 100)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

function renderSimulationBreakdownRow(row) {
  if (!row.included) {
    return `
      <tr class="simulation-row-excluded">
        <td data-label="Company">${escapeHtml(row.name)}</td>
        <td data-label="Ticker">${escapeHtml(row.ticker)}</td>
        <td data-label="Status" colspan="3"><span class="simulation-excluded-note">${escapeHtml(row.note)}</span></td>
      </tr>
    `;
  }

  const changeClass = row.pctChange >= 0 ? 'positive' : 'negative';
  return `
    <tr>
      <td data-label="Company">${escapeHtml(row.name)}</td>
      <td data-label="Ticker">${escapeHtml(row.ticker)}</td>
      <td data-label="Amount Invested">${formatUsd(row.amountInvested)}</td>
      <td data-label="Value Today">${formatUsd(row.valueToday)}</td>
      <td data-label="% Change" class="simulation-pct-${changeClass}">${formatSignedPct(row.pctChange)}</td>
    </tr>
  `;
}

const RISK_ICONS = {
  Conservative:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v6c0 5-3 8-7 9-4-1-7-4-7-9V6l7-3Z"/></svg>',
  Balanced:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v17"/><path d="M5 8h14"/><path d="M5 8l-3 6h6l-3-6Z"/><path d="M19 8l-3 6h6l-3-6Z"/><path d="M8 20h8"/></svg>',
  Growth:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l5-6 4 3 7-9"/><path d="M13 5h7v7"/></svg>',
};

function riskProfileIcon(riskProfile) {
  return RISK_ICONS[riskProfile] || '';
}

function riskProfileBlurb(riskProfile) {
  if (riskProfile === 'Conservative') {
    return 'You favor long-term stability, blue-chip/dividend-paying companies, and are less willing to trade returns for values alignment. Your stability, blue-chip, and dividend-income answers each directly rewarded lower-beta, larger-cap, higher-yield holdings in your results — not just as a tie-breaker.';
  }
  if (riskProfile === 'Growth') {
    return 'You favor growth potential and smaller/emerging companies, and are more willing to accept lower stability in pursuit of values alignment. Your stability, blue-chip, and dividend-income answers each directly rewarded higher-return, higher-beta, growth-oriented holdings in your results — not just as a tie-breaker.';
  }
  return 'You are comfortable balancing stability and growth potential. Your financial-quality criterion rewarded the best risk-adjusted profile (return relative to beta) accordingly.';
}

function buildPortfolioRationale(answers, riskProfile, holdings) {
  const topPriorities = QUESTIONS.filter((q) => q.id <= 25 && answers[q.id] === 5).map((q) => q.short);
  const strongCount = holdings.filter((h) => h.tier === 'Strong').length;
  const belowThresholdCount = holdings.filter((h) => h.tier === 'Below Values Threshold').length;
  const partialCount = holdings.length - strongCount - belowThresholdCount;

  const priorityPhrase =
    topPriorities.length > 0
      ? `your strongest stated priorities — ${topPriorities.join(', ')} — `
      : 'the balanced set of priorities you expressed across the questionnaire ';

  const p1 =
    `Based on your responses, we've built a ${holdings.length}-holding portfolio weighted around ${priorityPhrase}` +
    `alongside a ${riskProfile.toLowerCase()} risk profile: your stability, blue-chip, and dividend-income answers ` +
    `each directly influenced every company's score, on top of how much weight you gave financial performance ` +
    `overall. Each company in our sample dataset was scored on how well it aligns with your specific answers, ` +
    `distinguishing criteria you asked us to screen out (like sin-stock exposure or high leverage) from criteria ` +
    `you asked us to seek out (like renewable-energy focus or a founder-led business). A company must clear a minimum ` +
    `overall values-alignment bar to be considered a genuine match at all — good financials alone can't carry a ` +
    `company that doesn't meaningfully align with what you told us you care about.`;

  const p2 =
    `Strong Matches are always listed ahead of Partial Matches: ${strongCount} of the ${holdings.length} holdings ` +
    `are Strong Matches, meaning none of the criteria you rated as a top priority (a 4 or 5 out of 5) produced a ` +
    `meaningful conflict. ${
      partialCount > 0
        ? `${partialCount} are Partial Matches — generally well-aligned with your values overall, but ` +
          `each carries a specific trade-off against one of your top priorities, which we've called out individually ` +
          `in the table above so you can decide whether that trade-off is acceptable to you.`
        : `No holdings required a trade-off against your top priorities.`
    } Your stability, blue-chip, and dividend-income preferences directly influenced every company's score ` +
    `alongside your values answers, rather than only breaking ties between otherwise-equal companies. Positions ` +
    `are equally weighted, and we capped exposure to any single sector at five holdings to keep the portfolio ` +
    `reasonably diversified.${
      belowThresholdCount > 0
        ? ` Not enough companies met the minimum values-match bar within your other preferences to fill all ` +
          `${MAX_PORTFOLIO_SIZE} slots, so the remaining ${belowThresholdCount} are shown as Below Values ` +
          `Threshold — included to complete the portfolio, but flagged individually so you know they didn't clear ` +
          `that bar.`
        : ''
    }`;

  const p3 =
    `As always, values-based investing involves judgment calls, and the data underlying some of these criteria — ` +
    `particularly labor practices, governance details, financial leverage, and the market/performance estimates ` +
    `behind your risk-profile criteria — is illustrative rather than pulled from a live, licensed data feed. We'd encourage ` +
    `you to treat this as a starting point for a conversation, not a finished recommendation.`;

  return [p1, p2, p3];
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MODAL_FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Shared by every modal's keydown handler across the site (Terms/Delete
// Account -- auth.js; Badge Earned -- badges.js; Privacy/FAQ -- below):
// keeps Tab/Shift+Tab cycling within the modal card instead of escaping
// into the page underneath the overlay. Queries the DOM fresh on every
// keypress rather than caching the focusable list, since the Delete
// Account modal re-renders its own card content mid-interaction (password
// step -> confirming step).
function trapModalTabFocus(evt, modalCardSelector) {
  if (evt.key !== 'Tab') return;
  const modal = document.querySelector(modalCardSelector);
  if (!modal) return;
  const focusable = modal.querySelectorAll(MODAL_FOCUSABLE_SELECTOR);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (evt.shiftKey && document.activeElement === first) {
    evt.preventDefault();
    last.focus();
  } else if (!evt.shiftKey && document.activeElement === last) {
    evt.preventDefault();
    first.focus();
  }
}

// Moves keyboard focus into a just-opened modal -- without this, the trap
// above has nothing to anchor to, since focus is still on whatever
// trigger button opened the modal. Prefers the close button (present on
// every modal except Badge Earned), falling back to the first focusable
// element.
function focusModal(modalCardSelector) {
  const modal = document.querySelector(modalCardSelector);
  if (!modal) return;
  const target = modal.querySelector('.modal-close-btn') || modal.querySelector(MODAL_FOCUSABLE_SELECTOR);
  if (target) target.focus();
}

// The header logo and the "Home" text link beside it are both static
// markup (outside the #app render cycle), so their listeners are wired
// once here rather than re-attached on every render(). Navigating home
// never resets answers/progress — Patch v5's state object is reused as-is,
// so the survey resumes from where the client left off if they click back
// into it (see renderIntro's hasProgress handling). Both links do the
// exact same thing -- the text link exists purely so returning home is
// discoverable without already knowing the logo itself is clickable.
function initLogoHomeLink() {
  const goHome = (event) => {
    event.preventDefault();
    state.view = 'intro';
    state.editOrigin = null;
    render();
  };
  const logoLink = document.getElementById('logo-home-link');
  if (logoLink) logoLink.addEventListener('click', goHome);
  const backHomeLink = document.getElementById('back-home-link');
  if (backHomeLink) backHomeLink.addEventListener('click', goHome);
}

// The consolidated site disclaimer in the footer is static markup (outside
// the #app render cycle, present on every view) — its collapsed/expanded
// state is plain DOM state, not part of `state`, since it has nothing to do
// with survey progress and shouldn't reset when the app re-renders.
function initSiteDisclaimerToggle() {
  const toggleBtn = document.getElementById('disclaimer-toggle-btn');
  const fullText = document.getElementById('disclaimer-full-text');
  if (!toggleBtn || !fullText) return;
  toggleBtn.addEventListener('click', () => {
    const isExpanded = toggleBtn.getAttribute('aria-expanded') === 'true';
    toggleBtn.setAttribute('aria-expanded', String(!isExpanded));
    toggleBtn.textContent = isExpanded ? 'Read more' : 'Show less';
    fullText.hidden = isExpanded;
  });
}

// --- Privacy Policy modal -------------------------------------------------
//
// Drafted as a reasonable, accurate starting point for this specific tool
// (matches what the code actually collects, as of 2026-08-25 -- Firebase
// Auth for email/password, the Firestore subcollections under users/{uid}
// listed in firestore.rules, and the Analytics events logged via
// logAnalyticsEvent, js/firebase-config.js). Contact section added
// 2026-08-30 once a real address existed; still deliberately omits
// jurisdiction-specific language (Governing Law) -- add that once there's
// real jurisdiction info to put in, and get the whole thing reviewed before
// relying on it as a finished legal document. Reachable from the site
// footer on every screen (unlike the Terms of Service, which is only
// surfaced during signup), since privacy information isn't tied to any one
// action the way agreeing to terms is.
const PRIVACY_POLICY_HTML = `
  <h3>1. Overview</h3>
  <p>This page explains what information TrueNorth collects, why, and what you can do about it. TrueNorth doesn't sell your information, and doesn't show ads.</p>

  <h3>2. Using TrueNorth Without an Account</h3>
  <p>You can take the survey, view your results, use Ticker Tester, and compare companies without creating an account. Your answers live only in your browser's memory for that visit -- nothing is sent to us or saved anywhere, and it's gone if you refresh the page.</p>

  <h3>3. Information We Collect With an Account</h3>
  <p>Creating an account requires an email address and password, handled by Firebase Authentication (a Google service) -- we never see or store your password ourselves. Once signed in, the following is saved so it's there the next time you visit:</p>
  <ul>
    <li><strong>Saved portfolios:</strong> the name you give a saved portfolio and the survey answers behind it.</li>
    <li><strong>Watchlist:</strong> the tickers you choose to track.</li>
    <li><strong>Learn progress:</strong> which lessons you've completed and your quiz scores.</li>
    <li><strong>Badges:</strong> which achievement badges you've earned and which one (if any) you have equipped.</li>
  </ul>

  <h3>4. Sharing Your Results Publicly</h3>
  <p>If you use "Share My Results," we create a public snapshot containing your risk profile, top priorities, and holdings (ticker, name, sector, and match tier) -- never your detailed rationale or your actual survey answers. This snapshot isn't linked to your account or identity in any way, and it can't be browsed or listed -- only someone with the exact link can view it. Because it's disconnected from your account, a shared snapshot isn't affected by later deleting your account, and it can't be un-shared once created.</p>
  <p>If you rate your results with the Love, Like, or Dislike buttons at the end of the Results screen, we save that rating with the same kind of summary (risk profile, top priorities, and holdings with ticker, name, sector, and match tier), the site version that produced it, and any optional comment you choose to add. It's never your full survey answers and isn't linked to your account or identity. Feedback isn't public: only the site owner can read it, and it's used only to improve how TrueNorth builds portfolios. Please don't put personal information in a comment.</p>

  <h3>5. Analytics</h3>
  <p>We use Firebase Analytics (also a Google service) to understand overall usage -- things like which pages get visited and which features get used (e.g. that a survey was completed, or a company comparison was run). This is aggregate usage data, not tied to any specific action you take with your saved data.</p>

  <h3>6. Staying Signed In and Browser Storage</h3>
  <p>TrueNorth uses your browser's local storage to keep you signed in between visits. The Simulator's practice portfolio (your virtual cash, holdings, and practice trades) is also kept in your browser's local storage on that device only -- it isn't sent to us. We don't use third-party advertising cookies or trackers.</p>

  <h3>7. Deleting Your Data</h3>
  <p>The "Delete Account" option removes your saved portfolios, watchlist, Learn progress, badges, and account itself, immediately and permanently, and clears your Simulator practice portfolio from the browser you delete from. As noted above, any results you previously shared publicly are not tied to your account and are not removed by this.</p>

  <h3>8. Children's Privacy</h3>
  <p>TrueNorth is not directed at children under 13, and we don't knowingly collect information from them.</p>

  <h3>9. Contact</h3>
  <p>Questions, concerns, or requests about your data (including deletion requests beyond what "Delete Account" covers) can be sent to <a href="mailto:ryan.delp08@gmail.com">ryan.delp08@gmail.com</a>.</p>

  <h3>10. Changes to This Policy</h3>
  <p>We may update this policy as the Service changes. Continued use of TrueNorth after a change means you accept the updated policy.</p>
`;

const FAQ_HTML = `
  <h3>What is TrueNorth?</h3>
  <p>A free tool that builds an illustrative, personalized portfolio from your own environmental, social, governance, and financial priorities. Answer a short questionnaire and it screens a universe of S&amp;P 500 companies against what you told it you care about.</p>

  <h3>Where does the data come from?</h3>
  <p>Financial data (P/E, revenue growth, margins, ROE, market cap, beta, dividend policy, analyst consensus, recent returns) comes from SEC EDGAR filings and live Finnhub market data. Values/ESG data is sourced per-company from SEC EDGAR (10-K, DEF 14A, and 8-K filings), EPA ECHO, OSHA, NLRB, Fossil Free Funds, and Wikipedia -- each field carries its own confidence rating and source citation rather than a single blended score. See the Methodology link below for the full breakdown.</p>

  <h3>How current is it?</h3>
  <p>Market data (price, market cap, and similar figures) is pulled from a live feed. The underlying company fundamentals and values/ESG data come from periodic SEC filings and public records, which are refreshed on an ongoing basis rather than continuously -- see "Read more" in the footer disclaimer for the full breakdown of what's live versus periodic.</p>

  <h3>Why the S&amp;P 500?</h3>
  <p>It's a large, well-documented universe with consistent public filings to draw from, which keeps the underlying data verifiable rather than guessed at.</p>

  <h3>Is this financial advice?</h3>
  <p>No. TrueNorth is an educational, illustrative tool, not licensed financial advice, and the results shouldn't be relied on for actual investment decisions. Please consult a registered financial advisor before making any investment decisions.</p>

  <h3>Is TrueNorth free?</h3>
  <p>Yes, entirely -- no paywall, no premium tier.</p>

  <h3>Do I need an account?</h3>
  <p>No. You can take the survey, view your results, use Ticker Tester, and compare companies without one. An account just lets you save portfolios, keep a watchlist, and track Learn progress between visits.</p>

  <h3>Is my data sold or shared?</h3>
  <p>No. TrueNorth doesn't sell your information and doesn't show ads. See the Privacy Policy below for the full detail on what's collected and why.</p>

  <h3>How accurate is the values/ESG data?</h3>
  <p>Coverage is real but not complete for every company or every question -- some fields have no comprehensive public data source at S&amp;P 500 scale and will always show as unverified rather than guessed. Each field's confidence rating is shown alongside it so you can judge how much weight to give it.</p>

  <h3>What's the $15,000 historical simulation?</h3>
  <p>A hypothetical, backward-looking illustration only -- it applies today's recommended portfolio to last year's actual price history. It doesn't reflect a real investment, future performance, fees, or taxes, and this exact portfolio didn't exist a year ago.</p>
`;

function handleFaqModalKeydown(evt) {
  if (evt.key === 'Escape') closeFaqModal();
  trapModalTabFocus(evt, '#faq-modal-overlay .modal-card');
}

// Same document.body-append modal pattern as Privacy Policy just below.
function openFaqModal() {
  if (document.getElementById('faq-modal-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'faq-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="faq-modal-title">
      <div class="modal-header">
        <h2 id="faq-modal-title">Frequently Asked Questions</h2>
        <button type="button" id="faq-modal-close-btn" class="modal-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body" tabindex="0">${FAQ_HTML}</div>
    </div>
  `;
  document.body.appendChild(overlay);
  focusModal('#faq-modal-overlay .modal-card');
  document.getElementById('faq-modal-close-btn').addEventListener('click', closeFaqModal);
  overlay.addEventListener('click', (evt) => {
    if (evt.target === overlay) closeFaqModal();
  });
  document.addEventListener('keydown', handleFaqModalKeydown);
}

function closeFaqModal() {
  const overlay = document.getElementById('faq-modal-overlay');
  if (overlay) overlay.remove();
  document.removeEventListener('keydown', handleFaqModalKeydown);
}

function initFaqLink() {
  const link = document.getElementById('faq-link');
  if (!link) return;
  link.addEventListener('click', openFaqModal);
}

function handlePrivacyModalKeydown(evt) {
  if (evt.key === 'Escape') closePrivacyModal();
  trapModalTabFocus(evt, '#privacy-modal-overlay .modal-card');
}

// Same document.body-append pattern as the Terms of Service/Delete-Account
// modals (auth.js) -- independent of whatever screen #app is currently
// showing, so opening it from the footer never disturbs it.
function openPrivacyModal() {
  if (document.getElementById('privacy-modal-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'privacy-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="privacy-modal-title">
      <div class="modal-header">
        <h2 id="privacy-modal-title">Privacy Policy</h2>
        <button type="button" id="privacy-modal-close-btn" class="modal-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body" tabindex="0">${PRIVACY_POLICY_HTML}</div>
    </div>
  `;
  document.body.appendChild(overlay);
  focusModal('#privacy-modal-overlay .modal-card');
  document.getElementById('privacy-modal-close-btn').addEventListener('click', closePrivacyModal);
  overlay.addEventListener('click', (evt) => {
    if (evt.target === overlay) closePrivacyModal();
  });
  document.addEventListener('keydown', handlePrivacyModalKeydown);
}

function closePrivacyModal() {
  const overlay = document.getElementById('privacy-modal-overlay');
  if (overlay) overlay.remove();
  document.removeEventListener('keydown', handlePrivacyModalKeydown);
}

function initPrivacyPolicyLink() {
  const link = document.getElementById('privacy-policy-link');
  if (!link) return;
  link.addEventListener('click', openPrivacyModal);
}

// Detailed data-sourcing/scoring writeup, shown from its own footer link
// (separate from the FAQ's short "Where does the data come from?" answer).
// Every source link below points at the actual public tool/API TrueNorth's
// offline data pipeline (scripts/) reads from -- verified live, not just
// named -- so a reader can go check a claim directly rather than take it on
// faith. Field-by-field detail mirrors js/scoring.js's own header comment
// and ALIGNMENT_FNS; keep the two in sync if the scoring logic changes.
const METHODOLOGY_HTML = `
  <h3>1. What TrueNorth Does</h3>
  <p>You answer a 29-question survey about environmental, social, governance, ethical, and financial-risk priorities. TrueNorth scores every eligible S&amp;P&nbsp;500 company against those specific answers and returns a diversified portfolio (up to 15 holdings, at most 5 per sector) of the best-fitting companies, each with a plain-language reason it was included. There is no single blended "ESG score" anywhere in this system -- every company attribute is stored, scored, and shown as its own field, with its own source and confidence rating.</p>

  <h3>2. The Universe</h3>
  <p>Candidates are drawn from the S&amp;P&nbsp;500 -- currently 502 companies for which both the financial dataset and the values/ESG dataset have a matching ticker (a company present in only one of the two is excluded rather than scored on half-missing data; see <code>js/data.js</code>). It's a large, consistently-documented universe where every underlying claim can be checked against a real public filing, rather than a smaller hand-picked list.</p>
  <p>To be recommended, a company also needs real, sourced data on at least <strong>10 of the 24</strong> values questions. A company with almost no verifiable data can't be judged against your priorities -- under the old rules such companies often looked "clean" simply because nothing was known about them, and showed up in a large share of portfolios for that reason alone. Today this removes 3 companies (AvalonBay, Equity Residential, and Honeywell Aerospace). They can still be looked up in the Ticker Tester, which notes the thin data.</p>

  <h3>3. Data Sources</h3>
  <p>Two independently-built, independently-updatable datasets are merged by ticker at load time. Every source below is linked to the actual public tool or API the pipeline queries -- nothing here is a third-party aggregator or a paid ESG data vendor.</p>
  <p><strong>Financial fundamentals and market data</strong></p>
  <ul>
    <li><a href="https://www.sec.gov/edgar/sec-api-documentation" target="_blank" rel="noopener noreferrer">SEC EDGAR company-facts API</a> (<code>data.sec.gov</code>) -- P/E, PEG, revenue growth, profit margin, ROE, free cash flow margin, and other figures extracted directly from companies' own XBRL-tagged filings.</li>
    <li><a href="https://finnhub.io" target="_blank" rel="noopener noreferrer">Finnhub</a> -- live market data: price, market cap, beta, dividend yield, analyst consensus and price targets, recent returns.</li>
  </ul>
  <p><strong>Environmental</strong></p>
  <ul>
    <li><a href="https://fossilfreefunds.org/how-it-works" target="_blank" rel="noopener noreferrer">Fossil Free Funds</a>, a project of the nonprofit As You Sow -- a named-list fossil-fuel involvement screen, preferred over a keyword scan wherever available (covers 497 of 502 companies here; see the note in <code>js/scoring.js</code> on why the two methods can disagree).</li>
    <li><a href="https://echo.epa.gov/" target="_blank" rel="noopener noreferrer">EPA ECHO</a> (Enforcement and Compliance History Online) -- real environmental-penalty enforcement data, not a self-reported figure.</li>
    <li><a href="https://www.sec.gov/edgar/search/" target="_blank" rel="noopener noreferrer">SEC EDGAR full-text search</a> -- 10-K "Item 1 Business" keyword scans, used as a fallback for fossil-fuel involvement and as the only signal for clean-tech/renewable involvement and sustainable agriculture/resource use.</li>
  </ul>
  <p><strong>Social &amp; labor</strong></p>
  <ul>
    <li><a href="https://www.osha.gov/ords/imis/establishment.html" target="_blank" rel="noopener noreferrer">OSHA Establishment Search</a> -- collected for worker safety, but currently <strong>not used in scoring</strong>: the collected counts turned out to be unusable (see Limitations below).</li>
    <li><a href="https://www.nlrb.gov/search/case" target="_blank" rel="noopener noreferrer">NLRB case search</a> -- labor dispute and unfair-labor-practice case history.</li>
    <li>SEC EDGAR 10-K text -- fair-wage/labor-practice language and workplace diversity, equity &amp; inclusion disclosures.</li>
  </ul>
  <p><strong>Governance</strong></p>
  <ul>
    <li>SEC EDGAR <strong>DEF&nbsp;14A</strong> proxy statements -- board independence, CEO pay ratio, and share-class/voting-structure data, extracted directly from each company's own proxy filing.</li>
    <li>SEC EDGAR <strong>8-K Item&nbsp;1.05</strong> filings (the SEC's cybersecurity-incident disclosure requirement) -- data-privacy/security incident history, via the same <a href="https://www.sec.gov/edgar/sec-api-documentation" target="_blank" rel="noopener noreferrer">submissions API</a>.</li>
    <li>SEC EDGAR 10-K "Item&nbsp;3 Legal Proceedings" -- fraud/corruption/scandal history.</li>
  </ul>
  <p><strong>Industry screens</strong> (tobacco, alcohol, gambling, weapons/defense, interest-based financial products) use each company's official GICS sub-industry from the <a href="https://en.wikipedia.org/wiki/List_of_S%26P_500_companies" target="_blank" rel="noopener noreferrer">S&amp;P&nbsp;500 constituent list</a>, alongside its SEC industry code. The SEC code alone missed most of these industries. It files casino operators under "hotels" and most defense contractors under "aircraft," so until November 2026 companies like Las Vegas Sands and Northrop Grumman were not flagged.</p>
  <ul>
    <li><strong>Alcohol</strong> counts producers only (brewers, distillers, and winemakers), not companies with alcohol partnerships or distribution deals.</li>
    <li><strong>Weapons/defense</strong> flags a company if it appears on the <a href="https://www.sipri.org/databases/armsindustry" target="_blank" rel="noopener noreferrer">SIPRI Top 100 arms-producing companies</a> list (2024 edition), or if weapons is its primary business. This includes some companies whose arms sales are large in dollars but a small share of revenue, such as Eaton and GE Aerospace.</li>
    <li><strong>Interest-based financial products</strong> covers lenders and brokers: banks, consumer-finance companies, and investment banks and brokerages. Insurers, payment networks, and asset managers are not flagged.</li>
    <li><strong>Adult entertainment</strong> is screened the same way, though no S&amp;P&nbsp;500 company is currently in that business.</li>
  </ul>
  <p><strong>Political donation transparency</strong> is currently not scored (see Limitations below).</p>
  <p><strong>Headquarters country</strong> is where a company is actually run from. The constituent list is the default. For companies it places outside the US, the company's own annual report decides. Medtronic, for example, is legally based in Ireland but its own report says its main operational offices are in Minneapolis, so it counts as US. Accenture and Chubb are run from Dublin and Zurich, so they don't.</p>
  <p><strong>Company identity</strong> (founder-led, family-owned, women-led) is drawn from <a href="https://www.wikipedia.org/" target="_blank" rel="noopener noreferrer">Wikipedia</a> and SEC filings, matched by company name rather than inferred.</p>
  <p><strong>Sectors</strong> are the official GICS (Global Industry Classification Standard) sectors from the <a href="https://en.wikipedia.org/wiki/List_of_S%26P_500_companies" target="_blank" rel="noopener noreferrer">S&amp;P&nbsp;500 constituent list</a>. They decide the 5-per-sector diversification limit, so they matter: an older pipeline had filed about a quarter of companies under the wrong sector (for example, real-estate trusts under Financials). All 135 of those were corrected in November 2026.</p>

  <h3>4. How a Field Becomes a Score</h3>
  <p>Every judgment-based field (environmental, social/labor, governance, political -- everything except the objective sin-stock booleans and identity fields) is stored as an object carrying its own <strong>value</strong>, <strong>source</strong>, <strong>confidence rating</strong> (High/Medium/Low/None), and last-updated date -- not a single number. Two rules follow directly from that:</p>
  <ul>
    <li><strong>No verifiable data found</strong> (confidence "None") always scores a neutral 0, for every company, on every question -- it never counts as a strike against a company, and a client's priority on an unanswerable question is excluded from that client's weighting entirely rather than silently diluting their real, answerable priorities.</li>
    <li>A well-documented, <strong>High</strong>-confidence finding counts more than a <strong>Low</strong>-confidence or unverified one of the same nominal severity (confidence weights: High 1.0, Medium 0.7, Low 0.4, None 0).</li>
  </ul>
  <p>Each scored question is one of three types: <strong>exclusionary</strong> (rate how much you want to avoid a trait -- can only hurt a company's score, never help it), <strong>preference</strong> (rate how much you want to seek out a trait -- mostly helps; the one exception is data privacy, where a disclosed cybersecurity breach counts against a company), or <strong>trade-off</strong> (a preference between two genuine opposites, like stability vs. growth, where either end can score positively).</p>

  <h3>5. The Scoring Formula</h3>
  <p>Each company gets two separate sub-scores, then the two are blended.</p>
  <p><strong>Values score.</strong> A weighted average over the values questions (environmental, social, governance, ethical, identity):</p>
  <p><code>contribution = importance &times; companyAlignment</code><br><code>valuesScore = 50 + 50 &times; (&Sigma;contribution &divide; &Sigma;importance)</code></p>
  <p>50 is neutral; alignment runs from &minus;1 (strong conflict) to +1 (strong match). A client's 1-5 rating becomes an importance weight by raising it to the <strong>4th power</strong>, so a 5 counts about 8&times; as much as a 3 and about 2.4&times; as much as a 4. This is steeper than an earlier version, which squared the rating. Simulation showed that the roughly 20 questions most people leave at the neutral default of 3 were still drowning out the 3 to 6 questions they actually cared about. That let a handful of all-round "inoffensive" companies win almost every portfolio. Questions where a company has no verifiable data are left out of that company's average entirely.</p>
  <p><strong>Financial score.</strong> The same kind of average over financial quality and the risk and portfolio questions (Sections 6 and 7).</p>
  <p><strong>The blend.</strong> Values carry <strong>60-70%</strong> of the ranking and financials 30-40%. The exact split slides with the answer to "willingness to accept lower returns for values alignment": a 1 gives 60/40, a 5 gives 70/30. The split is applied to <em>influence</em>, not raw points. Values sub-scores naturally sit in a narrow band while financial scores spread much wider, so a raw 65/35 average would let financials decide most rankings. Each sub-score is therefore converted to a standard score (how far above or below average it is among that client's eligible companies) before blending. One further guard: a company's financial standard score is capped at &plusmn;0.75. A financially exceptional company can't outrank much better values matches on financials alone. Without the cap, one company with outstanding fundamentals appeared in roughly 80-90% of simulated portfolios, whatever the client's values.</p>

  <h3>6. Financial Quality</h3>
  <p>Financial quality is built from 9 normalized sub-metrics: P/E, PEG, revenue growth, profit margin, ROE, free-cash-flow margin, analyst consensus, analyst price-target upside, and a time-horizon-selected return. It is the core of the financial sub-score described in Section&nbsp;5, where it carries a fixed weight alongside the risk and portfolio questions in Section&nbsp;7. How much the financial sub-score counts overall is set by the values/financial blend. The time-horizon-selected return is itself weighted differently depending on the client's derived risk profile: a Growth-oriented client is rewarded for return <em>and</em> volatility tolerance, a Conservative client is rewarded more for large-cap stability and dividend yield, and a Balanced client is rewarded for risk-adjusted return (return relative to beta).</p>

  <h3>7. Risk &amp; Portfolio Preferences</h3>
  <p>Three additional trade-off questions -- preference for stability over growth, a soft preference for larger "blue-chip" companies, and a preference for dividend-paying income stocks -- each contribute their own term to the financial sub-score. A hard version of the blue-chip preference (rating it 5/5) instead pre-filters the entire candidate pool down to mega-cap companies only, rather than just nudging the score. These use a different importance mapping than every other question (importance = rating &minus; 1) specifically so that a rating of 1 ("not important to me") produces literally zero effect in either direction, rather than a small, easy-to-miss penalty falling out of how a weighted average happens to divide.</p>

  <h3>8. Correcting for Structural Bias</h3>
  <p>A blended score across 25+ weighted criteria has a real failure mode: a few companies can end up recommended to almost everyone, regardless of what each client says matters to them. That happens when a company is in no commonly-screened industry, has thin data, or has unusually strong financials, not because it fits a given person's values. TrueNorth tests for this by simulating thousands of client surveys against the full company universe. It uses two kinds of survey: fully random answers, and "realistic" ones in which a person rates 3 to 6 values questions as 4-5, sets a few to 1-2, and leaves the rest at 3.</p>
  <p>The November 2026 revision (minimum-data rule, GICS sectors, 4th-power importance, influence-balanced blend, financial cap) was measured this way before going live. Across 2,000 realistic surveys, the most-picked company fell from 73% of portfolios to 46%. The number of companies in more than 30% of portfolios fell from 16 to 10, and the number of different companies that ever got recommended rose from 177 to 267. Holdings also matched people's 4-5 rated priorities about 11% more closely, and the share of top priorities with no data behind them fell from 20% to 15%. Across 2,000 fully random surveys, the most-picked company fell from 64% to 39%.</p>
  <p>A small ranking discount for companies with very few real negative findings still applies, so a company can't win simply because nothing bad is on record. It was reduced in this revision, because the minimum-data rule now handles most of what it used to.</p>

  <h3>9. Reserved Theme Slots</h3>
  <p>A blended-average score structurally can't let one or two questions dominate a ranking without breaking every other client's results -- simulation confirmed that even maximizing every clean-energy-related answer only moved the closest pure-play clean-energy company in this dataset to roughly the 66th-ranked company of 502. Rather than distort the scoring formula for every client, a client who rates "prioritizing renewable/clean tech" 4-5 out of 5 gets 1-2 of their 15 portfolio slots reserved for a small, manually-verified list of genuine clean-energy companies (currently one ticker) -- a narrow, explicit guarantee instead of a blended-average hope. This list is hand-checked against the fossil-fuel screen in Section&nbsp;3 and against each company's actual primary business, not generated automatically.</p>

  <h3>10. Building the Portfolio</h3>
  <p>Companies are ranked by match tier (Strong Match, then Partial Match), then score, then a tie-break counting how many distinct concern signals (fossil-fuel involvement, pollution penalties, labor disputes, fraud/scandal history, voting-structure concerns, or operations in countries of concern) are present at all, regardless of the client's own answers. Up to 15 companies are selected, with at most 5 from any one sector, filling from the highest-ranked qualifying candidates first. A company clears the "Strong Match" tier only if none of the client's own high-priority (4-5 rated) questions land on a strong conflict for that company; otherwise it's labeled "Partial Match" with the specific conflicting preference(s) named. If too few companies clear the minimum values-match floor to fill a full portfolio, remaining slots are filled from the next-best companies below that floor, each explicitly labeled as not meeting it -- a portfolio is never silently padded with unlabeled weak matches. All holdings in a finished portfolio are allocated equally.</p>

  <h3>11. Financial Caution Flags</h3>
  <p>Independent of values fit, a company can carry a visible caution flag for real financial red flags -- a Sell/Strong Sell analyst consensus, unprofitability paired with weak analyst confidence, negative returns across every available time horizon, or a severe single-year decline. A caution flag caps that company's tier at Partial Match and applies a flat ranking penalty, regardless of how well it otherwise matches the client's values -- so a values-aligned but financially troubled company is never presented without that context.</p>

  <h3>12. Known Limitations</h3>
  <ul>
    <li><strong>Coverage is real but not complete.</strong> Some fields have no comprehensive public data source at S&amp;P&nbsp;500 scale for every company and will always show as unverified (confidence "None") rather than guessed at.</li>
    <li><strong>NLRB case data is sparse in practice</strong> -- the case-search tool is inconsistently reachable from this pipeline's environment for most companies, so this field is neutral for the large majority of the universe and only real where a search actually succeeded.</li>
    <li><strong>Worker safety is currently not scored.</strong> The collected OSHA data showed exactly one matched record for every company that had any, including employers with thousands of inspected sites, so it could not tell companies apart and had been giving all of them the same small bonus. Until real violation and penalty data replaces it, this question is treated as having no data, and a rating on it does not affect results.</li>
    <li><strong>Political donation transparency is currently not scored.</strong> The only data available was Federal Election Commission records of each company's political action committee (PAC), and every company with a PAC was labeled "Disclosed." That measured whether a company donates through a PAC, not how openly it discloses political spending, so rating this question highly steered people toward companies that donate. It is treated as having no data until a real disclosure rating replaces it.</li>
    <li><strong>Data privacy has a short history.</strong> It relies on the SEC's cybersecurity-incident disclosure rule, which only took effect in December 2023, so it reflects recent reported breaches rather than a company's overall privacy practices.</li>
    <li><strong>The curated clean-energy list is short and manually maintained</strong> (currently one ticker) because no per-company field in this dataset can reliably distinguish a genuine clean-energy business from one that merely mentions renewable energy in a filing. It will not update itself as S&amp;P&nbsp;500 membership changes.</li>
    <li><strong>A "religious/faith-based investment compliance" question was removed entirely</strong> after a data-quality audit found 0% real coverage across the dataset -- no comprehensive public source exists for it at this scale, and a hardcoded-neutral answer for every company would have been actively misleading rather than genuinely uninformative.</li>
    <li><strong>The 60-70% values blend and the financial cap are judgment calls</strong>, tuned by simulation to match each person's stated priorities as closely as possible without a few companies dominating. They are not derived from a published standard.</li>
    <li><strong>Market data is live; fundamentals and values/ESG data are periodic.</strong> Price-derived figures update from a live feed. Company fundamentals and values/ESG data are refreshed on an ongoing but not continuous basis, sourced from periodic filings (10-K, DEF&nbsp;14A, 8-K) and public records rather than a real-time feed.</li>
    <li><strong>The historical simulation shown with results is hypothetical.</strong> It applies today's recommended portfolio to last year's actual price history -- it does not reflect a real investment, future performance, fees, or taxes, and this exact portfolio did not exist a year ago.</li>
  </ul>

  <h3>13. Not Investment Advice</h3>
  <p>TrueNorth is an educational, illustrative tool built to make values-based investing screening transparent and checkable -- not licensed financial advice. Please consult a registered financial advisor before making any actual investment decisions.</p>
`;

function handleMethodologyModalKeydown(evt) {
  if (evt.key === 'Escape') closeMethodologyModal();
  trapModalTabFocus(evt, '#methodology-modal-overlay .modal-card');
}

// Same document.body-append modal pattern as FAQ/Privacy Policy above.
function openMethodologyModal() {
  if (document.getElementById('methodology-modal-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'methodology-modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="methodology-modal-title">
      <div class="modal-header">
        <h2 id="methodology-modal-title">Methodology</h2>
        <button type="button" id="methodology-modal-close-btn" class="modal-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body" tabindex="0">${METHODOLOGY_HTML}</div>
    </div>
  `;
  document.body.appendChild(overlay);
  focusModal('#methodology-modal-overlay .modal-card');
  document.getElementById('methodology-modal-close-btn').addEventListener('click', closeMethodologyModal);
  overlay.addEventListener('click', (evt) => {
    if (evt.target === overlay) closeMethodologyModal();
  });
  document.addEventListener('keydown', handleMethodologyModalKeydown);
}

function closeMethodologyModal() {
  const overlay = document.getElementById('methodology-modal-overlay');
  if (overlay) overlay.remove();
  document.removeEventListener('keydown', handleMethodologyModalKeydown);
}

function initMethodologyLink() {
  const link = document.getElementById('methodology-link');
  if (!link) return;
  link.addEventListener('click', openMethodologyModal);
}

// Same document.body-append pattern as the modals above -- survives any
// render()/renderInPlace() call, since those wipe #app's innerHTML but
// never touch document.body directly. Only fires for genuinely uncaught
// errors: every Firestore/network call in this app already has its own
// try/catch and inline error message (see describeFirestoreError calls
// throughout), so this is specifically the safety net for the case those
// don't cover -- an unexpected crash a stranger hits that was never seen
// in testing.
function showGlobalErrorBanner() {
  if (document.getElementById('global-error-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'global-error-banner';
  banner.className = 'global-error-banner';
  banner.setAttribute('role', 'alert');
  banner.innerHTML = `
    <p>Something went wrong. Try refreshing the page, or use "Edit My Answers" to start over.</p>
    <button type="button" id="global-error-banner-dismiss-btn" aria-label="Dismiss">&times;</button>
  `;
  document.body.appendChild(banner);
  document.getElementById('global-error-banner-dismiss-btn').addEventListener('click', () => banner.remove());
}

function initGlobalErrorHandler() {
  window.addEventListener('error', (evt) => {
    console.error('Uncaught error:', evt.error || evt.message);
    showGlobalErrorBanner();
  });
  window.addEventListener('unhandledrejection', (evt) => {
    console.error('Unhandled promise rejection:', evt.reason);
    showGlobalErrorBanner();
  });
}

// Same document.body-append pattern, but styled as informational
// (--warn, not --danger) rather than an error -- being offline isn't a
// bug, and this clears itself the moment the browser reports 'online'
// again rather than needing to be dismissed.
function showOfflineBanner() {
  if (document.getElementById('offline-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'offline-banner';
  banner.className = 'offline-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `<p>You're offline. Some features won't work until you're back online.</p>`;
  document.body.appendChild(banner);
}

function hideOfflineBanner() {
  const banner = document.getElementById('offline-banner');
  if (banner) banner.remove();
}

// Same document.body-append pattern as the banners above -- shown/hidden by
// js/auth.js's onAuthStateChanged for as long as a signed-in client's email
// stays unverified. Informational rather than blocking: nothing in this app
// requires a verified email to work, this is just a nudge so a client can
// actually recover their account (password reset, or just proving the
// address was typed correctly) if they ever need to.
function showVerifyEmailBanner(email) {
  let banner = document.getElementById('verify-email-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'verify-email-banner';
    banner.className = 'verify-email-banner';
    banner.setAttribute('role', 'status');
    document.body.appendChild(banner);
  }
  banner.innerHTML = `
    <p>Verify your email so you can recover your account if you ever forget your password. We sent a link to <strong>${escapeHtml(email)}</strong>.</p>
    <div class="verify-email-banner-actions">
      <button type="button" id="verify-email-resend-btn">Resend Email</button>
      <button type="button" id="verify-email-dismiss-btn" aria-label="Dismiss">&times;</button>
    </div>
  `;
  document.getElementById('verify-email-dismiss-btn').addEventListener('click', () => banner.remove());
  document.getElementById('verify-email-resend-btn').addEventListener('click', async (evt) => {
    const btn = evt.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      await resendVerificationEmail(); // js/auth.js
      btn.textContent = 'Sent ✓';
    } catch (err) {
      btn.textContent = 'Resend Email';
      btn.disabled = false;
      console.warn('resendVerificationEmail failed:', err);
    }
  });
}

function hideVerifyEmailBanner() {
  const banner = document.getElementById('verify-email-banner');
  if (banner) banner.remove();
}

function initOnlineOfflineHandler() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) showOfflineBanner();
  window.addEventListener('offline', showOfflineBanner);
  window.addEventListener('online', hideOfflineBanner);
}

// One button, created once and toggled via a hidden attribute rather than
// added/removed -- present on every view (Results and Ticker Tester are
// the screens long enough for it to matter, but it's harmless everywhere
// else). Lives outside #app like the nav/banners above, so it survives
// every render()/renderInPlace() call untouched.
function initBackToTopButton() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'back-to-top-btn';
  btn.className = 'back-to-top-btn';
  btn.setAttribute('aria-label', 'Back to top');
  btn.hidden = true;
  btn.textContent = '↑';
  document.body.appendChild(btn);

  btn.addEventListener('click', () => {
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  });

  window.addEventListener(
    'scroll',
    () => {
      btn.hidden = window.scrollY < 400;
    },
    { passive: true }
  );
}

// --- Hamburger site nav (static markup outside #app, present on every view) --
//
// 2026-08-25: replaced the old header nav (a single "Ticker Tester" text
// link, plus "My Portfolios"/"My Watchlist" living inside the account
// widget -- see renderAccountWidget, auth.js) with one hamburger menu
// listing all four features. Per explicit requirement, every item is
// always visible regardless of login state -- only Ticker Tester itself
// needs no login; My Portfolios, My Watchlist, and Compare Two Companies
// each redirect a logged-out click to the login screen (see each item's
// handler below) using the same "stash intent, send to login, finish
// automatically once signed in" pattern already established for Save My
// Portfolio, Compare's own in-Ticker-Tester CTA, and My Watchlist's ☆
// button (see pendingSaveAnswers/pendingCompareRedirect/pendingWatchlistAdd
// in auth.js) -- pendingPortfoliosRedirect/pendingWatchlistViewRedirect
// (also auth.js) are the same pattern applied to these two new entry
// points specifically, kept as their own separate flags rather than
// folded into the existing ones since each names a distinct pending
// action, consistent with how every prior pending-flag here is scoped to
// one specific action rather than a shared generic one.
//
// The dropdown's open/closed state is plain DOM state (hidden attribute +
// aria-expanded), not part of `state` -- it has nothing to do with survey
// progress or which view is showing, and doesn't need to survive
// renderInPlace()'s innerHTML replacement of #app (this region lives
// outside #app entirely, same as the account widget and logo link).

function toggleHamburgerDropdown() {
  const dropdown = document.getElementById('hamburger-dropdown');
  const btn = document.getElementById('hamburger-btn');
  if (!dropdown || !btn) return;
  const willOpen = dropdown.hidden;
  dropdown.hidden = !willOpen;
  btn.setAttribute('aria-expanded', String(willOpen));
}

function closeHamburgerDropdown() {
  const dropdown = document.getElementById('hamburger-dropdown');
  const btn = document.getElementById('hamburger-btn');
  if (!dropdown || dropdown.hidden) return;
  dropdown.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

// Redirects a logged-out click on a gated menu item to the login screen,
// stashing `pendingFlagSetter` (called with true) so onAuthStateChanged
// (auth.js) can finish the navigation automatically once they sign in.
function redirectGatedNavItemToLogin(setPending, feature) {
  logAnalyticsEvent('login_wall_hit', { feature }); // js/firebase-config.js
  setPending();
  authViewState.mode = 'login';
  authViewState.error = null;
  authViewState.info = null;
  state.view = 'account';
  render();
}

// Shared navigation actions -- both the hamburger dropdown (mobile, below
// the .site-nav-bar breakpoint) and the desktop nav bar (see
// initDesktopNavBar below) call these same four functions rather than
// each keeping its own copy of the login-gating logic, so a click reaches
// the same destination with the same behavior either way.
function navigateToTickerTester() {
  closeHamburgerDropdown();
  openTickerTester(); // js/ticker-tester.js -- no login gate, open to everyone
}

function navigateToCompare() {
  closeHamburgerDropdown();
  if (typeof firebaseReady !== 'undefined' && firebaseReady && authState.user) {
    enterTickerCompare(); // js/ticker-tester.js
    return;
  }
  redirectGatedNavItemToLogin(() => {
    pendingCompareRedirect = true; // js/auth.js -- same flag Compare's own in-Ticker-Tester CTA already uses
  }, 'compare');
}

function navigateToPortfolios() {
  closeHamburgerDropdown();
  if (typeof firebaseReady !== 'undefined' && firebaseReady && authState.user) {
    openMyPortfoliosView(); // js/auth.js
    return;
  }
  redirectGatedNavItemToLogin(() => {
    pendingPortfoliosRedirect = true; // js/auth.js
  }, 'my_portfolios');
}

function navigateToWatchlist() {
  closeHamburgerDropdown();
  if (typeof firebaseReady !== 'undefined' && firebaseReady && authState.user) {
    openMyWatchlistView(); // js/auth.js
    return;
  }
  redirectGatedNavItemToLogin(() => {
    pendingWatchlistViewRedirect = true; // js/auth.js
  }, 'my_watchlist');
}

function navigateToSimulator() {
  closeHamburgerDropdown();
  if (typeof firebaseReady !== 'undefined' && firebaseReady && authState.user) {
    openSimulator(); // js/simulator.js
    return;
  }
  redirectGatedNavItemToLogin(() => {
    pendingSimulatorRedirect = true; // js/simulator.js
  }, 'simulator');
}

function navigateToLearn() {
  closeHamburgerDropdown();
  if (typeof firebaseReady !== 'undefined' && firebaseReady && authState.user) {
    openLearnHub(); // js/learn.js
    return;
  }
  redirectGatedNavItemToLogin(() => {
    pendingLearnRedirect = true; // js/learn.js
  }, 'learn');
}

function navigateToMyBadges() {
  closeHamburgerDropdown();
  if (typeof firebaseReady !== 'undefined' && firebaseReady && authState.user) {
    openMyBadgesView(); // js/badges.js
    return;
  }
  redirectGatedNavItemToLogin(() => {
    pendingMyBadgesRedirect = true; // js/badges.js
  }, 'my_badges');
}

// Rebuilt (not just re-wired) on init and every auth-state change -- see
// its two call sites -- since the one auth-dependent piece of its content
// (the signed-in client's email, shown as a non-interactive line at the
// top) needs to stay in sync; the menu items themselves don't change
// based on login state, only what happens when they're clicked.
function renderSiteNavMenu() {
  const dropdown = document.getElementById('hamburger-dropdown');
  if (!dropdown) return;

  dropdown.innerHTML = `
    ${authState.user ? `<div class="hamburger-user-email">${escapeHtml(authState.user.email)}</div>` : ''}
    <button type="button" id="nav-menu-tickertester" class="hamburger-item" role="menuitem">Ticker Tester</button>
    <button type="button" id="nav-menu-compare" class="hamburger-item" role="menuitem">Compare Two Companies</button>
    <button type="button" id="nav-menu-portfolios" class="hamburger-item" role="menuitem">My Portfolios</button>
    <button type="button" id="nav-menu-watchlist" class="hamburger-item" role="menuitem">My Watchlist</button>
    <button type="button" id="nav-menu-simulator" class="hamburger-item" role="menuitem">Simulator</button>
    <button type="button" id="nav-menu-learn" class="hamburger-item" role="menuitem">Learn</button>
    <button type="button" id="nav-menu-my-badges" class="hamburger-item" role="menuitem">My Badges</button>
  `;

  document.getElementById('nav-menu-tickertester').addEventListener('click', navigateToTickerTester);
  document.getElementById('nav-menu-compare').addEventListener('click', navigateToCompare);
  document.getElementById('nav-menu-portfolios').addEventListener('click', navigateToPortfolios);
  document.getElementById('nav-menu-watchlist').addEventListener('click', navigateToWatchlist);
  document.getElementById('nav-menu-simulator').addEventListener('click', navigateToSimulator);
  document.getElementById('nav-menu-learn').addEventListener('click', navigateToLearn);
  document.getElementById('nav-menu-my-badges').addEventListener('click', navigateToMyBadges);
}

function initSiteNavMenu() {
  const btn = document.getElementById('hamburger-btn');
  if (!btn) return;
  btn.addEventListener('click', (evt) => {
    evt.stopPropagation();
    toggleHamburgerDropdown();
  });
  // Outside-click closes the dropdown -- important on mobile, where
  // there's no natural "click elsewhere" affordance otherwise.
  document.addEventListener('click', (evt) => {
    const dropdown = document.getElementById('hamburger-dropdown');
    if (!dropdown || dropdown.hidden) return;
    if (dropdown.contains(evt.target) || btn.contains(evt.target)) return;
    closeHamburgerDropdown();
  });
  // Escape closes it too -- a keyboard-only user had no way to dismiss the
  // open dropdown short of tabbing all the way through it. Returns focus
  // to the hamburger button itself, same as a real disclosure widget.
  document.addEventListener('keydown', (evt) => {
    if (evt.key !== 'Escape') return;
    const dropdown = document.getElementById('hamburger-dropdown');
    if (!dropdown || dropdown.hidden) return;
    closeHamburgerDropdown();
    btn.focus();
  });
  renderSiteNavMenu();
}

// The desktop nav bar (#site-nav-bar, index.html) -- static markup, wired
// once, unlike the hamburger dropdown above. It has no auth-dependent
// content to rebuild (the signed-in email lives in the dropdown only, not
// here), and CSS hides this whole element below the same breakpoint that
// hides .site-nav-menu, so exactly one of the two is ever reachable.
function initDesktopNavBar() {
  const bar = document.getElementById('site-nav-bar');
  if (!bar) return;
  document.getElementById('nav-bar-tickertester').addEventListener('click', navigateToTickerTester);
  document.getElementById('nav-bar-compare').addEventListener('click', navigateToCompare);
  document.getElementById('nav-bar-portfolios').addEventListener('click', navigateToPortfolios);
  document.getElementById('nav-bar-watchlist').addEventListener('click', navigateToWatchlist);
  document.getElementById('nav-bar-simulator').addEventListener('click', navigateToSimulator);
  document.getElementById('nav-bar-learn').addEventListener('click', navigateToLearn);
  document.getElementById('nav-bar-my-badges').addEventListener('click', navigateToMyBadges);
}

// Lets a keyboard user rate a question without leaving the keyboard: with a
// scale button focused (Tab already lands here in the normal flow), digits
// 1-5 jump straight to that value's button and click it, reusing the exact
// same click handler already wired in renderSurvey() (state update, DOM
// update, "touched" styling) rather than duplicating that logic here.
// Gated on state.view so a 1-5 press elsewhere on the site (e.g. typing in
// the home-country input) is never intercepted.
function initSurveyKeyboardShortcuts() {
  document.addEventListener('keydown', (evt) => {
    if (state.view !== 'survey') return;
    if (!/^[1-5]$/.test(evt.key)) return;
    const active = document.activeElement;
    if (!active || !active.classList.contains('scale-btn')) return;
    const target = document.querySelector(`.scale-btn[data-question="${active.dataset.question}"][data-value="${evt.key}"]`);
    if (!target) return;
    evt.preventDefault();
    target.click();
    target.focus();
  });
}

async function init() {
  initGlobalErrorHandler();
  initOnlineOfflineHandler();
  initBackToTopButton();
  initLogoHomeLink();
  initSiteDisclaimerToggle();
  initPrivacyPolicyLink();
  initFaqLink();
  initMethodologyLink();
  initSiteNavMenu();
  initDesktopNavBar();
  initSurveyKeyboardShortcuts();

  // A ?shared=<id> link (see createSharedResult/renderShareResultsControl)
  // lands here before the usual intro screen -- doesn't need state.dataset
  // at all, since everything to render is already baked into the snapshot
  // doc itself, so it's checked first rather than waiting on the load below.
  const sharedId = new URLSearchParams(location.search).get('shared');
  if (sharedId) {
    openSharedResultView(sharedId); // js/auth.js -- handles its own render()
  } else {
    render();
  }

  await loadDatasetIntoState();
  if (state.view === 'intro') render();
}

// Shared by the initial load (init, above) and the intro screen's "Try
// Again" button below -- a failed fetch (flaky mobile connection, a blip
// on GitHub Pages) previously left the visitor stuck on a permanently
// disabled, permanently-spinning button with no way to recover short of
// a manual page refresh.
async function loadDatasetIntoState() {
  state.datasetError = null;
  try {
    state.dataset = await loadDataset();
  } catch (err) {
    state.datasetError = err.message;
  }
}

init();
