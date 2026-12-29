(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AutoRun = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EARTH_RADIUS = 6378137;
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

  class Session {
    constructor(options) {
      const o = options || {};
      this.route = o.route instanceof Route ? o.route : new Route(o.points || o.route);
      this.paceSec = clamp(Number(o.paceSec) || 330, 120, 1200);
      this.jitter = clamp(Number(o.jitter) || 0, 0, 0.25);
      this.deviation = clamp(Number(o.deviation) || 0, 0, 100);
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
      this.offset = 0;
      this.lateral = 0;
      this.lateralTarget = 0;
      this.lateralTimer = 0;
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
        this.offset = nearest.distance;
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

    setDeviation(meters) {
      this.deviation = clamp(Number(meters) || 0, 0, 100);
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
      }
      let moved = 0;
      let finished = false;

      if (stopped) {
        // 停顿期间不计里程，恢复后不补跑丢失的时间
      } else if (this.mode === 'join') {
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
          this.lateral = 0;
        }
        this.offset = Math.max(0, remaining - moved);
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
        let lat = point[0];
        let lng = point[1];
        if (this.deviation > 0) {
          this.lateralTimer -= dt;
          if (this.lateralTimer <= 0) {
            this.lateralTimer = 8 + Math.random() * 12;
            this.lateralTarget = (Math.random() * 2 - 1) * this.deviation;
          }
        } else {
          this.lateralTarget = 0;
        }
        const rate = this.deviation > 0 ? Math.max(1, this.deviation * 0.25) : 3;
        this.lateral += clamp(this.lateralTarget - this.lateral, -rate * dt, rate * dt);
        if (this.deviation <= 0 && Math.abs(this.lateral) < 0.05) this.lateral = 0;
        if (this.lateral !== 0) {
          const angle = this.routeHeading() + Math.PI / 2;
          lat += (Math.cos(angle) * this.lateral) / 111320;
          lng += (Math.sin(angle) * this.lateral) / (111320 * Math.cos(rad(lat)));
        }
        this.latitude = lat;
        this.longitude = lng;
        this.offset = Math.abs(this.lateral);
        this.traveled += moved;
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
        paceSec: this.paceSec,
        currentPace: this.speed > 0.05 ? 1000 / this.speed : null,
        averagePace: this.traveled > 0.5 ? (this.elapsed / this.traveled) * 1000 : null,
        traveled: this.traveled,
        routeS: this.routeS,
        routeLength: this.route.length,
        offset: this.offset,
        mode: this.mode,
        stopped,
        stopRemaining: this.stopRemaining,
        finished,
        fluct: this.fluct,
        turnRate: this.turnRate,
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

  return { Route, Session, distance };
});
