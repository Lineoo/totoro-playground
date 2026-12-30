const scenario = require('./scenario');
const { clone } = require('./wx');

const EARTH_RADIUS = 6378137;
const STOP_TICK = 50;
const SNAKE_SPACING = 10;
const SNAKE_LIMIT = 2000;
const SNAKE_WINDOW = 8;
const SNAKE_ITERATIONS = 300;
const SNAKE_TOLERANCE = 0.01;
const DEFAULTS = { paceSec: 330, jitter: 0.06, stopEvery: 180, stopDuration: 15, loop: true, externalForce: 0.5, internalForce: 0.35 };

const rad = (deg) => (deg * Math.PI) / 180;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const gauss = () => {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const normalizeAngle = (angle) => {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
};

function distance(aLat, aLng, bLat, bLng) {
  const a = rad(aLat);
  const b = rad(bLat);
  const dLat = b - a;
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(Math.min(1, h)));
}

function bearing(aLat, aLng, bLat, bLng) {
  const a = rad(aLat);
  const b = rad(bLat);
  const dLng = rad(bLng - aLng);
  return Math.atan2(Math.sin(dLng) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dLng));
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

  nearest(lat, lng) {
    const kx = Math.cos(rad(lat)) * 111320;
    const ky = 111320;
    let best = null;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      const ax = (a[1] - lng) * kx;
      const ay = (a[0] - lat) * ky;
      const bx = (b[1] - lng) * kx;
      const by = (b[0] - lat) * ky;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
      const pLat = a[0] + (b[0] - a[0]) * t;
      const pLng = a[1] + (b[1] - a[1]) * t;
      const d = distance(lat, lng, pLat, pLng);
      if (!best || d < best.distance) {
        best = {
          latitude: pLat,
          longitude: pLng,
          s: this.cumulative[i] + (this.cumulative[i + 1] - this.cumulative[i]) * t,
          distance: d,
        };
      }
    }
    return best;
  }
}

