// Shared protein model for the calculators and the homepage tool.
// External file (site CSP is script-src 'self'). One place for the numbers, so two
// tools cannot give different answers for the same weight.
//
// The lean-mass projection that used to live here was removed on 2026-12-28. It put
// lean loss at 40% without a plan and 2 to 15% with one; the lower figure came from
// older adults who were not on a GLP-1, and the 2026 tirzepatide trial (Green 2026)
// measured about 21% and 16%. No trial supports a personal forecast. Do not add it back.
(function () {
  // Protein (owner decision 2026-12-05): 1.2 to 1.6 g/kg a day (the 2025-2030 Dietary
  // Guidelines and the four-society GLP-1 advisory, Mozaffarian 2025).
  var PROTEIN = { LOW: 1.2, HIGH: 1.6, LB: 0.453592, MEALS: 4 };
  function protein(kg, meals) {
    var m = meals || PROTEIN.MEALS;
    var low = Math.round(kg * PROTEIN.LOW), high = Math.round(kg * PROTEIN.HIGH);
    return { low: low, high: high, mealLow: Math.round(low / m), mealHigh: Math.round(high / m) };
  }
  window.MOG_MODEL = { PROTEIN: PROTEIN, protein: protein };
})();
