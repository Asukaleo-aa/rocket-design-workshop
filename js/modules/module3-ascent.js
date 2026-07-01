/**
 * 模块三：上升段弹道评估
 * 基于重力转弯模型计算上升段弹道，实时更新指标卡片和 ECharts 图表
 */
(function(global) {
  'use strict';

  // ===== 工具函数 =====

  /**
   * 防抖函数
   * @param {Function} fn 要执行的函数
   * @param {Number} delay 延迟毫秒数
   * @returns {Function} 防抖后的函数
   */
  function debounce(fn, delay) {
    var timer = null;
    return function() {
      var args = arguments;
      var self = this;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function() {
        fn.apply(self, args);
      }, delay);
    };
  }

  /**
   * 从 CSS 变量中获取颜色值
   * @param {String} name 变量名，如 '--accent'
   * @returns {String} 颜色值
   */
  function getCssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // ===== 模块主体 =====

  var Module3Ascent = {
    /**
     * 初始化模块
     * @param {Store} store 全局状态管理实例
     */
    init: function(store) {
      var self = this;
      this.store = store;
      this.chart = null;

      // 缓存 DOM 元素
      this.$orbitVel = document.getElementById('mOrbitVel');
      this.$orbitAlt = document.getElementById('mOrbitAlt');
      this.$flightTime = document.getElementById('mFlightTime');
      this.$maxQ = document.getElementById('mMaxQ');
      this.$chartDom = document.getElementById('ascentChart');

      // 初始化 ECharts 图表
      this._initChart();

      // 防抖计算函数
      this._debouncedCalc = debounce(function() {
        self._calculateAscent();
      }, 200);

      // 订阅 rocket 和 engine 的变化
      store.subscribeMany(['rocket', 'engine'], function() {
        self._debouncedCalc();
      });

      // 监听窗口 resize 和自定义 chart-resize 事件，自适应图表
      function handleResize() {
        if (self.chart) {
          self.chart.resize();
        }
      }
      window.addEventListener('resize', handleResize);
      window.addEventListener('chart-resize', handleResize);

      // 初始计算一次
      this._calculateAscent();
    },

    /**
     * 初始化 ECharts 图表
     */
    _initChart: function() {
      if (!this.$chartDom || typeof echarts === 'undefined') return;

      this.chart = echarts.init(this.$chartDom);

      // 获取主题颜色
      var accent = getCssVar('--accent') || '#ff7a2f';
      var accent2 = getCssVar('--accent2') || '#3aa3ff';
      var ink = getCssVar('--ink') || '#f2f5fb';
      var muted = getCssVar('--muted') || '#9aa5bf';
      var warning = getCssVar('--warning') || '#ffc107';
      var success = getCssVar('--success') || '#2dd36f';
      var rule = getCssVar('--rule') || '#1d2847';

      var option = {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          backgroundColor: 'rgba(16, 24, 46, 0.95)',
          borderColor: rule,
          borderWidth: 1,
          textStyle: {
            color: ink,
            fontSize: 12
          },
          axisPointer: {
            type: 'cross',
            lineStyle: {
              color: muted,
              type: 'dashed'
            }
          },
          formatter: function(params) {
            var t = params[0].axisValue;
            var html = '<div style="font-weight:600;margin-bottom:6px;">时间: ' + t + ' s</div>';
            params.forEach(function(p) {
              var unit = p.seriesName === '高度' ? ' km' : ' km/s';
              html += '<div style="display:flex;align-items:center;gap:6px;">';
              html += '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + p.color + ';"></span>';
              html += '<span>' + p.seriesName + ': <b>' + p.value + '</b>' + unit + '</span>';
              html += '</div>';
            });
            return html;
          }
        },
        legend: {
          data: ['高度', '速度'],
          top: 0,
          right: 10,
          textStyle: {
            color: muted,
            fontSize: 12
          },
          itemWidth: 14,
          itemHeight: 8
        },
        grid: {
          left: 50,
          right: 55,
          top: 35,
          bottom: 35
        },
        xAxis: {
          type: 'category',
          name: '时间 (s)',
          nameTextStyle: {
            color: muted,
            fontSize: 11
          },
          nameGap: 8,
          axisLine: {
            lineStyle: { color: rule }
          },
          axisLabel: {
            color: muted,
            fontSize: 11
          },
          splitLine: {
            show: false
          }
        },
        yAxis: [
          {
            type: 'value',
            name: '高度 (km)',
            nameTextStyle: {
              color: accent2,
              fontSize: 11
            },
            nameGap: 6,
            axisLine: {
              show: true,
              lineStyle: { color: accent2 }
            },
            axisLabel: {
              color: muted,
              fontSize: 11
            },
            splitLine: {
              lineStyle: {
                color: rule,
                type: 'dashed'
              }
            }
          },
          {
            type: 'value',
            name: '速度 (km/s)',
            nameTextStyle: {
              color: accent,
              fontSize: 11
            },
            nameGap: 6,
            axisLine: {
              show: true,
              lineStyle: { color: accent }
            },
            axisLabel: {
              color: muted,
              fontSize: 11
            },
            splitLine: {
              show: false
            }
          }
        ],
        series: [
          {
            name: '高度',
            type: 'line',
            yAxisIndex: 0,
            data: [],
            smooth: true,
            symbol: 'none',
            lineStyle: {
              color: accent2,
              width: 2
            },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0, y: 0, x2: 0, y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(58, 163, 255, 0.25)' },
                  { offset: 1, color: 'rgba(58, 163, 255, 0.02)' }
                ]
              }
            },
            markPoint: {
              symbol: 'pin',
              symbolSize: 40,
              label: {
                fontSize: 10,
                fontWeight: 600
              },
              data: []
            }
          },
          {
            name: '速度',
            type: 'line',
            yAxisIndex: 1,
            data: [],
            smooth: true,
            symbol: 'none',
            lineStyle: {
              color: accent,
              width: 2
            }
          }
        ]
      };

      this.chart.setOption(option);
    },

    /**
     * 计算上升段弹道并更新 UI
     */
    _calculateAscent: function() {
      var store = this.store;
      var rocket = store.get('rocket');
      var engine = store.get('engine');

      // 调用物理模型计算
      var result = TrajectoryPhysics.calcAscent(rocket, engine);

      // 存入 store
      store.set('ascent', result);

      // 更新指标卡片
      this._updateMetrics(result);

      // 更新图表
      this._updateChart(result);
    },

    /**
     * 更新顶部四个指标卡片
     * @param {Object} result 计算结果
     */
    _updateMetrics: function(result) {
      // 入轨速度：如果成功入轨用入轨点速度，否则用最终速度
      var orbitVel = result.orbitInsertion
        ? result.orbitInsertion.velocity
        : result.finalVelocity;
      this.$orbitVel.textContent = orbitVel.toFixed(2);

      // 入轨高度
      var orbitAlt = result.orbitInsertion
        ? result.orbitInsertion.altitude
        : result.finalAltitude;
      this.$orbitAlt.textContent = orbitAlt.toFixed(1);

      // 飞行时间
      this.$flightTime.textContent = result.flightTime.toFixed(1);

      // 最大动压
      this.$maxQ.textContent = result.maxDynamicPressure.toFixed(1);
    },

    /**
     * 在时间数组中找到最接近目标时间的索引
     * @param {Array} timeArr 时间数组
     * @param {Number} targetTime 目标时间
     * @returns {Number} 最近的索引
     */
    _findClosestTimeIndex: function(timeArr, targetTime) {
      if (!timeArr || timeArr.length === 0) return 0;
      var closestIdx = 0;
      var minDiff = Math.abs(timeArr[0] - targetTime);
      for (var i = 1; i < timeArr.length; i++) {
        var diff = Math.abs(timeArr[i] - targetTime);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = i;
        }
      }
      return closestIdx;
    },

    /**
     * 更新 ECharts 图表
     * @param {Object} result 计算结果
     */
    _updateChart: function(result) {
      if (!this.chart) return;

      var warning = getCssVar('--warning') || '#ffc107';
      var accent = getCssVar('--accent') || '#ff7a2f';
      var success = getCssVar('--success') || '#2dd36f';
      var danger = getCssVar('--danger') || '#ff4d4d';

      // 构造高度曲线的标注点
      // 使用 xAxis 索引（数字）确保 markPoint 能正确显示
      var markPoints = [];

      // 最大动压点
      if (result.maxQ) {
        var qIdx = this._findClosestTimeIndex(result.time, result.maxQ.time);
        markPoints.push({
          name: '最大动压',
          coord: [qIdx, result.maxQ.altitude],
          value: 'Max-Q',
          itemStyle: { color: warning },
          label: {
            color: '#000',
            fontSize: 10,
            fontWeight: 700
          }
        });
      }

      // 一二级分离点
      if (result.staging) {
        var sIdx = this._findClosestTimeIndex(result.time, result.staging.time);
        markPoints.push({
          name: '级间分离',
          coord: [sIdx, result.staging.altitude],
          value: '分离',
          itemStyle: { color: accent },
          label: {
            color: '#fff',
            fontSize: 10,
            fontWeight: 700
          }
        });
      }

      // 入轨点
      if (result.orbitInsertion) {
        var oIdx = this._findClosestTimeIndex(result.time, result.orbitInsertion.time);
        markPoints.push({
          name: '入轨',
          coord: [oIdx, result.orbitInsertion.altitude],
          value: '入轨',
          itemStyle: { color: success },
          label: {
            color: '#000',
            fontSize: 10,
            fontWeight: 700
          }
        });
      }

      this.chart.setOption({
        series: [
          {
            data: result.altitude,
            markPoint: { data: markPoints }
          },
          {
            data: result.velocity
          }
        ],
        xAxis: {
          data: result.time
        }
      });
    }
  };

  // 挂在 window 上
  global.Module3Ascent = Module3Ascent;

})(window);
