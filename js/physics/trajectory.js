/**
 * 上升段弹道计算
 * 重力转弯简化模型，分段数值积分
 */
(function(global) {
  'use strict';

  var g0 = 9.80665; // m/s^2
  var R_earth = 6371000; // 地球半径 m

  /**
   * 大气密度模型（简化的标准大气）
   * h: 高度 m
   * 返回: 密度 kg/m^3
   */
  function airDensity(h) {
    if (h < 11000) {
      // 对流层
      var T = 288.15 - 0.0065 * h;
      var P = 101325 * Math.pow(288.15 / T, -5.25588);
      return P / (287.05 * T);
    } else if (h < 20000) {
      // 平流层底部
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
      // 高层，快速衰减
      return Math.max(0.000001, 0.00007 * Math.exp(-(h - 50000) / 7000));
    }
  }

  /**
   * 重力加速度随高度变化
   */
  function gravity(h) {
    return g0 * Math.pow(R_earth / (R_earth + h), 2);
  }

  /**
   * 计算上升段弹道
   * @param {Object} rocket - 火箭参数
   * @param {Object} engine - 发动机参数
   * @param {Object} options - 其他选项（故障注入等）
   * @returns {Object} 弹道数据
   */
  function calcAscent(rocket, engine, options) {
    options = options || {};

    var stages = rocket.stages;
    var s1 = rocket.stage1;
    var s2 = rocket.stage2;
    var s3 = rocket.stage3;
    var payload = rocket.payloadMass;
    var diameter = rocket.fairingDiameter;

    // 参考面积（气动阻力）
    var refArea = Math.PI * (diameter / 2) * (diameter / 2);
    var Cd = 0.25; // 阻力系数（简化）

    // 数值积分参数
    var dt = 0.2; // 时间步长 s
    var maxTime = 900; // 最大计算时间 s

    // 状态变量
    var t = 0;
    var h = 0;     // 高度 m
    var v = 0;     // 速度 m/s
    var pitch = 90; // 俯仰角（度），90=垂直向上

    // 质量
    var currentStage = 1;
    var propellantMass1 = s1.wetMass - s1.dryMass;
    var propellantMass2 = s2 ? s2.wetMass - s2.dryMass : 0;
    var propellantMass3 = s3 ? s3.wetMass - s3.dryMass : 0;

    // 质量流率（估算，基于总冲）
    var IspSL = EnginePhysics.calcIspSL(engine.ofRatio, engine.chamberPressure, engine.areaRatio, engine.propellant);
    var IspVac = EnginePhysics.calcIspVac(engine.ofRatio, engine.chamberPressure, engine.areaRatio, engine.propellant);

    var totalThrustSL1 = s1.engineCount * s1.thrustPerEngine; // N 一级海平面额定推力
    var mdot1 = totalThrustSL1 / (IspSL * g0); // kg/s 一级总质量流率

    // 二三级推力基准值同为海平面/额定推力，推力高度因子与一级一致（1.0→1.2），
    // 故质量流率统一用 IspSL 计算；高空时 factor=1.2，有效 Isp ≈ 1.2*IspSL ≈ IspVac
    var totalThrust2 = s2 ? s2.engineCount * s2.thrustPerEngine : 0;
    var mdot2 = s2 ? totalThrust2 / (IspSL * g0) : 0;

    var totalThrust3 = s3 ? s3.thrustPerEngine : 0;
    var mdot3 = s3 ? totalThrust3 / (IspSL * g0) : 0;

    // 存储结果
    var timeArr = [];
    var altArr = [];
    var velArr = [];
    var accArr = [];
    var dynamicPressureArr = [];
    var pitchArr = [];

    // 事件点
    var maxQ = null;
    var maxQval = 0;
    var stagingEvent = null;
    var orbitInsertion = null;

    // 故障注入参数
    var faultTime = options.faultTime || -1;
    var failedEngines = options.failedEngines || 0;     // 失效发动机台数
    var thrustReduction = options.thrustReduction || 0; // 单台失效后推力比例(0=完全失效)
    var withRedundancy = options.withRedundancy || false;
    var maxBoost = options.maxBoost || 1.2;             // 冗余最大增推比例

    // 限制失效台数不超过总发动机数（保留至少1台）
    var maxFailed = Math.max(0, s1.engineCount - 1);
    failedEngines = Math.min(failedEngines, maxFailed);

    var missionFailed = false;
    var failReason = '';
    var faultOccurred = false;  // 标记故障是否已触发（用于mdot计算）

    // 总质量
    function totalMass(stage, remainingProp1, remainingProp2, remainingProp3) {
      var m = payload;
      if (stage <= 1) m += s1.dryMass + remainingProp1;
      if (stage <= 2 && s2) m += s2.dryMass + remainingProp2;
      if (stage <= 3 && s3) m += s3.dryMass + remainingProp3;
      return m;
    }

    // 当前推力
    function currentThrust(stage, altitude) {
      // 推力随高度变化（海平面到真空）
      var altKm = altitude / 1000;
      // 推力高度因子：海平面 factor=1.0（额定推力），随高度增加背压减小，推力增大
      // 真空推力约为海平面推力的 1.2 倍（IspVac/IspSL 比例），0-30km 线性过渡
      var factor = 1.0 + 0.2 * Math.min(1, altKm / 30);

      if (stage === 1) {
        var thrust = s1.engineCount * s1.thrustPerEngine * factor;
        // 故障注入（仅一级有效，因动力冗余为一级多发设计特点）
        if (faultTime > 0 && t >= faultTime && failedEngines > 0) {
          faultOccurred = true;
          var normalEngines = s1.engineCount - failedEngines;

          if (withRedundancy) {
            // 有冗余：剩余正常发动机自动增推补偿
            // 单台增推比例 = 总设计推力 / (正常发动机数 * 单台推力)，上限 maxBoost
            var totalDesignThrust = s1.engineCount * s1.thrustPerEngine;
            var neededPerNormal = totalDesignThrust / normalEngines;
            var boostFactor = Math.min(maxBoost, neededPerNormal / s1.thrustPerEngine);
            var normalThrustTotal = normalEngines * s1.thrustPerEngine * boostFactor;
            var failedThrustTotal = failedEngines * s1.thrustPerEngine * thrustReduction;
            thrust = (normalThrustTotal + failedThrustTotal) * factor;
          } else {
            // 无冗余：失效发动机推力下降，其余正常发动机保持额定推力
            var normalThrust = normalEngines * s1.thrustPerEngine;
            var failedThrust = failedEngines * s1.thrustPerEngine * thrustReduction;
            thrust = (normalThrust + failedThrust) * factor;
          }
        }
        return thrust;
      } else if (stage === 2 && s2) {
        // 二级为高空优化发动机，海平面推力较低，在40km以上接近真空推力（约1.2倍海平面值）
        return s2.engineCount * s2.thrustPerEngine * Math.min(1.2, 1.0 + 0.2 * Math.min(1, altKm / 40));
      } else if (stage === 3 && s3) {
        return s3.thrustPerEngine;
      }
      return 0;
    }

    // 当前质量流率（考虑故障注入）
    function currentMdot(stage) {
      if (stage === 1) {
        // 故障状态下推进剂消耗变化
        if (faultTime > 0 && t >= faultTime && failedEngines > 0) {
          var normalEngines = s1.engineCount - failedEngines;
          if (withRedundancy) {
            // 有冗余：正常发动机增推，消耗增加；失效发动机按推力比例消耗
            var totalDesignThrust = s1.engineCount * s1.thrustPerEngine;
            var neededPerNormal = totalDesignThrust / normalEngines;
            var boostFactor = Math.min(maxBoost, neededPerNormal / s1.thrustPerEngine);
            // 质量流率与推力成正比
            var normalMdotRatio = normalEngines * boostFactor / s1.engineCount;
            var failedMdotRatio = failedEngines * thrustReduction / s1.engineCount;
            return mdot1 * (normalMdotRatio + failedMdotRatio);
          } else {
            // 无冗余：失效发动机消耗减少，正常发动机消耗不变
            var normalRatio = normalEngines / s1.engineCount;
            var failedRatio = failedEngines * thrustReduction / s1.engineCount;
            return mdot1 * (normalRatio + failedRatio);
          }
        }
        return mdot1;
      }
      if (stage === 2) return mdot2;
      if (stage === 3) return mdot3;
      return 0;
    }

    // 俯仰程序（重力转弯简化）
    function pitchProgram(t, h, v) {
      // 简化重力转弯：起飞后逐渐倾斜
      // 垂直起飞 -> 逐渐转向 -> 最后水平入轨
      var turnRate = 0;
      if (t < 10) {
        return 90; // 前10秒垂直
      } else if (h < 10000) {
        // 缓慢转弯
        return 90 - (t - 10) * 0.25;
      } else if (h < 100000) {
        // 主转弯段
        var progress = (h - 10000) / 90000;
        return 90 - 15 - progress * 60; // 最终约 15°
      } else {
        // 入轨段，接近水平
        var progress2 = Math.min(1, (h - 100000) / 100000);
        return 15 - progress2 * 12; // 最终约 3°
      }
    }

    // 积分循环
    var remainingProp1 = propellantMass1;
    var remainingProp2 = propellantMass2;
    var remainingProp3 = propellantMass3;

    for (var step = 0; step < maxTime / dt; step++) {
      t = step * dt;

      // 俯仰角
      pitch = pitchProgram(t, h, v);
      var pitchRad = pitch * Math.PI / 180;

      // 当前质量
      var mass = totalMass(currentStage, remainingProp1, remainingProp2, remainingProp3);

      // 推力
      var thrust = currentThrust(currentStage, h);

      // 气动阻力
      var rho = airDensity(h);
      var q = 0.5 * rho * v * v; // 动压 Pa
      var drag = q * refArea * Cd;

      // 重力
      var g = gravity(h);

      // 加速度（沿速度方向简化）
      // 简化：用俯仰角计算切向加速度
      // pitch=90°(垂直)时，sin=1，a_t = (thrust-drag)/m - g；pitch=0°(水平)时，sin=0，重力不沿速度方向
      var a_t = (thrust - drag) / mass - g * Math.sin(pitchRad);

      // 记录最大动压
      if (q > maxQval) {
        maxQval = q;
        maxQ = { time: t, altitude: h / 1000, velocity: v, dynamicPressure: q / 1000 };
      }

      // 存储数据（降采样，每 5 步存一次）
      if (step % 5 === 0) {
        timeArr.push(Number(t.toFixed(1)));
        altArr.push(Number((h / 1000).toFixed(2)));
        velArr.push(Number((v / 1000).toFixed(3)));
        accArr.push(Number((a_t / g0).toFixed(2)));
        dynamicPressureArr.push(Number((q / 1000).toFixed(2)));
        pitchArr.push(Number(pitch.toFixed(1)));
      }

      // 检查入轨条件（速度 > 7.0 km/s 且高度 > 150 km — 简化模型中的任务成功标准）
      if (v > 7000 && h > 150000) {
        orbitInsertion = {
          time: t,
          altitude: h / 1000,
          velocity: v / 1000
        };
        break;
      }

      // 积分推进
      v += a_t * dt;
      h += v * Math.sin(pitchRad) * dt;

      // 确保高度不小于0
      if (h < 0) h = 0;

      // 消耗推进剂
      if (currentStage === 1) {
        remainingProp1 -= currentMdot(1) * dt;
        if (remainingProp1 <= 0) {
          // 一级分离
          remainingProp1 = 0;
          stagingEvent = { time: t, altitude: h / 1000, velocity: v / 1000, pitch: pitch, stage: 1 };
          currentStage = 2;
          if (!s2) {
            // 没有二级，继续滑行
            break;
          }
        }
      } else if (currentStage === 2) {
        remainingProp2 -= currentMdot(2) * dt;
        if (remainingProp2 <= 0) {
          remainingProp2 = 0;
          if (stages >= 3 && s3) {
            stagingEvent = stagingEvent || { time: t, altitude: h / 1000, velocity: v / 1000, stage: 2 };
            currentStage = 3;
          } else {
            break;
          }
        }
      } else if (currentStage === 3) {
        remainingProp3 -= currentMdot(3) * dt;
        if (remainingProp3 <= 0) {
          break;
        }
      }

      // 失败检测：推力不足导致火箭坠落
      if (t > 30 && v < 50 && h > 1000) {
        missionFailed = true;
        failReason = '推力不足，火箭坠落';
        break;
      }

      // 故障后持续监测：若加速度长期为负且高度下降趋势明显，提前判定失败
      if (faultOccurred && t > faultTime + 5 && h > 5000) {
        var twr = thrust / (mass * g);
        // 推重比过低且速度在下降，说明无法维持飞行
        if (twr < 0.95 && a_t < -2) {
          missionFailed = true;
          failReason = '推重比不足，无法入轨';
          break;
        }
      }
    }

    // 故障场景下的最终判定：若发生故障且未能入轨，则标记任务失败
    if (faultOccurred && !orbitInsertion && !missionFailed) {
      missionFailed = true;
      if (v < 7000) {
        failReason = '推力不足，速度未达入轨要求';
      } else if (h < 150000) {
        failReason = '高度不足，未达入轨轨道';
      } else {
        failReason = '未满足入轨条件';
      }
    }

    // 补最后一个点
    var finalRho = airDensity(h);
    var finalQ = 0.5 * finalRho * v * v;
    timeArr.push(Number(t.toFixed(1)));
    altArr.push(Number((h / 1000).toFixed(2)));
    velArr.push(Number((v / 1000).toFixed(3)));
    accArr.push(Number((a_t / g0).toFixed(2)));
    dynamicPressureArr.push(Number((finalQ / 1000).toFixed(2)));

    return {
      time: timeArr,
      altitude: altArr,
      velocity: velArr,
      acceleration: accArr,
      dynamicPressure: dynamicPressureArr,
      pitch: pitchArr,
      maxQ: maxQ,
      staging: stagingEvent,
      orbitInsertion: orbitInsertion,
      maxDynamicPressure: maxQval / 1000,
      flightTime: t,
      finalVelocity: v / 1000,
      finalAltitude: h / 1000,
      missionFailed: missionFailed,
      failReason: failReason
    };
  }

  // 导出
  global.TrajectoryPhysics = {
    airDensity: airDensity,
    gravity: gravity,
    calcAscent: calcAscent
  };

})(window);
