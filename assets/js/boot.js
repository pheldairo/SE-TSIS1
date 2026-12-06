// Runs before first paint: marks JS as available so windows can start hidden and pop in.
// If site.js never confirms (blocked, failed), fall back to the plain visible page.
(function (h) {
  h.classList.add("js");
  setTimeout(function () { if (!h.classList.contains("io")) h.classList.remove("js"); }, 2000);
})(document.documentElement);
