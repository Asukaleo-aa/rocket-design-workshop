/**
 * 模块二：发动机参数匹配
 * 负责左侧发动机参数控制、设计点参数显示、O/F 性能曲线 ECharts 图表
 */
(function(global) {
  'use strict';

  // ========== 私有变量 ==========
  var _store = null;
  var _chart = null;
  var _debounceTimers = {};

  // 图表 DOM 容器
  var _chartDom = null;

  // ========== 工具函数 ==========

  /**
   * 防抖函数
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

  // ========== 控件绑定 ==========

  /**
   * 绑定滑块到 Store
   */
  function bindSlider(sliderId, valueId, storePath, displayDecimals) {
    var slider = document.getElementById(sliderId);
    var valEl = document.getElementById(valueId);
    if (!slider) return;

    // 从 Store 初始化滑块位置和显示值（没有scale，直接用store值）
    var initialStoreVal = _store.get(storePath);
    if (initialStoreVal !== undefined && initialStoreVal !== null) {
      var initialRawVal = initialStoreVal;
      // 检查滑块范围
      var min = parseFloat(slider.min);
      var max = parseFloat(slider.max);
      if (initialRawVal < min) initialRawVal = min;
      if (initialRawVal > max) initialRawVal = max;
      slider.value = initialRawVal;
      if (valEl) {
        valEl.textContent = displayDecimals !== undefined
          ? Number(initialRawVal).toFixed(displayDecimals)
          : initialRawVal;
      }
    }

    slider.addEventListener('input', function() {
      var val = parseFloat(slider.value);

      // 更新显示
      if (valEl) {
        valEl.textContent = displayDecimals !== undefined
          ? Number(val).toFixed(displayDecimals)
          : val;
      }

      // 防抖写入 Store
      debounce('slider_' + sliderId, function() {
        _store.set(storePath, val);
      }, 50);
    });

    slider.addEventListener('change', function() {
      var val = parseFloat(slider.value);
      _store.set(storePath, val);
    });
  }

  /**
   * 初始化所有控件
   */
  function initControls() {
    // 推进剂选择
    var propSelect = document.getElementById('propellantSelect');
    if (propSelect) {
      // 从 Store 初始化推进剂选中状态
      var initialPropellant = _store.get('engine.propellant');
      if (initialPropellant) {
        propSelect.value = initialPropellant;
      }

      // 初始化时同步 O/F 滑块范围与当前推进剂匹配
      var initialProp = EnginePhysics.getPropellant(propSelect.value);
      var ofSlider = document.getElementById('ofRatio');
      if (ofSlider) {
        ofSlider.min = initialProp.ofMin;
        ofSlider.max = initialProp.ofMax;
        ofSlider.step = 0.1;
      }

      propSelect.addEventListener('change', function() {
        _store.set('engine.propellant', propSelect.value);

        // 切换推进剂时，调整 O/F 滑块范围
        var prop = EnginePhysics.getPropellant(propSelect.value);
        var ofSlider = document.getElementById('ofRatio');
        if (ofSlider) {
          ofSlider.min = prop.ofMin;
          ofSlider.max = prop.ofMax;
          ofSlider.step = 0.1;
          // 如果当前值超出范围，调整到最优值
          var currentOf = parseFloat(ofSlider.value);
          if (currentOf < prop.ofMin || currentOf > prop.ofMax) {
            ofSlider.value = prop.ofOpt;
            var ofValEl = document.getElementById('ofRatioVal');
            if (ofValEl) ofValEl.textContent = prop.ofOpt.toFixed(1);
            _store.set('engine.ofRatio', prop.ofOpt);
          }
        }
      });
    }

    // 混合比 O/F
    bindSlider('ofRatio', 'ofRatioVal', 'engine.ofRatio', 1);

    // 燃烧室压力
    bindSlider('chamberP', 'chamberPVal', 'engine.chamberPressure', 1);

    // 喷管面积比
    bindSlider('areaRatio', 'areaRatioVal', 'engine.areaRatio', 0);
  }

  // ========== 设计点参数更新 ==========

  /**
   * 更新设计点参数显示
   */
  function updateDesignPoint() {
    var engine = _store.get('engine');
    var ofRatio = engine.ofRatio;
    var chamberPressure = engine.chamberPressure;
    var areaRatio = engine.areaRatio;
    var propellant = engine.propellant;

    // 计算各项参数
    var ispSL = EnginePhysics.calcIspSL(ofRatio, chamberPressure, areaRatio, propellant);
    var ispVac = EnginePhysics.calcIspVac(ofRatio, chamberPressure, areaRatio, propellant);
    var cStar = EnginePhysics.calcCStar(ofRatio, chamberPressure, propellant);
    var gamma = EnginePhysics.estimateGamma(ofRatio, propellant);
    var cf = EnginePhysics.calcThrustCoefficient(gamma, areaRatio, chamberPressure, 0.101325);

    // 更新 DOM
    var elIspSL = document.getElementById('ispSL');
    if (elIspSL) elIspSL.textContent = ispSL.toFixed(1) + ' s';

    var elIspVac = document.getElementById('ispVac');
    if (elIspVac) elIspVac.textContent = ispVac.toFixed(1) + ' s';

    var elCStar = document.getElementById('cStar');
    if (elCStar) elCStar.textContent = Math.round(cStar) + ' m/s';

    var elCf = document.getElementById('cf');
    if (elCf) elCf.textContent = cf.toFixed(3);
  }

  // ========== ECharts 图表 ==========

  /**
   * 初始化 ECharts 图表
   */
  function initChart() {
    _chartDom = document.getElementById('engineChart');
    if (!_chartDom || typeof echarts === 'undefined') return;

    _chart = echarts.init(_chartDom);

    // 初次渲染
    renderChart();

    // 监听窗口大小变化和自定义 chart-resize 事件
    function handleChartResize() {
      debounce('chartResize', function() {
        if (_chart) _chart.resize();
      }, 100);
    }
    window.addEventListener('resize', handleChartResize);
    window.addEventListener('chart-resize', handleChartResize);
  }

  /**
   * 渲染/更新 ECharts 图表
   * 包含真空比冲、海平面比冲、相对推力三条曲线，以及设计点和最优点标注
   */
  function renderChart() {
    if (!_chart) return;

    var engine = _store.get('engine');
    var ofRatio = engine.ofRatio;
    var chamberPressure = engine.chamberPressure;
    var areaRatio = engine.areaRatio;
    var propellant = engine.propellant;

    // 扫描 O/F 范围数据
    var scan = EnginePhysics.scanOFRange(chamberPressure, areaRatio, propellant);
    var prop = EnginePhysics.getPropellant(propellant);

    // 颜色变量（从 CSS 变量读取，保持与整体风格一致）
    var colorAccent = cssVar('--accent') || '#ff7a2f';
    var colorAccent2 = cssVar('--accent2') || '#3aa3ff';
    var colorSuccess = cssVar('--success') || '#2dd36f';
    var colorMuted = cssVar('--muted') || '#9aa5bf';
    var colorInk = cssVar('--ink') || '#f2f5fb';
    var colorRule = cssVar('--rule') || '#1d2847';

    // 计算相对推力（归一化为百分比，用于右 Y 轴）
    var maxThrust = Math.max.apply(null, scan.thrust);
    var relThrust = scan.thrust.map(function(t) {
      return Number((t / maxThrust * 100).toFixed(1));
    });

    // 构造数据数组（[x, y] 形式，用于 value 类型 X 轴）
    var ispVacData = scan.ofValues.map(function(of, i) {
      return [of, scan.ispVac[i]];
    });
    var ispSLData = scan.ofValues.map(function(of, i) {
      return [of, scan.ispSL[i]];
    });
    var thrustData = scan.ofValues.map(function(of, i) {
      return [of, relThrust[i]];
    });

    // 富燃/富氧警告区范围（两端各 15% 范围）
    var ofRange = prop.ofMax - prop.ofMin;
    var warnLeftEnd = prop.ofMin + ofRange * 0.15;
    var warnRightStart = prop.ofMax - ofRange * 0.15;

    // ========== 图表配置 ==========
    var option = {
      backgroundColor: 'transparent',

      // 提示框
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(16, 24, 46, 0.95)',
        borderColor: colorRule,
        borderWidth: 1,
        textStyle: {
          color: colorInk,
          fontSize: 12
        },
        axisPointer: {
          type: 'cross'
        },
        formatter: function(params) {
          var ofVal = params[0].value[0];
          var html = '<div style="font-weight:600;margin-bottom:4px;">O/F = ' + Number(ofVal).toFixed(2) + '</div>';
          params.forEach(function(p) {
            var unit = p.seriesName.indexOf('比冲') >= 0 ? ' s' : '%';
            html += '<div style="display:flex;align-items:center;gap:6px;">'
              + '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + p.color + ';"></span>'
              + '<span>' + p.seriesName + ': <b>' + p.value[1] + unit + '</b></span>'
              + '</div>';
          });
          return html;
        }
      },

      // 图例
      legend: {
        top: 0,
        right: 10,
        textStyle: {
          color: colorMuted,
          fontSize: 11
        },
        itemWidth: 16,
        itemHeight: 10
      },

      // 网格布局
      grid: {
        left: 50,
        right: 55,
        top: 40,
        bottom: 40
      },

      // X 轴：O/F 混合比（数值轴）
      xAxis: {
        type: 'value',
        name: 'O/F 混合比',
        nameLocation: 'middle',
        nameGap: 25,
        nameTextStyle: {
          color: colorMuted,
          fontSize: 11
        },
        min: prop.ofMin,
        max: prop.ofMax,
        axisLine: { lineStyle: { color: colorRule } },
        axisTick: { lineStyle: { color: colorRule } },
        axisLabel: {
          color: colorMuted,
          fontSize: 10,
          formatter: function(val) { return val.toFixed(1); }
        },
        splitLine: { show: false }
      },

      // Y 轴（双轴）
      yAxis: [
        {
          // 左轴：比冲
          type: 'value',
          name: '比冲 (s)',
          nameTextStyle: { color: colorMuted, fontSize: 11 },
          axisLine: { show: true, lineStyle: { color: colorRule } },
          axisLabel: { color: colorMuted, fontSize: 10 },
          splitLine: {
            lineStyle: {
              color: colorRule,
              type: 'dashed',
              opacity: 0.5
            }
          }
        },
        {
          // 右轴：相对推力
          type: 'value',
          name: '相对推力 (%)',
          nameTextStyle: { color: colorMuted, fontSize: 11 },
          axisLine: { show: true, lineStyle: { color: colorRule } },
          axisLabel: {
            color: colorMuted,
            fontSize: 10,
            formatter: '{value}%'
          },
          splitLine: { show: false }
        }
      ],

      // 数据系列
      series: [
        {
          name: '真空比冲',
          type: 'line',
          yAxisIndex: 0,
          data: ispVacData,
          smooth: true,
          lineStyle: { width: 2, color: colorAccent },
          itemStyle: { color: colorAccent },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0, y: 0, x2: 0, y2: 1,
              colorStops: [
                { offset: 0, color: 'rgba(255,122,47,0.25)' },
                { offset: 1, color: 'rgba(255,122,47,0.02)' }
              ]
            }
          },
          symbol: 'none',
          z: 3,
          // 设计点垂直标注线
          markLine: {
            symbol: ['none', 'none'],
            lineStyle: {
              color: colorAccent,
              type: 'dashed',
              width: 1.5
            },
            label: {
              show: true,
              position: 'start',
              formatter: '设计点 O/F=' + ofRatio.toFixed(1),
              color: colorAccent,
              fontSize: 10,
              fontWeight: 600,
              backgroundColor: 'rgba(16,24,46,0.9)',
              padding: [2, 6],
              borderRadius: 3
            },
            data: [{ xAxis: ofRatio }]
          },
          // 富燃/富氧警告区
          markArea: {
            silent: true,
            data: [
              [
                { xAxis: prop.ofMin, itemStyle: { color: 'rgba(255,77,77,0.1)' } },
                { xAxis: warnLeftEnd }
              ],
              [
                { xAxis: warnRightStart, itemStyle: { color: 'rgba(255,193,7,0.1)' } },
                { xAxis: prop.ofMax }
              ]
            ]
          }
        },
        {
          name: '海平面比冲',
          type: 'line',
          yAxisIndex: 0,
          data: ispSLData,
          smooth: true,
          lineStyle: { width: 2, color: colorAccent2, type: 'dashed' },
          itemStyle: { color: colorAccent2 },
          symbol: 'none',
          z: 2,
          // 最优 O/F 垂直标注线
          markLine: {
            symbol: ['none', 'none'],
            lineStyle: {
              color: colorSuccess,
              type: 'dotted',
              width: 1,
              opacity: 0.7
            },
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: '最优 O/F=' + scan.ofOpt.toFixed(1),
              color: colorSuccess,
              fontSize: 9,
              backgroundColor: 'rgba(16,24,46,0.85)',
              padding: [2, 5],
              borderRadius: 3
            },
            data: [{ xAxis: scan.ofOpt }]
          }
        },
        {
          name: '相对推力',
          type: 'line',
          yAxisIndex: 1,
          data: thrustData,
          smooth: true,
          lineStyle: { width: 1.5, color: colorSuccess },
          itemStyle: { color: colorSuccess },
          symbol: 'none',
          opacity: 0.7,
          z: 1
        }
      ]
    };

    _chart.setOption(option, true);
  }

  // ========== 初始化 ==========

  /**
   * 模块初始化入口
   * @param {Store} store Store 实例
   */
  function init(store) {
    _store = store;

    // 初始化控件
    initControls();

    // 初始化图表
    initChart();

    // 初次更新设计点参数
    updateDesignPoint();

    // 订阅 engine 变化，重算并重绘
    _store.subscribe('engine', function() {
      updateDesignPoint();
      // 防抖重绘图表
      debounce('chartRender', function() {
        renderChart();
      }, 50);
    });
  }

  // 暴露到全局
  global.Module2Engine = {
    init: init
  };

})(window);
