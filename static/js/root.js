// Root language picker: go straight to a language the visitor chose before;
// otherwise highlight the one that matches the browser. Without JS the page is plain links.
(function () {
  "use strict";
  var supported = ["kk", "ru", "en"];
  var saved = null;
  try { saved = localStorage.getItem("lang"); } catch (e) { /* storage blocked */ }
  if (saved && supported.indexOf(saved) !== -1) {
    window.location.replace("/" + saved + "/");
    return;
  }
  var prefs = navigator.languages || [navigator.language || ""];
  var guess = null;
  for (var i = 0; i < prefs.length && !guess; i++) {
    var code = String(prefs[i]).slice(0, 2).toLowerCase();
    if (supported.indexOf(code) !== -1) guess = code;
  }
  if (!guess) return;
  document.addEventListener("DOMContentLoaded", function () {
    var link = document.querySelector('a[data-lang="' + guess + '"]');
    if (link) link.classList.add("suggested");
  });
})();
