(function () {
  const EARTH_RADIUS = 6378137;
  const SNAKE_SPACING = 10;
  const SNAKE_LIMIT = 2000;
  const SNAKE_WINDOW = 8;
  const SNAKE_ITERATIONS = 300;
  const SNAKE_TOLERANCE = 0.01;

  const rad = (deg) => (deg * Math.PI) / 180;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function distance(aLat, aLng, bLat, bLng) {
    const a = rad(aLat);
    const b = rad(bLat);
    const dLat = b - a;
    const dLng = rad(bLng - aLng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(Math.min(1, h)));
  }

  class Route {
    constructor(points) {
      const list = [];
      for (const point of points || []) {
        const lat = Number(Array.isArray(point) ? point[0] : point.latitude);
        const lng = Number(Array.isArray(point) ? point[1] : point.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const last = list[list.length - 1];
        if (last && distance(last[0], last[1], lat, lng) < 0.01) continue;
        list.push([lat, lng]);
      }
      if (list.length < 2) throw new Error('路线至少需要两个有效点');
      this.points = list;
      this.cumulative = [0];
      for (let i = 1; i < list.length; i++) {
        this.cumulative.push(this.cumulative[i - 1] + distance(list[i - 1][0], list[i - 1][1], list[i][0], list[i][1]));
      }
      this.length = this.cumulative[this.cumulative.length - 1];
      this.closed = distance(list[0][0], list[0][1], list[list.length - 1][0], list[list.length - 1][1]) < 25;
    }

    pointAt(s) {
      const value = clamp(s, 0, this.length);
      let lo = 0;
      let hi = this.cumulative.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (this.cumulative[mid] <= value) lo = mid;
        else hi = mid - 1;
      }
      const a = this.points[lo];
      const b = this.points[lo + 1];
      const span = this.cumulative[lo + 1] - this.cumulative[lo];
      const t = span > 0 ? (value - this.cumulative[lo]) / span : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }

  class Snake {
    constructor(points) {
      this.baseRoute = new Route(points);
      this.closed = this.baseRoute.closed;
      this.refLat = this.baseRoute.points[0][0];
      this.refLng = this.baseRoute.points[0][1];
      this.kx = Math.cos(rad(this.refLat)) * 111320;
      this.ky = 111320;
      const count = Math.max(2, Math.ceil(this.baseRoute.length / Math.max(SNAKE_SPACING, this.baseRoute.length / SNAKE_LIMIT)));
      const total = this.closed ? count : count + 1;
      this.base = [];
      for (let i = 0; i < total; i++) {
        const point = this.baseRoute.pointAt((this.baseRoute.length * i) / count);
        this.base.push(this.toXY(point[0], point[1]));
      }
      this.points = this.base.map((p) => [p[0], p[1]]);
      this.guides = [];
      this.externalForce = 0.5;
      this.internalForce = 0.35;
      this.route = this.buildRoute();
    }

    toXY(lat, lng) {
      return [(lng - this.refLng) * this.kx, (lat - this.refLat) * this.ky];
    }

    toLatLng(x, y) {
      return [this.refLat + y / this.ky, this.refLng + x / this.kx];
    }

    buildRoute() {
      const points = this.points.map((p) => this.toLatLng(p[0], p[1]));
      if (this.closed) points.push(points[0].slice());
      try {
        return new Route(points);
      } catch (e) {
        return this.route || this.baseRoute;
      }
    }

    guidePoints() {
      return this.guides.map((g) => this.toLatLng(g[0], g[1]));
    }

    setForces(external, internal) {
      const e = Number.isFinite(Number(external)) ? clamp(Number(external), 0, 1) : this.externalForce;
      const i = Number.isFinite(Number(internal)) ? clamp(Number(internal), 0, 1) : this.internalForce;
      if (e === this.externalForce && i === this.internalForce) return false;
      this.externalForce = e;
      this.internalForce = i;
      this.relax();
      return true;
    }

    addGuide(lat, lng) {
      this.guides.push(this.toXY(lat, lng));
      this.relax();
    }

    setGuides(points) {
      this.guides = points.map((p) => this.toXY(p[0], p[1]));
      this.relax();
    }

    clearGuides() {
      if (!this.guides.length) return;
      this.guides = [];
      this.relax();
    }

    path() {
      return this.route.points.map((p) => [p[0], p[1]]);
    }

    relax() {
      const n = this.base.length;
      let points = this.base.map((p) => [p[0], p[1]]);
      if (this.guides.length && this.externalForce > 0) {
        for (let iter = 0; iter < SNAKE_ITERATIONS; iter++) {
          const tx = new Float64Array(n);
          const ty = new Float64Array(n);
          const wt = new Float64Array(n);
          for (const guide of this.guides) {
            let nearest = 0;
            let best = Infinity;
            for (let i = 0; i < n; i++) {
              const dx = points[i][0] - guide[0];
              const dy = points[i][1] - guide[1];
              const d = dx * dx + dy * dy;
              if (d < best) {
                best = d;
                nearest = i;
              }
            }
            for (let k = -SNAKE_WINDOW; k <= SNAKE_WINDOW; k++) {
              let i;
              if (this.closed) i = (((nearest + k) % n) + n) % n;
              else {
                i = nearest + k;
                if (i < 0 || i >= n) continue;
              }
              const w = Math.exp(-0.5 * (k / (SNAKE_WINDOW / 2)) ** 2);
              tx[i] += guide[0] * w;
              ty[i] += guide[1] * w;
              wt[i] += w;
            }
          }
          const next = points.map((p) => [p[0], p[1]]);
          let moved = 0;
          for (let i = 0; i < n; i++) {
            if (!this.closed && (i === 0 || i === n - 1)) continue;
            const p = points[i];
            const prev = points[this.closed ? (i - 1 + n) % n : i - 1];
            const follow = points[this.closed ? (i + 1) % n : i + 1];
            let x = p[0];
            let y = p[1];
            if (this.internalForce > 0) {
              x += this.internalForce * ((prev[0] + follow[0]) / 2 - x) + this.internalForce * 0.25 * (this.base[i][0] - x);
              y += this.internalForce * ((prev[1] + follow[1]) / 2 - y) + this.internalForce * 0.25 * (this.base[i][1] - y);
            }
            if (wt[i] > 0) {
              const force = this.externalForce * Math.min(1, wt[i]);
              x += (tx[i] / wt[i] - x) * force;
              y += (ty[i] / wt[i] - y) * force;
            }
            next[i][0] = x;
            next[i][1] = y;
            moved = Math.max(moved, Math.hypot(x - p[0], y - p[1]));
          }
          points = next;
          if (moved < SNAKE_TOLERANCE) break;
        }
      }
      this.points = points;
      this.route = this.buildRoute();
    }
  }

  window.Snake = Snake;
})();