class Snake {
  constructor(route) {
    this.baseRoute = route instanceof Route ? route : new Route(route);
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
    this.externalForce = DEFAULTS.externalForce;
    this.internalForce = DEFAULTS.internalForce;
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

  clearGuides() {
    if (!this.guides.length) return;
    this.guides = [];
    this.relax();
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

class Session {
  constructor(options) {
    const o = options || {};
    const source = o.route instanceof Route ? o.route : new Route(o.points || o.route);
    this.snake = new Snake(source);
    this.snake.externalForce = Number.isFinite(Number(o.externalForce)) ? clamp(Number(o.externalForce), 0, 1) : DEFAULTS.externalForce;
    this.snake.internalForce = Number.isFinite(Number(o.internalForce)) ? clamp(Number(o.internalForce), 0, 1) : DEFAULTS.internalForce;
    this.route = this.snake.route;
    this.paceSec = clamp(Number(o.paceSec) || 330, 120, 1200);
    this.jitter = clamp(Number(o.jitter) || 0, 0, 0.25);
    this.stopEvery = clamp(Number(o.stopEvery) || 0, 0, 3600);
    this.stopDuration = clamp(Number(o.stopDuration) || 15, 1, 300);
    this.loop = o.loop !== false;
    this.latitude = Number.isFinite(Number(o.latitude)) ? Number(o.latitude) : this.route.points[0][0];
    this.longitude = Number.isFinite(Number(o.longitude)) ? Number(o.longitude) : this.route.points[0][1];
    this.routeS = 0;
    this.direction = 1;
    this.traveled = 0;
    this.targetDistance = 0;
    this.elapsed = 0;
    this.fluct = 0;
    this.tau = 12;
    this.turnRate = 0;
    this.phase = Math.random();
    this.cadence = 0;
    this.amp = 0;
    this.speed = 0;
    this.heading = 0;
    this.stopRemaining = 0;
    this.stopAt = this.stopEvery > 0 ? this.drawStopDelay() : Infinity;

    const nearest = this.route.nearest(this.latitude, this.longitude);
    this.routeS = nearest.s;
    if (nearest.distance <= 2) {
      this.mode = 'follow';
      this.join = null;
      this.latitude = nearest.latitude;
      this.longitude = nearest.longitude;
      this.heading = this.routeHeading();
    } else {
      this.mode = 'join';
      this.join = nearest;
      this.heading = bearing(this.latitude, this.longitude, nearest.latitude, nearest.longitude);
    }
  }

  setPace(seconds) {
    const value = clamp(Number(seconds) || this.paceSec, 120, 1200);
    if (value === this.paceSec) return;
    this.paceSec = value;
    this.targetDistance = this.traveled;
  }

  setJitter(fraction) {
    const value = clamp(Number(fraction) || 0, 0, 0.25);
    this.jitter = value;
    const limit = value * 2.5;
    this.fluct = clamp(this.fluct, -limit, limit);
  }

  setStops(every, duration) {
    const interval = clamp(Number(every) || 0, 0, 3600);
    const length = clamp(Number(duration) || 15, 1, 300);
    this.stopEvery = interval;
    this.stopDuration = length;
    if (!interval) {
      this.stopRemaining = 0;
      this.stopAt = Infinity;
    } else if (!Number.isFinite(this.stopAt)) {
      this.stopAt = this.elapsed + this.drawStopDelay();
    }
  }

  drawStopDelay() {
    return Math.max(3, -Math.log(1 - Math.random()) * this.stopEvery);
  }

  drawStopDuration() {
    return this.stopDuration * (0.5 + Math.random());
  }

  setLoop(loop) {
    this.loop = !!loop;
  }

  setForces(external, internal) {
    if (!this.snake.setForces(external, internal)) return;
    this.syncRoute();
  }

  addGuide(latitude, longitude) {
    this.snake.addGuide(latitude, longitude);
    this.syncRoute();
  }

  clearGuides() {
    if (!this.snake.guides.length) return;
    this.snake.clearGuides();
    this.syncRoute();
  }

  syncRoute() {
    this.route = this.snake.route;
    const nearest = this.route.nearest(this.latitude, this.longitude);
    this.routeS = nearest.s;
    if (nearest.distance > 2) {
      this.mode = 'join';
      this.join = { latitude: nearest.latitude, longitude: nearest.longitude, s: nearest.s, distance: nearest.distance };
      this.heading = bearing(this.latitude, this.longitude, nearest.latitude, nearest.longitude);
    } else {
      this.mode = 'follow';
      this.join = null;
      this.latitude = nearest.latitude;
      this.longitude = nearest.longitude;
      this.heading = this.routeHeading();
    }
  }

  guides() {
    return this.snake.guidePoints();
  }

  followRoute() {
    return clone(this.route.points);
  }

  routeHeading() {
    const route = this.route;
    const look = Math.min(4, Math.max(1, route.length / 50));
    let s1 = this.routeS;
    let s2 = this.routeS + this.direction * look;
    if (route.closed && this.loop) {
      s2 = ((s2 % route.length) + route.length) % route.length;
    } else if (s2 > route.length) {
      s1 = Math.max(0, route.length - look);
      s2 = route.length;
    } else if (s2 < 0) {
      s1 = Math.min(route.length, look);
      s2 = 0;
    }
    const a = route.pointAt(s1);
    const b = route.pointAt(s2);
    if (distance(a[0], a[1], b[0], b[1]) < 0.01) {
      for (let i = 0; i < route.points.length - 1; i++) {
        if (this.routeS >= route.cumulative[i] && this.routeS <= route.cumulative[i + 1]) {
          const p = route.points[i];
          const q = route.points[i + 1];
          return bearing(p[0], p[1], q[0], q[1]) + (this.direction < 0 ? Math.PI : 0);
        }
      }
      return this.heading;
    }
    return bearing(a[0], a[1], b[0], b[1]);
  }

  previewPath(ahead, step) {
    const limit = clamp(Number(ahead) || 120, 0, 1000);
    const ds = clamp(Number(step) || 4, 1, 50);
    const route = this.route;
    const out = [[this.latitude, this.longitude]];
    const joining = this.mode === 'join' && this.join;
    if (joining) out.push([this.join.latitude, this.join.longitude]);
    let s = joining ? this.join.s : this.routeS;
    let direction = this.direction;
    let remaining = limit;
    for (let guard = 0; remaining > 0 && guard < 1000; guard++) {
      const len = Math.min(ds, remaining);
      let actual = len;
      if (route.closed && this.loop) {
        s = (((s + direction * len) % route.length) + route.length) % route.length;
      } else if (this.loop) {
        let next = s + direction * len;
        let bounce = 0;
        while ((next > route.length || next < 0) && bounce++ < 4) {
          if (next > route.length) {
            next = 2 * route.length - next;
            direction = -1;
          } else {
            next = -next;
            direction = 1;
          }
        }
        if (next > route.length || next < 0) next = ((next % route.length) + route.length) % route.length;
        s = next;
      } else {
        const room = direction > 0 ? route.length - s : s;
        actual = Math.min(len, Math.max(0, room));
        if (actual <= 1e-6) break;
        s += direction * actual;
      }
      out.push(route.pointAt(s));
      remaining -= actual;
      if (actual < len - 1e-6) break;
    }
    return out;
  }

  step(dtInput) {
    const dt = clamp(Number(dtInput) || 0.05, 0.001, 1);
    this.elapsed += dt;
    const vTarget = 1000 / this.paceSec;
    if (this.stopEvery > 0) {
      if (this.stopRemaining > 0) {
        this.stopRemaining = Math.max(0, this.stopRemaining - dt);
        if (this.stopRemaining === 0) this.stopAt = this.elapsed + this.drawStopDelay();
      } else if (this.elapsed >= this.stopAt) {
        this.stopRemaining = this.drawStopDuration();
      }
    }
    const stopped = this.stopRemaining > 0;
    let speed = 0;
    let moved = 0;
    let finished = false;

    if (!stopped) {
      this.targetDistance += vTarget * dt;
      if (this.jitter > 0) {
        this.fluct += (-this.fluct / this.tau) * dt + this.jitter * Math.sqrt((2 * dt) / this.tau) * gauss();
        const limit = this.jitter * 2.5;
        this.fluct = clamp(this.fluct, -limit, limit);
      } else {
        this.fluct = 0;
      }
      speed = vTarget * (1 + this.fluct) + (this.targetDistance - this.traveled) / 20;
      speed = clamp(speed, Math.max(0.4 * vTarget, 0.4), Math.min(2 * vTarget, 9));

      if (this.mode === 'join') {
        const remaining = distance(this.latitude, this.longitude, this.join.latitude, this.join.longitude);
        moved = Math.min(speed * dt, remaining);
        if (moved > 0) {
          const kx = Math.cos(rad(this.latitude)) * 111320;
          const ky = 111320;
          const dx = (this.join.longitude - this.longitude) * kx;
          const dy = (this.join.latitude - this.latitude) * ky;
          const len = Math.hypot(dx, dy);
          if (len > 0) {
            this.latitude += (dy * moved) / len / ky;
            this.longitude += (dx * moved) / len / kx;
          }
        }
        if (remaining - moved < 0.05) {
          this.latitude = this.join.latitude;
          this.longitude = this.join.longitude;
          this.routeS = this.join.s;
          this.mode = 'follow';
          this.join = null;
        }
        this.traveled += moved;
      } else {
        const route = this.route;
        if (route.closed && this.loop) {
          this.routeS = (((this.routeS + this.direction * speed * dt) % route.length) + route.length) % route.length;
          moved = speed * dt;
        } else if (this.loop) {
          let next = this.routeS + this.direction * speed * dt;
          moved = speed * dt;
          let guard = 0;
          while ((next > route.length || next < 0) && guard++ < 4) {
            if (next > route.length) {
              next = 2 * route.length - next;
              this.direction = -1;
            } else {
              next = -next;
              this.direction = 1;
            }
          }
          if (next > route.length || next < 0) next = ((next % route.length) + route.length) % route.length;
          this.routeS = next;
        } else {
          const limit = this.direction > 0 ? route.length - this.routeS : this.routeS;
          moved = Math.min(speed * dt, Math.max(0, limit));
          this.routeS += this.direction * moved;
          if (moved < speed * dt - 1e-6 || limit <= 1e-6) finished = true;
        }

        const point = route.pointAt(this.routeS);
        this.latitude = point[0];
        this.longitude = point[1];
        this.traveled += moved;
      }
    }

    this.speed = stopped ? 0 : dt > 0 ? moved / dt : 0;
    let heading = this.heading;
    if (this.mode === 'follow') heading = this.routeHeading();
    else if (this.join) heading = bearing(this.latitude, this.longitude, this.join.latitude, this.join.longitude);
    const rawTurn = normalizeAngle(heading - this.heading) / dt;
    this.turnRate += (clamp(rawTurn, -2.5, 2.5) - this.turnRate) * Math.min(1, dt / 0.35);
    this.heading = heading;
    this.updateSensors(dt);
    if (finished) this.speed = 0;

    return {
      latitude: this.latitude,
      longitude: this.longitude,
      speed: this.speed,
      routeS: this.routeS,
      routeLength: this.route.length,
      mode: this.mode,
      stopped,
      stopRemaining: this.stopRemaining,
      finished,
      accelerometer: this.accelerometer,
      gyroscope: this.gyroscope,
    };
  }

  updateSensors(dt) {
    const stopped = this.stopRemaining > 0;
    const speed = stopped ? 0 : Math.max(0, this.speed);
    const baseCadence = stopped ? 1.1 : clamp(2.3 + speed * 0.16, 2.2, 3.6);
    const baseAmp = stopped ? 0.05 : clamp(0.35 + speed * 0.28, 0.3, 2.6);
    if (!this.cadence) {
      this.cadence = baseCadence;
      this.amp = baseAmp;
    }
    this.phase += this.cadence * dt;
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase);
      this.cadence = clamp(baseCadence * (1 + 0.035 * gauss()), 1.8, 4);
      this.amp = clamp(baseAmp * (1 + 0.07 * gauss()), 0.15, 4);
    }
    const theta = this.phase * Math.PI * 2;
    const turn = clamp(this.turnRate, -2.5, 2.5);
    const sway = 0.75 + speed * 0.08;
    this.accelerometer = {
      x: this.amp * 0.22 * Math.sin(theta) + clamp(speed * turn * 0.12, -1, 1) + gauss() * 0.05,
      y: this.amp * 0.1 * Math.cos(theta * 2 + 0.5) + gauss() * 0.05,
      z: 9.8 + this.amp * Math.cos(theta) + gauss() * 0.08,
    };
    this.gyroscope = {
      x: 0.22 * sway * Math.sin(theta + 0.4) + gauss() * 0.03,
      y: 0.16 * sway * Math.cos(theta) + gauss() * 0.03,
      z: turn + 0.12 * sway * Math.sin(theta) + gauss() * 0.04,
    };
  }
}

function error(message, status) {
  return Object.assign(new Error(message), { status: status || 400 });
}

class AutoRun {
  constructor(phone) {
    this.phone = phone;
    this.config = Object.assign({}, DEFAULTS);
    this.session = null;
    this.timer = null;
    this.lastAt = 0;
    this.gpsAt = 0;
    this.sensorAt = 0;
    this.pathAt = 0;
    this.path = [];
    this.routeName = '';
    this.message = '';
  }

