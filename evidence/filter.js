(function () {
  var list = document.getElementById('ev-list');
  if (!list) return;
  var cards = Array.prototype.slice.call(list.querySelectorAll('.ev-card'));
  var filters = Array.prototype.slice.call(document.querySelectorAll('.ev-filter'));
  var search = document.getElementById('ev-search');
  var count = document.getElementById('ev-count');
  var empty = document.getElementById('ev-empty');
  var total = cards.length;
  var activeCat = 'all';

  function catLabel(cat) {
    var btn = filters.filter(function (b) { return b.getAttribute('data-cat') === cat; })[0];
    return btn ? btn.textContent.trim() : cat;
  }

  function apply() {
    var q = (search.value || '').trim().toLowerCase();
    var shown = 0;
    cards.forEach(function (card) {
      var cats = (card.getAttribute('data-cat') || '').split(/\s+/);
      var catMatch = activeCat === 'all' || cats.indexOf(activeCat) !== -1;
      var textMatch = q === '' || card.textContent.toLowerCase().indexOf(q) !== -1;
      var visible = catMatch && textMatch;
      card.style.display = visible ? '' : 'none';
      if (visible) shown++;
    });
    empty.style.display = shown === 0 ? 'block' : 'none';

    var msg;
    if (shown === 0) {
      msg = 'No studies match.';
    } else if (activeCat === 'all' && q === '') {
      msg = 'Showing all ' + total + ' studies.';
    } else {
      msg = 'Showing ' + shown + ' of ' + total + ' studies';
      if (activeCat !== 'all') msg += ' in ' + catLabel(activeCat);
      if (q !== '') msg += ' matching "' + q + '"';
      msg += '.';
    }
    count.textContent = msg;
  }

  filters.forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeCat = btn.getAttribute('data-cat');
      filters.forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
      apply();
    });
  });

  search.addEventListener('input', apply);
  apply();
})();
