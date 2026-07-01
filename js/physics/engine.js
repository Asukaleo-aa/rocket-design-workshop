/**
 * 发动机热力学模型
 * 基于简化的喷管流动模型，计算 Isp、推力、特征速度等参数
 * 支持液氧甲烷、液氧煤油、液氧液氢三种推进剂
 */
(function(global) {
  'use strict';

  var g0 = 9.80665; // m/s^2

  // 推进剂参数（近似值，基于化学平衡计算）
  // Tc: 燃烧室温度 (K)
  // gamma: 比热比
  // M: 摩尔质量 (kg/kmol)
  // ofOpt: 最优混合比
  // cStarRef: 参考特征速度 (m/s) at Pc=10MPa
  var propellants = {
    'LOX/LCH4': {
      name: '液氧/甲烷',
      ofMin: 2.0,
      ofMax: 5.0,
      ofOpt: 3.4,
      TcRef: 3600,   // K at O/F=3.4, Pc=10MPa
      gammaRef: 1.20,
      MRef: 19.5,    // kg/kmol
      cStarRef: 1850, // m/s
      density: 830   // kg/m^3 (approximate)
    },
    'LOX/RP1': {
      name: '液氧/煤油',
      ofMin: 1.5,
      ofMax: 4.0,
      ofOpt: 2.6,
      TcRef: 3700,
      gammaRef: 1.22,
      MRef: 21.0,
      cStarRef: 1780,
      density: 1000
    },
    'LOX/LH2': {
      name: '液氧/液氢',
      ofMin: 3.0,
      ofMax: 8.0,
      ofOpt: 5.5,
      TcRef: 3300,
      gammaRef: 1.26,
      MRef: 10.5,
      cStarRef: 2400,
      density: 350
    }
  };

  /**
   * 获取推进剂参数
   */
  function getPropellant(name) {
    return propellants[name] || propellants['LOX/LCH4'];
  }

  /**
   * 计算特征速度 c*
   * c* = f(O/F, Pc)
   * 简化模型：基于参考值，随 O/F 呈钟形曲线变化，随 Pc 微弱变化
   */
  function calcCStar(ofRatio, chamberPressure, propellantName) {
    var prop = getPropellant(propellantName);

    // O/F 对 c* 的影响：钟形曲线，最优在 ofOpt
    // 用高斯函数近似
    var sigma = (prop.ofMax - prop.ofMin) / 3.5;
    var ofFactor = Math.exp(-Math.pow(ofRatio - prop.ofOpt, 2) / (2 * sigma * sigma));

    // Pc 对 c* 的影响：微弱对数关系，Pc 增加 c* 略有增加
    var pcFactor = 1 + 0.02 * Math.log(chamberPressure / 10);

    return prop.cStarRef * ofFactor * pcFactor;
  }

  /**
   * 计算推力系数 Cf
   * Cf = f(gamma, Pe/Pc, Ae/At, Pa/Pc)
   * 基于等熵喷管流动模型
   * @param {number} gamma 比热比
   * @param {number} areaRatio 喷管面积比 Ae/At
   * @param {number} chamberPressure 燃烧室压力 (MPa)
   * @param {number} ambientPressure 环境/背压 (MPa)，默认海平面
   */
  function calcThrustCoefficient(gamma, areaRatio, chamberPressure, ambientPressure) {
    if (!ambientPressure) ambientPressure = 0.101325; // 海平面大气压 MPa

    // 1. 由面积比估算出口马赫数
    var Me = estimateMachFromAreaRatio(gamma, areaRatio);

    // 2. 由等熵关系计算出口压力比 Pe/Pc
    // Pe/Pc = (1 + (gamma-1)/2 * Me^2)^(-gamma/(gamma-1))
    var peOverPc = Math.pow(1 + (gamma - 1) / 2 * Me * Me, -gamma / (gamma - 1));

    // 3. 理想推力系数（动量推力部分）
    // Cf_id = sqrt(2*gamma^2/(gamma-1) * (2/(gamma+1))^((gamma+1)/(gamma-1)) * (1 - (Pe/Pc)^((gamma-1)/gamma)))
    var term1 = 2 * gamma * gamma / (gamma - 1);
    var term2 = Math.pow(2 / (gamma + 1), (gamma + 1) / (gamma - 1));
    var term3 = 1 - Math.pow(peOverPc, (gamma - 1) / gamma);
    var cfIdeal = Math.sqrt(term1 * term2 * term3);

    // 4. 压力推力项：(Pe - Pa)/Pc * Ae/At = (Pe/Pc - Pa/Pc) * Ae/At
    var paOverPc = ambientPressure / chamberPressure;
    var cfPressure = (peOverPc - paOverPc) * areaRatio;

    // 5. 总推力系数 = 理想推力系数 + 压力推力项
    var cf = cfIdeal + cfPressure;

    // 6. 损失修正（摩擦、散热、非平衡等）
    cf *= 0.96;

    return Math.max(0.5, cf);
  }

  /**
   * 从面积比估算出口马赫数（简化）
   */
  function estimateMachFromAreaRatio(gamma, areaRatio) {
    // 简化：超音速段，Me ≈ 1 + k*ln(Ae/At)
    var k = 0.6;
    return 1 + k * Math.log(areaRatio);
  }

  /**
   * 估算比热比 gamma 随 O/F 的变化
   */
  function estimateGamma(ofRatio, propellantName) {
    var prop = getPropellant(propellantName);
    // 简化：偏离最优混合比，gamma 略有变化
    var delta = Math.abs(ofRatio - prop.ofOpt) / (prop.ofMax - prop.ofMin);
    return prop.gammaRef * (1 + 0.03 * delta);
  }

  /**
   * 计算海平面比冲 Isp (s)
   */
  function calcIspSL(ofRatio, chamberPressure, areaRatio, propellantName) {
    var cStar = calcCStar(ofRatio, chamberPressure, propellantName);
    var gamma = estimateGamma(ofRatio, propellantName);
    var cf = calcThrustCoefficient(gamma, areaRatio, chamberPressure, 0.101325);
    return cStar * cf / g0;
  }

  /**
   * 计算真空比冲 Isp (s)
   */
  function calcIspVac(ofRatio, chamberPressure, areaRatio, propellantName) {
    var cStar = calcCStar(ofRatio, chamberPressure, propellantName);
    var gamma = estimateGamma(ofRatio, propellantName);
    var cf = calcThrustCoefficient(gamma, areaRatio, chamberPressure, 0.000001); // 近似真空
    return cStar * cf / g0;
  }

  /**
   * 计算推力 (N)
   * F = mdot * Isp * g0
   * 或 F = Pc * At * Cf
   */
  function calcThrust(chamberPressure, throatArea, ofRatio, areaRatio, propellantName, exitPressure) {
    var gamma = estimateGamma(ofRatio, propellantName);
    var cf = calcThrustCoefficient(gamma, areaRatio, chamberPressure, exitPressure || 0.101325);
    return chamberPressure * 1e6 * throatArea * cf; // Pc in Pa, At in m^2 -> F in N
  }

  /**
   * 计算质量流量 (kg/s)
   * mdot = Pc * At / c*
   */
  function calcMassFlowRate(chamberPressure, throatArea, ofRatio, propellantName) {
    var cStar = calcCStar(ofRatio, chamberPressure, propellantName);
    return chamberPressure * 1e6 * throatArea / cStar; // Pc in Pa
  }

  /**
   * 生成 O/F 扫描数据（用于绘制曲线）
   * 返回 { ofValues, ispSL, ispVac, thrust }
   */
  function scanOFRange(chamberPressure, areaRatio, propellantName) {
    var prop = getPropellant(propellantName);
    var n = 100;
    var ofValues = [];
    var ispSL = [];
    var ispVac = [];
    var thrust = [];
    var cStarArr = [];

    for (var i = 0; i <= n; i++) {
      var of = prop.ofMin + (prop.ofMax - prop.ofMin) * i / n;
      ofValues.push(Number(of.toFixed(2)));
      ispSL.push(Number(calcIspSL(of, chamberPressure, areaRatio, propellantName).toFixed(1)));
      ispVac.push(Number(calcIspVac(of, chamberPressure, areaRatio, propellantName).toFixed(1)));
      // 推力用相对值（假设 At 固定）
      var cs = calcCStar(of, chamberPressure, propellantName);
      cStarArr.push(Number(cs.toFixed(0)));
      var gamma = estimateGamma(of, propellantName);
      var cf = calcThrustCoefficient(gamma, areaRatio, chamberPressure, 0.101325);
      thrust.push(Number((cs * cf).toFixed(0))); // 相对推力（c* * Cf）
    }

    return {
      ofValues: ofValues,
      ispSL: ispSL,
      ispVac: ispVac,
      thrust: thrust,
      cStar: cStarArr,
      ofOpt: prop.ofOpt
    };
  }

  // 导出
  global.EnginePhysics = {
    g0: g0,
    propellants: propellants,
    getPropellant: getPropellant,
    calcCStar: calcCStar,
    calcThrustCoefficient: calcThrustCoefficient,
    calcIspSL: calcIspSL,
    calcIspVac: calcIspVac,
    calcThrust: calcThrust,
    calcMassFlowRate: calcMassFlowRate,
    scanOFRange: scanOFRange,
    estimateGamma: estimateGamma
  };

})(window);
