/**
 * 回收段弹道计算 (v6 - 最终修复版)
 * 一级分离后：惯性上升 → 无动力再入 → 再入燃烧减速 → 大气减速（含中高空反推）→ 着陆燃烧（闭环suicide burn）→ 垂直着陆
 * 坐标系：向上为正方向，高度 h >= 0
 *
 * 核心策略：
 * 1. 再入燃烧：3台发动机100%推力，最大50秒，目标把速度降到~400m/s
 * 2. 中高空减速：2台发动机70%推力，在5-35km高度，速度>220m/s时工作
 * 3. 大气减速：零推力，让大气阻力继续减速到<200m/s
 * 4. 着陆燃烧（suicide burn闭环制导）：
 *    - 精确预测点火时刻（保守估计，较晚点火）
 *    - 点火后使用运动学闭环制导：F=m*(v²-vf²)/(2h)+m*g
 *    - 推力限制[0, max]，无最小推力限制（避免悬停浪费推进剂）
 *    - 最后60m PID微调确保轻柔触地
 */
(function(global) {
  'use strict';

  var g0 = 9.80665;
  var R_earth = 6371000;

  // ============= 物理常数 =============
  var REENTRY_BURN_MAX_DURATION = 50;
  var REENTRY_BURN_END_VEL = 400;
  var REENTRY_THROTTLE = 1.0;
  var RECOVERY_PROPELLANT_FRACTION = 0.25;
  var DEFAULT_LANDING_BURN_ALT = 1500;    // 默认点火高度降低到1500m
  var DEFAULT_REENTRY_BURN_ALT = 70;
  var TARGET_TOUCHDOWN_VEL = -2.0;
  var SUICIDE_BURN_MAX_ALT = 5000;        // 自杀式点火最高检查5km
  var SUICIDE_BURN_THRESHOLD = 10.0;      // 更保守：预测触地速度>10m/s才点火
  var MID_ALT_BRAKE_ALT = 35000;
  var MID_ALT_BRAKE_MIN_ALT = 5000;
  var MID_ALT_BRAKE_VEL = 220;
  var MID_ALT_ENGINES = 2;                // 中高空减速用2台（不是3台，节省推进剂）
  var MID_ALT_THROTTLE = 0.7;
  var LANDING_FINAL_ALT = 30;             // 最终微调高度（更低=更少悬停时间）
  var LANDING_FINAL_VEL = -2.0;

  // ============= 大气模型 =============
  function airDensity(h) {
    if (h < 11000) {
      var T = 288.15 - 0.0065 * h;
      var P = 101325 * Math.pow(288.15 / T, -5.25588);
      return P / (287.05 * T);
    } else if (h < 20000) {
      var T2 = 216.65;
      var P2 = 22632 * Math.exp(-0.00015769 * (h - 11000));
      return P2 / (287.05 * T2);
    } else if (h < 32000) {
      var T3 = 216.65 + 0.001 * (h - 20000);
      var P3 = 5474.9 * Math.pow(216.65 / T3, 34.1632);
      return P3 / (287.05 * T3);
    } else if (h < 47000) {
      var T4 = 228.65 + 0.0028 * (h - 32000);
      var P4 = 868.0 * Math.pow(228.65 / T4, 12.186);
      return P4 / (287.05 * T4);
    } else if (h < 51000) {
      var T5 = 270.65;
      var P5 = 110.9 * Math.exp(-0.0001262 * (h - 47000));
      return P5 / (287.05 * T5);
    } else {
      return Math.max(0.000001, 0.00007 * Math.exp(-(h - 50000) / 7000));
    }
  }

  function speedOfSound(h) {
    var T;
    if (h < 11000) T = 288.15 - 0.0065 * h;
    else if (h < 20000) T = 216.65;
    else if (h < 32000) T = 216.65 + 0.001 * (h - 20000);
    else if (h < 47000) T = 228.65 + 0.0028 * (h - 32000);
    else T = 270.65;
    return Math.sqrt(1.4 * 287.05 * T);
  }

  function gravity(h) {
    return g0 * Math.pow(R_earth / (R_earth + h), 2);
  }

  function thrustAltFactor(alt_m) {
    var altKm = alt_m / 1000;
    return 1.0 + 0.18 * Math.min(1, altKm / 30);
  }

  function ispAtAlt(IspSL, alt_m) {
    return IspSL * thrustAltFactor(alt_m);
  }

  function dragCoefficient(mach, landingConfig) {
    var cdSub = landingConfig ? 0.85 : 0.5;
    var cdPeak = landingConfig ? 1.15 : 0.8;
    var cdSup = landingConfig ? 0.65 : 0.45;
    var cdHyper = landingConfig ? 0.5 : 0.35;
    if (mach < 0.7) return cdSub;
    if (mach < 1.0) { var t = (mach - 0.7) / 0.3; return cdSub + (cdPeak - cdSub) * t; }
    if (mach < 1.3) return cdPeak;
    if (mach < 3.0) { var t2 = (mach - 1.3) / 1.7; return cdPeak - (cdPeak - cdSup) * t2; }
    if (mach < 5.0) { var t3 = (mach - 3.0) / 2.0; return cdSup - (cdSup - cdHyper) * t3; }
    return cdHyper;
  }

  function calcRecovery(rocket, engine, staging, options) {
    options = options || {};

    var s1 = rocket.stage1;
    var diameter = rocket.fairingDiameter;
    var refArea = Math.PI * (diameter / 2) * (diameter / 2);

    var initialAlt = 70000, initialVel = 2000;
    if (staging && staging.altitude !== undefined) initialAlt = staging.altitude * 1000;
    if (staging && staging.velocity !== undefined) {
      var totalVel = staging.velocity * 1000;
      var pitchRad = (staging.pitch !== undefined) ? staging.pitch * Math.PI / 180 : 35 * Math.PI / 180;
      initialVel = totalVel * Math.sin(pitchRad);
    }

    var reentryBurnAlt = (options.reentryAltitude || DEFAULT_REENTRY_BURN_ALT) * 1000;
    var landingBurnAlt = options.landingAltitude || DEFAULT_LANDING_BURN_ALT;

    var dryMass = s1.dryMass;
    var propellantForRecovery = (s1.wetMass - s1.dryMass) * RECOVERY_PROPELLANT_FRACTION;
    var remainingPropellant = propellantForRecovery;

    var IspSL = EnginePhysics.calcIspSL(engine.ofRatio, engine.chamberPressure, engine.areaRatio, engine.propellant);
    var thrustPerEngine = s1.thrustPerEngine;

    var totalEngines = s1.engineCount;
    var reentryEngines = Math.min(3, totalEngines);
    var landingEngines = Math.min(3, totalEngines);
    var midAltEngines = Math.min(MID_ALT_ENGINES, totalEngines);

    var dt = 0.05;
    var maxTime = 800;

    var t = 0, h = initialAlt, v = initialVel;
    var mass = dryMass + remainingPropellant;

    var phase = 0;
    var phaseName = '惯性上升';

    var timeArr = [], altArr = [], velArr = [], velAbsArr = [], accArr = [], phaseMarkers = [];
    var maxG = 0, maxVelocity = 0, apogeeAltitude = 0;
    var reentryBurnStartTime = -1, landingBurnStartTime = -1;
    var reentryBurnStarted = false, landingBurnStarted = false;
    var apogeeReached = false, landed = false, touchdownVelocity = 0;
    var landingConfig = false;

    function addPhaseMarker(time, alt, name) {
      phaseMarkers.push({ time: time, altitude: alt / 1000, name: name });
    }

    timeArr.push(0);
    altArr.push(Number((h / 1000).toFixed(3)));
    velArr.push(Number(v.toFixed(1)));
    velAbsArr.push(Number(Math.abs(v).toFixed(1)));
    accArr.push(0);

    for (var step = 1; step < maxTime / dt; step++) {
      t = step * dt;

      var rho = airDensity(h);
      var sos = speedOfSound(h);
      var mach = Math.abs(v) / Math.max(1, sos);
      var g = gravity(h);

      if (phase >= 2) landingConfig = true;

      var Cd = dragCoefficient(mach, landingConfig);
      var drag = 0.5 * rho * v * v * Cd * refArea;
      var dragAccel = (v >= 0 ? -1 : 1) * drag / mass;

      var thrust = 0, mdot = 0;

      // ---- 阶段转换 ----

      if (phase === 0 && v <= 0) {
        phase = 1; phaseName = '无动力再入';
        apogeeReached = true; apogeeAltitude = h;
        addPhaseMarker(t, h, '最高点');
      }

      if (phase === 1 && h <= reentryBurnAlt && !reentryBurnStarted && remainingPropellant > 0 && v < 0) {
        reentryBurnStarted = true; reentryBurnStartTime = t;
        phase = 2; phaseName = '再入燃烧'; landingConfig = true;
        addPhaseMarker(t, h, '再入燃烧点火');
      }

      if (phase === 2 && reentryBurnStarted) {
        var rDur = t - reentryBurnStartTime;
        var dwVel = -v;
        if (dwVel <= REENTRY_BURN_END_VEL || rDur >= REENTRY_BURN_MAX_DURATION || remainingPropellant <= 0) {
          phase = 3; phaseName = '大气减速';
          addPhaseMarker(t, h, '再入燃烧结束');
        }
      }

      // Suicide burn 检测（phase 3）
      // 关键：使用**海平面推力**（最保守估计），不考虑大气阻力帮助，不考虑质量减轻
      // 这样预测的制动距离最长，点火最晚
      if (phase === 3 && !landingBurnStarted && v < 0 && remainingPropellant > 0 && h <= SUICIDE_BURN_MAX_ALT && h > 0) {
        var dwVel3 = -v;
        var shouldIgnite = false;

        if (h <= landingBurnAlt) {
          shouldIgnite = true;
        } else {
          // 最保守预测：用海平面推力、当前质量，忽略大气阻力
          var maxThrustSL = landingEngines * thrustPerEngine; // 海平面额定推力
          var netDecelSL = maxThrustSL / mass - g;

          if (netDecelSL > 0 && dwVel3 > 30) {
            // vf² = v² - 2*netDecel*h
            var vfSq = v * v - 2 * netDecelSL * h;
            var predVel = vfSq > 0 ? Math.sqrt(vfSq) : 0;

            if (predVel > SUICIDE_BURN_THRESHOLD) {
              shouldIgnite = true;
            }
          }
        }

        if (shouldIgnite) {
          landingBurnStarted = true; landingBurnStartTime = t;
          phase = 4; phaseName = '着陆燃烧';
          addPhaseMarker(t, h, '着陆燃烧点火');
        }
      }

      if (phase === 1 && h <= landingBurnAlt && !landingBurnStarted && v < 0 && remainingPropellant > 0) {
        landingBurnStarted = true; landingBurnStartTime = t;
        phase = 4; phaseName = '着陆燃烧'; landingConfig = true;
        addPhaseMarker(t, h, '着陆燃烧点火（应急）');
      }

      // ---- 推力计算 ----

      if (phase === 2 && remainingPropellant > 0) {
        var rAF = thrustAltFactor(h);
        thrust = reentryEngines * thrustPerEngine * REENTRY_THROTTLE * rAF;
        mdot = thrust / (ispAtAlt(IspSL, h) * g0);
      } else if (phase === 3 && remainingPropellant > 0) {
        // 中高空减速燃烧：2台 70%，在5-35km，速度>220m/s
        var dw3 = -v;
        if (h < MID_ALT_BRAKE_ALT && h > MID_ALT_BRAKE_MIN_ALT && dw3 > MID_ALT_BRAKE_VEL) {
          var mAF = thrustAltFactor(h);
          thrust = midAltEngines * thrustPerEngine * MID_ALT_THROTTLE * mAF;
          mdot = thrust / (ispAtAlt(IspSL, h) * g0);
        } else {
          thrust = 0; mdot = 0;
        }
      } else if (phase === 4 && remainingPropellant > 0) {
        // ===== 着陆燃烧闭环制导（suicide burn） =====
        var lAF = thrustAltFactor(h);
        var maxLT = landingEngines * thrustPerEngine * lAF;
        var lIsp = ispAtAlt(IspSL, h);
        var dw4 = -v;

        if (h <= LANDING_FINAL_ALT && h > 0.3) {
          // === 最终段（<60m）：PD控制，轻柔触地 ===
          var velErr = v - LANDING_FINAL_VEL;
          var gComp = mass * g;
          var kP = 6.0;
          // 高度增益：越高推力越大，越接近地面推力越接近重力补偿
          var hFactor = Math.min(1, h / LANDING_FINAL_ALT);
          thrust = gComp - mass * velErr * kP * hFactor;
          thrust = Math.max(0, Math.min(maxLT, thrust));
        } else if (h > LANDING_FINAL_ALT) {
          // === 闭环制导段：运动学公式 ===
          // F = m*(v²-vf²)/(2h) + m*g
          // 无最小推力限制：当不需要推力时（neededThrust<0），关推力自由下落
          var vf = TARGET_TOUCHDOWN_VEL;
          var neededAccel = (v * v - vf * vf) / (2 * h);
          var neededThrust = mass * (neededAccel + g);
          // 推力限制
          thrust = Math.max(0, Math.min(maxLT, neededThrust));
        } else {
          thrust = 0;
        }

        mdot = thrust / (lIsp * g0);
      }

      // ---- 加速度 ----
      var thrustAccel = thrust / mass;
      var a = -g + dragAccel + thrustAccel;

      var absG = Math.abs(a) / g0;
      if (absG > maxG) maxG = absG;
      if (Math.abs(v) > maxVelocity) maxVelocity = Math.abs(v);

      if (step % 6 === 0) {
        timeArr.push(Number(t.toFixed(1)));
        altArr.push(Number((h / 1000).toFixed(3)));
        velArr.push(Number(v.toFixed(1)));
        velAbsArr.push(Number(Math.abs(v).toFixed(1)));
        accArr.push(Number((a / g0).toFixed(2)));
      }

      if (h <= 0) {
        h = 0;
        touchdownVelocity = Math.abs(v);
        landed = true; phase = 5; phaseName = '已着陆';
        addPhaseMarker(t, 0, '着陆');
        timeArr.push(Number(t.toFixed(1)));
        altArr.push(0);
        velArr.push(Number(v.toFixed(1)));
        velAbsArr.push(Number(touchdownVelocity.toFixed(1)));
        accArr.push(Number((a / g0).toFixed(2)));
        break;
      }

      v += a * dt;
      h += v * dt;
      if (h < 0) h = 0;

      remainingPropellant -= mdot * dt;
      if (remainingPropellant < 0) remainingPropellant = 0;
      mass = dryMass + remainingPropellant;
    }

    var landingStatus, landingStatusColor;
    if (!landed) {
      landingStatus = '计算超时'; landingStatusColor = 'var(--warning)';
    } else if (touchdownVelocity < 2) {
      landingStatus = '完美着陆'; landingStatusColor = 'var(--success)';
    } else if (touchdownVelocity < 5) {
      landingStatus = '正常着陆'; landingStatusColor = 'var(--success)';
    } else if (touchdownVelocity < 10) {
      landingStatus = '硬着陆'; landingStatusColor = 'var(--warning)';
    } else {
      landingStatus = '坠毁'; landingStatusColor = 'var(--danger)';
    }

    return {
      time: timeArr, altitude: altArr, velocity: velArr,
      velocityAbs: velAbsArr, acceleration: accArr, phaseMarkers: phaseMarkers,
      totalTime: t, maxDeceleration: maxG, maxVelocity: maxVelocity,
      apogeeAltitude: apogeeAltitude / 1000,
      remainingPropellant: remainingPropellant,
      totalRecoveryPropellant: propellantForRecovery,
      propellantFraction: remainingPropellant / Math.max(0.001, propellantForRecovery),
      touchdownVelocity: touchdownVelocity, landed: landed,
      landingStatus: landingStatus, landingStatusColor: landingStatusColor,
      initialAltitude: initialAlt / 1000, initialVelocity: initialVel,
      reentryEngines: reentryEngines, landingEngines: landingEngines,
      reentryBurnDuration: REENTRY_BURN_MAX_DURATION,
      _constants: { reentryBurnDuration: REENTRY_BURN_MAX_DURATION }
    };
  }

  global.RecoveryPhysics = {
    calcRecovery: calcRecovery,
    airDensity: airDensity, gravity: gravity, speedOfSound: speedOfSound,
    dragCoefficient: dragCoefficient, thrustAltFactor: thrustAltFactor,
    REENTRY_BURN_DURATION: REENTRY_BURN_MAX_DURATION,
    DEFAULT_LANDING_BURN_ALT: DEFAULT_LANDING_BURN_ALT,
    DEFAULT_REENTRY_BURN_ALT: DEFAULT_REENTRY_BURN_ALT
  };

})(window);
