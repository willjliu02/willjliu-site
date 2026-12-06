(function () {
  const BASE_SPEED = 60;
  const MAX_BEAMS = 5;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function pathDFromVertices(vertices) {
    if (!vertices.length) return '';
    const [x0, y0] = vertices[0];
    const rest = vertices.slice(1).map(([x, y]) => `L${x} ${y}`).join(' ');
    return `M${x0} ${y0} ${rest} Z`;
  }

  function resolveMotionGeometry(outline, routesHost) {
    if (typeof outline.getTotalLength === 'function' && typeof outline.getPointAtLength === 'function') {
      const len = outline.getTotalLength();
      if (len > 0) return { geometry: outline, totalLength: len };
    }

    if (!routesHost) return null;

    const vertices = Array.from(outline.points, ({ x, y }) => [x, y]);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'none');
    path.setAttribute('d', pathDFromVertices(vertices));
    routesHost.appendChild(path);
    const totalLength = path.getTotalLength();
    if (!totalLength) return null;
    return { geometry: path, totalLength };
  }

  function initNetworkSkyline() {
    if (reducedMotion) return;

    const svg = document.querySelector('.network-bg');
    const outline = document.querySelector('#skyline-outline');
    const routesHost = svg?.querySelector('[data-network-routes]');
    const dotsHost = svg?.querySelector('[data-network-dots]');
    if (!svg || !outline || !dotsHost) return;

    const resolved = resolveMotionGeometry(outline, routesHost);
    if (!resolved) return;

    const { geometry, totalLength } = resolved;
    const spacing = totalLength / MAX_BEAMS;
    const dots = [];

    for (let i = 0; i < MAX_BEAMS; i++) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      el.setAttribute('class', 'network-dot');
      el.setAttribute('r', '4');
      dotsHost.appendChild(el);

      const offset = i * spacing;
      const pt = geometry.getPointAtLength(offset);
      el.setAttribute('cx', String(pt.x));
      el.setAttribute('cy', String(pt.y));

      dots.push({
        el,
        geometry,
        offset,
        speed: BASE_SPEED,
        totalLength,
      });
    }

    let last = performance.now();
    function tick(now) {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      for (const dot of dots) {
        dot.offset = (dot.offset + dot.speed * dt) % dot.totalLength;
        const pt = dot.geometry.getPointAtLength(dot.offset);
        dot.el.setAttribute('cx', String(pt.x));
        dot.el.setAttribute('cy', String(pt.y));
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function scheduleNetworkBg() {
    const run = () => initNetworkSkyline();
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleNetworkBg);
  } else {
    scheduleNetworkBg();
  }
})();