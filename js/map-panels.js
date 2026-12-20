const layoutMapPanels = (() => {
  const page = document.getElementById("page-map");
  const sidebar = document.getElementById("sidebar");
  const table = document.getElementById("mapTablePanel");
  const toggle = document.getElementById("sidebarToggle");
  const desktop = matchMedia("(min-width: 769px)");
  const panels = [sidebar, table].map((element, index) => ({
    element,
    grip: element.querySelector(".panel-grip"),
    min: index ? 260 : 240,
    preferred: null
  }));

  function layout() {
    if (!desktop.matches || !page.clientWidth) return;
    // A closing panel still has a width until its exit transition finishes.
    const visible = panels.filter(p => p.element === sidebar
      ? !page.classList.contains("filters-hidden") : !table.hidden);
    // Keep room for the map even when both panels are open.
    const gap = table.hidden ? 0 : parseFloat(getComputedStyle(page).getPropertyValue('--table-gap'));
    const budget = page.clientWidth - gap - Math.min(320, page.clientWidth * .28);
    let spare = budget - visible.reduce((sum, p) => sum + p.min, 0);
    for (const p of visible) {
      const initial = p.element === sidebar ? Math.min(340, page.clientWidth * .30) : Math.min(620, page.clientWidth * .32);
      p.width = Math.max(p.min, Math.min(p.preferred ?? initial, p.min + spare));
      spare -= p.width - p.min;
      page.style.setProperty(p.element === sidebar ? "--filters-width" : "--table-width", p.width + "px");
    }
    for (const p of visible) {
      p.max = p.width + spare;
      p.grip.setAttribute("aria-valuemin", p.min);
      p.grip.setAttribute("aria-valuemax", Math.round(p.max));
      p.grip.setAttribute("aria-valuenow", Math.round(p.width));
    }
  }

  toggle.onclick = () => {
    const hidden = page.classList.toggle("filters-hidden");
    sidebar.inert = hidden;
    toggle.textContent = hidden ? "›" : "‹";
    toggle.title = hidden ? "Показать фильтры" : "Скрыть фильтры";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute("aria-expanded", String(!hidden));
    layout();
  };

  for (const p of panels) {
    const { grip } = p;
    function resize(width) {
      p.preferred = Math.max(p.min, Math.min(p.max, width));
      layout();
    }
    grip.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      layout();
      const start = event.clientX;
      const width = p.width;
      page.classList.add("panel-dragging");
      grip.setPointerCapture(event.pointerId);
      grip.onpointermove = move => {
        if (move.pointerId === event.pointerId) resize(width + move.clientX - start);
      };
    };
    grip.onlostpointercapture = () => {
      grip.onpointermove = null;
      page.classList.remove("panel-dragging");
    };
    grip.onkeydown = event => {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      resize(p.width + (event.key === "ArrowRight" ? 16 : -16));
    };
    grip.ondblclick = () => { p.preferred = null; layout(); };
  }
  desktop.addEventListener("change", () => {
    sidebar.inert = desktop.matches && page.classList.contains("filters-hidden");
    layout();
  });
  new ResizeObserver(layout).observe(page);
  new ResizeObserver(() => {
    if (desktop.matches && window.map?.invalidateSize) window.map.invalidateSize();
  }).observe(table);
  layout();
  return layout;
})();