  get running() {
    return !!this.session;
  }

  configure(input) {
    const o = input || {};
    const next = {};
    if (o.paceSec !== undefined) {
      const value = Number(o.paceSec);
      if (!Number.isFinite(value) || value < 120 || value > 1200) throw error('paceSec 必须在 120-1200 之间');
      next.paceSec = value;
    }
    if (o.jitter !== undefined) {
      const value = Number(o.jitter);
      if (!Number.isFinite(value) || value < 0 || value > 0.25) throw error('jitter 必须在 0-0.25 之间');
      next.jitter = value;
    }
    if (o.stopEvery !== undefined) {
      const value = Number(o.stopEvery);
      if (!Number.isFinite(value) || value < 0 || value > 3600) throw error('stopEvery 必须在 0-3600 之间');
      next.stopEvery = value;
    }
    if (o.stopDuration !== undefined) {
      const value = Number(o.stopDuration);
      if (!Number.isFinite(value) || value < 1 || value > 300) throw error('stopDuration 必须在 1-300 之间');
      next.stopDuration = value;
    }
    if (o.loop !== undefined) {
      if (typeof o.loop !== 'boolean') throw error('loop 必须是布尔值');
      next.loop = o.loop;
    }
    if (o.externalForce !== undefined) {
      const value = Number(o.externalForce);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw error('externalForce 必须在 0-1 之间');
      next.externalForce = value;
    }
    if (o.internalForce !== undefined) {
      const value = Number(o.internalForce);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw error('internalForce 必须在 0-1 之间');
      next.internalForce = value;
    }
    if (Object.keys(next).length === 0) throw error('没有可更新的参数');
    Object.assign(this.config, next);
    const s = this.session;
    if (!s) return;
    if (next.paceSec !== undefined) s.setPace(next.paceSec);
    if (next.jitter !== undefined) s.setJitter(next.jitter);
    if (next.stopEvery !== undefined || next.stopDuration !== undefined) s.setStops(this.config.stopEvery, this.config.stopDuration);
    if (next.loop !== undefined) s.setLoop(next.loop);
    if (next.externalForce !== undefined || next.internalForce !== undefined) s.setForces(this.config.externalForce, this.config.internalForce);
  }

