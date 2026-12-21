// Shared lean-mass and protein model for the calculators and the homepage tool.
// External file (site CSP is script-src 'self'). One place for the numbers, so the
// two tools cannot disagree about the same "no plan" scenario again (they used 40%
// and 30%).
//
// Sources, each cited on the calculator pages:
//   HIGH_END 0.40, LOW_END 0.15: the band spanned by the flagship DXA substudies
//     (SURMOUNT-1 about 26%, STEP 1 near 40%) and the low end Neeland 2024 reports
//     (about 15% or less). Neeland 2024 also reports 40 to 60% in some studies;
//     the model does not go above 0.40.
//   BASE_SEMA 0.33, BASE_TIRZ 0.26: central shares; tirzepatide from the SURMOUNT-1
//     DXA substudy (via Neeland 2024).
//   OFFSET 0.935: resistance training offset about 93.5% of diet-induced lean-mass
//     loss in older adults with obesity on caloric restriction, NOT in GLP-1 users
//     (Sardeli 2018). Applying it to the GLP-1 baseline is an extrapolation, so the
//     "with countermeasures" scenario is shown as a range: the extrapolated floor
//     (baseline x 6.5%, about 2%) up to LOW_END, the lowest share seen in GLP-1 trials.
(function () {
  var HIGH_END = 0.40, LOW_END = 0.15, OFFSET = 0.935;
  var BASE = { sema: 0.33, other: 0.33, tirz: 0.26 };
  function base(med) { return BASE[med] || BASE.sema; }
  // Protein (owner decision 2026-12-05): the target is 1.2 to 1.6 g/kg a day (the
  // 2025-2030 Dietary Guidelines and the four-society GLP-1 advisory, Mozaffarian
  // 2025); 1.6 to 2.2 g/kg is shown only as the range used in lean-mass studies
  // (Morton 2018). The protein calculator and the homepage tool both call
  // protein() below, so they cannot give different numbers for the same weight.
  var PROTEIN = { LOW: 1.2, HIGH: 1.6, STUDY_LOW: 1.6, STUDY_HIGH: 2.2, LB: 0.453592, MEALS: 4 };
  function protein(kg, meals) {
    var m = meals || PROTEIN.MEALS;
    var low = Math.round(kg * PROTEIN.LOW), high = Math.round(kg * PROTEIN.HIGH);
    return {
      low: low, high: high,
      mealLow: Math.round(low / m), mealHigh: Math.round(high / m),
      studyLow: Math.round(kg * PROTEIN.STUDY_LOW), studyHigh: Math.round(kg * PROTEIN.STUDY_HIGH)
    };
  }
  window.MOG_MODEL = {
    HIGH_END: HIGH_END, LOW_END: LOW_END, OFFSET: OFFSET,
    PROTEIN: PROTEIN, protein: protein,
    // No countermeasures: the high end of the published range, scaled by the
    // medication's measured baseline relative to semaglutide's.
    noPlan: function (med) { return HIGH_END * (base(med) / BASE.sema); },
    // Best case with countermeasures, as [floor, ceiling].
    plan: function (med) { return [base(med) * (1 - OFFSET), LOW_END]; }
  };
})();
