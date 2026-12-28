(function () {
  "use strict";

  // ---- Link definitions (reused across results) ----
  var L = {
    proteinCalc:    { href: "/protein-calculator/",    label: "Set your numbers with the protein calculator" },
    offRampCalc:    { href: "/off-ramp-calculator/",   label: "Estimate your regain risk with the off-ramp calculator" },
    proteinPlay:    { href: "/guides/protein-playbook/", label: "The Protein Playbook (free guide)" },
    offRampGuide:   { href: "/guides/off-ramp/",        label: "The GLP-1 Off-Ramp (free guide)" },
    noGym:          { href: "/guides/no-gym-plan/",     label: "The No-Gym Plan (free guide)" },
    weightLossCalc: { href: "/weight-loss-calculator/", label: "See the average loss in each drug's trial, applied to your weight" },
    mealPlan:       { href: "/learn/glp1-high-protein-meal-plan/", label: "A high-protein sample day, with grams" },
    learnProtein:   { href: "/learn/protein-on-glp1/",  label: "How much protein you need on a GLP-1" },
    learnExercise:  { href: "/learn/best-exercises-preserve-muscle-glp1/", label: "The best exercises to preserve muscle" },
    learnStopped:   { href: "/learn/muscle-after-stopping-ozempic/", label: "Muscle after stopping Ozempic" },
    learnSema:      { href: "/learn/ozempic-muscle-loss/", label: "Does Ozempic cause muscle loss?" },
    learnTirz:      { href: "/learn/ozempic-vs-mounjaro-vs-zepbound-muscle/", label: "Ozempic vs Mounjaro vs Zepbound and muscle" },
    learnStats:     { href: "/learn/glp1-muscle-loss-statistics/", label: "GLP-1 muscle-loss statistics" },
    proteinFood:    { href: "/protein-food-calculator/", label: "Build a day that hits the target with the protein food calculator" },
    lbmCalc:        { href: "/learn/dexa-inbody-scan-glp1/", label: "What a body scan can and cannot tell you" },
    startList:      { href: "/learn/starting-glp1-checklist/", label: "The first-month muscle checklist" },
    strength:       { href: "/muscle-strength-check/", label: "Check your grip and chair-stand strength against the cut-offs" },
    tracker:        { href: "/guides/tracker/", label: "Track strength week by week with the Muscle-on-GLP-1 Tracker" }
  };

  // Medication-specific bits for the three "on a GLP-1" answers.
  var MED = {
    sema:  { name: "semaglutide", learn: L.learnSema  },
    tirz:  { name: "tirzepatide", learn: L.learnTirz  },
    other: { name: "your GLP-1",  learn: L.learnStats }
  };

  // Shared citation phrases (plain prose, no em-dashes).
  var C = {
    protein:   "Aim for 1.2 to 1.6 grams of protein per kilogram of body weight per day, the range a four-society GLP-1 nutrition advisory uses (Mozaffarian et al., 2025)",
    training:  "resistance training offsets roughly 93.5 percent of the lean mass that dieting alone would cost (Sardeli et al., Nutrients, 2018)",
    share:     "reviews put lean mass at anywhere from about 15 percent to 40 to 60 percent of the weight lost on a GLP-1 (Neeland et al., Diabetes, Obesity & Metabolism, 2024)",
    regain:    "about two-thirds of lost weight was regained within a year of stopping semaglutide (STEP 1 trial extension, Diabetes, Obesity & Metabolism, 2022)"
  };

  // ---- Result builder ----
  // For the three medication answers, tailoring is driven by the stage (q2).
  function buildOnMed(medKey, stage) {
    var med = MED[medKey];
    switch (stage) {
      case "starting":
        return {
          h: "Set your protein target and start resistance training now.",
          p: "The muscle you protect early is muscle you keep. " + C.protein + ", and " + C.training + ". Run your number and build the two-meal habit before appetite drops further on " + med.name + ".",
          links: [L.startList, L.proteinCalc, L.proteinFood, L.proteinPlay]
        };
      case "losing_fast":
        return {
          h: "Lock in your protein target and lift, before the muscle goes with the fat.",
          p: "Fast loss is where lean mass is most at risk: " + C.share + ". Hitting the protein target with resistance training keeps most of that muscle, since " + C.training + ". Use the calculator to set the number, then eat to it.",
          links: [L.proteinCalc, L.lbmCalc, L.proteinPlay, med.learn]
        };
      case "plateau":
        return {
          h: "Hold your protein and progress your training while the scale is steady.",
          p: "A plateau is a good window to improve the composition of what you have kept. " + C.protein + ", and adding resistance training matters because " + C.training + ". You do not need a gym to do this well.",
          links: [L.noGym, L.learnExercise, L.tracker, L.proteinCalc]
        };
      case "stopping_soon":
        return {
          h: "Build your maintenance reserve now, before the stop date.",
          p: "The muscle you hold onto now is your insurance for after the medication, because " + C.regain + ". Muscle preserved during the loss phase is what carries the maintenance phase, so plan training and protein before the stop date you agree with your prescriber.",
          links: [L.offRampCalc, L.offRampGuide, L.strength, L.learnStopped]
        };
      case "stopped":
        return {
          h: "Defend against regain: keep protein high and keep training.",
          p: "Stopping is the highest-risk phase for regain, since " + C.regain + ". Holding the protein target and continuing resistance training defends the muscle that keeps the weight off, and " + C.training + ".",
          links: [L.offRampCalc, L.offRampGuide, L.learnStopped]
        };
    }
  }

  // "Not on one yet" is educational regardless of stage.
  function buildNotYet() {
    return {
      h: "Start with the evidence before you start the medication.",
      p: "Going in informed is the advantage. A substantial share of GLP-1 weight loss is lean mass, since " + C.share + ", which is why a protein target and resistance training matter from day one. Learn what the research actually shows, then decide with your clinician.",
      links: [L.weightLossCalc, L.lbmCalc, L.learnSema, L.proteinCalc]
    };
  }

  function computeResult(q1, q2) {
    if (q1 === "notyet") return buildNotYet();
    return buildOnMed(q1, q2);
  }

  // ---- State machine ----
  var STEPS = ["q1", "q2", "result"];
  var idx = 0;
  var answers = { q1: null, q2: null };

  var panels = {
    q1: document.getElementById("panel-q1"),
    q2: document.getElementById("panel-q2"),
    result: document.getElementById("panel-result")
  };
  var stepLabel = document.getElementById("fypStep");
  var fill = document.getElementById("fypFill");
  var resultHeading = document.getElementById("result-heading");
  var resultBody = document.getElementById("result-body");
  var resultLinks = document.getElementById("result-links");

  function focusHeading(id) {
    var el = document.getElementById(id);
    if (el) { el.focus(); }
  }

  function renderResult() {
    var r = computeResult(answers.q1, answers.q2);
    resultHeading.textContent = r.h;
    resultBody.textContent = r.p;
    resultLinks.innerHTML = "";
    r.links.forEach(function (link) {
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.href = link.href;
      var span = document.createElement("span");
      span.textContent = link.label;
      var arr = document.createElement("span");
      arr.className = "arr";
      arr.setAttribute("aria-hidden", "true");
      arr.textContent = "→";
      a.appendChild(span);
      a.appendChild(arr);
      li.appendChild(a);
      resultLinks.appendChild(li);
    });
  }

  function render() {
    var step = STEPS[idx];
    panels.q1.hidden = step !== "q1";
    panels.q2.hidden = step !== "q2";
    panels.result.hidden = step !== "result";

    if (step === "q1") {
      stepLabel.textContent = "Question 1 of 2";
      fill.style.transform = "scaleX(0.5)";
      focusHeading("q1-heading");
    } else if (step === "q2") {
      stepLabel.textContent = "Question 2 of 2";
      fill.style.transform = "scaleX(1)";
      focusHeading("q2-heading");
    } else {
      stepLabel.textContent = "Your plan";
      fill.style.transform = "scaleX(1)";
      renderResult();
      focusHeading("result-heading");
    }
  }

  function advance() {
    // If Q1 is "not on one yet", the stage question is still asked so the
    // flow stays consistent, but every stage resolves to the educational result.
    if (idx < STEPS.length - 1) { idx += 1; render(); }
  }

  function back() {
    if (idx > 0) { idx -= 1; render(); }
  }

  // Option buttons
  var optionButtons = document.querySelectorAll(".fyp-option");
  for (var i = 0; i < optionButtons.length; i += 1) {
    optionButtons[i].addEventListener("click", function () {
      var q = this.getAttribute("data-q");
      answers[q] = this.getAttribute("data-value");
      advance();
    });
  }

  // Back buttons
  var backButtons = document.querySelectorAll("[data-back]");
  for (var b = 0; b < backButtons.length; b += 1) {
    backButtons[b].addEventListener("click", back);
  }

  // Restart
  var restart = document.querySelector("[data-restart]");
  if (restart) {
    restart.addEventListener("click", function () {
      idx = 0;
      answers.q1 = null;
      answers.q2 = null;
      render();
    });
  }

  // Initial paint without stealing focus on first load.
  panels.q2.hidden = true;
  panels.result.hidden = true;
  stepLabel.textContent = "Question 1 of 2";
  fill.style.transform = "scaleX(0.5)";
})();
