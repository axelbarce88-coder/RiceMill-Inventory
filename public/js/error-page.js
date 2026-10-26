(function () {
  var back = document.querySelector('[data-history-back]');
  if (back && window.history.length > 1) {
    back.addEventListener('click', function (e) { e.preventDefault(); window.history.back(); });
  }
})();