  start() {
    if (this.session) throw error('自动跟随已经在运行', 409);
    const phone = this.phone;
    phone.syncRunning();
    if (!phone.running) throw error('需要先开始跑步', 409);
    const page = phone.page;
    if (!page) throw error('当前没有运行中的页面', 409);
    const routes = Array.isArray(page.data.columnsLine) ? page.data.columnsLine : [];
    const index = Number(page.data.lineDefaultIndex) || 0;
    const route = routes[index] || routes[0];
    if (!route || !Array.isArray(route.pointList) || route.pointList.length < 2) throw error('当前没有可跟随的路线', 409);
    const points = route.pointList.map((p) => [Number(p.latitude), Number(p.longitude)]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    const location = phone.runtime.state.location || {};
    if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude) || (location.latitude === 0 && location.longitude === 0)) {
      throw error('当前没有可用定位', 409);
    }
    let session;
    try {
      session = new Session({
        points,
        latitude: location.latitude,
        longitude: location.longitude,
        paceSec: this.config.paceSec,
        jitter: this.config.jitter,
        stopEvery: this.config.stopEvery,
        stopDuration: this.config.stopDuration,
        loop: this.config.loop,
        externalForce: this.config.externalForce,
        internalForce: this.config.internalForce,
      });
    } catch (e) {
      throw error('路线无效: ' + e.message, 409);
    }
    const now = Date.now();
    this.session = session;
    this.routeName = route.pointName || route.pointId || '';
    this.message = '';
    this.path = [[session.latitude, session.longitude]];
    this.lastAt = now;
    this.gpsAt = now;
    this.sensorAt = now;
    this.pathAt = now;
    this.timer = setInterval(() => this.tick(), STOP_TICK);
    if (this.timer.unref) this.timer.unref();
  }

