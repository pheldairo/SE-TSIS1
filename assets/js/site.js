// Progressive enhancements. Every page works without this file.
(function (d, h) {
  "use strict";

  // Remember the visitor's explicit language choice for the root picker.
  d.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest("a[data-lang]");
    if (a) try { localStorage.setItem("lang", a.getAttribute("data-lang")); } catch (e) { /* blocked */ }
  });

  // Windows pop in once when they scroll into view; a batch entering together is staggered.
  var tiles = d.querySelectorAll(".tile");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      var i = 0;
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.style.setProperty("--i", i++);
        e.target.classList.add("is-in");
        io.unobserve(e.target);
      });
    }, { rootMargin: "0px 0px -6% 0px" });
    tiles.forEach(function (t) { io.observe(t); });
  } else {
    tiles.forEach(function (t) { t.classList.add("is-in"); });
  }
  h.classList.add("io");

  // Typing effect length: one step per character of the name.
  var name = d.querySelector(".dialogue h1");
  if (name) name.style.setProperty("--n", name.textContent.trim().length);

  // One ▶ cursor per menu that slides to the hovered / focused item and rests on the current one.
  d.querySelectorAll(".menu-host").forEach(function (host) {
    var menu = host.querySelector(".menu");
    if (!menu) return;
    var cur = d.createElement("span");
    cur.className = "cursor";
    cur.setAttribute("aria-hidden", "true");
    cur.innerHTML = "<i>▶</i>";
    host.appendChild(cur);
    host.classList.add("has-cursor");
    var rest = menu.querySelector("[aria-current]");
    function go(el) {
      if (!el || !menu.contains(el)) { cur.style.opacity = 0; return; }
      var hr = host.getBoundingClientRect(), r = el.getBoundingClientRect();
      cur.style.transform = "translate(" + (r.left - hr.left) + "px," + (r.top - hr.top + parseFloat(getComputedStyle(el).paddingTop)) + "px)";
      cur.style.opacity = 1;
    }
    menu.addEventListener("pointerover", function (e) { go(e.target.closest("a, [aria-current]")); });
    menu.addEventListener("focusin", function (e) { go(e.target); });
    menu.addEventListener("pointerleave", function () { go(menu.contains(d.activeElement) ? d.activeElement : rest); });
    menu.addEventListener("focusout", function (e) { if (!menu.contains(e.relatedTarget)) go(rest); });
    addEventListener("resize", function () { go(rest); });
    go(rest);
  });

})(document, document.documentElement);
