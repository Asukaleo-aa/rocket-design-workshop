/**
 * 模块一：火箭构型定义
 * 负责左侧控制面板与 Store 的双向绑定、右侧火箭 SVG 实时渲染、信息面板数据更新
 */
(function(global) {
  'use strict';

  // ========== 私有变量 ==========
  var _store = null;
  var _rocketSvg = null;
  var _debounceTimers = {};

  // 重力加速度
  var g0 = 9.80665;

  // SVG 画布参数
  var SVG_W = 180;
  var SVG_H = 480;
  // 火箭中心 X 坐标
  var CENTER_X = SVG_W / 2;
  // 顶部留白
  var TOP_PAD = 30;
  // 底部尾焰预留
  var BOTTOM_PAD = 60;

  // ========== 工具函数 ==========

  /**
   * 防抖函数 — 滑块拖动时避免频繁触发重算
   * @param {string} key 防抖标识
   * @param {Function} fn 执行函数
   * @param {number} delay 延迟毫秒数
   */
  function debounce(key, fn, delay) {
    if (_debounceTimers[key]) {
      clearTimeout(_debounceTimers[key]);
    }
    _debounceTimers[key] = setTimeout(fn, delay);
  }

  /**
   * 获取 CSS 变量值
   */
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // ========== 滑块绑定 ==========

  /**
   * 绑定一个滑块到 Store 的指定路径
   * @param {string} sliderId 滑块元素 ID
   * @param {string} valueId 显示值元素 ID
   * @param {string} storePath Store 路径
   * @param {number} scale 缩放系数（滑块值 * scale = Store 值，例如 t -> kg 用 1000）
   * @param {number} displayDecimals 显示值小数位数
   */
  function bindSlider(sliderId, valueId, storePath, scale, displayDecimals) {
    var slider = document.getElementById(sliderId);
    var valEl = document.getElementById(valueId);
    if (!slider) return;

    // 从 Store 初始化滑块位置和显示值
    var initialStoreVal = _store.get(storePath);
    if (initialStoreVal !== undefined && initialStoreVal !== null) {
      var initialRawVal = initialStoreVal / scale;
      // 检查滑块范围
      var min = parseFloat(slider.min);
      var max = parseFloat(slider.max);
      if (initialRawVal < min) initialRawVal = min;
      if (initialRawVal > max) initialRawVal = max;
      slider.value = initialRawVal;
      if (valEl) {
        valEl.textContent = displayDecimals !== undefined
          ? initialRawVal.toFixed(displayDecimals)
          : initialRawVal;
      }
    }

    // 滑块输入事件（拖动中）
    slider.addEventListener('input', function() {
      var rawVal = parseFloat(slider.value);
      var storeVal = rawVal * scale;

      // 更新显示值
      if (valEl) {
        valEl.textContent = displayDecimals !== undefined
          ? rawVal.toFixed(displayDecimals)
          : rawVal;
      }

      // 防抖写入 Store
      debounce('slider_' + sliderId, function() {
        _store.set(storePath, storeVal);
      }, 50);
    });

    // 滑块 change 事件（拖动结束）— 立即写入，避免等待防抖
    slider.addEventListener('change', function() {
      var rawVal = parseFloat(slider.value);
      var storeVal = rawVal * scale;
      _store.set(storePath, storeVal);
    });
  }

  /**
   * 初始化所有滑块绑定
   */
  function initSliders() {
    // 总体参数
    bindSlider('fairingDiameter', 'fairingDiameterVal', 'rocket.fairingDiameter', 1, 1);
    bindSlider('payloadMass', 'payloadMassVal', 'rocket.payloadMass', 1, 0);

    // 一级参数（滑块单位 t / kN，Store 用 kg / N）
    bindSlider('s1Wet', 's1WetVal', 'rocket.stage1.wetMass', 1000, 0);
    bindSlider('s1Dry', 's1DryVal', 'rocket.stage1.dryMass', 1000, 0);
    bindSlider('s1Eng', 's1EngVal', 'rocket.stage1.engineCount', 1, 0);
    bindSlider('s1Thrust', 's1ThrustVal', 'rocket.stage1.thrustPerEngine', 1000, 0);

    // 二级参数
    bindSlider('s2Wet', 's2WetVal', 'rocket.stage2.wetMass', 1000, 0);
    bindSlider('s2Dry', 's2DryVal', 'rocket.stage2.dryMass', 1000, 1);
    bindSlider('s2Eng', 's2EngVal', 'rocket.stage2.engineCount', 1, 0);
    bindSlider('s2Thrust', 's2ThrustVal', 'rocket.stage2.thrustPerEngine', 1000, 0);

    // 三级参数
    bindSlider('s3Wet', 's3WetVal', 'rocket.stage3.wetMass', 1000, 1);
    bindSlider('s3Dry', 's3DryVal', 'rocket.stage3.dryMass', 1000, 1);
    bindSlider('s3Eng', 's3EngVal', 'rocket.stage3.engineCount', 1, 0);
    bindSlider('s3Thrust', 's3ThrustVal', 'rocket.stage3.thrustPerEngine', 1000, 0);
  }

  // ========== 级数选择器 ==========

  /**
   * 初始化级数分段选择器
   */
  function initStagesSelector() {
    var selector = document.getElementById('stagesSelector');
    if (!selector) return;

    var buttons = selector.querySelectorAll('button[data-stages]');
    var stage2Group = document.getElementById('stage2Group');
    var stage3Group = document.getElementById('stage3Group');

    buttons.forEach(function(btn) {
      btn.addEventListener('click', function() {
        var stages = parseInt(btn.getAttribute('data-stages'), 10);
        setStages(stages);
      });
    });

    // 根据 store 初始值同步 UI 状态
    var initialStages = _store.get('rocket.stages');
    setStages(initialStages);

    // 内部函数：设置级数并更新 UI
    function setStages(stages) {
      // 更新按钮激活状态
      buttons.forEach(function(b) {
        var s = parseInt(b.getAttribute('data-stages'), 10);
        if (s === stages) {
          b.classList.add('active');
        } else {
          b.classList.remove('active');
        }
      });

      // 显示/隐藏各级参数组
      if (stage2Group) {
        stage2Group.style.display = stages >= 2 ? '' : 'none';
      }
      if (stage3Group) {
        stage3Group.style.display = stages >= 3 ? '' : 'none';
      }

      // 写入 Store
      _store.set('rocket.stages', stages);
    }
  }

  // ========== SVG 火箭渲染 ==========

  /**
   * 初始化 SVG 容器
   */
  function initSvg() {
    _rocketSvg = document.getElementById('rocketSvg');
    if (!_rocketSvg) return;

    // 清空并设置 viewBox
    _rocketSvg.innerHTML = '';
    _rocketSvg.setAttribute('viewBox', '0 0 ' + SVG_W + ' ' + SVG_H);
  }

  /**
   * 创建 SVG 元素的工具函数
   */
  function svgEl(tag, attrs) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (var key in attrs) {
      if (attrs.hasOwnProperty(key)) {
        el.setAttribute(key, attrs[key]);
      }
    }
    return el;
  }

  /**
   * 根据当前火箭参数渲染 SVG 火箭轮廓
   */
  function renderRocketSvg() {
    if (!_rocketSvg) return;

    var rocket = _store.get('rocket');
    var stages = rocket.stages;

    // 清空
    _rocketSvg.innerHTML = '';

    // 定义渐变
    var defs = svgEl('defs', {});

    // 箭体银色渐变
    var bodyGrad = svgEl('linearGradient', {
      id: 'bodyGrad',
      x1: '0%', y1: '0%', x2: '100%', y2: '0%'
    });
    bodyGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#c8d0e0' }));
    bodyGrad.appendChild(svgEl('stop', { offset: '30%', 'stop-color': '#f0f4fa' }));
    bodyGrad.appendChild(svgEl('stop', { offset: '70%', 'stop-color': '#e8ecf4' }));
    bodyGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#a8b4c8' }));
    defs.appendChild(bodyGrad);

    // 级间段渐变（稍暗）
    var interGrad = svgEl('linearGradient', {
      id: 'interGrad',
      x1: '0%', y1: '0%', x2: '100%', y2: '0%'
    });
    interGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#8892a8' }));
    interGrad.appendChild(svgEl('stop', { offset: '50%', 'stop-color': '#b0bac8' }));
    interGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#788498' }));
    defs.appendChild(interGrad);

    // 尾焰渐变
    var flameGrad = svgEl('linearGradient', {
      id: 'flameGrad',
      x1: '0%', y1: '0%', x2: '0%', y2: '100%'
    });
    flameGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#fff3e0' }));
    flameGrad.appendChild(svgEl('stop', { offset: '30%', 'stop-color': '#ffb347' }));
    flameGrad.appendChild(svgEl('stop', { offset: '70%', 'stop-color': '#ff7a2f' }));
    flameGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#ff4d4d', 'stop-opacity': '0.3' }));
    defs.appendChild(flameGrad);

    // 整流罩渐变
    var fairingGrad = svgEl('linearGradient', {
      id: 'fairingGrad',
      x1: '0%', y1: '0%', x2: '100%', y2: '0%'
    });
    fairingGrad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#d0d8e8' }));
    fairingGrad.appendChild(svgEl('stop', { offset: '50%', 'stop-color': '#f5f8fc' }));
    fairingGrad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#b8c4d8' }));
    defs.appendChild(fairingGrad);

    _rocketSvg.appendChild(defs);

    // ---- 计算各级尺寸 ----
    // 箭体宽度（基于整流罩直径，做视觉缩放）
    var fairingDiameter = rocket.fairingDiameter;
    var bodyWidth = Math.min(50, Math.max(20, fairingDiameter * 6)); // 视觉宽度
    var halfW = bodyWidth / 2;

    // 有效可用高度（去掉顶部留白和底部尾焰区）
    var availableH = SVG_H - TOP_PAD - BOTTOM_PAD;

    // 计算各级总质量（用于分配高度比例）
    var stageMasses = [];
    stageMasses.push(rocket.stage1.wetMass);
    if (stages >= 2) stageMasses.push(rocket.stage2.wetMass);
    if (stages >= 3) stageMasses.push(rocket.stage3.wetMass);

    var totalStageMass = stageMasses.reduce(function(a, b) { return a + b; }, 0);

    // 整流罩高度
    var fairingH = bodyWidth * 1.8;

    // 各级高度（按质量比例分配剩余空间）
    var remainingH = availableH - fairingH;
    var stageHeights = [];
    for (var i = 0; i < stages; i++) {
      var h = Math.max(30, remainingH * stageMasses[i] / totalStageMass);
      stageHeights.push(h);
    }

    // 级间段高度
    var interH = 8;

    // ---- 绘制顺序：从顶到底 ----
    var currentY = TOP_PAD;

    // 1. 整流罩（圆锥形 + 圆柱段）
    var fairingCylH = fairingH * 0.4; // 圆柱段
    var fairingConeH = fairingH * 0.6; // 圆锥段

    // 整流罩圆柱段
    _rocketSvg.appendChild(svgEl('rect', {
      x: CENTER_X - halfW,
      y: currentY + fairingConeH,
      width: bodyWidth,
      height: fairingCylH,
      fill: 'url(#fairingGrad)',
      rx: '2'
    }));

    // 整流罩圆锥段（用多边形）
    var conePoints = [
      [CENTER_X, currentY],
      [CENTER_X + halfW, currentY + fairingConeH],
      [CENTER_X - halfW, currentY + fairingConeH]
    ].map(function(p) { return p.join(','); }).join(' ');
    _rocketSvg.appendChild(svgEl('polygon', {
      points: conePoints,
      fill: 'url(#fairingGrad)'
    }));

    // 整流罩分瓣线
    _rocketSvg.appendChild(svgEl('line', {
      x1: CENTER_X,
      y1: currentY + 5,
      x2: CENTER_X,
      y2: currentY + fairingConeH + fairingCylH - 3,
      stroke: '#8a94a8',
      'stroke-width': '1',
      'stroke-dasharray': '3,2',
      opacity: '0.6'
    }));

    currentY += fairingH;

    // 2. 各级箭体（从顶部的最后一级到底部的第一级）
    // stageHeights[0] 是一级质量，对应最底部；stageHeights[stages-1] 是最上面一级
    // 所以我们倒序绘制：先画最上面的级（三级或二级）
    var stageConfigs = [];
    if (stages >= 3) {
      stageConfigs.push({ key: 'stage3', data: rocket.stage3, h: stageHeights[2], num: 3 });
    }
    if (stages >= 2) {
      stageConfigs.push({ key: 'stage2', data: rocket.stage2, h: stageHeights[1], num: 2 });
    }
    stageConfigs.push({ key: 'stage1', data: rocket.stage1, h: stageHeights[0], num: 1 });

    // 绘制各级
    for (var s = 0; s < stageConfigs.length; s++) {
      var sc = stageConfigs[s];
      var stageH = sc.h;

      // 级间段（除了最上面那级）
      if (s > 0) {
        _rocketSvg.appendChild(svgEl('rect', {
          x: CENTER_X - halfW + 2,
          y: currentY,
          width: bodyWidth - 4,
          height: interH,
          fill: 'url(#interGrad)',
          rx: '1'
        }));
        currentY += interH;
      }

      // 箭体主体
      _rocketSvg.appendChild(svgEl('rect', {
        x: CENTER_X - halfW,
        y: currentY,
        width: bodyWidth,
        height: stageH,
        fill: 'url(#bodyGrad)',
        rx: '3'
      }));

      // 箭体环向条纹
      var stripeCount = Math.floor(stageH / 25);
      for (var st = 1; st < stripeCount; st++) {
        var sy = currentY + stageH * st / stripeCount;
        _rocketSvg.appendChild(svgEl('line', {
          x1: CENTER_X - halfW + 2,
          y1: sy,
          x2: CENTER_X + halfW - 2,
          y2: sy,
          stroke: '#a0aac0',
          'stroke-width': '0.8',
          opacity: '0.5'
        }));
      }

      // 级号标注
      var labelY = currentY + stageH / 2;
      var labelEl = svgEl('text', {
        x: CENTER_X + halfW + 8,
        y: labelY + 3,
        fill: cssVar('--muted'),
        'font-size': '10',
        'font-family': 'monospace',
        opacity: '0.8'
      });
      labelEl.textContent = 'S' + sc.num;
      _rocketSvg.appendChild(labelEl);

      // 一级添加尾翼
      if (sc.num === 1) {
        var finH = stageH * 0.35;
        var finW = bodyWidth * 0.35;
        var finY = currentY + stageH - finH;

        // 左尾翼
        var leftFinPoints = [
          [CENTER_X - halfW, finY + finH * 0.3],
          [CENTER_X - halfW - finW, currentY + stageH + 5],
          [CENTER_X - halfW, currentY + stageH]
        ].map(function(p) { return p.join(','); }).join(' ');
        _rocketSvg.appendChild(svgEl('polygon', {
          points: leftFinPoints,
          fill: cssVar('--accent'),
          opacity: '0.9'
        }));

        // 右尾翼
        var rightFinPoints = [
          [CENTER_X + halfW, finY + finH * 0.3],
          [CENTER_X + halfW + finW, currentY + stageH + 5],
          [CENTER_X + halfW, currentY + stageH]
        ].map(function(p) { return p.join(','); }).join(' ');
        _rocketSvg.appendChild(svgEl('polygon', {
          points: rightFinPoints,
          fill: cssVar('--accent'),
          opacity: '0.9'
        }));
      }

      currentY += stageH;
    }

    // 3. 发动机喷口（一级底部）
    var engineCount = rocket.stage1.engineCount;
    var engineW = Math.min(12, bodyWidth * 0.25);
    var engineH = 12;
    var engineSpacing = engineW + 3;
    var totalEngineW = engineCount * engineW + (engineCount - 1) * 3;
    var engineStartX = CENTER_X - totalEngineW / 2;

    for (var e = 0; e < engineCount; e++) {
      var ex = engineStartX + e * engineSpacing;
      // 喷口
      _rocketSvg.appendChild(svgEl('rect', {
        x: ex,
        y: currentY - 2,
        width: engineW,
        height: engineH,
        fill: '#3a3f4c',
        rx: '2'
      }));
      // 喷口内圈
      _rocketSvg.appendChild(svgEl('rect', {
        x: ex + 1.5,
        y: currentY,
        width: engineW - 3,
        height: engineH - 3,
        fill: '#1a1d26',
        rx: '1'
      }));
    }

    // 4. 尾焰（基础高度随推力变化，动画由 CSS 实现呼吸效果）
    var thrustFactor = Math.min(1.5, Math.max(0.5, rocket.stage1.thrustPerEngine / 1000000));
    var flameH = 30 + thrustFactor * 15;
    var flameW = totalEngineW * 0.8;

    // 外层尾焰
    var flameOuter = svgEl('path', {
      d: 'M ' + (CENTER_X - flameW / 2) + ' ' + (currentY + engineH) +
         ' Q ' + CENTER_X + ' ' + (currentY + engineH + flameH * 0.6) +
         ' ' + (CENTER_X - flameW / 3) + ' ' + (currentY + engineH + flameH) +
         ' L ' + (CENTER_X + flameW / 3) + ' ' + (currentY + engineH + flameH) +
         ' Q ' + CENTER_X + ' ' + (currentY + engineH + flameH * 0.6) +
         ' ' + (CENTER_X + flameW / 2) + ' ' + (currentY + engineH) + ' Z',
      fill: 'url(#flameGrad)',
      opacity: '0.85',
      class: 'flame-outer'
    });
    _rocketSvg.appendChild(flameOuter);

    // 内层尾焰（更亮）
    var innerFlameW = flameW * 0.5;
    var innerFlameH = flameH * 0.7;
    var flameInner = svgEl('path', {
      d: 'M ' + (CENTER_X - innerFlameW / 2) + ' ' + (currentY + engineH) +
         ' Q ' + CENTER_X + ' ' + (currentY + engineH + innerFlameH * 0.5) +
         ' ' + (CENTER_X - innerFlameW / 3) + ' ' + (currentY + engineH + innerFlameH) +
         ' L ' + (CENTER_X + innerFlameW / 3) + ' ' + (currentY + engineH + innerFlameH) +
         ' Q ' + CENTER_X + ' ' + (currentY + engineH + innerFlameH * 0.5) +
         ' ' + (CENTER_X + innerFlameW / 2) + ' ' + (currentY + engineH) + ' Z',
      fill: '#fff3e0',
      opacity: '0.9',
      class: 'flame-inner'
    });
    _rocketSvg.appendChild(flameInner);

    // 5. 质量比例刻度尺（右侧）
    var scaleX = SVG_W - 15;
    var scaleTop = TOP_PAD + fairingH;
    var scaleBottom = currentY - 2;
    var scaleH = scaleBottom - scaleTop;

    _rocketSvg.appendChild(svgEl('line', {
      x1: scaleX,
      y1: scaleTop,
      x2: scaleX,
      y2: scaleBottom,
      stroke: cssVar('--muted'),
      'stroke-width': '1',
      opacity: '0.3'
    }));

    // 刻度
    for (var t = 0; t <= 4; t++) {
      var ty = scaleTop + scaleH * t / 4;
      _rocketSvg.appendChild(svgEl('line', {
        x1: scaleX - 3,
        y1: ty,
        x2: scaleX + 3,
        y2: ty,
        stroke: cssVar('--muted'),
        'stroke-width': '1',
        opacity: '0.4'
      }));
    }
  }

  // ========== 信息面板更新 ==========

  /**
   * 更新信息面板和顶部徽章
   */
  function updateInfoPanel() {
    var rocket = _store.get('rocket');
    var stages = rocket.stages;

    // 总起飞质量（kg -> t）
    var totalMass = rocket.stage1.wetMass;
    if (stages >= 2) totalMass += rocket.stage2.wetMass;
    if (stages >= 3) totalMass += rocket.stage3.wetMass;
    totalMass += rocket.payloadMass;
    var totalMassT = totalMass / 1000;

    // 起飞推重比（一级海平面总推力 / 总质量 * g0）
    var totalThrustN = rocket.stage1.thrustPerEngine * rocket.stage1.engineCount;
    var twr = totalThrustN / (totalMass * g0);

    // 一级质量比（湿重/干重）
    var massRatio = rocket.stage1.wetMass / rocket.stage1.dryMass;

    // 总发动机数
    var totalEng = rocket.stage1.engineCount;
    if (stages >= 2) totalEng += rocket.stage2.engineCount;
    if (stages >= 3) totalEng += rocket.stage3.engineCount;

    // 比冲（从发动机物理模型计算，与模块二联动）
    var engine = _store.get('engine');
    var ispSL = 0, ispVac = 0;
    if (engine && window.EnginePhysics) {
      ispSL = EnginePhysics.calcIspSL(
        engine.ofRatio, engine.chamberPressure,
        engine.areaRatio, engine.propellant
      );
      ispVac = EnginePhysics.calcIspVac(
        engine.ofRatio, engine.chamberPressure,
        engine.areaRatio, engine.propellant
      );
    }

    // 更新 DOM
    var infoTotalMass = document.getElementById('infoTotalMass');
    if (infoTotalMass) infoTotalMass.textContent = totalMassT.toFixed(1) + ' t';

    var infoTWR = document.getElementById('infoTWR');
    if (infoTWR) infoTWR.textContent = twr.toFixed(2);

    var infoMassRatio = document.getElementById('infoMassRatio');
    if (infoMassRatio) infoMassRatio.textContent = massRatio.toFixed(2);

    var infoEngCount = document.getElementById('infoEngCount');
    if (infoEngCount) infoEngCount.textContent = totalEng + ' 台';

    // 比冲信息（来自模块二发动机模型）
    var infoIspSL = document.getElementById('infoIspSL');
    if (infoIspSL) infoIspSL.textContent = ispSL > 0 ? ispSL.toFixed(1) + ' s' : '—';

    var infoIspVac = document.getElementById('infoIspVac');
    if (infoIspVac) infoIspVac.textContent = ispVac > 0 ? ispVac.toFixed(1) + ' s' : '—';

    // 顶部徽章
    var badge = document.getElementById('totalMassBadge');
    if (badge) badge.textContent = '总质量 ' + totalMassT.toFixed(0) + ' t';
  }

  // ========== 初始化 ==========

  /**
   * 模块初始化入口
   * @param {Store} store Store 实例
   */
  function init(store) {
    _store = store;

    // 初始化控件
    initStagesSelector();
    initSliders();

    // 初始化 SVG
    initSvg();

    // 初次渲染
    renderRocketSvg();
    updateInfoPanel();

    // 订阅 rocket 变化，更新 SVG 和信息面板
    _store.subscribe('rocket', function() {
      renderRocketSvg();
      updateInfoPanel();
    });

    // 订阅 engine 变化，更新信息面板中的比冲数据（与模块二联动）
    _store.subscribe('engine', function() {
      updateInfoPanel();
    });

    // 监听窗口大小变化，重绘 SVG
    window.addEventListener('resize', function() {
      debounce('resize', function() {
        renderRocketSvg();
      }, 100);
    });
  }

  // 暴露到全局
  global.Module1Config = {
    init: init
  };

})(window);