  stop(message) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.session = null;
    if (message !== undefined) this.message = message;
  }

  addGuide(input) {
    const o = input || {};
    const latitude = Number(o.latitude);
    const longitude = Number(o.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw error('latitude、longitude 必须是数字');
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) throw error('坐标超出范围');
    if (!this.session) throw error('自动跟随未运行', 409);
    this.session.addGuide(latitude, longitude);
    return this.snapshot();
  }

  clearGuides() {
    if (!this.session) throw error('自动跟随未运行', 409);
    this.session.clearGuides();
    return this.snapshot();
  }

  previewPath() {
    return this.session ? this.session.previewPath() : [];
  }

  tick() {
    const s = this.session;
    if (!s) return;
    const phone = this.phone;
    const now = Date.now();
    let dt = (now - this.lastAt) / 1000;
    this.lastAt = now;
    if (!(dt > 0)) dt = STOP_TICK / 1000;
    if (dt > 1) dt = 1;

    phone.syncRunning();
    const page = phone.page;
    const d = page && page.data ? page.data : {};
    if (!phone.running || !page || page._runHasFinished || page._isStoppingRun || (d.motion_status !== 1 && d.motion_status !== 2)) {
      this.stop('跑步已结束');
      return;
    }
    const sample = s.step(dt);
    if (sample.finished) {
      this.stop('已到达路线终点');
      return;
    }

    if (now - this.gpsAt >= 1000) {
      this.gpsAt = now;
      if (phone.signals.gps) {
        scenario.emitLocation(phone, {
          latitude: sample.latitude,
          longitude: sample.longitude,
          accuracy: 5 + Math.random() * 5,
          speed: clamp(sample.speed, 0, 11),
        });
        phone.lastGpsEmitAt = now;
      }
    }
    if (now - this.sensorAt >= 100) {
      this.sensorAt = now;
      if (phone.signals.sensors) {
        phone.accelerometer = clone(sample.accelerometer);
        phone.gyroscope = clone(sample.gyroscope);
        phone.sensorBase.accelerometer = clone(sample.accelerometer);
        phone.sensorBase.gyroscope = clone(sample.gyroscope);
        phone.runtime.emitAccelerometer(clone(sample.accelerometer));
        phone.runtime.emitGyroscope(clone(sample.gyroscope));
        phone.lastSensorEmitAt = now;
      }
    }
    if (now - this.pathAt >= 1000) {
      this.pathAt = now;
      const last = this.path[this.path.length - 1];
      if (!last || distance(last[0], last[1], sample.latitude, sample.longitude) > 0.2) {
        this.path.push([sample.latitude, sample.longitude]);
        if (this.path.length > 6000) this.path.splice(0, this.path.length - 6000);
      }
    }
  }

  snapshot() {
    const s = this.session;
    const out = {
      running: !!s,
      message: this.message || '',
      routeName: this.routeName || '',
      config: clone(this.config),
      path: clone(this.path),
      preview: s ? s.previewPath() : [],
      guides: s ? s.guides() : [],
      follow: s ? s.followRoute() : [],
    };
    if (!s) return out;
    Object.assign(out, {
      latitude: s.latitude,
      longitude: s.longitude,
      speed: s.speed,
      currentPace: s.speed > 0.05 ? 1000 / s.speed : null,
      averagePace: s.traveled > 0.5 ? (s.elapsed / s.traveled) * 1000 : null,
      traveled: s.traveled,
      elapsed: s.elapsed,
      routeS: s.routeS,
      routeLength: s.route.length,
      mode: s.mode,
      stopped: s.stopRemaining > 0,
      stopRemaining: s.stopRemaining,
      loop: s.loop,
      fluct: s.fluct,
      turnRate: s.turnRate,
      config: clone(this.config),
    });
    return out;
  }
}

module.exports = { AutoRun, Route, Session, distance };
